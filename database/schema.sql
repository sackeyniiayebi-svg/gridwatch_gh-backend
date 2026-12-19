CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  area VARCHAR(80) NOT NULL,
  preferred_backup VARCHAR(40) NOT NULL DEFAULT 'None',
  role VARCHAR(10) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outages (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  area VARCHAR(80) NOT NULL,
  status VARCHAR(40) NOT NULL CHECK (status IN ('Power On', 'Outage', 'Low Voltage', 'Fluctuating')),
  voltage VARCHAR(40) NOT NULL CHECK (voltage IN ('Normal', 'Low', 'Unknown')),
  duration VARCHAR(80) NOT NULL,
  notes VARCHAR(500) NOT NULL DEFAULT '',
  approved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS confirmations (
  id BIGSERIAL PRIMARY KEY,
  outage_id BIGINT NOT NULL REFERENCES outages(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  confirmed BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outage_id, user_id)
);

CREATE TABLE IF NOT EXISTS tips (
  id BIGSERIAL PRIMARY KEY,
  category VARCHAR(60) NOT NULL,
  title VARCHAR(150) NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS advisories (
  id BIGSERIAL PRIMARY KEY,
  title VARCHAR(120) NOT NULL,
  message VARCHAR(1000) NOT NULL,
  area VARCHAR(80) NOT NULL DEFAULT 'All areas',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outages_area_status ON outages(area, status);
CREATE INDEX IF NOT EXISTS idx_outages_created_at ON outages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outages_approved ON outages(approved);
