// Talent: people Nimbl could put forward, and the roles they match. Claude creates the records
// (John drops a CV or LinkedIn PDF into a chat); the app lists them, lets John edit the practical
// fields (vetted, OK to share, availability, rate, status) and act on each match.
const crypto = require("crypto");
const files = require("./files");
const tagging = require("./tags");

const STATUSES = ["Available", "Interviewing", "Placed", "Not available"];
// Where a person sits with Nimbl. Hotlist = vetted, ready and kept warm for the next good role.
// In process and Placed come from their jobs (server/hiring.js); the rest are John's to set.
const STAGES = ["New", "Vetted", "Hotlist", "In process", "Placed", "Not available"];
// The database, and the scheduled tasks that read it, keep the older names for two of them.
const STORED = { "New": "Sourced", "Not available": "Parked" };
const stageName = (s) => (s === "Sourced" ? "New" : s === "Parked" ? "Not available" : STAGES.includes(s) ? s : "New");
const JS = require("../public/jobstages");
const MATCH_STATUSES = ["suggested", "added", "dismissed"];
const ACTIVITY_TYPES = ["Call", "LinkedIn message", "Email", "WhatsApp", "Note", "Put forward", "Client feedback"];
const FILE_KINDS = ["CV", "LinkedIn PDF", "Work sample", "Call notes", "Other"];
// John's screening call, kept to known keys.
const SCREENING_KEYS = { callDate: 10, english: 40, usHours: 40, notice: 120, certsVerified: 40, interest: 40, rating: 1, strengths: 2000, concerns: 2000 };
const INFORMED_HOW = ["LinkedIn message", "Email", "On a call", "They applied"];
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
const dateStr = (d) => (d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : "");

function str(v, max) { return String(v == null ? "" : v).slice(0, max); }
function list(v, max) {
  const a = Array.isArray(v) ? v : String(v || "").split(/[\n,]/);
  return a.map((s) => str(s, 120).trim()).filter(Boolean).slice(0, max || 40);
}

// The anonymised profile, kept to known keys so nothing personal slips into the PDF.
function cleanProfile(p) {
  p = p && typeof p === "object" ? p : {};
  return {
    headline: str(p.headline, 200).trim(),
    summary: str(p.summary, 3000).trim(),
    highlights: list(p.highlights, 12).map((s) => s.slice(0, 400)),
    skills: list(p.skills, 30),
    certifications: list(p.certifications, 20),
    experience: (Array.isArray(p.experience) ? p.experience : []).slice(0, 10).map((e) => ({
      role: str(e && e.role, 160).trim(),
      sector: str(e && e.sector, 160).trim(),
      period: str(e && e.period, 60).trim(),
      points: list(e && e.points, 6).map((s) => s.slice(0, 400)),
    })).filter((e) => e.role),
    education: str(p.education, 300).trim(),
    location: str(p.location, 120).trim(),
    english: str(p.english, 120).trim(),
    availability: str(p.availability, 120).trim(),
  };
}

function cleanScreening(s) {
  s = s && typeof s === "object" ? s : {};
  const out = {};
  Object.keys(SCREENING_KEYS).forEach((k) => { if (s[k] != null && s[k] !== "") out[k] = str(s[k], SCREENING_KEYS[k]).trim(); });
  if (out.callDate && !isoDate(out.callDate)) delete out.callDate;
  if (out.rating && !/^[1-5]$/.test(out.rating)) delete out.rating;
  return out;
}

function activityJson(a) {
  return { id: a.id, type: a.type, direction: a.direction, summary: a.summary, date: dateStr(a.activity_date), leadId: a.lead_id || "", author: a.author || "", pinned: !!a.pinned, createdAt: a.created_at.toISOString() };
}
function fileJson(f) {
  return { id: f.id, name: f.name, kind: f.kind, size: f.size, ext: files.extOf(f.name), uploadedAt: f.uploaded_at.toISOString(), uploadedBy: f.uploaded_by || "" };
}

