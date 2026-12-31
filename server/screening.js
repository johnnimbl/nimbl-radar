// Screening sheets: one per candidate per role. Brian or Kai prepares, takes notes during the call,
// then pastes the Google Meet transcript. Claude (working on the database, see docs/SCREENING.md)
// writes suggested answers into `suggestions`; nothing counts until a person applies it here.
// The table is in server/audit_schema.sql with the other Talent tables.
const crypto = require("crypto");
const hiring = require("./hiring");

const STATUSES = ["prep", "booked", "done", "reviewed"];
const DEPTHS = ["quick", "standard", "deep"];
const OUTCOME = {
  presence: ["Great", "OK", "Weak"],
  recommendation: ["Put forward", "Put forward after checks", "Second call", "Not a fit"],
  english: ["Basic", "Conversational", "Professional", "Fluent / C1+"],
  usHours: ["Yes, full overlap", "Partial overlap", "No"],
  notice: 120, salary: 120, travel: 200, gaps: 2000, samples: 1000, nextStep: 300, summary: 3000,
};

const str = (v, max) => String(v == null ? "" : v).slice(0, max);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
const dateStr = (d) => (d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : "");
const fail = (status, message) => Object.assign(new Error(message), { status });
const qid = () => "q" + crypto.randomBytes(5).toString("hex");

function cleanOutcome(o) {
  const out = {};
  Object.keys(OUTCOME).forEach((k) => {
    if (!(k in obj(o))) return;
    const rule = OUTCOME[k], v = str(o[k], Array.isArray(rule) ? 60 : rule).trim();
    if (!Array.isArray(rule) || v === "" || rule.includes(v)) out[k] = v;
  });
  return out;
}
function cleanBrief(b) {
  b = obj(b);
  return {
    summary: str(b.summary, 3000), check: str(b.check, 2000),
    terms: (Array.isArray(b.terms) ? b.terms : []).slice(0, 20).map((t) => ({ term: str(obj(t).term, 80), meaning: str(obj(t).meaning, 400) })).filter((t) => t.term),
  };
}
function cleanQuestions(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).slice(0, 40).map((q) => {
    q = obj(q);
    let id = /^[a-zA-Z0-9_-]{1,40}$/.test(q.id || "") ? q.id : qid();
    if (seen.has(id)) id = qid();
    seen.add(id);
    return { id, section: str(q.section, 60).trim() || "Role", q: str(q.q, 400).trim(), hint: str(q.hint, 400).trim(), must: q.must === true, quick: q.quick === true };
  }).filter((q) => q.q);
}
// Every sheet has a short version. Sheets written before that existed get one worked out: the opening, two
// must-ask questions about their work, and the practical must-asks.
function withQuick(list) {
  if (!list.length || list.some((q) => q.quick)) return list;
  const core = /^(warm-up|practicalities|close)$/i;
  const work = list.filter((q) => q.must && !core.test(q.section)).slice(0, 2);
  return list.map((q) => Object.assign({}, q, { quick: work.includes(q) || /^warm-up$/i.test(q.section) || (q.must && core.test(q.section)) }));
}
// Claude writes these straight into the database, so they are cleaned on the way out.
// { items: { "<question id>" | "outcome.<field>": { value, quote } } }
function cleanSuggestions(s, questions, transcript) {
  const items = {};
  const flat = (t) => String(t || "").toLowerCase().replace(/\s+/g, " ");
  const text = flat(transcript);
  Object.keys(obj(obj(s).items)).forEach((key) => {
    const it = obj(s.items[key]);
    let value = str(it.value, 3000).trim();
    if (key.startsWith("outcome.")) value = cleanOutcome({ [key.slice(8)]: value })[key.slice(8)];
    else if (!questions.some((q) => q.id === key)) return;
    if (!value) return;
    const quote = str(it.quote, 600).trim();
    items[key] = { value, quote, found: !!quote && text.includes(flat(quote)) };
  });
  return items;
}

