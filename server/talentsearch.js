// Finding candidates by asking in plain words: "certified in Data Cloud", "contacted about CPQ in the last
// 3 months", "Salesforce developers in Brazil who replied". There's no AI here: words are matched to filters,
// the page shows how the question was understood, and each result says why it's there.
const T = require("../public/tags");
const tagging = require("./tags");
const { countryOf, regionOf, SAID } = require("./places");
const { STAGES } = require("./talent");
const { flat } = T;

const day = (d) => (d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : "");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// "architects" also finds an architect.
const word = (s) => new RegExp("(^|[^a-z0-9])" + (/[^su]s$/.test(s) && s.length > 4 ? esc(s.slice(0, -1)) + "s?" : esc(s)) + "(?![a-z0-9])");
const REGIONS = ["Latin America", "Europe"]; // which countries are in each: places.js
const REGION_WORDS = [["Latin America", /\b(latam|latin america|south america)\b/], ["Europe", /\b(europe|european|eu)\b/]];
// What people type for a tag, beyond its own name. Longest first when matching.
const ALIAS = { "Javascript": ["typescript", "js"], "React": ["reactjs", "react.js"], "Vue.js": ["vue"], "NodeJS": ["node", "node.js"], "Golang": ["go lang"], ".NET": ["dotnet", "dot net", "c#"], "Data Engineer": ["data engineers", "data engineering"], "Data Scientist": ["data science"],
  "Machine Learning Engineer": ["machine learning", "ml engineer"], "Salesforce Developer": ["salesforce dev", "sf developer", "sf dev", "salesforce engineer"], "Salesforce QA": ["salesforce tester", "qa"], "Salesforce TA": ["technical architect", "salesforce technical architect"], "Salesforce SA": ["solution architect", "solutions architect", "salesforce solution architect", "salesforce architect"],
  "Full Stack Engineer": ["full stack", "fullstack", "full-stack", "full stack developer"], "Devops Engineer": ["devops"], "CPQ": ["revenue cloud"], "LWC": ["lightning web components", "lightning web component"], "Salesforce Tech Lead": ["tech lead", "technical lead"], "Salesforce Marketing Cloud": ["marketing cloud", "sfmc"],
  "Marketing Automation": ["pardot", "marketo", "hubspot"], "Mulesoft Developer": ["mulesoft"], "Salesforce Consultant / BA": ["salesforce consultant", "salesforce ba", "ba", "business analyst", "functional analyst"], "CDP": ["data cloud", "data 360"], "CRM Analytics": ["einstein analytics", "tableau crm"], "Project Manager": ["pm", "scrum master"], "Change Management": ["change manager", "change consultant", "change specialist", "organizational change", "organisational change", "ocm", "prosci"],
  "MS Dynamics": ["dynamics", "dynamics 365"], "Adobe Experience Manager": ["aem"], "Sales Operations Manager": ["sales operations", "revops", "sales ops"], "Agent Force": ["agentforce"], "Forward Deployed Engineer": ["fde", "forward deployed"], "Salesforce Admin": ["salesforce administrator", "administrator", "admin", "sf admin"], "Android": [], "iOS": ["swift"] };