function matchJson(m) {
  return {
    id: m.id, leadId: m.lead_id, company: m.company || "", leadStatus: m.lead_status || "", inCrm: !!m.in_crm,
    jobTitle: m.job_title, jobUrl: m.job_url, score: m.score, reasons: m.reasons, gaps: m.gaps,
    source: m.source, status: m.status, createdAt: m.created_at.toISOString().slice(0, 10),
    stage: m.stage || "", stageAt: m.stage_at ? m.stage_at.toISOString() : "", startDate: dateStr(m.start_date), endDate: dateStr(m.end_date), reason: m.reason || "",
    // The furthest they got, so a profile that was sent still counts after a no.
    reached: (m.log || []).map((x) => x.to).concat(m.stage || "").filter((s) => !JS.isOut(s)).sort((a, b) => JS.idx(b) - JS.idx(a))[0] || "",
    log: m.log || [],
  };
}

function toJson(r, matches, acts, fl, calls, edit) {
  const auto = tagging.read(r), tags = tagging.withEdits(auto.tags, edit);
  return {
    tags, certs: auto.certs, glance: tagging.glance(r, tags, auto.certs, acts, calls),
    id: r.id, name: r.name, headline: r.headline, linkedin: r.linkedin, email: r.email, phone: r.phone,
    location: r.location, practice: r.practice, seniority: r.seniority,
    yearsExperience: r.years_experience == null ? null : Number(r.years_experience),
    skills: r.skills || [], certifications: r.certifications || [], english: r.english, rate: r.rate,
    availability: r.availability, vetted: !!r.vetted, okToShare: !!r.ok_to_share, status: r.status,
    stage: stageName(r.stage), baseStage: stageName(r.base_stage), lastContacted: dateStr(r.last_contacted), nextCheckIn: dateStr(r.next_check_in),
    informedOn: dateStr(r.informed_on), informedHow: r.informed_how || "", keepUntil: dateStr(r.keep_until),
    screening: cleanScreening(r.screening), hasSourceText: !!(r.source_text && r.source_text.length), activities: (acts || []).map(activityJson), files: (fl || []).map(fileJson),
    summary: r.summary, profile: cleanProfile(r.profile), notes: r.notes, source: r.source, addedBy: r.added_by || "",
    createdAt: r.created_at.toISOString().slice(0, 10), updatedAt: r.updated_at.toISOString(),
    matches: (matches || []).map(matchJson),
  };
}

const MATCH_SQL = `select m.*, l.company, l.status lead_status, l.in_crm,
  (select coalesce(json_agg(json_build_object('at', g.at, 'by', g.author, 'from', g.from_stage, 'to', g.to_stage, 'auto', g.auto, 'text', g.text) order by g.at desc, g.id desc), '[]'::json) from match_log g where g.match_id = m.id) log
  from talent_matches m join leads l on l.id = m.lead_id`;
const ACT_SQL = "select * from talent_activities";
const FILE_SQL = "select id, talent_id, name, kind, size, uploaded_by, uploaded_at from talent_files";

function group(rows) {
  const by = {};
  rows.forEach((r) => { (by[r.talent_id] = by[r.talent_id] || []).push(r); });
  return by;
}

async function listTalent(pool) {
  const t = await pool.query("select * from talent order by created_at desc, id");
  const m = group((await pool.query(MATCH_SQL + " order by m.score desc, m.created_at desc")).rows);
  const a = group((await pool.query(ACT_SQL + " order by activity_date desc, created_at desc")).rows);
  const f = group((await pool.query(FILE_SQL + " order by uploaded_at desc")).rows);
  const c = group((await pool.query(tagging.CALLS + " order by call_date desc nulls last, updated_at desc")).rows), e = await tagging.edits(pool, "talent");
  return t.rows.map((r) => toJson(r, m[r.id], a[r.id], f[r.id], c[r.id], e[r.id]));
}

async function getTalent(pool, id) {
  const t = await pool.query("select * from talent where id = $1", [String(id)]);
  if (!t.rows.length) return null;
  const m = await pool.query(MATCH_SQL + " where m.talent_id = $1 order by m.score desc", [String(id)]);
  const a = await pool.query(ACT_SQL + " where talent_id = $1 order by activity_date desc, created_at desc", [String(id)]);
  const f = await pool.query(FILE_SQL + " where talent_id = $1 order by uploaded_at desc", [String(id)]);
  const c = await pool.query(tagging.CALLS + " where talent_id = $1 order by call_date desc nulls last, updated_at desc", [String(id)]), e = await tagging.edits(pool, "talent", id);
  return toJson(t.rows[0], m.rows, a.rows, f.rows, c.rows, e[String(id)]);
}

