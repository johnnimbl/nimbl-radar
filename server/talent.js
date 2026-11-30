// Talent: people Nimbl could put forward, and the roles they match. Claude creates the records
// (John drops a CV or LinkedIn PDF into a chat); the app lists them, lets John edit the practical
// fields (vetted, OK to share, availability, rate, status) and act on each match.
const STATUSES = ["Available", "Interviewing", "Placed", "Not available"];
const MATCH_STATUSES = ["suggested", "added", "dismissed"];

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

function matchJson(m) {
  return {
    id: m.id, leadId: m.lead_id, company: m.company || "", leadStatus: m.lead_status || "", inCrm: !!m.in_crm,
    jobTitle: m.job_title, jobUrl: m.job_url, score: m.score, reasons: m.reasons, gaps: m.gaps,
    source: m.source, status: m.status, candidateId: m.candidate_id || "", createdAt: m.created_at.toISOString().slice(0, 10),
  };
}

function toJson(r, matches) {
  return {
    id: r.id, name: r.name, headline: r.headline, linkedin: r.linkedin, email: r.email, phone: r.phone,
    location: r.location, practice: r.practice, seniority: r.seniority,
    yearsExperience: r.years_experience == null ? null : Number(r.years_experience),
    skills: r.skills || [], certifications: r.certifications || [], english: r.english, rate: r.rate,
    availability: r.availability, vetted: !!r.vetted, okToShare: !!r.ok_to_share, status: r.status,
    summary: r.summary, profile: cleanProfile(r.profile), notes: r.notes, source: r.source, addedBy: r.added_by || "",
    createdAt: r.created_at.toISOString().slice(0, 10), updatedAt: r.updated_at.toISOString(),
    matches: (matches || []).map(matchJson),
  };
}

const MATCH_SQL = `select m.*, l.company, l.status lead_status, l.in_crm from talent_matches m join leads l on l.id = m.lead_id`;

async function listTalent(pool) {
  const t = await pool.query("select * from talent order by created_at desc, id");
  const m = await pool.query(MATCH_SQL + " order by m.score desc, m.created_at desc");
  const by = {};
  m.rows.forEach((r) => { (by[r.talent_id] = by[r.talent_id] || []).push(r); });
  return t.rows.map((r) => toJson(r, by[r.id]));
}

async function getTalent(pool, id) {
  const t = await pool.query("select * from talent where id = $1", [String(id)]);
  if (!t.rows.length) return null;
  const m = await pool.query(MATCH_SQL + " where m.talent_id = $1 order by m.score desc", [String(id)]);
  return toJson(t.rows[0], m.rows);
}

async function updateTalent(pool, id, body) {
  const sets = [], vals = [];
  const add = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  const text = { name: 200, headline: 200, linkedin: 500, email: 200, phone: 60, location: 120, practice: 60, seniority: 60, english: 120, rate: 120, availability: 120, notes: 8000 };
  Object.keys(text).forEach((k) => { if (k in body) add(k, str(body[k], text[k]).trim()); });
  if ("vetted" in body) add("vetted", body.vetted === true);
  if ("okToShare" in body) add("ok_to_share", body.okToShare === true);
  if ("status" in body && STATUSES.includes(body.status)) add("status", body.status);
  if ("skills" in body) add("skills", list(body.skills));
  if ("profile" in body) add("profile", JSON.stringify(cleanProfile(body.profile)));
  if (sets.length) {
    vals.push(String(id));
    await pool.query(`update talent set ${sets.join(", ")}, updated_at = now() where id = $${vals.length}`, vals);
  }
  return getTalent(pool, id);
}

// how: "suggested" | "added" | "dismissed"; candidateId is the pipeline row made when added.
async function setMatch(pool, id, how, candidateId) {
  if (!MATCH_STATUSES.includes(how)) throw Object.assign(new Error("Unknown match status."), { status: 400 });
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

module.exports = { listTalent, getTalent, updateTalent, setMatch, cleanProfile, STATUSES };
