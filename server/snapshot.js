// Saves a copy of a job posting's text when its link is added to job descriptions, so the job
// description can still be written after the company takes the posting down. Hiring tools with a
// public job API (Greenhouse, Lever, Ashby, Workable, SmartRecruiters) are read through it; any other
// page is read as HTML (its JobPosting data if it has any, otherwise the page text).
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 NimblRadar/1.0";
const MAX_BYTES = 3 * 1024 * 1024;

async function get(url, accept, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms || 10000);
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, accept: accept || "text/html,application/json" }, redirect: "follow", signal: ctrl.signal });
    if (!r.ok) return { status: r.status, body: "" };
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, body: buf.slice(0, MAX_BYTES).toString("utf8"), url: r.url };
  } catch (e) {
    return { status: 0, body: "", error: e.name === "AbortError" ? "timed out" : e.message };
  } finally { clearTimeout(t); }
}
async function getJson(url) {
  const r = await get(url, "application/json");
  if (!r.body) return null;
  try { return JSON.parse(r.body); } catch (e) { return null; }
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: "...", bull: "-", middot: "·" };
function decode(s) {
  return String(s || "")
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : m));
}
// HTML to readable text: block elements become lines, list items become "- " lines.
function htmlText(html) {
  let s = String(html || "");
  if (/&lt;\/?[a-z]/i.test(s) && !/<\/?[a-z]/i.test(s)) s = decode(s); // HTML sent escaped (Greenhouse)
  s = s.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|ul|ol|h[1-6]|section|article|tr|header|footer|blockquote)>/gi, "\n")
    .replace(/<(p|div|h[1-6]|ul|ol|section|article|tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  s = decode(s);
  return s.split("\n").map((l) => l.replace(/[ \t ]+/g, " ").trim()).filter((l, i, a) => l || (a[i - 1] && a[i - 1].trim()))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function assemble(title, location, parts) {
  const body = parts.filter((p) => p && String(p).trim()).map((p) => String(p).trim()).join("\n\n");
  return [title, location].filter(Boolean).join("\n") + (body ? "\n\n" + body : "");
}

// --- hiring tools with a public job API ---
async function greenhouse(u) {
  const m = /^(?:job-boards|boards)(\.eu)?\.greenhouse\.io$/i.exec(u.hostname);
  const p = /^\/([^/]+)\/jobs\/(\d+)/.exec(u.pathname);
  if (!m || !p) return null;
  const host = m[1] ? "boards-api.eu.greenhouse.io" : "boards-api.greenhouse.io";
  const j = await getJson(`https://${host}/v1/boards/${encodeURIComponent(p[1])}/jobs/${p[2]}`);
  if (!j || !j.content) return null;
  return { via: "Greenhouse", text: assemble(j.title, j.location && j.location.name, [htmlText(j.content)]) };
}
async function lever(u) {
  if (!/^jobs(\.eu)?\.lever\.co$/i.test(u.hostname)) return null;
  const p = /^\/([^/]+)\/([0-9a-f-]{36})/i.exec(u.pathname);
  if (!p) return null;
  const api = /\.eu\./i.test(u.hostname) ? "api.eu.lever.co" : "api.lever.co";
  const j = await getJson(`https://${api}/v0/postings/${encodeURIComponent(p[1])}/${p[2]}`);
  if (!j || !(j.descriptionPlain || j.description)) return null;
  const lists = (j.lists || []).map((l) => (l.text ? l.text + "\n" : "") + htmlText(l.content));
  return { via: "Lever", text: assemble(j.text, j.categories && j.categories.location, [j.descriptionPlain || htmlText(j.description)].concat(lists, [j.additionalPlain || htmlText(j.additional)])) };
}
async function ashby(u) {
  if (!/^jobs\.ashbyhq\.com$/i.test(u.hostname)) return null;
  const p = /^\/([^/]+)\/([0-9a-f-]{36})/i.exec(u.pathname);
  if (!p) return null;
  const j = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(decodeURIComponent(p[1]))}?includeCompensation=true`);
  const job = j && (j.jobs || []).find((x) => String(x.id) === p[2]);
  if (!job) return null;
  return { via: "Ashby", text: assemble(job.title, job.location, [job.descriptionPlain || htmlText(job.descriptionHtml)]) };
}
async function workable(u) {
  if (!/^apply\.workable\.com$/i.test(u.hostname)) return null;
  const p = /^\/([^/]+)\/j\/([A-Z0-9]+)/i.exec(u.pathname);
  if (!p) return null;
  const j = await getJson(`https://apply.workable.com/api/v2/accounts/${encodeURIComponent(p[1])}/jobs/${p[2]}`);
  if (j && (j.description || j.requirements)) {
    const loc = j.location ? [j.location.city, j.location.region, j.location.country].filter(Boolean).join(", ") + (j.remote ? " (remote)" : "") : "";
    return { via: "Workable", text: assemble(j.title, loc, [htmlText(j.description), j.requirements ? "Requirements\n" + htmlText(j.requirements) : "", j.benefits ? "Benefits\n" + htmlText(j.benefits) : ""]) };
  }
  const w = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(p[1])}?details=true`);
  const job = w && (w.jobs || []).find((x) => String(x.shortcode).toUpperCase() === p[2].toUpperCase());
  if (!job || !job.description) return null;
  return { via: "Workable", text: assemble(job.title, [job.city, job.country].filter(Boolean).join(", "), [htmlText(job.description)]) };
}
async function smartrecruiters(u) {
  if (!/^(jobs|careers)\.smartrecruiters\.com$/i.test(u.hostname)) return null;
  const p = /^\/([^/]+)\/(\d+)/.exec(u.pathname);
  if (!p) return null;
  const j = await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(p[1])}/postings/${p[2]}`);
  const sec = j && j.jobAd && j.jobAd.sections;
  if (!sec) return null;
  const loc = j.location ? [j.location.city, j.location.region, j.location.country].filter(Boolean).join(", ") + (j.location.remote ? " (remote)" : "") : "";
  return { via: "SmartRecruiters", text: assemble(j.name, loc, ["companyDescription", "jobDescription", "qualifications", "additionalInformation"].map((k) => sec[k] && sec[k].text ? (sec[k].title ? sec[k].title + "\n" : "") + htmlText(sec[k].text) : "")) };
}