async function updateTalent(pool, id, body) {
  const sets = [], vals = [];
  const add = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  const text = { name: 200, headline: 200, linkedin: 500, email: 200, phone: 60, location: 120, practice: 60, seniority: 60, english: 120, rate: 120, availability: 120, notes: 8000, summary: 3000 };
  Object.keys(text).forEach((k) => { if (k in body) add(k, str(body[k], text[k]).trim()); });
  if ("vetted" in body) add("vetted", body.vetted === true);
  if ("okToShare" in body) add("ok_to_share", body.okToShare === true);
  if ("status" in body && STATUSES.includes(body.status)) add("status", body.status);
  const stage = STORED[body.stage] || body.stage;
  if (["Sourced", "Vetted", "Hotlist", "Parked"].includes(stage)) {
    // Both: with a job under way, stage stays what the job says and this is what they go back to after.
    add("base_stage", stage); add("stage", stage);
    // Vetted and beyond means John has screened them (Not available keeps whatever it was).
    if (stage !== "Sourced" && stage !== "Parked" && !("vetted" in body)) add("vetted", true);
  }
  if ("nextCheckIn" in body) add("next_check_in", isoDate(body.nextCheckIn));
  if ("lastContacted" in body) add("last_contacted", isoDate(body.lastContacted));
  if ("informedOn" in body) add("informed_on", isoDate(body.informedOn));
  if ("informedHow" in body && (body.informedHow === "" || INFORMED_HOW.includes(body.informedHow))) add("informed_how", body.informedHow);
  if ("keepUntil" in body) add("keep_until", isoDate(body.keepUntil));
  if ("screening" in body) add("screening", JSON.stringify(cleanScreening(body.screening)));
  if ("skills" in body) add("skills", list(body.skills));
  if ("profile" in body) add("profile", JSON.stringify(cleanProfile(body.profile)));
  if (sets.length) {
    vals.push(String(id));
    await pool.query(`update talent set ${sets.join(", ")}, updated_at = now() where id = $${vals.length}`, vals);
  }
  return getTalent(pool, id);
}

// Deletes a person everywhere Radar holds them: profile, timeline, files, matches and screening sheets
// (by cascade), unsent and used outreach drafts about them, their entries in client pipelines, and their
// name in the change history. Someone who was placed is refused: contract and payment records may have to
// be kept by law, so that needs a person to decide. Returns { ok, leadIds } or { status, error }.
async function eraseTalent(pool, id) {
  id = String(id);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const t = (await c.query("select id, name, stage from talent where id = $1 for update", [id])).rows[0];
    if (!t) { await c.query("ROLLBACK"); return { status: 404, error: "That candidate no longer exists." }; }
    const rows = (await c.query("select id, lead_id, name, stage from candidates where id in (select candidate_id from talent_matches where talent_id = $1 and candidate_id <> '')", [id])).rows;
    if (t.stage === "Placed" || rows.some((r) => r.stage === "Placed")) {
      await c.query("ROLLBACK");
      return { status: 409, error: "This person has been placed, so contract and payment records may need to be kept by law. Check that first, then change their stage to delete them." };
    }
    const leadIds = [...new Set(rows.map((r) => r.lead_id).concat((await c.query("select lead_id from talent_matches where talent_id = $1", [id])).rows.map((r) => r.lead_id)))];
    await c.query("delete from agent_drafts where kind = 'talent' and meta->>'talentId' = $1", [id]);
    await c.query("delete from candidates where id = any($1)", [rows.map((r) => r.id)]);
    for (const name of new Set(rows.map((r) => r.name).concat(t.name))) {
      if (name && leadIds.length) await c.query("update audit_log set detail = replace(detail, $1, '(deleted candidate)') where lead_id = any($2) and action = 'candidate' and position($1 in detail) > 0", [name, leadIds]);
    }
    await c.query("delete from tag_edits where kind = 'talent' and item_id = $1", [id]);
    await c.query("delete from talent where id = $1", [id]);
    // Proof that it was done and by whom, without saying who the person was.
    await c.query("insert into audit_log (lead_id, actor, action, detail) values (null, radar_actor(), 'erased', 'Deleted a candidate and everything held about them')");
    await c.query("COMMIT");
    return { ok: true, leadIds };
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw err;
  } finally { c.release(); }
}

