// A private link to ONE call sheet, for whoever is making the call but shouldn't see the rest of Radar.
// The link is /c#<ten-letter code> (the first ones were /call#<sheet id>.<key>, and still open). The part after # never reaches the server's address logs: the page
// sends it in a header. The key is worked out from SESSION_SECRET and a random value kept per link, so the
// database alone can't be used to open one. A new link, or turning it off, stops the old one straight away.
// It shows the client and the Nimbl job description for this call, plus what the candidate sent us (CV, work, LinkedIn PDF).
// Never their rate, other files, the transcript, or anyone else's sheet.
const crypto = require("crypto");
const screening = require("./screening");

const DAYS_AFTER_CALL = 7, DAYS_NO_DATE = 14, DAY = 86400000;
const fail = (status, message) => Object.assign(new Error(message), { status });
const GONE = "This link doesn't work any more. Ask whoever sent it for a new one.";
const day = (d) => d.toISOString().slice(0, 10);

function keyFor(id, nonce, use) {
  if (!process.env.SESSION_SECRET && process.env.NODE_ENV === "production") throw fail(500, "Links are off until SESSION_SECRET is set on the server.");
  return crypto.createHmac("sha256", "radar-call-link:" + (process.env.SESSION_SECRET || "dev")).update(id + ":" + nonce + (use ? ":" + use : "")).digest("base64url");
}
// The short code: ten letters and numbers, none that look alike (0/O, 1/l/I). Only a keyed fingerprint of it is stored.
const ABC = "23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
const codeFor = (id, nonce) => Array.from(Buffer.from(keyFor(id, nonce, "code"), "base64url").subarray(0, 10), (b) => ABC[b % ABC.length]).join("");
const markOf = (code) => keyFor("code", code, "mark");
const shape = (r) => (r ? { path: "/c#" + codeFor(r.screening_id, r.nonce), until: day(r.expires_at), openedAt: r.opened_at ? r.opened_at.toISOString() : "", finishedAt: r.finished_at ? r.finished_at.toISOString() : "" } : { path: "" });

// For the team: the link as it stands, a new one, or none.
async function current(pool, id) {
  const r = (await pool.query("select * from screening_links where screening_id = $1 and expires_at > now()", [String(id)])).rows[0];
  // A link from before short codes gets one too. The long one already sent keeps working.
  if (r && !r.code_mark) await pool.query("update screening_links set code_mark = $2 where screening_id = $1", [r.screening_id, markOf(codeFor(r.screening_id, r.nonce))]);
  return shape(r);
}
async function create(pool, id, email) {
  const s = await screening.get(pool, id);
  if (s.status === "reviewed") throw fail(400, "This call sheet has been signed off. Reopen it first.");
  const call = s.callDate ? Date.parse(s.callDate + "T23:59:59Z") + DAYS_AFTER_CALL * DAY : 0;
  const until = new Date(Math.max(call, Date.now() + (s.callDate ? 2 : DAYS_NO_DATE) * DAY));
  const nonce = crypto.randomBytes(24).toString("hex");
  const r = await pool.query(`insert into screening_links (screening_id, nonce, expires_at, created_by, code_mark) values ($1,$2,$3,$4,$5)
    on conflict (screening_id) do update set nonce = excluded.nonce, code_mark = excluded.code_mark, expires_at = excluded.expires_at, created_by = excluded.created_by, created_at = now(), opened_at = null, finished_at = null returning *`,
    [s.id, nonce, until, String(email || "").slice(0, 200), markOf(codeFor(s.id, nonce))]);
  return shape(r.rows[0]);
}
async function off(pool, id) {
  await pool.query("delete from screening_links where screening_id = $1", [String(id)]);
  return { path: "" };
}

