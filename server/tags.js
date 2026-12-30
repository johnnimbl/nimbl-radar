// Tags and the summary at the top of a profile. The rules are in public/tags.js. Tags are worked out from
// what's on file each time it changes, so there's nothing to keep up to date; only what a person adds or
// takes off by hand is stored (table tag_edits), and that always wins.
const { parse } = require("./summary");
const T = require("../public/tags");
const { guesses } = require("./guess");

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
// What a LinkedIn PDF (English or Spanish) says plainly: the job they're in now, years, top skills, English.
function fromProfile(text) {
  const t = String(text || "").replace(/\r/g, ""), out = { job: "", years: 0, skills: [], english: "" };
  if (!t) return out;
  const at = t.search(/\n(Experience|Experiencia|Experiência)\n/), head = at === -1 ? "" : t.slice(0, at);
  if (at !== -1) {
    const l = t.slice(at + 1, at + 900).split("\n").slice(1).map((x) => x.trim()).filter((x) => x && !/^Page \d+ of \d+$/.test(x)).slice(0, 7), d = l.findIndex((x) => /\b(\d{4})\s*[-–]\s*(present|actualidad|o momento|presente)\b/i.test(x));
    if (d > 0) {
      const mid = l.slice(1, d).filter((x) => !/^\d+ (years?|months?|años?|mes(es)?|anos?)\b/i.test(x)), title = mid.join(" ").split(/\s*\|\s*/)[0], own = /^(freelance|self-employed|profesional independiente|autónomo|independent)/i.test(l[0]);
      if (title && title.length < 90) out.job = title + (own ? ", freelance" : " at " + l[0]) + ", since " + /(\d{4})\s*[-–]/.exec(l[d])[1];
    }
  }
  const y = [...head.matchAll(/(\d{1,2})\s?\+?\s+(?:years|años|anos)\b/gi)].map((m) => Number(m[1])).filter((n) => n < 50); out.years = y.length ? y[0] : 0;
  const k = /\n(?:Top Skills|Aptitudes principales|Principais competências)\n([\s\S]*?)\n(?:Languages|Certifications|Honors|Publications|Idiomas|Certificaciones|Certificações)\b/i.exec(head);
  if (k) out.skills = k[1].split("\n").map((x) => x.trim()).filter((x) => /^[\w À-ÿ&/+.()-]{3,45}$/.test(x) && !/^microsoft (excel|word|office|powerpoint)$/i.test(x)).slice(0, 3);
  const e = /(?:^|\n)(?:English|Ingl[eé]s|Inglês)\s*\(([^)]{2,40})\)/i.exec(head); if (e) out.english = e[1].replace(/\s+/g, " ").trim().replace(/^(.)(.*)$/, (m, a, b) => a.toUpperCase() + b.toLowerCase());
  return out;
}
// Without a written summary, say only what their profile, the tags and the certificates say.
function plainSummary(r, tags, certs, seen) {
  const jobs = tags.filter((t) => JOBS.has(t)).slice(0, 2), skills = tags.filter((t) => !JOBS.has(t)).slice(0, 4), points = [];
  const years = Number(r.years_experience) || Number((/(\d{1,2})\s?\+?\s?(?:years|yrs|años|anos)\b/i.exec(r.headline || "") || [])[1]) || seen.years;
  // The first job on LinkedIn can be a side one (teaching, a podcast): only use it if it sounds like the work we place.
  const lead = seen.job && T.TITLE.test(seen.job) ? seen.job : jobs.length ? "Works as " + joined(jobs) : T.shortHeadline(r.headline);
  if (years) points.push(years + "+ years of experience");
  if (skills.length) points.push("Strongest in " + joined(skills)); else if (seen.skills.length) points.push("Top skills on LinkedIn: " + seen.skills.join(", "));
  if (certs.length) points.push(certs.length > 3 ? certs.length + " certificates, including " + joined(certs.slice(0, 2)) : "Certified: " + joined(certs));
  return lead + (points.length ? "\nStrengths:" + points.map((x) => "\n- " + x).join("") : "");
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
  const seen = fromProfile(r.source_text), text = (r.summary || "").trim() || plainSummary(r, tags, certs, seen).trim(), parts = parse(text), english = o.english || s.english || r.english, theirs = parts.english || seen.english;
  add("English", blank(english) ? theirs : english, !!o.english);
  if (blank(english) && theirs) facts[facts.length - 1].profile = true;
  add("US hours", o.usHours || s.usHours, !!o.usHours);
  add("Available", r.availability);
  return {
    text, parts, written: !!(r.summary || "").trim(), facts, guesses: guesses(r, acts, new Set(facts.map((f) => f.label))),
    call: c && (o.summary || o.recommendation) ? { id: c.id, date: day(c.call_date), who: c.interviewer || "", role: c.role_title || "", text: o.summary || "", recommendation: o.recommendation || "", gaps: o.gaps || "", checked: c.status === "reviewed" } : null,
    rateHint: blank(r.rate || o.salary) ? rateHint(acts) : null,
  };
}
const CALLS = "select id, talent_id, role_title, interviewer, call_date, status, outcome from screenings";
module.exports = { read, fromProfile, edits, setTag, glance, CALLS, withEdits: T.withEdits };
