// Warm route for a company: who could introduce Nimbl, and whether the intro was asked. Kept in
// leads.warm_route and written only here, so a whole-company save from a browser tab never touches it.
const STATUSES = ["unchecked", "none", "found", "asked", "introduced", "declined"];
const LABELS = { unchecked: "Not checked yet", none: "No warm route", found: "Route found", asked: "Intro asked", introduced: "Intro made", declined: "Intro not possible" };
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : "");
const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

function clean(body, prev, actor) {
  prev = prev || {};
  const status = STATUSES.includes(body.status) ? body.status : (prev.status || "unchecked");
  const today = new Date().toISOString().slice(0, 10);
  const out = {
    status,
    mutuals: "mutuals" in body ? str(body.mutuals, 1000) : (prev.mutuals || ""),
    introducer: "introducer" in body ? str(body.introducer, 120) : (prev.introducer || ""),
    note: "note" in body ? str(body.note, 2000) : (prev.note || ""),
    askedAt: isoDate(body.askedAt) || prev.askedAt || "",
    checkedAt: prev.checkedAt || "",
    checkedBy: prev.checkedBy || "",
  };
  // Asking for the intro stamps the date (once); any status other than "not checked" means checked.
  if (["asked", "introduced", "declined"].includes(status) && !out.askedAt) out.askedAt = today;
  if (status !== "unchecked" && (status !== prev.status || !out.checkedAt)) { out.checkedAt = today; out.checkedBy = String(actor || ""); }
  if (status === "unchecked") { out.checkedAt = ""; out.checkedBy = ""; }
  return out;
}

function describe(prev, next) {
  if ((prev && prev.status) === next.status) return "Warm route edited";
  const via = next.introducer ? " via " + next.introducer : "";
  return "Warm route: " + LABELS[next.status] + (next.status === "asked" || next.status === "introduced" || next.status === "found" ? via : "");
}

// Returns { warmRoute } or { status, error }.
async function saveWarmRoute(pool, leadId, body, actor) {
  const r = await pool.query("select warm_route from leads where id = $1", [String(leadId)]);
  if (!r.rows.length) return { status: 404, error: "That company no longer exists." };
  const prev = r.rows[0].warm_route;
  const next = clean(body || {}, prev, actor);
  await pool.query("update leads set warm_route = $2 where id = $1", [String(leadId), JSON.stringify(next)]);
  await pool.query("insert into audit_log (lead_id, actor, action, detail) values ($1,$2,'warm',$3)", [String(leadId), String(actor || "Claude"), describe(prev, next)]);
  return { warmRoute: next };
}

module.exports = { saveWarmRoute, clean, STATUSES, LABELS };