// The quick intro is the same for every role: how they speak, how they come across, and a project or two.
const CORE_START = [
  { section: "Warm-up", q: "Are you happy for me to turn on the call transcript, so I don't miss anything?", hint: "Ask before you switch it on. If they say no, just take notes.", quick: true },
  { section: "Warm-up", q: "Tell me a bit about yourself and what you're working on now.", hint: "Listen to their English and how they come across.", must: true, quick: true },
  { section: "Projects", q: "Tell me about a recent project you're proud of. What was your part in it?", hint: "Good: easy to follow, and says what they did themselves.", must: true, quick: true },
  { section: "Projects", q: "And one that was closer to this role?", hint: "It doesn't need to be technical. You want a real example.", quick: true },
];
const CORE_END = [
  { section: "Practicalities", q: "Are you happy with a contract role on US hours?", must: true, quick: true },
  { section: "Practicalities", q: "What is your notice period and rate expectation?", hint: "Note it; don't quote a figure.", must: true, quick: true },
  { section: "Close", q: "Would you be happy for us to share your profile with the client?", hint: "Don't name the client. If yes, tick \"OK to share\" on their profile.", must: true, quick: true },
  { section: "Close", q: "What questions do you have for me?", hint: "Tell them when they'll hear back." },
];
function starter(jd) {
  const c = obj(jd && jd.content);
  const reqs = (Array.isArray(c.requirements) ? c.requirements : []).slice(0, 7);
  return {
    brief: cleanBrief({ summary: c.about || "", check: "" }),
    questions: cleanQuestions(CORE_START.concat(
      reqs.map((r, i) => ({ section: "Role", q: "Tell me about your experience with this: " + String(r).replace(/\.$/, "") + ".", hint: "Ask for a real example and what they did themselves.", must: i < 3 })),
      CORE_END)),
  };
}

const SELECT = `select s.*, t.name talent_name, t.headline talent_headline, t.location talent_location, t.linkedin talent_linkedin, t.summary talent_summary, t.rate talent_rate, l.company, l.company_profile, l.website company_site, l.client_info->>'linkedin' company_linkedin from screenings s
  join talent t on t.id = s.talent_id left join leads l on l.id = s.lead_id`;

// Who the client is, from the company's own page in Radar. What it says about their job ads is no use on a call.
const JOB_ADS = /careers? (board|page|site)|jobs? (board|page|posting)|roles page|\bopenings?\b|\breqs\b|open (\S+ ){0,3}(roles|positions)|currently lists|\bpost(ed|ing)\b|\bbench\b|\bATS\b|\bis also live\b/i;
function clientOf(r) {
  const web = (u, ok) => { try { const x = new URL(String(u || "").trim()); return /^https?:$/.test(x.protocol) && (!ok || ok.test(x.hostname)) ? x.href : ""; } catch (e) { return ""; } };
  const all = String(r.company_profile || "").trim().split(/(?<=[.!?])\s+(?=[A-Z0-9])/), kept = all.filter((x) => !JOB_ADS.test(x));
  const site = web(r.company_site);
  return { about: (kept.length ? kept : all.slice(0, 1)).join(" ").slice(0, 900), site, careers: /(^|\.)(rippling|greenhouse|lever|ashbyhq|workable|bamboohr|breezy|jobvite|recruitee|teamtailor)\./i.test(site ? new URL(site).hostname : ""), linkedin: web(r.company_linkedin, /(^|\.)linkedin\.com$/) };
}

