
require("dotenv").config();

const express = require("express");
const session = require("express-session");
const pgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing. Add it to your .env file.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost")
    ? false
    : { rejectUnauthorized: false }
});

const areas = ["East Legon", "Madina", "Osu", "Dansoman", "Kasoa", "Kumasi", "Tamale", "Cape Coast", "Tema", "Other"];
const statuses = ["Power On", "Outage", "Low Voltage", "Fluctuating"];
const backups = ["None", "Inverter", "Solar", "Power bank", "Generator", "Other"];

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false }));

app.use(session({
  store: new pgSession({
    pool,
    tableName: "user_sessions",
    createTableIfMissing: true
  }),
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 8
  }
}));

app.use("/api", rateLimit({ windowMs: 15 * 60 * 1000, limit: 250 }));
app.use(express.static(path.join(__dirname, "public")));

function clean(value, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

function validChoice(value, choices) {
  return choices.includes(value);
}

function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: "Please log in first." });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== "admin") {
    return res.status(403).json({ error: "Administrator access required." });
  }
  next();
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    area: user.area,
    preferred_backup: user.preferred_backup,
    role: user.role
  };
}

async function initialiseDatabase() {
  const schema = fs.readFileSync(
    path.join(__dirname, "database", "schema.sql"),
    "utf8"
  );

  await pool.query(schema);

  const tipCount = await pool.query(
    "SELECT COUNT(*)::int AS n FROM tips"
  );

  if (tipCount.rows[0].n === 0) {
    const starterTips = [
      ["Backup power", "Use a suitable backup system", "Choose backup equipment that is appropriate for the appliances you need to power. Follow the manufacturer's instructions."],
      ["Energy saving", "Switch off unused appliances", "Turn off lights and appliances that are not needed. This can help reduce electricity use."],
      ["Safety", "Use generators outdoors only", "Never operate a fuel-powered generator indoors or in an enclosed space. Follow official safety guidance."],
      ["Appliance care", "Protect sensitive appliances", "Consider a suitable surge protector and follow the appliance manufacturer's electrical safety instructions."]
    ];

    for (const tip of starterTips) {
      await pool.query(
        "INSERT INTO tips(category,title,body) VALUES($1,$2,$3)",
        tip
      );
    }
  }

  const adminEmail = clean(process.env.ADMIN_EMAIL, 120).toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || "";

  if (adminEmail && adminPassword) {
    const existing = await pool.query(
      "SELECT id FROM users WHERE email=$1",
      [adminEmail]
    );

    if (existing.rowCount === 0) {
      const hash = await bcrypt.hash(adminPassword, 12);

      await pool.query(
        `INSERT INTO users(name,email,password_hash,area,preferred_backup,role)
         VALUES($1,$2,$3,$4,$5,'admin')`,
        [ "GridWatch Administrator", adminEmail, hash, "Accra", "None" ]
      );

      console.log("Initial administrator account created.");
    }
  }
}