// For the person with the link. Every wrong key gets the same answer, whatever was wrong with it.
async function open(pool, given, use) {
  given = String(given || "");
  let r = null;
  if (!use && /^[2-9a-zA-Z]{10}$/.test(given)) r = (await pool.query("select * from screening_links where code_mark = $1 and expires_at > now()", [markOf(given)])).rows[0];
  const m = r ? null : /^([a-zA-Z0-9_-]{4,80})\.([A-Za-z0-9_-]{43})$/.exec(given);
  if (m) r = (await pool.query("select * from screening_links where screening_id = $1 and expires_at > now()", [m[1]])).rows[0];
  if (!r || (m && !crypto.timingSafeEqual(Buffer.from(keyFor(r.screening_id, r.nonce, use)), Buffer.from(m[2])))) throw fail(404, GONE);
  const s = await screening.get(pool, r.screening_id).catch(() => { throw fail(404, GONE); });
  if (s.status === "reviewed") throw fail(410, "This call has been signed off, so the sheet is closed. Thank you!");
  return { s, link: r };
}
function guestView(s, link) {
  return {
    name: s.talentName, headline: s.about.headline, location: s.about.location, linkedin: /^https:\/\/([a-z]+\.)?linkedin\.com\//.test(s.about.linkedin) ? s.about.linkedin : "",
    // The job description opens in its own tab, so its address carries a key that opens nothing else.
    company: s.company, client: s.client, jd: s.jdId ? "/api/call/jd/" + s.id + "." + keyFor(s.id, link.nonce, "jd") : "",
    files: s.files.filter((f) => f.caller).map((f) => ({ name: f.name, kind: f.kind, date: f.date, url: "/api/call/file/" + encodeURIComponent(f.id) + "/" + s.id + "." + keyFor(s.id, link.nonce, "file:" + f.id) })),
    roleTitle: s.roleTitle, interviewer: s.interviewer, callDate: s.callDate, callTime: s.callTime, meetLink: /^https:\/\/meet\.google\.com\//.test(s.meetLink) ? s.meetLink : "",
    depth: s.depth, brief: s.brief, prepNotes: s.prepNotes, questions: s.questions, answers: s.answers, outcome: s.outcome, finished: !!link.finished_at,
  };
}
async function read(pool, given) {
  const { s, link } = await open(pool, given);
  if (!link.opened_at) await pool.query("update screening_links set opened_at = now() where screening_id = $1", [s.id]);
  return guestView(s, link);
}
// Answers and the notes afterwards, and only for this sheet's own questions. Nothing else can be changed.
async function write(poolFor, pool, given, body) {
  const { s, link } = await open(pool, given), b = body && typeof body === "object" ? body : {}, patch = {};
  if (b.answers && typeof b.answers === "object") patch.answers = Object.fromEntries(Object.entries(b.answers).filter(([k]) => s.questions.some((q) => q.id === k)));
  if (b.outcome && typeof b.outcome === "object") patch.outcome = b.outcome;
  if (b.finished === true) { patch.status = "done"; await pool.query("update screening_links set finished_at = now() where screening_id = $1", [s.id]); link.finished_at = new Date(); }
  const db = poolFor((s.interviewer || "Someone").trim().split(/\s+/)[0] + " (call link)");
  return guestView(await screening.update(db, s.id, patch), link);
}

const jdOf = async (pool, given) => (await open(pool, given, "jd")).s.jdId;

// Each document has its own key too. It has to be this candidate's, and still be of a kind the caller may see.
async function fileOf(pool, fileId, given) {
  const { s } = await open(pool, given, "file:" + fileId);
  if (!s.files.some((f) => f.id === fileId && f.caller)) throw fail(404, GONE);
  return fileId;
}

// 40 wrong keys in ten minutes from one address and it has to wait.
const misses = new Map();
function limited(ip) { const m = misses.get(ip); return !!m && Date.now() - m.at < 600000 && m.n >= 40; }
function missed(ip) {
  const m = misses.get(ip);
  if (!m || Date.now() - m.at >= 600000) misses.set(ip, { n: 1, at: Date.now() }); else m.n++;
  if (misses.size > 5000) misses.clear();
}
module.exports = { current, create, off, read, write, jdOf, fileOf, limited, missed };