function toJson(r, full) {
  const questions = withQuick(cleanQuestions(r.questions));
  const suggestions = cleanSuggestions(r.suggestions, questions, r.transcript);
  const out = {
    id: r.id, talentId: r.talent_id, talentName: r.talent_name, leadId: r.lead_id, company: r.company || "", jdId: r.jd_id,
    roleTitle: r.role_title, depth: DEPTHS.includes(r.depth) ? r.depth : "quick", interviewer: r.interviewer, callDate: dateStr(r.call_date), callTime: r.call_time, inCalendar: !!r.event_id, meetLink: r.meet_link || "", transcriptWanted: !!r.event_id && r.call_notes && !r.transcript && r.transcript_state === "", transcriptDeleted: r.transcript_state === "deleted" && !r.transcript, status: r.status,
    outcome: cleanOutcome(r.outcome), hasTranscript: !!r.transcript, suggestionCount: Object.keys(suggestions).length,
    waitingForClaude: !!r.transcript && !(r.suggestions && r.suggestions.items) && r.status !== "reviewed",
    // Claude's weekday run prepares each new sheet once and leaves the date here (docs/SCREENING.md).
    preparedAt: str(obj(r.brief).preparedAt, 10),
    asked: questions.filter((q) => obj(obj(r.answers)[q.id]).done).length, total: questions.length,
    reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : "", updatedAt: r.updated_at.toISOString(),
  };
  if (full) Object.assign(out, { brief: cleanBrief(r.brief), questions, answers: obj(r.answers), prepNotes: r.prep_notes, transcript: r.transcript, suggestions, client: clientOf(r),
    about: { headline: r.talent_headline || "", location: r.talent_location || "", linkedin: r.talent_linkedin || "", summary: r.talent_summary || "", rate: r.talent_rate || "" } });
  return out;
}

async function list(pool) {
  const rows = (await pool.query(SELECT + " order by (s.status = 'reviewed'), s.call_date nulls last, s.created_at desc")).rows;
  const roles = (await pool.query(`select j.id, j.lead_id, l.company, j.content->>'title' title from job_descriptions j
    join leads l on l.id = j.lead_id where coalesce(j.content->>'title','') <> '' order by l.company, title`)).rows;
  return { items: rows.map((r) => toJson(r, false)), roles: roles.map((x) => ({ jdId: x.id, leadId: x.lead_id, company: x.company, title: x.title })) };
}
async function row(pool, id) {
  const r = await pool.query(SELECT + " where s.id = $1", [String(id)]);
  if (!r.rowCount) throw fail(404, "That screening sheet no longer exists.");
  return r.rows[0];
}
// Their documents, CV first. `caller`: what someone with a private link may open too: what the candidate sent, never
// call notes or anything filed as "Other", which could be a contract.
const FOR_CALLER = ["CV", "Work sample", "LinkedIn PDF"];
async function get(pool, id) {
  const r = await row(pool, id), out = toJson(r, true);
  const f = (await pool.query("select id, name, kind, uploaded_at from talent_files where talent_id = $1 order by uploaded_at desc", [r.talent_id])).rows;
  const at = (k) => (FOR_CALLER.indexOf(k) + 1) || 9;
  out.files = f.map((x) => ({ id: x.id, name: x.name, kind: x.kind, date: x.uploaded_at.toISOString().slice(0, 10), caller: FOR_CALLER.includes(x.kind) })).sort((a, b) => at(a.kind) - at(b.kind));
  return out;
}

