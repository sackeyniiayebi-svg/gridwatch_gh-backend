const $ = (id) => document.getElementById(id);
let currentUser = null;
const areaOptions = ["East Legon","Madina","Osu","Dansoman","Kasoa","Kumasi","Tamale","Cape Coast","Tema","Other"];
const backupOptions = ["None","Inverter","Solar","Power bank","Generator","Other"];

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  setTimeout(() => $("toast").classList.remove("show"), 3000);
}
function options(values, selected = "") {
  return values.map(v => `<option ${v === selected ? "selected" : ""}>${v}</option>`).join("");
}
function openModal(html) {
  $("modalContent").innerHTML = html;
  $("modal").classList.remove("hidden");
}
function closeModal() { $("modal").classList.add("hidden"); }
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function dateText(value) {
  const d = new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}
function renderUser() {
  $("welcome").textContent = currentUser ? `Hi, ${currentUser.name}` : "";
  $("loginOpen").classList.toggle("hidden", !!currentUser);
  $("registerOpen").classList.toggle("hidden", !!currentUser);
  $("logoutBtn").classList.toggle("hidden", !currentUser);
  $("profileForm").classList.toggle("hidden", !currentUser);
  $("profilePrompt").classList.toggle("hidden", !!currentUser);
  $("admin").classList.toggle("hidden", !currentUser || currentUser.role !== "admin");
  if (currentUser) {
    $("profileArea").value = currentUser.area;
    $("profileBackup").value = currentUser.preferred_backup;
  }
  if (currentUser?.role === "admin") loadAdmin();
}
async function loadMe() {
  const data = await api("/api/me");
  currentUser = data.user;
  renderUser();
}
function showLogin() {
  openModal(`<h2>Log in to GridWatch</h2><form id="loginForm"><label>Email<input name="email" type="email" required></label><label>Password<input name="password" type="password" required></label><button class="btn btn-primary">Log in</button></form>`);
  $("loginForm").onsubmit = async e => {
    e.preventDefault();
    try { const d = await api("/api/login",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))}); currentUser=d.user; renderUser(); closeModal(); toast("Welcome back."); }
    catch(err){toast(err.message);}
  };
}
function showRegister() {
  openModal(`<h2>Create your account</h2><form id="registerForm">
    <label>Full name<input name="name" required maxlength="80"></label>
    <label>Email address<input name="email" type="email" required></label>
    <label>Password (at least 8 characters)<input name="password" type="password" minlength="8" required></label>
    <label>Neighbourhood / area<select name="area" required>${options(areaOptions)}</select></label>
    <label>Preferred backup option<select name="preferred_backup">${options(backupOptions)}</select></label>
    <button class="btn btn-primary">Create account</button></form>`);
  $("registerForm").onsubmit = async e => {
    e.preventDefault();
    try { const d=await api("/api/register",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))}); currentUser=d.user; renderUser(); closeModal(); toast("Your account has been created."); }
    catch(err){toast(err.message);}
  };
}
function showReportForm() {
  if (!currentUser) return showLogin();
  openModal(`<h2>Submit a power report</h2><p class="muted">Your report is reviewed by an administrator before public display.</p>
  <form id="outageForm">
    <label>Area / neighbourhood<select name="area" required>${options(areaOptions,currentUser.area)}</select></label>
    <label>Power status<select name="status" required>${options(["Power On","Outage","Low Voltage","Fluctuating"])}</select></label>
    <label>Voltage condition<select name="voltage" required>${options(["Normal","Low","Unknown"])}</select></label>
    <label>Estimated duration<input name="duration" placeholder="e.g. About 2 hours / Unknown" required maxlength="80"></label>
    <label>Additional notes<textarea name="notes" rows="3" maxlength="500" placeholder="Optional details"></textarea></label>
    <button class="btn btn-primary">Submit report</button></form>`);
  $("outageForm").onsubmit = async e => {
    e.preventDefault();
    try { await api("/api/outages",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))}); closeModal(); toast("Report submitted for admin review."); }
    catch(err){toast(err.message);}
  };
}
async function loadReports() {
  const q = new URLSearchParams();
  if ($("filterArea").value) q.set("area",$("filterArea").value);
  if ($("filterStatus").value) q.set("status",$("filterStatus").value);
  if ($("filterRecency").value) q.set("recency",$("filterRecency").value);
  try {
    const data=await api("/api/outages?"+q.toString());
    $("filterArea").innerHTML='<option value="">All areas</option>'+options(data.areas);
    if (q.get("area")) $("filterArea").value=q.get("area");
    $("reportsList").innerHTML=data.outages.length ? data.outages.map(o=>{
      const cls=o.status==="Power On"?"on":o.status==="Outage"?"":"low";
      return `<article class="report-card"><div class="report-top"><span class="status ${cls}">${esc(o.status)}</span><span class="report-meta">${o.confirmations} confirmations</span></div>
      <h3>${esc(o.area)}</h3><div class="report-meta"><span>Voltage: ${esc(o.voltage)}</span><span>Duration: ${esc(o.duration)}</span></div>
      <p class="report-notes">${esc(o.notes || "No additional notes provided.")}</p>
      <div class="report-meta">Reported by ${esc(o.name)} · ${esc(dateText(o.created_at))}</div>
      <div class="confirm-row"><span>✓ ${o.confirmations} · ⚑ ${o.inaccuracies} flags</span><div><button class="confirm-btn" data-confirm="${o.id}">✓ Confirm</button> <button class="confirm-btn" data-flag="${o.id}">⚑ Inaccurate</button></div></div></article>`;
    }).join("") : '<p class="empty">No approved reports match these filters yet. You can submit a report after logging in.</p>';
    document.querySelectorAll("[data-confirm]").forEach(b=>b.onclick=()=>voteOnReport(b.dataset.confirm,true));
    document.querySelectorAll("[data-flag]").forEach(b=>b.onclick=()=>voteOnReport(b.dataset.flag,false));
  } catch(err){$("reportsList").innerHTML=`<p class="empty">${esc(err.message)}</p>`;}
}
async function voteOnReport(id, confirmed) {
  if (!currentUser) return showLogin();
  try {
    const d = await api(`/api/outages/${id}/confirm`, {method:"POST", body:JSON.stringify({confirmed})});
    toast(confirmed ? "Thanks for confirming this report." : "Thanks for flagging this report for review.");
    loadReports();
  } catch(err) { toast(err.message); }
}
async function loadTips() {
  const d=await api("/api/tips");
  const icons={"Backup power":"🔋","Energy saving":"💡","Safety":"🛡️","Appliance care":"🔌"};
  $("tipsList").innerHTML=d.tips.map(t=>`<article class="tip-card"><div class="tip-icon">${icons[t.category]||"⚡"}</div><h3>${esc(t.title)}</h3><p>${esc(t.body)}</p><small>${esc(t.category)}</small></article>`).join("");
}
async function loadAdvisories() {
  const d=await api("/api/advisories");
  $("advisoriesList").innerHTML=d.advisories.length?d.advisories.map(a=>`<article class="advisory"><strong>${esc(a.title)}</strong><p>${esc(a.message)}</p><small>${esc(a.area)} · ${esc(dateText(a.created_at))}</small></article>`).join(""):'<p class="empty">There are no official advisories at the moment.</p>';
}
function editAdvisory(button) {
  openModal(`<h2>Edit official advisory</h2><form id="editAdvisoryForm">
    <label>Title<input name="title" required maxlength="120" value="${button.dataset.title}"></label>
    <label>Area<input name="area" value="${button.dataset.area}"></label>
    <label>Message<textarea name="message" required maxlength="1000">${button.dataset.message}</textarea></label>
    <button class="btn btn-primary">Save changes</button></form>`);
  $("editAdvisoryForm").onsubmit=async e=>{
    e.preventDefault();
    try{await api(`/api/admin/advisories/${button.dataset.editAdvisory}`,{method:"PUT",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});closeModal();toast("Advisory updated.");loadAdvisories();}
    catch(err){toast(err.message);}
  };
}
async function deleteAdvisory(id) {
  if (!confirm("Delete this advisory?")) return;
  try{await api(`/api/admin/advisories/${id}`,{method:"DELETE"});toast("Advisory deleted.");loadAdvisories();}
  catch(err){toast(err.message);}
}
async function loadAdmin() {
  try {
    const [m,r]=await Promise.all([api("/api/admin/metrics"),api("/api/admin/reports")]);
    $("metrics").innerHTML=[["Total reports",m.totalReports],["Pending review",m.pendingReports],["Active areas",m.activeAreas],["Registered users",m.users]].map(x=>`<div class="metric"><strong>${x[1]}</strong><span>${x[0]}</span></div>`).join("");
    $("adminReports").innerHTML=r.reports.length?r.reports.map(o=>`<div class="admin-row"><div><strong>${esc(o.area)} — ${esc(o.status)}</strong><br><span>${esc(o.name)} · ${esc(dateText(o.created_at))} · ${o.approved?"Published":"Pending review"}</span><br><small>${esc(o.notes||"No notes")}</small></div><div class="admin-actions">${o.approved?"":`<button class="approve" data-approve="${o.id}">Approve</button>`}<button class="reject" data-reject="${o.id}">Reject</button></div></div>`).join(""):'<p class="empty">No reports have been submitted.</p>';
    document.querySelectorAll("[data-approve]").forEach(b=>b.onclick=()=>moderate(b.dataset.approve,"approve"));
    document.querySelectorAll("[data-reject]").forEach(b=>b.onclick=()=>moderate(b.dataset.reject,"reject"));
  } catch(err){toast(err.message);}
}
async function moderate(id,action) {
  try{await api(`/api/admin/reports/${id}`,{method:"PATCH",body:JSON.stringify({action})});toast("Report updated.");loadAdmin();loadReports();}
  catch(err){toast(err.message);}
}
$("profileForm").onsubmit=async e=>{
  e.preventDefault();
  try{const d=await api("/api/profile",{method:"PUT",body:JSON.stringify({area:$("profileArea").value,preferred_backup:$("profileBackup").value})});currentUser=d.user;toast(d.message);}
  catch(err){toast(err.message);}
};
$("advisoryForm").onsubmit=async e=>{
  e.preventDefault();
  try{await api("/api/admin/advisories",{method:"POST",body:JSON.stringify({title:$("advisoryTitle").value,message:$("advisoryMessage").value,area:$("advisoryArea").value})});e.target.reset();$("advisoryArea").value="All areas";toast("Advisory published.");loadAdvisories();}
  catch(err){toast(err.message);}
};
$("loginOpen").onclick=showLogin;
$("registerOpen").onclick=showRegister;
$("reportOpen").onclick=showReportForm;
$("logoutBtn").onclick=async()=>{await api("/api/logout",{method:"POST"});currentUser=null;renderUser();toast("You have logged out.");};
$("modalClose").onclick=closeModal;
$("modal").onclick=e=>{if(e.target===$("modal"))closeModal();};
$("applyFilters").onclick=loadReports;
(async function init(){try{await loadMe();await Promise.all([loadReports(),loadTips(),loadAdvisories()]);}catch(err){toast(err.message);}})();