// how: "suggested" | "added" | "dismissed"; candidateId is the pipeline row made when added.
async function setMatch(pool, id, how, candidateId) {
  if (!MATCH_STATUSES.includes(how)) throw Object.assign(new Error("Unknown match status."), { status: 400 });
  const cur = (await pool.query("select talent_id, status from talent_matches where id = $1", [String(id)])).rows[0];
  if (!cur) return null;
  if (how === "added") return require("./hiring").assign(pool, cur.talent_id, { matchId: id });
  // A stale page must not quietly take someone off a job they're on.
  if (cur.status === "added") throw Object.assign(new Error("They're already on that job. Refresh the page."), { status: 409 });
  const r = await pool.query(
    "update talent_matches set status = $2, candidate_id = case when $3 <> '' then $3 else candidate_id end, updated_at = now() where id = $1 returning talent_id",
    [String(id), how, str(candidateId, 80)]);
  if (!r.rows.length) return null;
  // Dismissing a match also drops its unsent outreach draft.
  if (how === "dismissed") {
    await pool.query("update agent_drafts set dismissed_at = now() where kind = 'talent' and used_at is null and dismissed_at is null and meta->>'matchId' = $1", [String(id)]);
  }
  return getTalent(pool, r.rows[0].talent_id);
}

// Logs a touch with the candidate. Outbound touches and calls move "last contacted" on, and the
// next check-in is set from the form (or cleared when left empty on purpose).
async function addActivity(pool, id, body) {
  const t = await pool.query("select id from talent where id = $1", [String(id)]);
  if (!t.rows.length) return null;
  const type = ACTIVITY_TYPES.includes(body.type) ? body.type : "Note";
  const direction = body.direction === "Inbound" ? "Inbound" : "Outbound";
  const date = isoDate(body.date) || new Date().toISOString().slice(0, 10);
  const summary = str(body.summary, 8000).trim();
  if (!summary) throw Object.assign(new Error("Write what happened first."), { status: 400 });
  await pool.query("insert into talent_activities (talent_id, type, direction, summary, activity_date, lead_id, pinned) values ($1,$2,$3,$4,$5,$6,$7)",
    [String(id), type, direction, summary, date, str(body.leadId, 80), body.pinned === true]);
  if (type !== "Note" && type !== "Client feedback") {
    await pool.query("update talent set last_contacted = greatest(coalesce(last_contacted, $2::date), $2::date), updated_at = now() where id = $1", [String(id), date]);
  }
  const about = { leadId: str(body.leadId, 80), date };
  if (type === "Put forward") await require("./hiring").advance(pool, id, "Presented", about);
  else if (direction === "Outbound" && type !== "Note" && type !== "Client feedback") await require("./hiring").advance(pool, id, "Contacted", about);
  if ("nextCheckIn" in body) await pool.query("update talent set next_check_in = $2, updated_at = now() where id = $1", [String(id), isoDate(body.nextCheckIn)]);
  return getTalent(pool, id);
}

async function pinActivity(pool, actId, pinned) {
  const r = await pool.query("update talent_activities set pinned = $2 where id = $1 returning talent_id", [String(actId), pinned === true]);
  return r.rows.length ? getTalent(pool, r.rows[0].talent_id) : null;
}