const PHRASES = T.TAGS.flatMap((t) => [flat(t)].concat(ALIAS[t] || []).map((p) => [p, t])).sort((a, b) => b[0].length - a[0].length);
// Any kind of developer: "dev", "Java developers", "programmer". Goes by their headline and job tags, not by a passing
// mention or a "Platform Developer" certificate, and not by e-learning developers.
const DEV_ASKED = /\b(?:(?:software |web )?(?:devs?|developers?|programmers?|coders?)|software engineers?)\b/;
const DEV = /\b(?:dev|developer|programmer|desarrollador[a]?|desenvolvedor[a]?|programador[a]?|software (?:development )?engineer|(?:full ?-?stack|front ?-?end|back ?-?end|web|mobile|apex)(?: software)? engineer)\b/;
const isDev = (p) => DEV.test(flat(p.headline).replace(/\be-?learning developer|developer (?:associate|i{1,2}\b)/g, " ")) || p.tags.some((t) => ["Salesforce Developer", "Full Stack Engineer", "Mulesoft Developer"].includes(t));
const STOP = new Set(("a an the i we me my our us you all any some who whom that which with without and or of for in on at to from by is are was were be been have has had do does did can could show find get give list search want need looking look people person persons candidate candidates talent profile profiles someone everybody everyone anyone them they their there role roles job jobs position positions " +
  "surrounding around about regarding re related based located lives living near certain example please like experience experienced good great strong knows know knowledge skill skills already ever before last past recent recently since time times not no never yet only also as well what where when how many much tag tags tagged added joined s t").split(" "));
const ABOUT = "(?:about|for|on|regarding|re|around|surrounding|concerning|with)";
const plural = (p) => new RegExp("(^|[^a-z0-9.#])" + esc(p) + "(?:s|es)?(?![a-z0-9#])");

