// Tags and the summary at the top of a profile. The rules are in public/tags.js. Tags are worked out from
// what's on file each time it changes, so there's nothing to keep up to date; only what a person adds or
// takes off by hand is stored (table tag_edits), and that always wins.
const { parse } = require("./summary");
const T = require("../public/tags");

const fail = (status, message) => Object.assign(new Error(message), { status });
const day = (d) => (d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : "");
const cache = new Map(); // talent id -> { at, tags, certs }

function read(r) {
  const at = r.updated_at ? +new Date(r.updated_at) : 0, hit = cache.get(r.id);
  if (hit && hit.at === at) return hit;
  const p = { headline: r.headline, skills: r.skills, certifications: r.certifications, text: r.source_text };
  const v = { at, tags: T.forPerson(p), certs: T.certsFor(p) };
  cache.set(r.id, v);
  return v;
}
async function edits(pool, kind, id) {
  const rows = (await pool.query("select item_id, tag, keep from tag_edits where kind = $1" + (id ? " and item_id = $2" : ""), id ? [kind, String(id)] : [kind])).rows, by = {};
  rows.forEach((r) => { const e = (by[r.item_id] = by[r.item_id] || { add: [], del: [] }); (r.keep ? e.add : e.del).push(r.tag); });
  return by;
}
async function setTag(pool, kind, id, body) {
  const tag = String((body && body.tag) || ""), on = !!(body && body.on);
  if (!T.TAGS.includes(tag)) throw fail(400, "That isn't one of the tags.");
  const table = kind === "talent" ? "talent" : "leads";
  if (!(await pool.query(`select 1 from ${table} where id = $1`, [String(id)])).rowCount) throw fail(404, "That isn't in Radar any more.");
  await pool.query("insert into tag_edits (kind, item_id, tag, keep) values ($1,$2,$3,$4) on conflict (kind, item_id, tag) do update set keep = excluded.keep, author = excluded.author, at = now()", [kind, String(id), tag, on]);
}

// ---------------------------------------------------------------- the summary
const blank = (v) => !v || /^\s*(unknown|not checked|not set|n\/a)\b/i.test(v);
const joined = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
const JOBS = new Set(T.RULES.filter((r) => typeof r[2] !== "number").map((r) => r[0]));
// Without a written summary, say only what the tags and certificates say.
function plainSummary(r, tags, certs) {
  const jobs = tags.filter((t) => JOBS.has(t)).slice(0, 2), skills = tags.filter((t) => !JOBS.has(t)).slice(0, 4);
  const years = r.years_experience ? Number(r.years_experience) : Number((/(\d{1,2})\s?\+?\s?(?:years|yrs|años|anos)\b/i.exec(r.headline || "") || [])[1]) || 0;
  const out = [];
  if (jobs.length) out.push("Works as " + joined(jobs) + (years ? ", " + years + "+ years" : "") + ".");
  if (skills.length) out.push("Strongest in " + joined(skills) + ".");
  if (certs.length) out.push(certs.length === 1 ? "Certified: " + certs[0] + "." : certs.length + " certificates found.");
  return out.join(" ");
}
// Money in something they wrote to us: a hint about their rate, shown with their words.
const MONEY = /(?:(?:us|r|mx)?\$|€|£|\b(?:usd|eur|euros?|gbp)\b)\s?\d[\d.,]*\s?k?|\b\d[\d.,]*\s?k?\s?(?:\$|€|£|usd\b|eur\b|euros?\b|dollars?\b|gbp\b)|\b\d{2,3}\s?(?:\/|per |an |x )\s?(?:h\b|hr\b|hour|hora)/i;
function rateHint(acts) {
  for (const a of acts || []) {
    if (a.direction !== "Inbound") continue;
    const s = String(a.summary || "").replace(/\s+/g, " "), m = MONEY.exec(s);
    if (!m) continue;
    const from = Math.max(0, m.index - 60), to = Math.min(s.length, m.index + m[0].length + 60);
    return { text: (from ? "…" : "") + s.slice(from, to).trim() + (to < s.length ? "…" : ""), date: day(a.activity_date) };
  }
  return null;
}
// acts and calls newest first.
function glance(r, tags, certs, acts, calls) {
  const c = (calls || []).find((x) => x.outcome && Object.values(x.outcome).some(Boolean)), o = (c && c.outcome) || {}, s = r.screening || {}, facts = [];
  const add = (label, value, call) => { if (!blank(value)) facts.push({ label, value: String(value), call: !!call }); };
  add("Rate", r.rate || o.salary, !r.rate);
  add("Notice", o.notice || s.notice, !!o.notice);
  const text = (r.summary || "").trim() || plainSummary(r, tags, certs), parts = parse(text), english = o.english || s.english || r.english;
  add("English", english || parts.english, !!o.english);
  if (blank(english) && parts.english) facts[facts.length - 1].profile = true;
  add("US hours", o.usHours || s.usHours, !!o.usHours);
  add("Available", r.availability);
  return {
    text, parts, written: !!(r.summary || "").trim(), facts,
    call: c && (o.summary || o.recommendation) ? { id: c.id, date: day(c.call_date), who: c.interviewer || "", role: c.role_title || "", text: o.summary || "", recommendation: o.recommendation || "", gaps: o.gaps || "", checked: c.status === "reviewed" } : null,
    rateHint: blank(r.rate || o.salary) ? rateHint(acts) : null,
  };
}
const CALLS = "select id, talent_id, role_title, interviewer, call_date, status, outcome from screenings";
module.exports = { read, edits, setTag, glance, CALLS, withEdits: T.withEdits };
