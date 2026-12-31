// What the Chrome extension shows about a candidate: where they are in the process, what has been
// said, and the open roles in Radar that could suit them. Reads only, except saving messages the
// person chose to save and marking a role as a match or not a match.
const { countryOf, regionOf } = require("./places");
const T = require("./talent");
const { extOf } = require("./files");
const { ownText, parseLinkedinPdf } = require("./nimblcv");
const RO = require("../public/outreach");
const JS = require("../public/jobstages");

const str = (v, n) => String(v == null ? "" : v).slice(0, n);
// The database hands dates back as local midnight, so read the local day, whatever the server's time zone.
const p2 = (n) => String(n).padStart(2, "0");
const day = (d) => (d ? (d instanceof Date ? d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()) : String(d).slice(0, 10)) : "");
const fail = (status, m) => Object.assign(new Error(m), { status });
const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/Ł/g, "L").toLowerCase().replace(/\s+/g, " ").trim();
const tagging = require("./tags");
const { TAGS, shortHeadline } = require("../public/tags");
const flat = (s) => String(s || "").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- journey and messages

// Timeline entries that are notes about someone rather than something said with them.
const NOTES = "('Note','Client feedback')";
async function journey(pool, id) {
  const t = (await pool.query("select * from talent where id = $1", [String(id)])).rows[0];
  if (!t) return null;
  const [acts, total, noted, files, calls, cands, urgent] = await Promise.all([
    pool.query(`select id, type, direction, summary, activity_date, author from talent_activities where talent_id = $1 and type not in ${NOTES} order by activity_date desc, created_at desc limit 500`, [t.id]),
    pool.query(`select count(*)::int n from talent_activities where talent_id = $1 and type not in ${NOTES}`, [t.id]),
    pool.query(`select id, type, summary, activity_date, author, pinned from talent_activities where talent_id = $1 and type in ${NOTES} order by pinned desc, activity_date desc, created_at desc limit 100`, [t.id]),
    pool.query("select id, name, kind, uploaded_at, uploaded_by from talent_files where talent_id = $1 order by uploaded_at desc", [t.id]),
    pool.query(`select s.id, s.role_title, s.interviewer, s.call_date, s.call_time, s.status, s.outcome->>'recommendation' rec, l.company
                  from screenings s left join leads l on l.id = s.lead_id where s.talent_id = $1 order by s.call_date desc nulls first, s.created_at desc`, [t.id]),
    pool.query(`select m.id, m.stage, m.stage_at, m.job_title, l.id lead_id, l.company from talent_matches m join leads l on l.id = m.lead_id
                 where m.talent_id = $1 and m.status = 'added' order by m.stage in ('Screen Rejected','Not Placed'), m.stage_at desc`, [t.id]),
    pool.query("select id, summary, activity_date, author from talent_activities where talent_id = $1 and pinned order by activity_date desc, created_at desc limit 10", [t.id]),
  ]);
  const seen = tagging.read(t), tags = tagging.withEdits(seen.tags, (await tagging.edits(pool, "talent", t.id))[t.id]);
  const spoken = (await pool.query(tagging.CALLS + " where talent_id = $1 order by call_date desc nulls last, updated_at desc", [t.id])).rows;
  return {
    tags, allTags: TAGS, glance: tagging.glance(t, tags, seen.certs, acts.rows, spoken),
    id: t.id, name: t.name, headline: shortHeadline(t.headline), stage: T.stageName(t.stage), stages: T.STAGES.filter((s) => s !== "Not available"), jobStages: JS.PATH,
    okToShare: !!t.ok_to_share, addedOn: day(t.created_at), addedBy: t.added_by || "", lastContacted: day(t.last_contacted), nextCheckIn: day(t.next_check_in),
    applications: cands.rows.map((c) => ({ id: c.id, leadId: c.lead_id, company: c.company, role: RO.cleanTitle(c.job_title || "") || c.job_title, stage: c.stage, since: day(c.stage_at) })),
    calls: calls.rows.map((s) => ({ id: s.id, role: s.role_title, company: s.company || "", interviewer: s.interviewer || "", status: s.status, date: day(s.call_date), time: s.call_time || "", recommendation: s.status === "reviewed" ? s.rec || "" : "" })),
    messages: acts.rows.map((a) => ({ id: a.id, type: a.type, direction: a.direction, text: a.summary, date: day(a.activity_date), author: a.author || "" })),
    messageCount: total.rows[0].n,
    about: t.notes || "",
    urgent: urgent.rows.map((a) => ({ id: a.id, text: a.summary, date: day(a.activity_date), author: a.author || "" })),
    notes: noted.rows.map((a) => ({ id: a.id, type: a.type, text: a.summary, date: day(a.activity_date), author: a.author || "", pinned: !!a.pinned })),
    files: files.rows.map((f) => ({ id: f.id, name: f.name, kind: f.kind, ext: extOf(f.name), date: day(f.uploaded_at), author: f.uploaded_by || "" })),
    hasProfile: !!(t.profile && (t.profile.headline || t.profile.summary)), fileKinds: T.FILE_KINDS,
    needsCv: !files.rows.some((f) => /^(LinkedIn PDF|CV)$/.test(f.kind)),
    pdfReady: !!(t.profile && (t.profile.headline || t.profile.summary)) || files.rows.some((f) => /^(LinkedIn PDF|CV)$/.test(f.kind) && extOf(f.name) === "pdf"),
  };
}