// Words -> filters. Every filter: { type, label, ... }; all must hold. Values inside one filter are alternatives.
function parse(q, people, today) {
  let s = " " + flat(q).replace(/[“”"?!;:()]/g, " ").replace(/\s+/g, " ") + " ";
  const f = [];
  const take = (re) => { const m = re.exec(s); if (m) s = s.slice(0, m.index) + " ~ " + s.slice(m.index + m[0].length); return m; };
  // A list of subjects right after a point in the sentence: "cpq or mulesoft", "data cloud".
  const subjects = () => {
    const v = [];
    for (const [p, tag] of PHRASES) { let m; while ((m = plural(p).exec(s))) { if (!v.some((x) => x.tag === tag)) v.push({ tag, at: m.index }); s = s.slice(0, m.index) + m[1] + "~".repeat(m[0].length - m[1].length) + s.slice(m.index + m[0].length); } }
    return v.sort((a, b) => a.at - b.at);
  };
  const within = (from, fn) => { const head = s.slice(0, from); s = s.slice(from); const r = fn(); s = head + s; return r; };

  // when
  let since = "", m;
  const back = (n, unit) => { const d = new Date(today + "T12:00:00Z"); if (/^m/.test(unit)) d.setUTCMonth(d.getUTCMonth() - n); else d.setUTCDate(d.getUTCDate() - n * (/^w/.test(unit) ? 7 : /^y/.test(unit) ? 365 : 1)); return d.toISOString().slice(0, 10); };
  const N = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, six: 6 };
  if ((m = take(/\b(?:in |over |within |during )?(?:the )?(?:last|past) (?:(\d+|one|two|three|four|six) )?(day|week|month|year)s?\b/))) since = back(m[1] ? N[m[1]] || +m[1] : 1, m[2]);
  else if ((m = take(/\b(today|this week|this month|this year)\b/))) since = m[1] === "today" ? today : m[1] === "this week" ? back((new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7, "day") : m[1] === "this month" ? today.slice(0, 8) + "01" : today.slice(0, 5) + "01-01";
  else if ((m = take(/\bsince (january|february|march|april|may|june|july|august|september|october|november|december)\b/))) { const i = "january february march april may june july august september october november december".split(" ").indexOf(m[1]) + 1; const y = +today.slice(0, 4) - (i > +today.slice(5, 7) ? 1 : 0); since = y + "-" + String(i).padStart(2, "0") + "-01"; }

  // contact
  const VERB = "(?:contacted|messaged|reached out(?: to)?|spoken(?: to| with)?|spoke(?: to| with)?|talked(?: to| with)?|written(?: to)?|wrote(?: to)?|emailed|approached|been in touch(?: with)?|in contact(?: with)?|pitched)";
  const NO = "(?:not|never|haven'?t|hasn'?t|didn'?t|havent|hasnt|didnt|no)";
  let contact = null;
  if (take(new RegExp("\\b" + NO + "(?: \\w+)? (?:replied|answered|responded|reply|answer|respond)(?: yet| back)?\\b")) || take(/\b(?:no reply|no answer|without (?:a )?reply|unanswered)\b/)) contact = { type: "contact", how: "noreply" };
  else if ((m = take(/\b(?:who )?(?:replied|answered|responded|wrote back|got back)(?: to (?:me|us))?\b/))) contact = { type: "contact", how: "replied" };
  else if (take(new RegExp("\\b" + NO + "(?: \\w+){0,3} (?:" + VERB + "|contact)\\b")) || take(/\buncontacted\b/)) contact = { type: "contact", how: "never" };
  else if ((m = take(new RegExp("\\b(?:(i|we|you|john|kai|brian) )?(?:have |has |had |'ve |ve )?(?:already )?" + VERB + "\\b")))) contact = { type: "contact", how: "yes" };
  if (contact && /repl/.test(contact.how)) take(new RegExp("\\b(?:(?:i|we|you) )?(?:have |has |had |'ve |ve )?(?:already )?" + VERB + "\\b")); // "contacted about CPQ, never replied"
  if (contact) {
    if ((m = take(/\bby (me|john|kai|brian)\b/))) contact.by = m[1];
    const at = new RegExp("~[ ~]*(?:them |to |me |us )?" + ABOUT + "\\b").exec(s);
    if (at) {
      // "about X" belongs to the contact up to the next clause.
      const cut = /\b(?:who|that|and (?:are|is|have|has|live|based)|with (?:a )?cert|certified|in (?!the)|from|based|located)\b/.exec(s.slice(at.index + at[0].length));
      const end = cut ? at.index + at[0].length + cut.index : s.length, tail = s.slice(end);
      s = s.slice(0, end);
      const v = within(at.index, subjects);
      const rest = s.slice(at.index + at[0].length).replace(/~+/g, " ").split(/[^a-z0-9+#.]+/).filter((w) => w.length > 1 && !STOP.has(w));
      contact.about = v.map((x) => ({ tag: x.tag }));
      if (!v.length) rest.forEach((w) => contact.about.push({ word: w }));
      if (rest.length || v.length) s = s.slice(0, at.index) + " ~ ";
      s += tail;
    }
  }
  if (contact) { if (since) contact.since = since; f.push(contact); } else if (since) f.push({ type: "added", since });

  // certificates
  if ((m = /\b(?:certified|certificates?|certifications?|certs?|accredited)\b/.exec(s))) {
    s = s.replace(/\b(?:certified|certificates?|certifications?|certs?|accredited)\b/g, "~");
    // The nearest subject: after the word ("certified in CPQ"), otherwise before it ("CPQ certified").
    const names = [], grab = (part) => {
      let t = part;
      T.CERTS.slice().sort((a, b) => b.length - a.length).forEach((c) => { const k = flat(c).replace(/ i$/, "( i| 1)?").replace(/\(any\)|\((.*)\)/, ""), re = new RegExp("(^|[^a-z0-9])" + k.trim() + "s?(?![a-z0-9])"); if (re.test(t)) { names.push({ cert: c }); t = t.replace(re, " ~ "); } });
      for (const [p, tag] of PHRASES) { const re = plural(p); if (re.test(t)) { t = t.replace(re, " ~ "); const words = p === "data 360" || p === "data cloud" ? "data cloud" : tag === "Salesforce Admin" ? "administrator" : tag === "Agent Force" ? "agentforce" : tag === "Salesforce Marketing Cloud" ? "marketing cloud" : tag.startsWith("Mulesoft") ? "mulesoft" : p; names.push({ has: words }); } }
      (t.match(/\b(?:salesforce|databricks|azure|microsoft|copado|scrum|omnistudio|dbt|oracle|google|pmp|admin|administrator|architect|consultant|developer|slack|nonprofit)s?\b/g) || []).forEach((w) => { names.push({ has: w.replace(/s$/, w === "salesforce" ? "s" : "").replace(/^admin$/, "administrator").replace(/^microsoft$/, "azure") }); t = t.replace(w, "~"); });
      return t;
    };
    let after = s.slice(m.index), before = s.slice(0, m.index);
    const stop = /\b(?:in (?:brazil|mexico|colombia|argentina|spain|poland|portugal|europe|latam)|who|living|based|located|contacted|and (?!data|marketing))\b/.exec(after), tail = stop ? after.slice(stop.index) : "";
    after = grab(stop ? after.slice(0, stop.index) : after) + tail;
    if (!names.length) before = grab(before);
    s = before.replace(/\bsalesforce [ ~]*$/, "~ ") + after;
    const uniq = names.filter((n) => n.has !== "salesforce" || names.length === 1);
    f.push({ type: "cert", any: uniq });
  }

  // where
  for (const [label, re] of REGION_WORDS) if (take(re)) f.push({ type: "place", region: label });
  // A country, however it's written ("Brasil", "Czech Republic"), finds everyone there even when their location only names a city.
  const country = [];
  for (const [said, name] of SAID) if (take(new RegExp("(?<![a-z0-9])" + esc(said) + "(?![a-z0-9])")) && !country.includes(name)) country.push(name);
  const places = new Set();
  people.forEach((p) => flat(p.location).split(/,| area| province|greater /).map((x) => x.trim()).filter((x) => x.length > 3).forEach((x) => places.add(x)));
  const found = [...places].sort((a, b) => b.length - a.length).filter((x) => { const re = word(x); if (!re.test(s)) return false; s = s.replace(re, " ~ "); return true; });
  if (found.length || country.length) f.push({ type: "place", any: found, country });

  // where they are with us
  const stages = STAGES.filter((x) => { const re = new RegExp("\\b" + flat(x) + "\\b"); if (!re.test(s)) return false; s = s.replace(re, "~"); return true; });
  if (stages.length) f.push({ type: "stage", any: stages });
  if (take(/\b(?:cleared|ok|okay)(?: to share)?\b/)) f.push({ type: "flag", flag: "share" });
  if (take(/\bfreelancers?\b|\bfreelance\b|\bcontractors?\b/)) f.push({ type: "word", any: ["freelance"], label: "freelance" });
  if (take(/\b(?:with |have |has )?(?:an? )?(?:rates?|salary|salaries)\b/)) f.push({ type: "flag", flag: "rate" });
  if (take(/\b(?:without|no|missing) (?:an? )?(?:cv|resume|pdf)s?\b/)) f.push({ type: "flag", flag: "nocv" });

  // tags; "or" between two makes them alternatives, otherwise a person needs each of them
  const plain = s, tags = subjects();
  let g = null;
  tags.forEach((t, i) => { if (i && /\bor\b/.test(plain.slice(tags[i - 1].at, t.at))) g.any.push(t.tag); else f.push((g = { type: "tag", any: [t.tag] })); });
  if (take(DEV_ASKED)) f.push({ type: "job", job: "Developer" });
  s.replace(/~+/g, " ").split(/[^a-z0-9+#.]+/).map((w) => w.replace(/^\.+|\.+$/g, "")).filter((w) => w.length > 1 && !STOP.has(w)).forEach((w) => f.push({ type: "word", any: [w] }));
  return f.map(clean).filter(Boolean);
}

// Filters also come back from the page after one is taken off, so check them like any other input.
const list = (a, max) => (Array.isArray(a) ? a : []).slice(0, 12).map((x) => String(x).slice(0, max || 80));
function clean(f) {
  if (!f || typeof f !== "object") return null;
  const or = (a) => a.join(" or "), date = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? d : "");
  const nice = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const cap = (s) => s.replace(/(^|[\s(-])\p{L}/gu, (x) => x.toUpperCase());
  if (f.type === "tag") { const any = list(f.any).filter((t) => T.TAGS.includes(t)); return any.length ? { type: "tag", any, label: or(any) } : null; }
  if (f.type === "cert") {
    const any = (Array.isArray(f.any) ? f.any : []).slice(0, 12).map((x) => (x && T.CERTS.includes(x.cert) ? { cert: x.cert } : x && x.has ? { has: flat(x.has).slice(0, 60) } : null)).filter(Boolean);
    return { type: "cert", any, label: any.length ? "Certificate: " + or(any.map((x) => x.cert || (x.has.length < 5 ? x.has.toUpperCase() : cap(x.has)))) : "Has a certificate" };
  }
  if (f.type === "contact" && ["yes", "never", "replied", "noreply"].includes(f.how)) {
    const about = (Array.isArray(f.about) ? f.about : []).slice(0, 12).map((x) => (x && T.TAGS.includes(x.tag) ? { tag: x.tag } : x && x.word ? { word: flat(x.word).slice(0, 60) } : null)).filter(Boolean);
    const by = /^(me|john|kai|brian)$/.test(f.by || "") ? f.by : "", since = date(f.since);
    return { type: "contact", how: f.how, about, by, since, label: { yes: "Contacted", never: "Never contacted", replied: "Replied", noreply: "Hasn't replied" }[f.how] + (about.length ? " about " + or(about.map((x) => x.tag || x.word)) : "") + (by ? " by " + (by === "me" ? "me" : cap(by)) : "") + (since ? " since " + nice(since) : "") };
  }
  if (f.type === "added" && date(f.since)) return { type: "added", since: f.since, label: "Added since " + nice(f.since) };
  if (f.type === "place") { if (REGIONS.includes(f.region)) return { type: "place", region: f.region, label: "In " + f.region }; const any = list(f.any).map(flat), country = list(f.country).filter((x) => SAID.some((y) => y[1] === x)); return any.length || country.length ? { type: "place", any, country, label: "In " + or(country.concat(any.map(cap))) } : null; }
  if (f.type === "stage") { const any = list(f.any).filter((x) => STAGES.includes(x)); return any.length ? { type: "stage", any, label: "Stage: " + or(any) } : null; }
  if (f.type === "flag") { const label = { share: "OK to share", rate: "Rate known or mentioned", nocv: "No CV or LinkedIn PDF" }[f.flag]; return label ? { type: "flag", flag: f.flag, label } : null; }
  if (f.type === "job") return f.job === "Developer" ? { type: "job", job: "Developer", label: "Developer" } : null;
  if (f.type === "word") { const any = list(f.any, 60).map(flat).filter(Boolean); return any.length ? { type: "word", any, label: "“" + or(any) + "”" } : null; }
  return null;
}

const snippet = (text, re) => { const s = String(text || "").replace(/\s+/g, " "), m = re.exec(flat(s)); if (!m) return s.slice(0, 120); const a = Math.max(0, m.index - 50), z = Math.min(s.length, m.index + m[0].length + 60); return (a ? "…" : "") + s.slice(a, z).trim() + (z < s.length ? "…" : ""); };
const nice = (d) => (d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) + (d.slice(0, 4) !== String(new Date().getFullYear()) ? " " + d.slice(0, 4) : "") : "");
const TALK = new Set(["LinkedIn message", "Email", "WhatsApp", "Call", "Put forward"]);

// Says whether one person passes one filter, and why.
function test(f, p, me) {
  const yes = (why) => ({ ok: true, why }), no = { ok: false };
  if (f.type === "tag") { const t = f.any.find((x) => p.tags.includes(x)); return t ? yes("") : no; }
  if (f.type === "cert") {
    const hits = p.certs.filter((c) => !f.any.length || f.any.some((x) => (x.cert ? c === x.cert : x.has === "salesforce" ? !/aws|databricks|snowflake|azure|copado|dbt|pmp|scrum|product owner|mulesoft/i.test(c) : flat(c).includes(x.has))));
    return hits.length ? yes((hits.length === 1 ? "Certificate: " : "Certificates: ") + hits.slice(0, 4).join(", ") + (hits.length > 4 ? " and " + (hits.length - 4) + " more" : "")) : no;
  }
  if (f.type === "place") { const l = flat(p.location); if (f.region ? regionOf(p.country) === f.region : f.country.includes(p.country) || f.any.some((x) => l.includes(x))) return yes("");
    return { ok: false, unsure: f.region || f.country.length ? !p.country : !l }; }
  if (f.type === "stage") return f.any.includes(p.stage) ? yes("") : no;
  if (f.type === "added") return p.added >= f.since ? yes("Added " + nice(p.added)) : no;
  if (f.type === "flag") {
    if (f.flag === "share") return p.share ? yes("") : no;
    if (f.flag === "nocv") return p.hasCv ? no : yes("");
    const r = p.glance.facts.find((x) => x.label === "Rate"); // rate
    return r ? yes("Rate: " + r.value) : p.glance.rateHint ? yes("They wrote on " + nice(p.glance.rateHint.date) + ": “" + p.glance.rateHint.text + "”") : no;
  }
  if (f.type === "job") return isDev(p) ? yes("") : no;
  if (f.type === "word") {
    for (const w of f.any) { const re = word(w); if (re.test(p.top)) return yes(""); const hit = p.long.find((x) => re.test(flat(x[1]))); if (hit) return yes(hit[0] + ": “" + snippet(hit[1], re) + "”"); }
    return no;
  }
  // contact
  const by = f.by === "me" ? me : f.by ? f.by + "@" : "", mine = (a) => !by || a.author.startsWith(by), recent = (a) => !f.since || a.date >= f.since;
  const talk = p.acts.filter((a) => TALK.has(a.type));
  if (f.how === "never") return talk.some((a) => mine(a) && recent(a)) ? no : yes(p.last ? "Last contact " + nice(p.last) : "No contact logged");
  const out = talk.filter((a) => a.direction !== "Inbound" && mine(a) && recent(a)), inn = talk.filter((a) => a.direction === "Inbound" && recent(a));
  if (f.how === "replied" && !inn.length) return no;
  if (f.how === "noreply" && (!out.length || inn.length)) return no;
  if (f.how === "yes" && !out.length) return no;
  if (!f.about.length) { const a = f.how === "replied" ? inn[0] : out[0]; return yes((f.how === "replied" ? "Last reply " : "Last message ") + nice(a.date)); }
  for (const x of f.about) {
    const re = x.tag ? T.RULE[x.tag][1] : word(x.word), name = x.tag || x.word;
    const a = out.find((o) => re.test(flat(o.summary)));
    if (a) return yes(nice(a.date) + ": “" + snippet(a.summary, re) + "”");
    const role = p.roles.find((r) => (x.tag ? T.forRole(r).includes(x.tag) : re.test(flat(r.title + " " + r.skills))));
    if (role) return yes("Contacted, and " + role.how + " " + role.title + (role.company ? " at " + role.company : "") + " (" + name + ")");
  }
  return no;
}

async function people(pool) {
  const [t, acts, files, calls, matches, ed] = await Promise.all([
    pool.query("select * from talent order by created_at desc, id"),
    pool.query("select talent_id, type, direction, summary, activity_date, author from talent_activities order by activity_date desc, created_at desc"),
    pool.query("select talent_id from talent_files where kind in ('CV','LinkedIn PDF')"),
    pool.query("select s.*, l.company from screenings s left join leads l on l.id = s.lead_id order by s.call_date desc nulls last, s.updated_at desc"),
    pool.query("select m.talent_id, m.job_title, m.status, l.company, l.required_skills, l.role_type from talent_matches m join leads l on l.id = m.lead_id where m.status = 'added'"),
    tagging.edits(pool, "talent"),
  ]);
  const by = (rows) => { const o = {}; rows.forEach((r) => (o[r.talent_id] = o[r.talent_id] || []).push(r)); return o; };
  const A = by(acts.rows), F = by(files.rows), C = by(calls.rows), M = by(matches.rows);
  return t.rows.map((r) => {
    const v = tagging.read(r), tags = tagging.withEdits(v.tags, ed[r.id]), a = A[r.id] || [], c = C[r.id] || [];
    return { id: r.id, name: r.name, headline: r.headline, location: r.location, country: countryOf(r.location), linkedin: r.linkedin, stage: STAGES.includes(r.stage) ? r.stage : "Sourced", tags, certs: v.certs, added: day(r.created_at), last: day(r.last_contacted), share: !!r.ok_to_share, hasCv: !!F[r.id],
      glance: tagging.glance(r, tags, v.certs, a, c),
      acts: a.map((x) => ({ type: x.type, direction: x.direction, summary: x.summary, date: day(x.activity_date), author: String(x.author || "").toLowerCase() })),
      roles: c.map((x) => ({ how: "had a call sheet for", title: x.role_title, skills: "", roleType: "", company: x.company || "" })).concat((M[r.id] || []).map((x) => ({ how: "was put forward for", title: x.job_title, skills: "", roleType: x.role_type || "", company: x.company }))),
      top: flat([r.name, r.headline, r.location, countryOf(r.location), r.practice, r.seniority, r.availability].concat(r.skills || [], v.certs, tags).join(" , ")),
      long: [["Notes", r.notes], ["Summary", r.summary]].concat(a.filter((x) => !TALK.has(x.type)).map((x) => ["Note, " + nice(day(x.activity_date)), x.summary]), [["On their profile", r.source_text]]).filter((x) => x[1]) };
  });
}

// body: { q } for words, or { filters } after one was changed on the page.
async function find(pool, body, me, today) {
  body = body || {}; today = today || new Date().toISOString().slice(0, 10);
  const all = await people(pool);
  const filters = Array.isArray(body.filters) ? body.filters.slice(0, 20).map(clean).filter(Boolean) : parse(String(body.q || "").slice(0, 300), all, today);
  if (!filters.length) return { filters, items: [], total: all.length };
  // "Greater Buenos Aires (Argentina)": so it's clear why they came up.
  const at = (p) => (p.country && p.location && !SAID.some((x) => x[1] === p.country && flat(p.location).includes(x[0])) ? p.location + " (" + p.country + ")" : p.location);
  const items = [], unsure = [];
  all.forEach((p) => {
    const r = filters.map((f) => test(f, p, String(me || "").toLowerCase()));
    if (r.every((x) => x.ok)) items.push({ id: p.id, name: p.name, headline: p.headline, location: at(p), linkedin: p.linkedin, stage: p.stage, tags: p.tags, last: p.last, why: r.map((x) => x.why).filter(Boolean),
      rank: filters.reduce((n, f) => n + (f.type === "tag" ? Math.min(...f.any.map((t) => p.tags.indexOf(t)).filter((i) => i !== -1)) : f.type === "job" ? (DEV.test(flat(p.headline).split("|")[0]) ? 0 : 1) : 0), 0) });
    // Fits everything else, but nobody can tell where they are: say so instead of leaving them out silently.
    else if (r.every((x) => x.ok || x.unsure)) unsure.push({ id: p.id, name: p.name, location: p.location });
  });
  items.sort((a, b) => a.rank - b.rank || String(b.last).localeCompare(String(a.last)) || a.name.localeCompare(b.name));
  // When nobody passes everything, say what each part finds by itself.
  const alone = items.length || filters.length < 2 ? [] : filters.map((f) => ({ label: f.label, n: all.filter((p) => test(f, p, me).ok).length }));
  return { filters, items, unsure, total: all.length, alone };
}
module.exports = { parse, find, clean };