// "https://www.linkedin.com/in/Jane-Doe-123/?x" -> "jane-doe-123"
function linkedinSlug(url) {
  const m = /linkedin\.com\/in\/([^/?#]+)/i.exec(String(url || ""));
  if (!m) return "";
  try { return decodeURIComponent(m[1]).toLowerCase(); } catch (e) { return m[1].toLowerCase(); }
}

async function findByLinkedin(pool, url) {
  const slug = linkedinSlug(url);
  if (!slug) return null;
  const r = await pool.query("select id, linkedin from talent where linkedin <> ''");
  const hit = r.rows.find((x) => linkedinSlug(x.linkedin) === slug);
  return hit ? hit.id : null;
}

// A new candidate added by hand (Talent tab) or from a LinkedIn profile (Chrome extension).
// Returns { talent } or { status, error, existingId }.
async function createTalent(pool, body) {
  const name = str(body.name, 200).trim().replace(/\s+/g, " ");
  if (!name) return { status: 400, error: "Add the candidate's name." };
  const linkedin = /^https?:\/\//.test(String(body.linkedin || "")) ? str(body.linkedin, 500).trim() : "";
  const existing = await findByLinkedin(pool, linkedin);
  if (existing) return { status: 409, error: "This person is already in Talent.", existingId: existing };
  const base = "tal-" + (name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "candidate");
  let id = base;
  for (let i = 2; (await pool.query("select 1 from talent where id = $1", [id])).rowCount; i++) id = base + "-" + i;
  await pool.query(
    `insert into talent (id, name, headline, linkedin, email, phone, location, practice, seniority, skills, certifications, notes, source, source_text, stage)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'Sourced')`,
    [id, name, str(body.headline, 200).trim(), linkedin, str(body.email, 200).trim(), str(body.phone, 60).trim(),
      str(body.location, 120).trim(), str(body.practice, 60).trim(), str(body.seniority, 60).trim(),
      list(body.skills, 40), list(body.certifications, 30), str(body.notes, 8000).trim(),
      str(body.source, 120).trim() || "Added in Radar", str(body.sourceText, 60000)]);
  return { talent: await getTalent(pool, id) };
}

async function deleteActivity(pool, actId) {
  const r = await pool.query("delete from talent_activities where id = $1 returning talent_id", [String(actId)]);
  return r.rows.length ? getTalent(pool, r.rows[0].talent_id) : null;
}

// Returns { talent } or { status, error }.
async function saveTalentFile(pool, { talentId, rawName, kind, body, uploadedBy }) {
  const name = files.cleanName(rawName);
  const ext = files.extOf(name);
  if (!name || !files.TYPES[ext]) return { status: 400, error: "That file type isn't supported. Use a PDF, an image, or a Word or text file." };
  if (!Buffer.isBuffer(body) || !body.length) return { status: 400, error: "The file was empty." };
  if (body.length > files.MAX_FILE_BYTES) return { status: 413, error: "That file is over the 10 MB limit." };
  const t = await pool.query("select 1 from talent where id = $1", [String(talentId)]);
  if (!t.rowCount) return { status: 404, error: "That candidate no longer exists." };
  // The very same file again (say, after an error): keep the one that's there.
  if ((await pool.query("select 1 from talent_files where talent_id = $1 and size = $2 and data = $3 limit 1", [String(talentId), body.length, body])).rowCount) return { already: true, talent: await getTalent(pool, talentId) };
  const used = await pool.query("select (select coalesce(sum(size),0) from files) + (select coalesce(sum(size),0) from talent_files) as total");
  if (Number(used.rows[0].total) + body.length > files.MAX_TOTAL_BYTES) return { status: 507, error: "File storage is full. Delete some older files first." };
  const k = FILE_KINDS.includes(kind) ? kind : (/linkedin|profile/i.test(name) ? "LinkedIn PDF" : /cv|resume|curr/i.test(name) ? "CV" : "Other");
  await pool.query("insert into talent_files (id, talent_id, name, kind, mime, size, data, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8)",
    ["tf" + crypto.randomBytes(9).toString("hex"), String(talentId), name, k, files.TYPES[ext][0], body.length, body, str(uploadedBy, 200)]);
  return { talent: await getTalent(pool, talentId) };
}

async function getTalentFile(pool, fileId) {
  const r = await pool.query("select name, data from talent_files where id = $1", [String(fileId)]);
  if (!r.rowCount) return null;
  const type = files.TYPES[files.extOf(r.rows[0].name)] || ["application/octet-stream", false];
  return { name: r.rows[0].name, data: r.rows[0].data, contentType: type[0], inline: type[1] };
}

async function deleteTalentFile(pool, fileId) {
  const r = await pool.query("delete from talent_files where id = $1 returning talent_id", [String(fileId)]);
  return r.rows.length ? getTalent(pool, r.rows[0].talent_id) : null;
}

module.exports = {
  listTalent, getTalent, updateTalent, setMatch, cleanProfile, addActivity, deleteActivity, pinActivity, createTalent, findByLinkedin, linkedinSlug,
  saveTalentFile, getTalentFile, deleteTalentFile, eraseTalent, INFORMED_HOW, STATUSES, STAGES, stageName, ACTIVITY_TYPES, FILE_KINDS,
};