async function create(pool, body, email) {
  const t = await pool.query("select 1 from talent where id = $1", [String(body.talentId)]);
  if (!t.rowCount) throw fail(404, "That candidate no longer exists.");
  let jd = null;
  if (body.jdId) jd = (await pool.query("select id, lead_id, content from job_descriptions where id = $1", [String(body.jdId)])).rows[0];
  const title = str((jd && obj(jd.content).title) || body.roleTitle, 200).trim();
  if (!title) throw fail(400, "Choose a role, or type its name.");
  // The same role reuses the latest brief and questions, so edits carry over to the next candidate.
  const prev = (await pool.query(
    "select brief, questions from screenings where " + (jd ? "jd_id = $1" : "jd_id = '' and lower(role_title) = lower($1)") + " order by updated_at desc limit 1",
    [jd ? jd.id : title])).rows[0];
  const base = prev || starter(jd);
  const date = isoDate(body.callDate);
  const id = "scr" + crypto.randomBytes(9).toString("hex");
  await pool.query(
    `insert into screenings (id, talent_id, lead_id, jd_id, role_title, interviewer, call_date, call_time, status, brief, questions, created_by, depth)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [id, String(body.talentId), jd ? jd.lead_id : "", jd ? jd.id : "", title, str(body.interviewer, 80).trim(), date, str(body.callTime, 20),
      date ? "booked" : "prep", JSON.stringify(cleanBrief(base.brief)), JSON.stringify(withQuick(cleanQuestions(base.questions))), str(email, 200), DEPTHS.includes(body.depth) ? body.depth : "quick"]);
  if (date) await hiring.advance(pool, body.talentId, "Call Booked", { leadId: jd ? jd.lead_id : "", title, sheetId: id });
  return get(pool, id);
}

// Saves only what was sent. Answers and outcome merge key by key, so two people don't overwrite each other.
async function update(pool, id, body) {
  const cur = await row(pool, id);
  const sets = [], vals = [String(id)];
  const add = (sql, v) => { vals.push(v); sets.push(sql.replace("?", "$" + vals.length)); };
  if ("interviewer" in body) add("interviewer = ?", str(body.interviewer, 80).trim());
  if ("callDate" in body) add("call_date = ?", isoDate(body.callDate));
  if (DEPTHS.includes(body.depth)) add("depth = ?", body.depth);
  if ("callTime" in body) add("call_time = ?", str(body.callTime, 20));
  if ("prepNotes" in body) add("prep_notes = ?", str(body.prepNotes, 8000));
  if ("brief" in body) add("brief = brief || ?::jsonb", JSON.stringify(Object.fromEntries(Object.entries(obj(body.brief)).filter(([k]) => k === "summary" || k === "check").map(([k, v]) => [k, str(v, 3000)]))));
  if ("questions" in body) add("questions = ?::jsonb", JSON.stringify(cleanQuestions(body.questions)));
  if ("outcome" in body) add("outcome = outcome || ?::jsonb", JSON.stringify(cleanOutcome(body.outcome)));
  let status = STATUSES.includes(body.status) && body.status !== "reviewed" ? body.status : null;
  if ("transcript" in body) {
    const text = str(body.transcript, 200000);
    if (text !== cur.transcript) {
      add("transcript = ?", text);
      sets.push("suggestions = '{}'::jsonb"); // old suggestions belong to the old text
      if (!status && text.trim() && (cur.status === "prep" || cur.status === "booked")) status = "done";
    }
  }
  if (!status && isoDate(body.callDate) && cur.status === "prep") status = "booked";
  if (status) add("status = ?", status);
  const answers = Object.entries(obj(body.answers)).filter(([k]) => /^[a-zA-Z0-9_-]{1,40}$/.test(k)).slice(0, 40);
  let expr = "answers";
  answers.forEach(([k, a]) => {
    const patch = {};
    if ("done" in obj(a)) patch.done = a.done === true;
    if ("note" in obj(a)) patch.note = str(a.note, 4000);
    vals.push(k, JSON.stringify(patch));
    const key = "$" + (vals.length - 1) + "::text", val = "$" + vals.length + "::jsonb";
    expr = `jsonb_set(${expr}, array[${key}], coalesce(answers->${key}, '{}'::jsonb) || ${val})`;
  });
  if (answers.length) sets.push("answers = " + expr);
  if (sets.length) await pool.query(`update screenings set ${sets.join(", ")}, updated_at = now() where id = $1`, vals);
  const now = await get(pool, id);
  if (now.callDate && now.callDate !== (cur.call_date ? dateStr(cur.call_date) : "")) await hiring.advance(pool, now.talentId, "Call Booked", { leadId: now.leadId, title: now.roleTitle, sheetId: now.id });
  return now;
}

// Copies the chosen suggestions into the sheet and drops all the rest that were offered with them.
async function apply(pool, id, keys) {
  const s = await get(pool, id);
  const body = { answers: {}, outcome: {} };
  (Array.isArray(keys) ? keys : []).forEach((key) => {
    const it = s.suggestions[key];
    if (!it) return;
    if (key.startsWith("outcome.")) body.outcome[key.slice(8)] = it.value;
    else {
      const old = obj(s.answers[key]).note || "";
      body.answers[key] = { done: true, note: !old || old.includes(it.value) ? old || it.value : old + "\nFrom the transcript: " + it.value };
    }
  });
  await update(pool, id, body);
  await pool.query("update screenings set suggestions = '{\"items\":{}}'::jsonb where id = $1", [String(id)]);
  return get(pool, id);
}

// Signs the sheet off and puts the facts on the candidate's profile and timeline (once).
async function review(pool, id, email) {
  const s = await get(pool, id);
  if (!s.outcome.recommendation) throw fail(400, "Choose a recommendation first.");
  const first = await pool.query("update screenings set status = 'reviewed', reviewed_at = now(), reviewed_by = $2, updated_at = now() where id = $1 and status <> 'reviewed' returning id", [String(id), str(email, 200)]);
  if (!first.rowCount) return s;
  const date = s.callDate || new Date().toISOString().slice(0, 10);
  const facts = { callDate: date };
  ["english", "usHours", "notice"].forEach((k) => { if (s.outcome[k]) facts[k] = s.outcome[k]; });
  await pool.query("update talent set screening = screening || $2::jsonb, last_contacted = greatest(coalesce(last_contacted, $3::date), $3::date), updated_at = now() where id = $1", [s.talentId, JSON.stringify(facts), date]);
  // Fills an empty rate on their profile. One that's already there is John's to change.
  if (s.outcome.salary) await pool.query("update talent set rate = $2, updated_at = now() where id = $1 and coalesce(trim(rate), '') = ''", [s.talentId, s.outcome.salary]);
  const lines = ["Screening call: " + s.roleTitle, "Recommendation: " + s.outcome.recommendation];
  [["summary", "Summary"], ["presence", "How they came across"], ["english", "English"], ["usHours", "US hours"], ["notice", "Notice period"], ["salary", "Rate"], ["gaps", "Gaps"], ["samples", "Samples asked for"], ["nextStep", "Next step"]].forEach(([k, label]) => { if (s.outcome[k]) lines.push(label + ": " + s.outcome[k]); });
  await pool.query("insert into talent_activities (talent_id, type, direction, summary, activity_date, lead_id) values ($1,'Call','Outbound',$2,$3,$4)", [s.talentId, lines.join("\n"), date, s.leadId]);
  if (s.outcome.recommendation === "Put forward") await hiring.advance(pool, s.talentId, "Screen Approved", { leadId: s.leadId, title: s.roleTitle });
  const done = await get(pool, id);
  if (s.outcome.recommendation === "Not a fit") done.rejectId = await hiring.rejectable(pool, s.talentId, { leadId: s.leadId, title: s.roleTitle });
  return done;
}
async function reopen(pool, id) {
  await row(pool, id);
  await pool.query("update screenings set status = 'done', reviewed_at = null, reviewed_by = '', updated_at = now() where id = $1", [String(id)]);
  return get(pool, id);
}
// The candidate doesn't want it kept: gone from here, along with what was suggested from it, and never fetched again.
async function forgetTranscript(pool, id) {
  await row(pool, id);
  await pool.query("update screenings set transcript = '', suggestions = '{}'::jsonb, transcript_state = 'deleted', call_notes = false, updated_at = now() where id = $1", [String(id)]);
  return get(pool, id);
}
// A call that already happened leaves the candidate where they are.
async function remove(pool, id) {
  const r = (await pool.query("delete from screenings where id = $1 returning id, talent_id, lead_id, status", [String(id)])).rows[0];
  const movedBack = r && (r.status === "prep" || r.status === "booked") ? await hiring.undoBooking(pool, r) : null;
  return { ok: true, movedBack };
}

module.exports = { list, get, create, update, apply, review, reopen, remove, forgetTranscript };