const gone = () => fail(404, "That candidate isn't in Radar any more.");
// A dated note on their timeline in Radar.
async function addNote(pool, id, body) {
  const text = str(body && body.text, 8000).trim();
  if (!text) throw fail(400, "Write the note first.");
  if (!(await T.addActivity(pool, id, { type: "Note", summary: text }))) throw gone();
  return journey(pool, id);
}
// The one general note kept on their profile ("Your notes" in Radar). `was` is what the person was
// looking at: if a colleague changed it since, their version isn't overwritten.
async function setAbout(pool, id, body) {
  const r = await pool.query("update talent set notes = $2, updated_at = now() where id = $1 and notes = $3 returning id", [String(id), str(body && body.text, 8000).trim(), str(body && body.was, 8000)]);
  if (r.rowCount) return journey(pool, id);
  if (!(await pool.query("select 1 from talent where id = $1", [String(id)])).rowCount) throw gone();
  throw fail(409, "Someone else changed this note. Copy your text, press refresh, then add it again.");
}
async function addFile(pool, id, f) {
  const kind = await fileKind(f.kind, f.name, f.body);
  const out = await T.saveTalentFile(pool, { talentId: id, rawName: f.name, kind, body: f.body, uploadedBy: f.email });
  if (out.error) throw fail(out.status, out.error);
  await useWords(pool, id, kind, f.name, f.body);
  return Object.assign(await journey(pool, id), { savedAs: kind, already: !!out.already });
}
async function deleteFile(pool, id, fileId) {
  if (!(await pool.query("select 1 from talent_files where id = $1 and talent_id = $2", [String(fileId), String(id)])).rowCount) throw fail(404, "That file isn't in Radar any more. Press refresh.");
  await T.deleteTalentFile(pool, fileId);
  return journey(pool, id);
}
async function deleteNote(pool, id, noteId) {
  if (!(await pool.query("select 1 from talent_activities where id::text = $1 and talent_id = $2 and type in " + NOTES, [String(noteId), String(id)])).rowCount) throw fail(404, "That note isn't in Radar any more. Press refresh.");
  await T.deleteActivity(pool, noteId);
  return journey(pool, id);
}
// Works out what a document is, so nobody has to choose. "auto": it was given as a CV or LinkedIn PDF,
// so it's one of the two. "detect": it could be anything.
const CV_HEADS = [/^\W*(work |professional |career |employment )?(experience|history)\W*$|^\W*experiencia( laboral| profesional)?\W*$|^\W*do[sś]wiadczenie/im, /^\W*(education|academic background|educaci[oó]n|formaci[oó]n( acad[eé]mica)?|wykszta[lł]cenie)\W*$/im,
  /^\W*((core|key|technical|professional) )?(skills|competencies)\W*$|^\W*(habilidades|aptitudes|competencias)\W*$/im, /^\W*((professional|career|executive) )?(summary|profile|objective)\W*$|^\W*(perfil|resumen)( profesional)?\W*$/im, /^\W*(certifications?|certificates|certificaciones|languages|idiomas)\W*$/im];
