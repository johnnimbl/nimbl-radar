// The quick Nimbl PDF: a candidate's LinkedIn "Save to PDF" export, laid out on the Nimbl letterhead.
// LinkedIn exports always use the same layout, so they are read by position and text size. Ordinary CVs
// have no fixed layout; those return null and need Claude (or a person) to write the profile.
// Text rows of a PDF: { page, x, y, size, text }, in reading order within each column.
async function pdfRows(buf) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  const rows = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, 20); n++) {
      const items = (await (await doc.getPage(n)).getTextContent()).items.filter((i) => "str" in i && i.transform && i.str);
      items.forEach((i) => {
        const x = i.transform[4], y = i.transform[5], size = Math.round(Math.hypot(i.transform[2], i.transform[3]) * 10) / 10;
        const last = rows[rows.length - 1];
        if (last && last.page === n && Math.abs(last.y - y) < 2 && x >= last.x && (last.x < 200) === (x < 200)) last.text += i.str;
        else if (i.str.trim()) rows.push({ page: n, x, y, size, text: i.str });
      });
    }
  } finally { await doc.destroy(); }
  rows.forEach((r) => { r.text = r.text.replace(/\s+/g, " ").trim(); });
  return rows.filter((r) => r.text && r.size > 9.5); // 9pt is "Page 1 of 3"
}

const MONTHS = { ene: "Jan", jan: "Jan", feb: "Feb", fev: "Feb", mar: "Mar", abr: "Apr", apr: "Apr", may: "May", mai: "May", jun: "Jun", jul: "Jul", ago: "Aug", aug: "Aug", sep: "Sep", set: "Sep", oct: "Oct", out: "Oct", nov: "Nov", dic: "Dec", dez: "Dec", dec: "Dec" };
const NOW = /^(present|actualidad|presente|atualmente|o momento|current)/i;
// "mayo de 2023 - octubre de 2026 (3 años 6 meses)" -> "May 2023 - Oct 2026"; "" when it isn't a period
function period(t) {
  const parts = String(t).replace(/\([^)]*\)\s*$/, "").split(/\s+[-–]\s+/).map((s) => s.trim());
  if (!parts[0] || parts.length > 2) return "";
  const one = (s) => {
    if (NOW.test(s)) return "Present";
    const m = /^(?:([\p{L}.]+)\s+(?:de\s+)?)?((?:19|20)\d\d)$/iu.exec(s);
    if (!m) return "";
    const mon = m[1] ? MONTHS[m[1].slice(0, 3).toLowerCase()] : "";
    return m[1] && !mon ? "" : (mon ? mon + " " : "") + m[2];
  };
  const out = parts.map(one);
  return out.every(Boolean) && out[0] !== "Present" ? out.join(" - ") : "";
}

const LEVEL = [[/native|biling|nativ|materna/i, "Native"], [/full professional|competencia profesional completa/i, "Fluent"], [/professional|profesional|profissional/i, "Professional"], [/limited|b[aá]sico|elementary|elemental|limitada/i, "Basic"]];
const glue = (a, b) => (/\p{L}-$/u.test(a) ? a + b : a + " " + b); // "Server-" + "Side"
// Wrapped lines sit closer together than separate entries.
function joinRows(rows, gap) {
  const out = [];
  rows.forEach((r, i) => {
    const p = rows[i - 1];
    if (p && p.page === r.page && p.y - r.y > 0 && p.y - r.y < gap) out[out.length - 1] = glue(out[out.length - 1], r.text); else out.push(r.text);
  });
  return out;
}
// Description lines -> bullet points: a new one after a blank line or a bullet mark.
function points(rows) {
  const out = [];
  rows.forEach((r, i) => {
    const p = rows[i - 1], bullet = /^[•●▪◦*\-–·‣]\s*/.test(r.text);
    const text = r.text.replace(/^[•●▪◦*\-–·‣]\s*/, "");
    const fresh = !p || bullet || (p.page === r.page ? p.y - r.y > 24 : /[.!?:]$/.test(p.text));
    if (!text) return;
    if (fresh || !out.length) out.push(text); else out[out.length - 1] = glue(out[out.length - 1], text);
  });
  return out;
}

