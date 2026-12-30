// People on jobs: one record per person per job (a talent_matches row with status 'added'), moved through
// the steps in public/jobstages.js. Everything that shows or moves a person on a job goes through here.
const JS = require("../public/jobstages");
const RO = require("../public/outreach");

const fail = (status, m) => Object.assign(new Error(m), { status });
const str = (v, n) => String(v == null ? "" : v).slice(0, n);
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
const getTalent = (pool, id) => require("./talent").getTalent(pool, id);
const SELECT = "select m.*, t.name, l.company from talent_matches m join talent t on t.id = m.talent_id join leads l on l.id = m.lead_id";
const one = async (pool, id) => {
  const m = (await pool.query(SELECT + " where m.id = $1", [String(id)])).rows[0];
  if (!m) throw fail(404, "That isn't in Radar any more. Refresh the page.");
  return m;
};

// Writes the move, what happened on the job's history, and the company's history.
async function write(pool, m, to, x = {}) {
  const from = m.status === "added" ? m.stage : "";
  // Only if it's still where we last saw it: two people moving someone at once must not overwrite each other.
  const r = await pool.query(
    `update talent_matches set status = 'added', stage = $2, start_date = coalesce($3::date, start_date), reason = $4, updated_at = now()
      where id = $1 and status = $5 and stage = $6 returning id`,
    [m.id, to, to === "Placed" ? isoDate(x.startDate) : null, JS.isOut(to) ? str(x.reason, 200) : "", m.status, m.stage]);
  if (!r.rowCount) throw fail(409, "Someone else just moved " + (m.name || "them") + ". Refresh to see where they are.");
  if (from === to) return;
  await pool.query("insert into match_log (match_id, from_stage, to_stage, auto, text, screening_id) values ($1,$2,$3,$4,$5,$6)", [m.id, from, to, x.auto === true, str(x.note, 2000).trim(), str(x.sheetId, 80)]);
  await pool.query("insert into audit_log (lead_id, actor, action, detail) values ($1, radar_actor(), 'candidate', $2)",
    [m.lead_id, str("Candidate " + (m.name || "(no name)") + (m.job_title ? " for " + m.job_title : "") + ": " + (from || "Added") + " → " + to, 400)]);
}

// The job as Radar has it: "" is the company's main role, otherwise one found since.
async function jobOf(pool, leadId, roleId) {
  const l = (await pool.query("select id, job_title, job_url from leads where id = $1", [String(leadId || "")])).rows[0];
  if (!l) throw fail(404, "That company isn't in Radar any more.");
  if (!roleId) return { title: l.job_title || "", url: l.job_url || "" };
  const a = (await pool.query("select job_title, job_url from role_alerts where id = $1 and lead_id = $2", [String(roleId), l.id])).rows[0];
  if (!a) throw fail(404, "That job isn't in Radar any more.");
  return { title: a.job_title || "", url: a.job_url || "" };
}

// body: { matchId } for a suggestion, or { leadId, roleId } for a job picked by hand, or (from the extension)
// { leadId, jobTitle, url, score, reasons, gaps }.
async function assign(pool, talentId, body) {
  body = body || {};
  if (!(await pool.query("select 1 from talent where id = $1", [String(talentId)])).rowCount) throw fail(404, "That candidate isn't in Radar any more.");
  let id = "";
  if (body.matchId) {
    const m = await one(pool, body.matchId);
    if (m.talent_id !== String(talentId)) throw fail(400, "That job belongs to someone else.");
    id = m.id;
  } else {
    const picked = "roleId" in body ? await jobOf(pool, body.leadId, body.roleId) : { title: str(body.jobTitle, 300), url: str(body.url, 1000).trim() };
    if (!("roleId" in body)) await jobOf(pool, body.leadId, "");
    const had = (await pool.query("select id, job_title, job_url from talent_matches where talent_id = $1 and lead_id = $2", [String(talentId), String(body.leadId)])).rows;
    const same = had.find((x) => picked.url && x.job_url === picked.url) || had.find((x) => RO.roleKey(x.job_title) === RO.roleKey(picked.title) && (!picked.url || !x.job_url));
    if (same) id = same.id;
    else {
      if (!picked.url && had.some((x) => !x.job_url)) throw fail(409, "This job has no link, so Radar can't tell it apart from another one there. Add its link in Radar first.");
      const r = await pool.query(`insert into talent_matches (talent_id, lead_id, job_title, job_url, score, reasons, gaps, source, status) values ($1,$2,$3,$4,$5,$6,$7,$8,'suggested')
        on conflict (talent_id, lead_id, job_url) do update set updated_at = now() returning id`,
        [String(talentId), String(body.leadId), picked.title, picked.url, Math.max(0, Math.min(100, parseInt(body.score, 10) || 0)), str(body.reasons, 600), str(body.gaps, 600), "roleId" in body ? "by hand" : "extension"]);
      id = r.rows[0].id;
    }
  }
  const m = await one(pool, id);
  if (m.status !== "added") await write(pool, m, "Identified");
  return getTalent(pool, talentId);
}