async function fileKind(kind, name, body) {
  if (kind !== "auto" && kind !== "detect") return kind;
  name = String(name || "");
  const ext = extOf(name), words = name.replace(/\.[a-z0-9]+$/i, "").replace(/[^\p{L}]+/gu, " ");
  if (ext === "pdf" && Buffer.isBuffer(body) && (await parseLinkedinPdf(body))) return "LinkedIn PDF";
  if (kind === "auto") return "CV";
  if (!["pdf", "docx", "doc", "txt", "rtf"].includes(ext)) return "Other";
  const saysCv = /(^| )(cv|resume|résumé|curriculum|hoja de vida)( |$)/i.test(words), saysNotes = /(^| )(notes?|call|screening|transcript|interview|notas|llamada|entrevista)( |$)/i.test(words);
  const r = ext === "doc" ? null : await require("./textextract").extractText(name, body).catch(() => null);
  const text = (r && r.text) || "";
  const heads = CV_HEADS.filter((re) => re.test(text)).length;
  const turns = (text.match(/^\s*(\[?\d{1,2}:\d{2}(:\d{2})?\]?\s*)?\p{Lu}[\p{L} .'-]{1,30}:\s+\S/gmu) || []).length; // "John: How's it going?"
  if (heads >= 2 && !saysNotes) return "CV";
  if (saysNotes || turns >= 4 || /^\W*((call|screening|interview|meeting) (notes|transcript)|transcript|notes from)/im.test(text.slice(0, 400))) return "Call notes";
  return saysCv || heads >= 2 ? "CV" : "Other";
}
// Corrects the type of a saved document.
async function setFileKind(pool, fileId, kind) {
  if (!T.FILE_KINDS.includes(kind)) throw fail(400, "Choose one of the document types.");
  const f = (await pool.query("update talent_files set kind = $2 where id = $1 returning talent_id, name, data", [String(fileId), kind])).rows[0];
  if (!f) throw fail(404, "That file isn't in Radar any more.");
  await useWords(pool, f.talent_id, kind, f.name, f.data);
  return f.talent_id;
}
// A CV or LinkedIn PDF says far more than the LinkedIn page did: use its words for matching jobs.
async function useWords(pool, id, kind, name, body) {
  if (kind !== "LinkedIn PDF" && kind !== "CV") return;
  const r = await require("./textextract").extractText(String(name || ""), body).catch(() => null);
  if (r && r.text && r.text.length > 300) await pool.query("update talent set source_text = $2, updated_at = now() where id = $1", [String(id), r.text]);
}

// Someone open in LinkedIn's messages has no public profile address there, only a name. Used only
// when exactly one candidate has that name.
async function findByName(pool, name) {
  const n = fold(name);
  if (!n) return null;
  const hits = (await pool.query("select id, name from talent")).rows.filter((r) => fold(r.name) === n);
  return hits.length === 1 ? hits[0].id : null;
}

// Saves messages from the conversation on screen, oldest first. Ones Radar already has are skipped.
async function saveMessages(pool, id, body) {
  const today = new Date().toISOString().slice(0, 10);
  const list = (Array.isArray(body && body.messages) ? body.messages : []).slice(-60).map((m) => ({
    direction: m && m.direction === "Inbound" ? "Inbound" : "Outbound", text: str(m && m.text, 6000).trim(),
    date: /^\d{4}-\d{2}-\d{2}$/.test((m && m.date) || "") && !isNaN(Date.parse(m.date)) && m.date <= today ? m.date : today,
  })).filter((m) => m.text);
  if (!list.length) throw fail(400, "There are no messages to save.");
  const c = await pool.connect();
  let saved = 0, sent = "";
  try {
    await c.query("BEGIN");
    if (!(await c.query("select 1 from talent where id = $1 for update", [String(id)])).rowCount) throw fail(404, "That candidate isn't in Radar any more.");
    const have = {};
    const key = (d, s) => d + "|" + flat(s).toLowerCase();
    (await c.query("select direction, summary from talent_activities where talent_id = $1 and type = 'LinkedIn message'", [String(id)])).rows
      .forEach((r) => { const k = key(r.direction, r.summary); have[k] = (have[k] || 0) + 1; });
    let last = "";
    for (const m of list) {
      const k = key(m.direction, m.text);
      if (have[k]) { have[k]--; continue; } // the same words sent twice are two messages
      await c.query(`insert into talent_activities (talent_id, type, direction, summary, activity_date, lead_id, created_at)
        values ($1, 'LinkedIn message', $2, $3, $4, '', now() + $5 * interval '1 millisecond')`, [String(id), m.direction, m.text, m.date, saved]);
      saved++;
      if (m.date > last) last = m.date;
      if (m.direction === "Outbound" && m.date > sent) sent = m.date;
    }
    if (last) await c.query("update talent set last_contacted = greatest(coalesce(last_contacted, $2::date), $2::date), updated_at = now() where id = $1", [String(id), last]);
    await c.query("COMMIT");
  } catch (err) { await c.query("ROLLBACK").catch(() => {}); throw err; } finally { c.release(); }
  if (sent) await require("./hiring").advance(pool, id, "Contacted", { date: sent });
  return { saved, talent: await journey(pool, id) };
}

// ---------------------------------------------------------------- roles that could suit them

// [label, pattern, weight, practice]. Weight is how much it says about the job.
const SKILLS = [
  ["Marketing Cloud", /marketing cloud|\bsfmc\b|exacttarget|sales, service, marketing/, 2, "sf"], ["Marketing Cloud Next", /marketing cloud (next|growth|advanced)|\bmc ?next\b/, 2, "sf"],
  ["Account Engagement (Pardot)", /pardot|account engagement|\bmcae\b/, 1.5, "sf"], ["AMPscript", /ampscript/, 1, "sf"], ["SSJS", /\bssjs\b/, 1, "sf"],
  ["Journey Builder", /journey builder/, 1, "sf"], ["Data Cloud", /data cloud|data 360|salesforce cdp/, 1.5, "sf"], ["Agentforce", /agentforce/, 1, "sf"],
  ["Apex", /\bapex\b/, 1.5, "sf"], ["Lightning Web Components", /\blwcs?\b|lightning web component/, 1.5, "sf"], ["Flow", /\bflows?\b/, .7, "sf"], ["SOQL", /\bsoql\b/, .7, "sf"],
  ["Sales Cloud", /sales cloud/, 1, "sf"], ["Service Cloud", /service cloud/, 1, "sf"], ["Experience Cloud", /experience cloud|community cloud/, 1, "sf"],
  ["Commerce Cloud", /commerce cloud/, 1.5, "sf"], ["Field Service", /field service/, 1.5, "sf"], ["Financial Services Cloud", /financial services cloud|\bfsc\b/, 1.5, "sf"],
  ["Nonprofit", /non-?profit|\bnpsp\b/, 1, "sf"], ["CPQ / Revenue Cloud", /\bcpq\b|revenue cloud/, 1.5, "sf"], ["MuleSoft", /mulesoft/, 1.5, "sf"],
  ["Databricks", /databricks/, 2, "data"], ["Snowflake", /snowflake/, 1.5, "data"], ["Spark", /\b(py)?spark\b/, 1.5, "data"], ["dbt", /\bdbt\b/, 1, "data"], ["Airflow", /airflow/, 1, "data"],
  ["Data pipelines", /data pipelines?|\betl\b|\belt\b|data engineer/, 1, "data"], ["Kafka", /kafka/, 1, "data"],
  ["Python", /\bpython\b/, 1, "eng"], ["TypeScript", /typescript/, 1, "eng"], ["Node.js", /node\.?js/, 1, "eng"], ["React", /\breact\b/, .7, "eng"],
  ["LLMs and AI agents", /\bllms?\b|generative ai|\bgenai\b|ai agents?|langchain|\brag\b/, 1.5, "eng"], ["Kubernetes", /kubernetes/, .7, "eng"], ["Docker", /docker/, .5, "eng"],
  ["SQL", /\bsql\b/, .5, ""], ["JavaScript", /javascript/, .5, ""], ["Integrations", /integrations?\b|\bapis?\b/, .5, ""], ["CI/CD", /ci\/?-?cd|copado|gearset/, .5, ""],
  ["AWS", /\baws\b/, .5, ""], ["Azure", /\bazure\b/, .5, ""], ["Business analysis", /requirements gathering|user stories|business analy/, 1, ""],
];
const W = Object.fromEntries(SKILLS.map((s) => [s[0], s[2]]));
// When a job title names one of these, somebody without it isn't a suggestion.
const SPECIALISMS = ["Marketing Cloud", "Data Cloud", "Commerce Cloud", "Field Service", "CPQ / Revenue Cloud", "MuleSoft", "Databricks", "Snowflake", "Account Engagement (Pardot)"];
const MARKETING = ["Marketing Cloud", "Marketing Cloud Next", "Account Engagement (Pardot)"];
const JOBS = [["architect", /architect/], ["developer", /developer|engineer|programmer/], ["analyst", /business (systems )?analyst|systems analyst|\bba\b/], ["admin", /administrator|\badmin\b/],
  ["project manager", /project manager|delivery manager|product owner|scrum/], ["consultant", /consultant|specialist|expert/], ["lead", /\blead\b|principal|\bhead\b/]];
const NEAR = { architect: ["consultant", "developer", "lead"], developer: ["architect", "consultant", "lead"], consultant: ["architect", "developer", "analyst", "admin", "lead"],
  analyst: ["consultant", "project manager", "admin"], admin: ["consultant", "analyst"], "project manager": ["analyst", "lead"], lead: ["architect", "consultant", "developer", "project manager"] };
const LATAM = /argentina|bolivia|brazil|brasil|chile|colombia|costa rica|dominican|ecuador|el salvador|guatemala|honduras|m[eé]xico|nicaragua|panama|paraguay|peru|uruguay|venezuela/i;

const skillsIn = (text) => { const t = String(text || "").toLowerCase(); return SKILLS.filter((s) => s[1].test(t)).map((s) => s[0]); };
const jobsIn = (text) => { const t = String(text || "").toLowerCase(); return JOBS.filter((j) => j[1].test(t)).map((j) => j[0]); };

// Everything we can tell about a person: `strong` comes from their headline and listed skills,
// `all` also counts words anywhere on their profile.
function readPerson(p) {
  const head = String(p.headline || "");
  const strongText = [head].concat(p.skills || [], p.certifications || []).join(" , ");
  const strong = new Set(skillsIn(strongText)), all = new Set(skillsIn(strongText + " " + (p.text || "")));
  const votes = { sf: 0, data: 0, eng: 0 };
  SKILLS.forEach((s) => { if (s[3] && all.has(s[0])) votes[s[3]] += strong.has(s[0]) ? 3 : 1; });
  if (/salesforce|sfdc/i.test(strongText)) votes.sf += 5;
  if (/databricks|data engineer/i.test(strongText)) votes.data += 5;
  if (/software|full.?stack|back.?end|forward deployed|\bai engineer/i.test(head)) votes.eng += 4;
  const practice = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
  const jobs = jobsIn(head);
  return { strong, all, practice: votes[practice] >= 3 ? practice : "", jobs, location: String(p.location || ""),
    marketer: MARKETING.some((m) => skillsIn(head).includes(m)) || (strong.has("Marketing Cloud") && !strong.has("Apex")) };
}

function rolePractice(r) {
  const t = (r.roleType + " " + r.title).toLowerCase();
  return /salesforce/.test(t) ? "sf" : /databricks|data engineer/.test(t) ? "data" : /forward deployed|engineer/.test(t) ? "eng" : "";
}

// 0-100 with the reasons in plain words, or null when it isn't worth suggesting.
function scoreRole(person, r, today) {
  const rp = rolePractice(r);
  if (!person.practice || !rp) return null;
  const text = r.title + " " + r.text, low = text.toLowerCase();
  const title = skillsIn(r.title), wants = skillsIn(text);
  const good = [], check = [];
  let score = 15;
  if (rp !== person.practice) {
    if (!(rp === "eng" && person.practice === "data") && !(rp === "data" && person.practice === "eng")) return null;
    score = 0;
  }
  const special = SPECIALISMS.filter((s) => title.includes(s));
  if (special.length) {
    if (special.some((s) => person.strong.has(s))) score += 35;
    else if (special.some((s) => person.all.has(s))) { score += 18; check.push(special[0] + " is mentioned on their profile, but isn't a headline skill"); }
    else return null;
  } else if (person.marketer && !wants.some((s) => MARKETING.includes(s))) { score += 4; check.push("Not a marketing role, and marketing is their main area"); }
  else score += 22;
  // The kind of job: what their headline says they do against what the title asks for.
  const rj = jobsIn(r.title), same = rj.filter((j) => person.jobs.includes(j));
  if (same.length) { score += 22; const w = same[0] === "developer" && /engineer/i.test(r.title) ? "engineer" : same[0]; good.push(w.charAt(0).toUpperCase() + w.slice(1)); }
  else if (rj.some((j) => (NEAR[j] || []).some((n) => person.jobs.includes(n)))) score += 12;
  else if (rj.length && person.jobs.length) { score -= 8; check.push("The job is " + rj[0] + ", their headline says " + person.jobs[0]); }
  else score += 6;
  const has = wants.filter((s) => person.all.has(s)), missing = wants.filter((s) => !person.all.has(s) && W[s] >= 1);
  const sum = (a) => a.reduce((n, s) => n + W[s], 0);
  if (wants.length >= 3) score += Math.round(28 * sum(has) / sum(wants));
  else { score += Math.round(12 * (wants.length ? sum(has) / sum(wants) : 0)); check.push("Radar only has a short description of this job"); }
  has.sort((a, b) => W[b] - W[a]).slice(0, 4).forEach((s) => good.push(s));
  if (missing.length) check.push("Not on their profile: " + missing.sort((a, b) => W[b] - W[a]).slice(0, 3).join(", "));
  // Where the job can be done.
  const latam = LATAM.test(person.location) || regionOf(countryOf(person.location)) === "Latin America";
  const place = /\b(pune|bangalore|bengaluru|india|offshore)\b/.test(low) ? "India" : /\blondon\b/.test(low) ? "London" : /\bisrael\b/.test(low) ? "Israel" : "";
  if (place) { score -= 35; check.unshift("Based in " + place); }
  else if (/brazil[- ]only/.test(low) && !/bra[sz]il/i.test(person.location)) { score -= 35; check.unshift("Only open to people in Brazil"); }
  else if (/\bhybrid\b|\bon-?site\b/.test(low) && !/remote/.test(low)) { score -= 25; check.unshift("Not remote"); }
  else if (/citizenship|work authori[sz]ation|us-based candidates only|\bus only\b|sponsorship|clearance|listed states/.test(low)) { score -= 8; check.unshift("Asks for people in the US: check they'd take a contractor abroad"); }
  if (/nearshore|latam|latin america/.test(low)) { if (latam) { score += 8; good.push("Open to Latin America"); } else if (!/brazil[- ]only/.test(low)) check.unshift("Aimed at Latin America"); }
  if (r.status === "Won") { score += 4; good.push("Already a client"); }
  if (r.posted) {
    const age = RO.daysBetween(r.posted, today);
    if (age > 120) { score -= age > 300 ? 15 : 6; check.push("Posted " + RO.monthName(r.posted) + " " + r.posted.slice(0, 4) + ": check it's still open"); }
  }
  return { score: Math.max(0, Math.min(98, score)), good, check };
}

const MIN_SCORE = 50;
async function openRoles(pool) {
  const jds = (await pool.query("select lead_id, coalesce(role_alert_id, '') alert, content from job_descriptions where content is not null")).rows;
  const jdText = {};
  jds.forEach((j) => { const c = j.content || {}; jdText[j.lead_id + "|" + j.alert] = [c.about].concat(c.requirements || [], c.niceToHave || []).join(" "); });
  const rows = (await pool.query(`
    select l.id lead_id, l.company, l.status, '' alert, l.job_title title, l.job_url url, l.role_type, l.date_posted, l.required_skills || ' ' || l.employment_type as text
      from leads l where l.job_title <> '' and l.job_closed_at is null and l.status not in ('Lost','Not a Fit')
    union all
    select l.id, l.company, l.status, a.id, a.job_title, a.job_url, coalesce(nullif(a.role_type, ''), l.role_type), a.date_posted, coalesce(a.note, '')
      from role_alerts a join leads l on l.id = a.lead_id
     where a.job_title <> '' and a.closed_at is null and a.promoted_at is null and l.status not in ('Lost','Not a Fit')`)).rows;
  return rows.map((r) => ({ roleId: r.alert, leadId: r.lead_id, company: r.company, status: r.status, title: r.title, url: r.url || "", roleType: r.role_type || "", posted: day(r.date_posted), text: (r.text || "") + " " + (jdText[r.lead_id + "|" + r.alert] || "") }));
}

function rank(person, roles, stored, today) {
  const out = [], seen = new Set();
  roles.forEach((r) => {
    const key = r.leadId + "|" + RO.roleKey(r.title);
    const m = stored.find((x) => x.lead_id === r.leadId && ((r.url && x.job_url === r.url) || RO.roleKey(x.job_title) === RO.roleKey(r.title)));
    if (m && m.status !== "suggested") return;
    const s = scoreRole(person, r, today);
    if (!m && (!s || s.score < MIN_SCORE)) return;
    out.push({ key, matchId: m ? m.id : "", leadId: r.leadId, company: r.company, title: RO.cleanTitle(r.title.replace(/\s*\(also .*$/i, "")) || r.title, jobTitle: r.title, url: r.url, posted: r.posted,
      score: m ? m.score : s.score, saved: !!m, why: m && m.reasons ? m.reasons : "", gap: m && m.gaps ? m.gaps : "", good: s ? s.good : [], check: s ? s.check : [] });
  });
  out.sort((a, b) => b.score - a.score || String(b.posted).localeCompare(String(a.posted)));
  const perCompany = {};
  return out.filter((x) => {
    if (seen.has(x.key)) return false;
    seen.add(x.key);
    perCompany[x.leadId] = (perCompany[x.leadId] || 0) + 1;
    return perCompany[x.leadId] <= 2; // one company with ten openings shouldn't fill the list
  }).slice(0, 10);
}

const personOf = (t) => { const p = t.profile || {}; return readPerson({ headline: t.headline, location: t.location, skills: (t.skills || []).concat(p.skills || []), certifications: t.certifications || [], text: [ownText(t.source_text), t.summary].filter(Boolean).join(" ") }); };
// body: { talentId } for someone in Talent, plus what their open profile says. The profile text is
// only used for this answer: nothing is stored.
async function suggestRoles(pool, body) {
  body = body || {};
  let t = null, stored = [];
  if (body.talentId) {
    t = (await pool.query("select * from talent where id = $1", [String(body.talentId)])).rows[0];
    if (!t) throw fail(404, "That candidate isn't in Radar any more.");
    stored = (await pool.query("select id, lead_id, job_title, job_url, score, reasons, gaps, status from talent_matches where talent_id = $1", [t.id])).rows;
  }
  if (t && t.stage === "Placed") return { items: [], known: true, checked: 0, placed: true }; // working: nothing to suggest
  const prof = (t && t.profile) || {};
  const person = readPerson({
    headline: [t && t.headline, body.headline].filter(Boolean).join(" , "), location: (t && t.location) || str(body.location, 120),
    skills: ((t && t.skills) || []).concat(prof.skills || []), certifications: (t && t.certifications) || [],
    text: [ownText(str(body.profileText, 60000)), t && ownText(t.source_text), t && t.summary].filter(Boolean).join(" "),
  });
  const roles = await openRoles(pool);
  return { items: rank(person, roles, stored, new Date().toISOString().slice(0, 10)), known: !!person.practice, checked: roles.length };
}

// The other way round: people in Talent who could suit each open job at a company (same rules).
async function suggestPeople(pool, leadId) {
  const roles = (await openRoles(pool)).filter((r) => r.leadId === String(leadId));
  if (!roles.length) return { jobs: [] };
  const people = (await pool.query("select id, name, headline, location, stage, skills, certifications, source_text, summary, profile, updated_at from talent where stage not in ('Placed','Not available')")).rows;
  const had = (await pool.query("select id, talent_id, lead_id, job_title, job_url, score, reasons, gaps, status from talent_matches where lead_id = $1", [String(leadId)])).rows;
  const today = new Date().toISOString().slice(0, 10), read = people.map((t) => [t, personOf(t)]);
  return { jobs: roles.map((r) => {
    const items = [];
    read.forEach(([t, person]) => {
      const m = had.find((x) => x.talent_id === t.id && ((r.url && x.job_url === r.url) || RO.roleKey(x.job_title) === RO.roleKey(r.title)));
      if (m && m.status !== "suggested") return;
      const s = scoreRole(person, r, today);
      if (!m && (!s || s.score < MIN_SCORE)) return;
      items.push({ talentId: t.id, name: t.name, headline: shortHeadline(t.headline), matchId: m ? m.id : "", score: m ? m.score : s.score, saved: !!m, why: m && m.reasons ? m.reasons : "", gap: m && m.gaps ? m.gaps : "", good: s ? s.good.filter((x) => x !== "Already a client") : [], check: s ? s.check.filter((x) => !/^(Radar only has a short|Posted )/.test(x)) : [] });
    });
    items.sort((a, b) => b.saved - a.saved || b.score - a.score || String(a.name).localeCompare(String(b.name)));
    return { roleId: r.roleId, title: r.title, url: r.url, total: items.length, items: items.slice(0, 10) };
  }) };
}

// Keep a suggested role as a match in Radar, or mark it as not a match so it isn't suggested again.
async function markRole(pool, id, b) {
  b = b || {};
  const how = b.how === "dismissed" ? "dismissed" : "suggested";
  const url = str(b.url, 1000).trim();
  if (!(await pool.query("select 1 from talent where id = $1", [String(id)])).rowCount) throw fail(404, "That candidate isn't in Radar any more.");
  if (b.matchId) { if (!(await T.setMatch(pool, b.matchId, how))) throw fail(404, "That match isn't in Radar any more."); return { ok: true }; }
  if (!(await pool.query("select 1 from leads where id = $1", [String(b.leadId || "")])).rowCount) throw fail(404, "That company isn't in Radar any more.");
  const dup = (await pool.query("select id, job_title from talent_matches where talent_id = $1 and lead_id = $2 and job_url = $3", [String(id), String(b.leadId), url])).rows[0];
  if (dup && !url && RO.roleKey(dup.job_title) !== RO.roleKey(b.jobTitle)) throw fail(409, "This job has no link, so Radar can't tell it apart from another one there. Save it from Radar instead.");
  await pool.query(`insert into talent_matches (talent_id, lead_id, job_title, job_url, score, reasons, gaps, source, status) values ($1,$2,$3,$4,$5,$6,$7,'extension',$8)
    on conflict (talent_id, lead_id, job_url) do update set status = excluded.status, updated_at = now() where talent_matches.status <> 'added'`,
    [String(id), String(b.leadId), str(b.jobTitle, 300), url, Math.max(0, Math.min(100, parseInt(b.score, 10) || 0)), str(b.reasons, 600), str(b.gaps, 600), how]);
  return { ok: true };
}

// ---------------------------------------------------------------- Home and search

async function home(pool) {
  const q = (sql) => pool.query(sql).then((r) => r.rows);
  const [stages, recent, calls, talk, checks, untouched, clients, replies] = await Promise.all([
    q("select stage, count(*)::int n from talent group by 1"),
    q("select id, name, headline, location, linkedin from talent order by created_at desc, id limit 5"),
    q(`select s.id, t.name, t.linkedin, s.role_title, s.interviewer, s.call_date, s.call_time, s.status from screenings s join talent t on t.id = s.talent_id
        where s.status <> 'reviewed' order by s.call_date nulls last, s.created_at`),
    // the last thing said with each candidate still in play
    q(`select * from (select distinct on (a.talent_id) a.talent_id id, t.name, t.linkedin, t.stage, t.next_check_in, a.direction, a.activity_date, (current_date - a.activity_date) as days
         from talent_activities a join talent t on t.id = a.talent_id
        where a.type in ('LinkedIn message','Email','WhatsApp','Call') and t.stage not in ('Parked','Placed')
        order by a.talent_id, a.activity_date desc, a.created_at desc) x order by activity_date`),
    // same rule as the Talent page: a check-in date that has come, or too long since the last contact
    q(`select * from (select t.id, t.name, t.linkedin, t.stage, t.next_check_in, t.last_contacted, case when t.next_check_in is not null then current_date - t.next_check_in
              when t.last_contacted is null then 0 else (current_date - t.last_contacted) - d.n end as days
         from talent t join (values ('Vetted',30),('Hotlist',14),('In process',7),('Placed',30)) d(stage, n) on d.stage = t.stage) x
        where days >= 0 order by days desc`),
    q("select count(*)::int n from talent where stage = 'Sourced' and last_contacted is null"),
    q(`select count(*) filter (where is_new and not in_crm)::int "newLeads", count(*) filter (where status in ('Contacted','Replied','Meeting Booked','Proposal Sent'))::int outreach,
              count(*) filter (where status <> 'Won' and exists (select 1 from contacts c where c.lead_id = l.id and c.stage in ('Replied','Meeting booked')))::int talking,
              count(*) filter (where status = 'Won')::int won from leads l where status not in ('Lost','Not a Fit')`),
    q(`select r.id, r.lead_id, l.company, c.name, r.received_at from reply_suggestions r join leads l on l.id = r.lead_id
        join contacts c on c.id = r.contact_id where r.status = 'pending' order by r.received_at desc nulls last`),
  ]);
  const n = (...s) => stages.filter((x) => s.includes(x.stage)).reduce((a, x) => a + x.n, 0);
  const who = (r) => ({ id: r.id, name: r.name, linkedin: r.linkedin || "", stage: r.stage ? T.stageName(r.stage) : "" });
  const checked = new Set(checks.map((c) => c.id));
  return {
    talent: {
      sourced: n("Sourced"), vetted: n("Vetted", "Hotlist"), withClient: n("In process"), placed: n("Placed"), untouched: untouched[0].n,
      recent: recent.map((r) => Object.assign(who(r), { sub: r.location || shortHeadline(r.headline) })),
      toAnswer: talk.filter((x) => x.direction === "Inbound").map((x) => Object.assign(who(x), { date: day(x.activity_date), days: +x.days })),
      noAnswer: talk.filter((x) => x.direction !== "Inbound" && x.stage === "Sourced" && +x.days >= 5 && !checked.has(x.id) && !x.next_check_in).map((x) => Object.assign(who(x), { date: day(x.activity_date), days: +x.days })),
      checkIns: checks.map((x) => Object.assign(who(x), { days: +x.days, never: !x.last_contacted && !x.next_check_in })),
      calls: calls.map((s) => ({ id: s.id, name: s.name, role: s.role_title, interviewer: s.interviewer || "", date: day(s.call_date), time: s.call_time || "", status: s.status })),
    },
    clients: Object.assign({}, clients[0], { replies: replies.map((r) => ({ id: r.id, leadId: r.lead_id, company: r.company, name: r.name, date: day(r.received_at) })) }),
  };
}

// Names first, whoever they belong to. Then candidates, asked the same way as on Radar's own Talent search ("dev in
// Colombia", "certified in Data Cloud"). Then clients whose job title fits.
async function search(pool, text, me) {
  const words = fold(text).split(" ").filter(Boolean);
  if (words.join("").length < 2) return { items: [] };
  const [t, c, l] = await Promise.all([
    pool.query("select * from talent"),
    pool.query("select c.id, c.name, c.title, c.linkedin, c.lead_id, l.company from contacts c join leads l on l.id = c.lead_id where c.name <> ''"),
    pool.query("select id, company, status from leads"),
  ]);
  const ed = await tagging.edits(pool, "talent");
  const hits = [];
  const test = (name, more, h) => {
    const n = fold(name), all = n + " " + fold(more);
    if (words.every((w) => all.includes(w))) hits.push(Object.assign(h, { name, rank: n.startsWith(words[0]) ? 0 : words.every((w) => n.includes(w)) ? 1 : 2 }));
  };
  t.rows.forEach((r) => test(r.name, [r.headline, r.location].concat(r.skills || [], tagging.withEdits(tagging.read(r).tags, ed[r.id])).join(" "), { kind: "Talent", id: r.id, sub: shortHeadline(r.headline) || r.location, linkedin: r.linkedin }));
  c.rows.forEach((r) => test(r.name, r.title + " " + r.company, { kind: "Client", id: r.id, leadId: r.lead_id, sub: [r.title, r.company].filter(Boolean).join(" · "), linkedin: r.linkedin }));
  l.rows.forEach((r) => test(r.company, "", { kind: "Company", leadId: r.id, sub: r.status, linkedin: "" }));
  hits.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  const asked = await require("./talentsearch").find(pool, { q: String(text || "").slice(0, 300) }, me);
  const question = asked.filters.some((f) => f.type !== "word"), named = hits.filter((h) => h.rank < 2), seen = new Set(named.filter((h) => h.kind === "Talent").map((h) => h.id));
  const found = asked.items.filter((p) => !seen.has(p.id)).map((p) => ({ kind: "Talent", id: p.id, name: p.name, linkedin: p.linkedin, sub: [shortHeadline(p.headline), p.location].filter(Boolean).join(" · "), why: (p.why || [])[0] || "" }));
  found.forEach((p) => seen.add(p.id));
  // Half-typed words ("archit") still find people, but not once it's a question Radar understands.
  const rest = hits.filter((h) => h.rank === 2 && (h.kind !== "Talent" || (!question && !seen.has(h.id)))), all = named.concat(found, rest);
  return { total: all.length, understood: question ? asked.filters.map((f) => f.label) : [], unsure: question ? asked.unsure.map((p) => p.name) : [], items: all.slice(0, 30).map((h) => ({ kind: h.kind, id: h.id || "", leadId: h.leadId || "", name: h.name, sub: h.sub || "", linkedin: h.linkedin || "", why: h.why || "" })) };
}

module.exports = { setFileKind, fileKind, useWords, journey, addNote, setAbout, addFile, deleteFile, deleteNote, findByName, saveMessages, suggestRoles, suggestPeople, markRole, home, search, readPerson, scoreRole, rank };