async function parseLinkedinPdf(buf) {
  let rows;
  try { rows = await pdfRows(buf); } catch (e) { return null; }
  const side = rows.filter((r) => r.x < 200), main = rows.filter((r) => r.x >= 200);
  const isHead = (r) => r.size > 14.5 && r.size < 18;
  const nameAt = main.findIndex((r) => r.size > 20);
  if (nameAt === -1 || main[nameAt].page !== 1 || !side.some((r) => /linkedin\.com\/in\//i.test(r.text) || /\(LinkedIn\)/i.test(r.text)) || !main.some(isHead)) return null;
  const out = { name: main[nameAt].text, headline: "", location: "", summary: [], skills: [], certifications: [], languages: [], jobs: [], education: [] };

  // Sidebar: 13pt headings.
  let head = "";
  const groups = {};
  side.forEach((r) => { if (r.size > 12.4) head = r.text.toLowerCase(); else if (head) (groups[head] = groups[head] || []).push(r); });
  Object.keys(groups).forEach((h) => {
    if (/skills|aptitudes|compet[eê]ncias/.test(h)) out.skills = joinRows(groups[h], 15);
    else if (/certif/.test(h)) out.certifications = joinRows(groups[h], 15);
    else if (/languages|idiomas/.test(h)) out.languages = joinRows(groups[h], 15);
  });

  const rest = main.slice(nameAt + 1), firstHead = rest.findIndex(isHead);
  const top = rest.slice(0, firstHead === -1 ? rest.length : firstHead);
  if (top.length > 1 && top[top.length - 2].y - top[top.length - 1].y > 15 || top.length === 2) out.location = top.pop().text;
  out.headline = top.map((r) => r.text).join(" ");

  const sections = [];
  rest.slice(Math.max(0, firstHead)).forEach((r) => { if (isHead(r)) sections.push({ title: r.text, rows: [] }); else if (sections.length) sections[sections.length - 1].rows.push(r); });
  sections.forEach((s) => {
    const isJobs = s.rows.some((r) => r.size > 11.2 && r.size < 11.8);
    if (isJobs) {
      let company = "", job = null;
      s.rows.forEach((r, i) => {
        const prev = s.rows[i - 1];
        if (r.size >= 11.8) { company = prev && prev.size >= 11.8 && company ? company + " " + r.text : r.text; job = null; }
        else if (r.size > 11.2) { if (job && !job.period && !job.rows.length) job.role += " " + r.text; else { job = { company, role: r.text, period: "", place: "", rows: [] }; out.jobs.push(job); } }
        else if (!job) return; // total time at a company with several roles
        else if (!job.period && !job.rows.length) { job.period = period(r.text); if (!job.period) job.rows.push(r); }
        else if (!job.place && !job.rows.length && prev && prev.page === r.page && prev.y - r.y < 18 && r.text.length < 80) job.place = r.text;
        else job.rows.push(r);
      });
    } else if (s.rows.some((r) => r.size >= 11.8) && s.rows.some((r) => r.size < 11)) {
      let e = null;
      s.rows.forEach((r) => { if (r.size >= 11.8) { e = { school: r.text, degree: "" }; out.education.push(e); } else if (e) e.degree = (e.degree + " " + r.text).trim(); });
    } else if (!out.summary.length && !out.jobs.length) out.summary = points(s.rows);
  });
  out.jobs.forEach((j) => { j.points = points(j.rows); delete j.rows; });
  return out.jobs.length || out.summary.length ? out : null;
}

// LinkedIn's page text ends with lists of other people ("More profiles for you"). They aren't this
// candidate: they must not be stored with them or count as their skills.
const OTHERS = /^(more profiles for you|explore premium profiles|people (you may know|also viewed)|you might like|others named .*|m[aá]s perfiles para ti|gente que podr[ií]as conocer|otras personas (vieron|tambi[eé]n).*|pessoas que talvez voc[eê] conhe[cç]a|mais perfis para voc[eê])$/im;
function ownText(text) {
  text = String(text || "");
  const m = OTHERS.exec(text);
  return m ? text.slice(0, m.index).trim() : text;
}

// ---------------------------------------------------------------- anonymising

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Names that are also technologies or everyday words: removing them would wreck the text.
const KEEP = /^(salesforce|google|microsoft|amazon|aws|oracle|sap|adobe|hubspot|databricks|snowflake|mulesoft|tableau|freelance.*|self[- ]?employed|aut[oó]nomo|independent.*|independiente|confidential|confidencial|consultant|consultor)$/i;
function employerNames(cv) {
  const names = new Set();
  cv.jobs.forEach((j) => {
    [j.company, j.company.split(/\s+[-–|(]\s*|,|\(/)[0], j.company.replace(/[,\s]+(inc|llc|ltd|s\.?a\.?(s|u)?|s\.?l\.?u?|gmbh|corp|group|latam|europe.*|sp\.? z o\.?o\.?)\.?$/i, "")]
      .map((n) => n.trim()).filter((n) => n.length > 2 && !KEEP.test(n)).forEach((n) => names.add(n));
  });
  return [...names].sort((a, b) => b.length - a.length);
}
// Schools, as written and each half of "Vilniaus universitetas / Vilnius University".
const schoolNames = (cv) => [...new Set(cv.education.flatMap((e) => [e.school].concat(e.school.split(/\s+[/|–-]\s+|\s*[(,)]\s*/))).map((n) => n.trim()).filter((n) => n.length > 2 && !/^(university|universidad|universidade|college|school|instituto?)$/i.test(n)))].sort((a, b) => b.length - a.length);
// The level only: the box in Radar also holds notes like "Fluent (from his CV, not checked)".
function englishLevel(s) {
  if (/\bnot (fluent|professional|native|advanced)/i.test(s || "")) return "";
  const m = /\b(native or bilingual|native|bilingual|fluent|advanced|professional|conversational|intermediate|basic|[ABC][12])\b/i.exec(s || "");
  return m ? (/^[abc][12]$/i.test(m[1]) ? m[1].toUpperCase() : m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()) : "";
}
// "Senior Engineer at Luminor" / "full-time at Luminor since Oct 2025" -> Luminor
const mentioned = (s) => [...String(s || "").matchAll(/(?:\bat|\bwith|\ben|@)\s*(\p{Lu}[\p{L}\p{N}&.'-]*(?:\s+\p{Lu}[\p{L}\p{N}&.'-]*)*)/gu)].map((m) => m[1].replace(/[.,]$/, "")).filter((n) => n.length > 2 && !KEEP.test(n));
function scrubber(cv, fullName, more) {
  const L = "[\\p{L}\\p{N}]";
  const word = (n) => new RegExp("(?<!" + L + ")" + esc(n) + "(?!" + L + ")", "giu");
  const employers = [...new Set(employerNames(cv).concat(more || []))].sort((a, b) => b.length - a.length).map(word), schools = schoolNames(cv).map(word);
  const people = [...new Set((cv.name + " " + (fullName || "")).split(/\s+/))].filter((n) => n.replace(/[^\p{L}]/gu, "").length > 2).map((n) => new RegExp("(?<!" + L + ")" + esc(n) + "(?!" + L + ")", "gu"));
  return (t) => {
    let s = String(t || "").replace(/\S+@\S+\.\S+/g, "").replace(/(https?:\/\/|www\.)\S+/gi, "").replace(/\+?\d[\d\s().-]{8,}\d/g, (m) => (m.replace(/\D/g, "").length >= 9 ? "" : m)) // phone numbers, not "2011 - 2016"
      ;
    employers.forEach((re) => { s = s.replace(re, "the company"); });
    schools.forEach((re) => { s = s.replace(re, "a university"); });
    people.forEach((re) => { s = s.replace(re, ""); });
    return s.replace(/\b(the|a|an) (the company|a university)\b/gi, "$2").replace(/\s{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
  };
}

const short = (h) => String(h || "").split(/\s+[|•]\s+|\s+·\s+/)[0].trim();
// "Senior Consultant / Architect en Kicksaw" -> without the employer
const noEmployer = (h) => h.replace(/\s+(?:at|en|na|no|@)\s+(?:the company\b.*|@?\p{Lu}.*)$/u, "").replace(/\s*@\s*\S.*$/, "").trim();

// Turns what was read into the fields the letterhead PDF prints. named = with their name and employers.
function toProfile(cv, t, named) {
  const scrub = named ? (x) => x : scrubber(cv, t.name, mentioned(t.headline).concat(mentioned(t.availability)));
  const all = (list) => list.map(scrub).filter(Boolean);
  const eng = cv.languages.find((l) => /ingl[eé]s|english|anglais|englisch/i.test(l)) || "";
  const level = (LEVEL.find((x) => x[0].test(eng)) || [])[1] || "";
  const place = cv.location || t.location || "";
  const headline = named ? cv.headline || t.headline : scrub(noEmployer(short(cv.headline))) || short(cv.jobs[0] ? cv.jobs[0].role : "") || "Candidate profile";
  const seen = new Set();
  const skills = cv.skills.concat(t.skills || []).filter((s) => { const k = s.toLowerCase(); return seen.has(k) ? false : seen.add(k); });
  return {
    headline, summary: all(cv.summary).join("\n\n"), skills: all(skills), certifications: all(cv.certifications),
    experience: cv.jobs.map((j) => ({ role: scrub(j.role), sector: named ? [j.company, j.place].filter(Boolean).join(", ") : "", period: j.period, points: all(j.points) })),
    education: cv.education.map((e) => named ? [e.degree, e.school].filter(Boolean).join(", ") : scrub(e.degree.replace(/\s*·?\s*\([^)]*\d{4}[^)]*\)/g, ""))).filter(Boolean).join("\n\n"),
    location: named ? place : place.split(",").pop().trim(), english: level || englishLevel(t.english),
  };
}

const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[łŁ]/g, "l").toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 1);
const samePerson = (a, b) => { a = fold(a); b = fold(b); return a.filter((w) => b.includes(w)).length >= Math.min(2, a.length, b.length); };

// The PDF for a candidate. The anonymous version uses the profile written in Radar when there is one;
// otherwise both are made from their saved LinkedIn PDF. Returns { pdf, name } or { status, error }.
async function nimblPdf(pool, id, opts) {
  const { renderProfilePdf } = require("./jdpdf");
  const t = await require("./talent").getTalent(pool, id);
  if (!t) return { status: 404, error: "That candidate isn't in Radar any more." };
  const written = !!(t.profile.headline || t.profile.summary), named = !!opts.named;
  let profile = null;
  if (!named && written) {
    // Written for clients already; still take out their name and current employer if either slipped in.
    const scrub = scrubber({ name: t.name, jobs: [], education: [] }, "", mentioned(t.headline).concat(mentioned(t.availability)));
    const deep = (v) => (typeof v === "string" ? scrub(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);
    profile = deep(t.profile);
  }
  if (!profile) {
    const files = (await pool.query("select name, data from talent_files where talent_id = $1 and kind in ('LinkedIn PDF','CV') and name ilike '%.pdf' order by (kind = 'LinkedIn PDF') desc, uploaded_at desc limit 5", [String(id)])).rows;
    let other = "";
    for (const f of files) {
      const cv = await parseLinkedinPdf(f.data);
      if (!cv) continue;
      if (!samePerson(cv.name, t.name)) { other = other || cv.name; continue; } // never put someone else's career under this name
      profile = toProfile(cv, t, named);
      break;
    }
    if (!profile && named && written) profile = t.profile;
    if (!profile) return other ? { status: 422, error: "The PDF saved here is " + other + "'s, not " + t.name + "'s. Add the right one." }
      : files.length ? { status: 422, error: "Radar can't lay that PDF out by itself, because it isn't a LinkedIn one. Add their LinkedIn PDF, or ask Claude to write the profile from the CV." }
      : { status: 422, error: "" };
  }
  const pdf = await renderProfilePdf(Object.assign({}, t, { profile }), { email: opts.email, name: named ? t.name : "" });
  return { pdf, name: "Nimbl.ai - " + (named ? t.name : profile.headline || "Candidate profile") };
}

module.exports = { englishLevel, nimblPdf, ownText, parseLinkedinPdf, toProfile, period };
