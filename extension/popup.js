// Toolbar popup: Home (or your profile) on any site.
let radarUrl = "https://nimbl-radar-app.onrender.com";
let view = "home";            // "home" or "profile"
let mode = "clients";         // "clients" or "talent": the same switch as the panel on LinkedIn
let data = null, query = "";
let me = null;
const box = document.getElementById("home");
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const api = (method, path) => chrome.runtime.sendMessage({ type: "api", method, path });

function signedOut(msg) {
  me = null; drawChip();
  box.innerHTML = (msg ? '<p class="msg err">' + esc(msg) + "</p>" : "") +
    '<div class="card"><p><strong>Sign in to connect the extension to your Radar account.</strong></p>' +
    '<p class="help">Use your Nimbl Google account, the same as Radar.</p>' +
    '<div class="row"><button class="btn btn-primary" type="button" data-act="signin">Sign in with Google</button></div></div>';
}
function drawChip() {
  const el = document.getElementById("chip");
  el.innerHTML = me ? window.RadarHome.chip(me, {}, view === "profile") : "";
  window.RadarHome.fixAvatars(el);
  document.getElementById("mode").innerHTML = me && view === "home" ? window.RadarHome.modeSwitch(mode) : "";
}

async function load() {
  const s = await chrome.runtime.sendMessage({ type: "settings" });
  radarUrl = s.radarUrl;
  mode = (await chrome.storage.local.get({ mode: "clients" })).mode;
  if (!s.hasKey) { signedOut(); return; }
  box.innerHTML = '<p class="help">Loading…</p>';
  const [m, r] = await Promise.all([api("GET", "/me"), view === "profile" ? api("GET", "/profile") : api("GET", "/home?scope=team")]);
  if (m && m.ok) me = m.data;
  drawChip();
  if (!r || !r.ok) { if (r && r.needsKey) signedOut(r.error); else box.innerHTML = '<p class="msg err">' + esc((r && r.error) || "Couldn't reach Radar.") + "</p>"; return; }
  data = r.data;
  if (view === "profile") box.innerHTML = window.RadarHome.renderProfile(data, { radarUrl });
  else drawHome();
  window.RadarHome.fixAvatars(box);
}

function drawHome() { box.innerHTML = window.RadarHome.render(data, { radarUrl, popup: true, mode, me, search: query }); }
let timer = null;
document.addEventListener("input", (e) => {
  if (e.target.id !== "gs") return;
  query = e.target.value;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const q = query.trim(), l = document.getElementById("gs-list");
    if (q.length < 2) { l.hidden = true; return; }
    const r = await api("GET", "/search?q=" + encodeURIComponent(q));
    const box2 = document.getElementById("gs-list");
    if (q !== query.trim() || !box2) return;
    box2.hidden = false;
    box2.innerHTML = r && r.ok ? window.RadarHome.hits(r.data.items, { radarUrl, popup: true }) : "<p>Couldn't search just now.</p>";
  }, 250);
});

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const act = b.getAttribute("data-act");
  if (act === "mode") { mode = b.getAttribute("data-mode"); chrome.storage.local.set({ mode }); drawChip(); if (data) drawHome(); return; }
  if (act === "profile") { view = view === "profile" ? "home" : "profile"; load(); return; }
  if (act === "signin") { chrome.runtime.sendMessage({ type: "signIn" }); window.close(); return; }
  if (act === "signout") {
    if (!confirm("Sign this browser out of Radar? You can sign in again any time.")) return;
    await chrome.runtime.sendMessage({ type: "signOut" });
    view = "home"; signedOut();
    return;
  }
  if (act === "key-revoke") {
    const r = await chrome.runtime.sendMessage({ type: "api", method: "DELETE", path: "/keys/" + encodeURIComponent(b.getAttribute("data-id")) });
    if (!r || !r.ok) alert((r && r.error) || "Couldn't disconnect it.");
    load();
  }
});
load();
document.getElementById("reload").addEventListener("click", load);
document.getElementById("open").addEventListener("click", () => { chrome.tabs.create({ url: radarUrl + "/" }); window.close(); });
document.getElementById("settings").addEventListener("click", () => { chrome.runtime.openOptionsPage(); window.close(); });