// body: { stage, startDate, reason, note } and/or { startDate, endDate } for someone placed.
async function change(pool, id, body) {
  body = body || {};
  const m = await one(pool, id);
  if (m.status !== "added") throw fail(409, "They aren't on that job any more. Refresh the page.");
  if ("stage" in body) {
    body = Object.assign({}, body, { stage: JS.now(body.stage) });
    if (JS.idx(body.stage) === -1) throw fail(400, "Radar doesn't know that stage.");
    await write(pool, m, body.stage, body);
  }
  if (!("stage" in body) && "startDate" in body) await pool.query("update talent_matches set start_date = $2, updated_at = now() where id = $1", [m.id, isoDate(body.startDate)]);
  if ("endDate" in body) await pool.query("update talent_matches set end_date = $2, updated_at = now() where id = $1", [m.id, isoDate(body.endDate)]);
  return getTalent(pool, m.talent_id);
}

async function note(pool, id, body) {
  const m = await one(pool, id), text = str(body && body.text, 4000).trim();
  if (!text) throw fail(400, "Write the note first.");
  await pool.query("insert into match_log (match_id, text) values ($1,$2)", [m.id, text]);
  return getTalent(pool, m.talent_id);
}

// Added by mistake: back to being just a suggestion. Its history stays with it.
async function unassign(pool, id) {
  const m = await one(pool, id);
  if (m.status === "added") {
    await pool.query("update talent_matches set status = 'suggested', updated_at = now() where id = $1", [m.id]);
    await pool.query("insert into match_log (match_id, from_stage, to_stage) values ($1,$2,'')", [m.id, m.stage]);
    await pool.query("insert into audit_log (lead_id, actor, action, detail) values ($1, radar_actor(), 'candidate', $2)", [m.lead_id, str("Took " + (m.name || "a candidate") + " off " + (m.job_title || "a job"), 400)]);
  }
  return getTalent(pool, m.talent_id);
}

// Something happened that moves someone on by itself (a message, a booked call, a sign-off). Only ever
// forwards, only when it's clear which job it was about, and never a reason for the thing itself to fail.
// about: { leadId, title, date, sheetId }
async function advance(pool, talentId, to, about = {}) {
  try {
    let rows = (await pool.query(SELECT + " where m.talent_id = $1 and m.status = 'added'", [String(talentId)])).rows.filter((m) => JS.live(m.stage));
    if (about.leadId) rows = rows.filter((m) => m.lead_id === String(about.leadId));
    if (about.title && rows.length > 1) {
      const same = rows.filter((m) => RO.roleKey(m.job_title) === RO.roleKey(about.title));
      if (same.length) rows = same;
    }
    if (rows.length !== 1 || JS.idx(rows[0].stage) >= JS.idx(to)) return false;
    // A message from before they were picked for the job wasn't about it.
    if (about.date && rows[0].stage_at) {
      const picked = (await pool.query("select (stage_at at time zone 'UTC')::date::text d from talent_matches where id = $1", [rows[0].id])).rows[0].d;
      if (String(about.date) < picked) return false;
    }
    await write(pool, rows[0], to, { auto: true, sheetId: about.sheetId });
    return true;
  } catch (err) { console.error("Hiring step not moved:", err.message); return false; }
}

// The job a call sheet's "No" is about, if they haven't got past the call: the page then offers to mark them rejected.
async function rejectable(pool, talentId, about) {
  let rows = (await pool.query(SELECT + " where m.talent_id = $1 and m.status = 'added'", [String(talentId)])).rows.filter((m) => JS.live(m.stage) && JS.idx(m.stage) <= JS.idx("Call Booked"));
  if (about.leadId) rows = rows.filter((m) => m.lead_id === String(about.leadId));
  if (rows.length > 1) { const same = rows.filter((m) => RO.roleKey(m.job_title) === RO.roleKey(about.title)); if (same.length) rows = same; }
  return rows.length === 1 ? rows[0].id : "";
}

// A call sheet was deleted before its call: undo the step that booking it caused. Only if nothing has moved
// them since, and no other call is booked for the same job. Returns { stage, job } when it moved them.
async function undoBooking(pool, sheet) {
  try {
    const g = (await pool.query(`select g.* from match_log g where g.screening_id = $1 and g.auto and g.to_stage = 'Call Booked' order by g.id desc limit 1`, [String(sheet.id)])).rows[0];
    if (!g || !g.from_stage) return null;
    const later = await pool.query("select 1 from match_log where match_id = $1 and id > $2 and to_stage is distinct from from_stage limit 1", [g.match_id, g.id]);
    const other = await pool.query("select 1 from screenings where talent_id = $1 and lead_id = $2 and id <> $3 and call_date is not null limit 1", [sheet.talent_id, sheet.lead_id, sheet.id]);
    const m = await one(pool, g.match_id);
    if (later.rowCount || other.rowCount || m.status !== "added" || m.stage !== "Call Booked") return null;
    await write(pool, m, g.from_stage, { auto: true, note: "The call sheet was deleted." });
    return { stage: g.from_stage, job: m.job_title || "" };
  } catch (err) { console.error("Hiring step not moved back:", err.message); return null; }
}

module.exports = { assign, change, note, unassign, advance, undoBooking, rejectable };