app.get("/api/me", async (req, res) => {
  try {
    if (!req.session.user) {
      return res.json({ user: null });
    }

    const result = await pool.query(
      "SELECT * FROM users WHERE id=$1",
      [req.session.user.id]
    );

    if (!result.rowCount) {
      return res.json({ user: null });
    }

    res.json({ user: publicUser(result.rows[0]) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not load account." });
  }
});

app.post("/api/register", async (req, res) => {
  const name = clean(req.body.name, 80);
  const email = clean(req.body.email, 120).toLowerCase();
  const password = String(req.body.password || "");
  const area = clean(req.body.area, 80);
  const backup = clean(req.body.preferred_backup, 40);

  if (
    !name ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    password.length < 8 ||
    !area ||
    !validChoice(backup, backups)
  ) {
    return res.status(400).json({
      error: "Enter a name, valid email, password of at least 8 characters, area and backup preference."
    });
  }

  try {
    const hash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users(name,email,password_hash,area,preferred_backup)
       VALUES($1,$2,$3,$4,$5) RETURNING *`,
      [name, email, hash, area, backup]
    );

    req.session.user = {
      id: result.rows[0].id,
      role: "user"
    };

    req.session.save(err => {
      if (err) {
        console.error("Registration session save failed:", err);
        return res.status(500).json({
          error: "Could not save registration session."
        });
      }

      res.status(201).json({
        message: "Account created.",
        user: publicUser(result.rows[0])
      });
    });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({
        error: "That email is already registered."
      });
    }

    console.error(err);
    res.status(500).json({ error: "Could not create account." });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const email = clean(req.body.email, 120).toLowerCase();
    const password = String(req.body.password || "");

    const result = await pool.query(
      "SELECT * FROM users WHERE email=$1",
      [email]
    );

    const user = result.rows[0];

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({
        error: "Incorrect email or password."
      });
    }

    req.session.user = {
      id: user.id,
      role: user.role
    };

    req.session.save(err => {
      if (err) {
        console.error("Login session save failed:", err);
        return res.status(500).json({
          error: "Could not save login session."
        });
      }

      res.json({
        message: "Logged in.",
        user: publicUser(user)
      });
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not log in." });
  }
});

app.post("/api/logout", (req, res) => {
  req.session.destroy(err => {
    if (err) {
      return res.status(500).json({ error: "Could not log out." });
    }

    res.json({ message: "Logged out." });
  });
});

app.put("/api/profile", requireLogin, async (req, res) => {
  try {
    const area = clean(req.body.area, 80);
    const backup = clean(req.body.preferred_backup, 40);

    if (!area || !validChoice(backup, backups)) {
      return res.status(400).json({
        error: "Choose an area and valid backup preference."
      });
    }

    const result = await pool.query(
      "UPDATE users SET area=$1, preferred_backup=$2 WHERE id=$3 RETURNING *",
      [area, backup, req.session.user.id]
    );

    res.json({
      message: "Profile updated.",
      user: publicUser(result.rows[0])
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not update profile." });
  }
});

app.get("/api/outages", async (req, res) => {
  try {
    const area = clean(req.query.area, 80);
    const status = clean(req.query.status, 40);
    const recency = clean(req.query.recency, 20);

    const conditions = ["o.approved=TRUE"];
    const params = [];

    if (area) {
      params.push(area);
      conditions.push(`o.area=$${params.length}`);
    }

    if (status && validChoice(status, statuses)) {
      params.push(status);
      conditions.push(`o.status=$${params.length}`);
    }

    if (recency === "24h") {
      conditions.push("o.created_at >= NOW() - INTERVAL '1 day'");
    }

    if (recency === "7d") {
      conditions.push("o.created_at >= NOW() - INTERVAL '7 days'");
    }

    const result = await pool.query(
      `SELECT o.id,o.area,o.status,o.voltage,o.duration,o.notes,o.created_at,u.name,
        (SELECT COUNT(*)::int FROM confirmations c WHERE c.outage_id=o.id AND c.confirmed=TRUE) AS confirmations,
        (SELECT COUNT(*)::int FROM confirmations c WHERE c.outage_id=o.id AND c.confirmed=FALSE) AS inaccuracies
       FROM outages o JOIN users u ON u.id=o.user_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY o.created_at DESC LIMIT 100`,
      params
    );

    res.json({ outages: result.rows, areas, statuses });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not load outage reports." });
  }
});

app.post("/api/outages", requireLogin, async (req, res) => {
  try {
    const area = clean(req.body.area, 80);
    const status = clean(req.body.status, 40);
    const voltage = clean(req.body.voltage, 40);
    const duration = clean(req.body.duration, 80);
    const notes = clean(req.body.notes, 500);

    if (
      !area ||
      !validChoice(status, statuses) ||
      !["Normal", "Low", "Unknown"].includes(voltage) ||
      !duration
    ) {
      return res.status(400).json({
        error: "Complete the area, status, voltage and estimated duration fields."
      });
    }

    const result = await pool.query(
      `INSERT INTO outages(user_id,area,status,voltage,duration,notes)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.session.user.id, area, status, voltage, duration, notes]
    );

    res.status(201).json({
      message: "Report submitted. It will appear publicly after admin review.",
      id: result.rows[0].id
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not submit report." });
  }
});

app.post("/api/outages/:id/confirm", requireLogin, async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ error: "Invalid report ID." });
    }

    const confirmed = req.body.confirmed === false ? false : true;

    const outage = await pool.query(
      "SELECT id FROM outages WHERE id=$1 AND approved=TRUE",
      [id]
    );

    if (!outage.rowCount) {
      return res.status(404).json({ error: "Report not found." });
    }

    await pool.query(
      `INSERT INTO confirmations(outage_id,user_id,confirmed) VALUES($1,$2,$3)
       ON CONFLICT(outage_id,user_id) DO UPDATE SET confirmed=EXCLUDED.confirmed`,
      [id, req.session.user.id, confirmed]
    );

    res.json({ message: "Your response has been recorded." });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not record your response." });
  }
});