// --- any other page ---
function jobPostingLd(html) {
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch (e) { continue; }
    const stack = [data];
    while (stack.length) {
      const x = stack.pop();
      if (!x || typeof x !== "object") continue;
      if (Array.isArray(x)) { stack.push(...x); continue; }
      const type = [].concat(x["@type"] || []);
      if (type.includes("JobPosting") && x.description) return x;
      if (x["@graph"]) stack.push(x["@graph"]);
    }
  }
  return null;
}
function ldLocation(ld) {
  const locs = [].concat(ld.jobLocation || []).map((l) => l && l.address ? [l.address.addressLocality, l.address.addressRegion, l.address.addressCountry && (l.address.addressCountry.name || l.address.addressCountry)].filter(Boolean).join(", ") : "").filter(Boolean);
  return (locs[0] || "") + (ld.jobLocationType === "TELECOMMUTE" ? (locs[0] ? " (remote)" : "Remote") : "");
}
async function page(u) {
  const r = await get(u.href);
  if (!r.body) return { error: r.status ? "the page answered " + r.status : (r.error || "the page didn't load") };
  if (/(no longer (accepting|available)|job (is )?closed|position (has been )?filled|this job has expired)/i.test(r.body.slice(0, 200000)) && !jobPostingLd(r.body)) {
    return { error: "the posting says it's closed" };
  }
  const ld = jobPostingLd(r.body);
  if (ld) return { via: "the posting's page", text: assemble(decode(ld.title || ""), ldLocation(ld), [htmlText(ld.description)]) };
  const main = /<main[\s\S]*?<\/main>/i.exec(r.body) || /<article[\s\S]*?<\/article>/i.exec(r.body) || /<body[\s\S]*?<\/body>/i.exec(r.body);
  let html = main ? main[0] : r.body;
  html = html.replace(/<(nav|header|footer|form|aside)[\s\S]*?<\/\1>/gi, " ");
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(r.body);
  return { via: "the posting's page", text: assemble(title ? decode(title[1]).trim() : "", "", [htmlText(html)]) };
}

// Returns { ok: true, text, words, via } or { ok: false, error }.
async function snapshot(url) {
  let u;
  try { u = new URL(String(url || "").trim()); } catch (e) { return { ok: false, error: "that isn't a link" }; }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, error: "that isn't a web link" };
  if (/linkedin\.com$/i.test(u.hostname)) return { ok: false, error: "LinkedIn job pages need you to be signed in, so Radar can't read them. Paste the posting text instead, or use the company's own careers link" };
  let out = null;
  for (const fn of [greenhouse, lever, ashby, workable, smartrecruiters]) {
    try { out = await fn(u); } catch (e) { out = null; }
    if (out) break;
  }
  if (!out) out = await page(u);
  if (out.error) return { ok: false, error: out.error };
  const text = String(out.text || "").slice(0, 60000);
  const words = (text.match(/\S+/g) || []).length;
  if (words < 80) return { ok: false, error: "the page had too little text to be the posting (it may only load in a browser)" };
  return { ok: true, text, words, via: out.via };
}

module.exports = { snapshot, htmlText, jobPostingLd };