app.get("/api/tips", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM tips ORDER BY id DESC"
    );

    res.json({ tips: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not load tips." });
  }
});

app.get("/api/advisories", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM advisories ORDER BY created_at DESC LIMIT 30"
    );

    res.json({ advisories: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not load advisories." });
  }
});

app.get("/api/admin/metrics", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM outages) AS "totalReports",
        (SELECT COUNT(*)::int FROM outages WHERE approved=FALSE) AS "pendingReports",
        (SELECT COUNT(DISTINCT area)::int FROM outages WHERE approved=TRUE) AS "activeAreas",
        (SELECT COUNT(*)::int FROM users WHERE role='user') AS users
    `);

    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not load admin metrics." });
  }
});

app.get("/api/admin/reports", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT o.*,u.name FROM outages o JOIN users u ON u.id=o.user_id
       ORDER BY o.approved ASC, o.created_at DESC LIMIT 200`
    );

    res.json({ reports: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not load admin reports." });
  }
});

app.patch("/api/admin/reports/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const action = req.body.action;

    if (!Number.isInteger(id) || id < 1 || !["approve", "reject"].includes(action)) {
      return res.status(400).json({ error: "Invalid moderation request." });
    }

    if (action === "approve") {
      const result = await pool.query(
        "UPDATE outages SET approved=TRUE WHERE id=$1",
        [id]
      );

      if (!result.rowCount) {
        return res.status(404).json({ error: "Report not found." });
      }
    } else {
      const result = await pool.query(
        "DELETE FROM outages WHERE id=$1",
        [id]
      );

      if (!result.rowCount) {
        return res.status(404).json({ error: "Report not found." });
      }
    }

    res.json({
      message: action === "approve"
        ? "Report published."
        : "Report rejected and removed."
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not moderate report." });
  }
});

app.post("/api/admin/advisories", requireAdmin, async (req, res) => {
  try {
    const title = clean(req.body.title, 120);
    const message = clean(req.body.message, 1000);
    const area = clean(req.body.area || "All areas", 80);

    if (!title || !message) {
      return res.status(400).json({
        error: "Enter an advisory title and message."
      });
    }

    await pool.query(
      "INSERT INTO advisories(title,message,area) VALUES($1,$2,$3)",
      [title, message, area]
    );

    res.status(201).json({ message: "Official advisory published." });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not publish advisory." });
  }
});

app.put("/api/admin/advisories/:id", requireAdmin, async (req, res) => {
  try {
    const title = clean(req.body.title, 120);
    const message = clean(req.body.message, 1000);
    const area = clean(req.body.area || "All areas", 80);

    if (!title || !message) {
      return res.status(400).json({
        error: "Enter an advisory title and message."
      });
    }

    const result = await pool.query(
      "UPDATE advisories SET title=$1,message=$2,area=$3 WHERE id=$4",
      [title, message, area, Number(req.params.id)]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: "Advisory not found." });
    }

    res.json({ message: "Official advisory updated." });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not update advisory." });
  }
});

app.delete("/api/admin/advisories/:id", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      "DELETE FROM advisories WHERE id=$1",
      [Number(req.params.id)]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: "Advisory not found." });
    }

    res.json({ message: "Advisory deleted." });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not delete advisory." });
  }
});

app.get("*", (req, res) =>
  res.sendFile(path.join(__dirname, "public", "index.html"))
);

async function startServer() {
  try {
    await pool.query("SELECT 1");
    await initialiseDatabase();

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`GridWatch GH running on port ${PORT}`);
    });
  } catch (err) {
    console.error("Could not connect to PostgreSQL or initialise database:", err);
    process.exit(1);
  }
}

startServer();
