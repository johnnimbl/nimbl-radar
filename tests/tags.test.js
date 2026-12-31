// Tags, summaries and searching in plain words.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const T = require("../public/tags");
const { parse } = require("../server/talentsearch");
const DB = process.env.TEST_DATABASE_URL;

test("tags for people and roles", () => {
  const p = (headline, text, skills) => T.forPerson({ headline, text, skills });
  assert.deepStrictEqual(p("Salesforce Marketing Cloud Developer", ""), ["Salesforce Marketing Cloud"], "not an Apex developer");
  assert.deepStrictEqual(p("Data Engineer | AWS | Python", "java java"), ["Python", "Data Engineer", "AWS"], "two mentions of Java prove nothing");
  assert.ok(!p("Full Stack Marketer", "").includes("Full Stack Engineer"));
  assert.ok(!p("React Native developer", "").includes("React") && p("React Native developer", "").includes("React Native"));
  assert.ok(p("Senior engineer | React, Python & Go", "").includes("Golang"));
  assert.ok(!p("MuleSoft Solutions Architect", "mulesoft ".repeat(9)).includes("Mulesoft Developer"));
  assert.deepStrictEqual(T.forRole({ title: "Salesforce Solution Architect (CPQ / Revenue Cloud)", roleType: "Salesforce Consultant", skills: "" }), ["Salesforce SA", "CPQ"]);
  assert.ok(p("Salesforce Senior Administrator | Salesforce Certified", "").includes("Salesforce Admin") && !p("Marketing Cloud Administrator", "").includes("Salesforce Admin"));
  assert.deepStrictEqual(T.forRole({ title: "Lead Data Engineer (Databricks)", roleType: "Data Engineer (Databricks)", skills: "" }), ["Data Engineer", "Databricks"]);
  assert.deepStrictEqual(T.forRole({ title: "Solutions Engineer", roleType: "Forward Deployed Engineer", skills: "Python" }), ["Python", "Forward Deployed Engineer"]);
  assert.deepStrictEqual(T.withEdits(["CPQ", "LWC"], { add: ["Java", "Made up"], del: ["CPQ"] }), ["Java", "LWC"]);
  const c = T.certsFor({ headline: "", certifications: ["Marketing Cloud Next Consultant (Dec 2026)"], text: "Salesforce Certified Platform\nDeveloper I. Salesforce Certified Data 360 Consultant. Worked as a system administrator and Sales Cloud Consultant." });
  assert.deepStrictEqual(c, ["Marketing Cloud Next Consultant", "Platform Developer I", "Data Cloud Consultant"], "a job title isn't a certificate");
});

test("questions in plain words", () => {
  const ppl = [{ location: "Curitiba, Paraná, Brazil" }, { location: "Mexico City, Mexico" }], ask = (q) => parse(q, ppl, "2026-12-29").map((f) => f.label);
  assert.deepStrictEqual(ask("candidates who I contacted for roles surrounding CPQ"), ["Contacted about CPQ"]);
  assert.deepStrictEqual(ask("contacted about marketing cloud by Kai in the last 3 months in Brazil"), ["Contacted about Salesforce Marketing Cloud by Kai since 29 Sept 2026", "In Brazil"]);
  assert.deepStrictEqual(ask("Platform Developer II certified people in Mexico"), ["Certificate: Platform Developer II", "In Mexico"]);
  assert.deepStrictEqual(ask("Java or Python"), ["Java or Python"]); assert.deepStrictEqual(ask("Java and Python"), ["Java", "Python"]);
  assert.deepStrictEqual(ask("who hasn't replied"), ["Hasn't replied"]); assert.deepStrictEqual(ask("never contacted"), ["Never contacted"]);
  assert.deepStrictEqual(ask("Contacted about Marketing Cloud, never replied"), ["Hasn't replied about Salesforce Marketing Cloud"]);
  assert.deepStrictEqual(ask("change managers in Mexico"), ["In Mexico", "Change Management"]);
  assert.deepStrictEqual(ask("prosci certified"), ["Certificate: Prosci"]);
  { const p = (headline, text) => T.forPerson({ headline, text, skills: [] }).includes("Change Management");
    assert.ok(p("HR Leader & Change Management Consultant", "") && p("Learning Designer | Prosci Certified", "") && p("Instructional Designer | Learning & Change Lead", "") && p("Consultora", "Gesti\u00f3n del cambio. ".repeat(5)));
    assert.ok(!p("Salesforce Business Analyst", "change management twice, change management") && !p("Developer", "change the lead status")); }
  assert.deepStrictEqual(ask("BA romania"), ["In Romania", "Salesforce Consultant / BA"]);
  assert.deepStrictEqual(ask("someone who is a dev in Colombia"), ["In Colombia", "Developer"]);
  assert.deepStrictEqual(ask("java devs in Brasil or Czech Republic"), ["In Czechia or Brazil", "Java", "Developer"]);
  assert.deepStrictEqual(ask("salesforce dev in Curitiba"), ["In Curitiba", "Salesforce Developer"]);
  assert.deepStrictEqual(ask("(((  or and ???"), []);
});

test("search, edits and summaries against a database", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const pool = new Pool({ connectionString: DB, ssl: false }); t.after(() => pool.end());
  await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
  await require("../server/ext").ensureSchema(pool);
  const talent = require("../server/talent"), tags = require("../server/tags"), { find } = require("../server/talentsearch"), x = "tag" + Date.now(), a = x + "a", b = x + "b", me = "john@nimbl.ai";
  await pool.query("insert into talent (id, name, headline, location, source_text, english) values ($1,'Ana Uno','Salesforce CPQ Specialist, 7+ years','" + x + "land','Salesforce Certified CPQ Specialist','Not checked'), ($2,'Beto Dos','Salesforce Developer','" + x + "land','','')", [a, b]);
  await pool.query("insert into talent_activities (talent_id, type, direction, summary, activity_date, author) values ($1,'LinkedIn message','Outbound','A CPQ role for a US client','2026-12-01',$3), ($1,'LinkedIn message','Inbound','My rate is 45 USD per hour','2026-12-02',$3), ($2,'LinkedIn message','Outbound','A developer role','2026-12-03','kai@nimbl.ai'), ($2,'Note','Outbound','Asked Beto about CPQ','2026-12-03',$3)", [a, b, me]);
  const names = async (q) => (await find(pool, typeof q === "string" ? { q: q + " " + x + "land" } : q, me, "2026-12-29")).items.map((i) => i.name);
  assert.deepStrictEqual(await names("contacted about CPQ"), ["Ana Uno"], "a note about somebody isn't contact with them");
  assert.deepStrictEqual(await names("contacted by me"), ["Ana Uno"]); assert.deepStrictEqual(await names("contacted by kai"), ["Beto Dos"]);
  assert.deepStrictEqual(await names("cpq certificate"), ["Ana Uno"]); assert.deepStrictEqual(await names("hasn't replied"), ["Beto Dos"]);
  assert.deepStrictEqual(await names("with a rate"), ["Ana Uno"]);
  const none = await find(pool, { q: "cpq java " + x + "land" }, me); assert.deepStrictEqual(none.alone.map((y) => [y.label, y.n]).slice(1), [["CPQ", 1], ["Java", 0]]);
  assert.deepStrictEqual((await find(pool, { filters: [{ type: "tag", any: ["<b>"] }, { type: "nope" }, null] }, me)).items, [], "bad filters are ignored");

  let p = await talent.getTalent(pool, a);
  assert.strictEqual(p.glance.text, p.headline + "\nStrengths:\n- 7+ years of experience\n- Strongest in CPQ\n- Certified: CPQ Specialist");
  assert.match(p.glance.rateHint.text, /45 USD per hour/); assert.deepStrictEqual(p.glance.facts, []);
  await tags.setTag(pool, "talent", a, { tag: "Java", on: true }); await tags.setTag(pool, "talent", a, { tag: "CPQ", on: false });
  await assert.rejects(tags.setTag(pool, "talent", a, { tag: "Nope", on: true }), /isn't one/);
  p = await talent.getTalent(pool, a); assert.deepStrictEqual(p.tags, ["Java"]);
  await pool.query("insert into screenings (id, talent_id, role_title, interviewer, call_date, status, outcome) values ($1,$1,'CPQ Dev','Kai','2026-12-10','done',$2)", [a, JSON.stringify({ salary: "$50/h", summary: "Strong on pricing rules.", notice: "2 weeks" })]);
  p = await talent.updateTalent(pool, a, { summary: "Best CPQ person we know." });
  assert.strictEqual(p.glance.text, "Best CPQ person we know."); assert.strictEqual(p.glance.call.text, "Strong on pricing rules."); assert.strictEqual(p.glance.rateHint, null);
  assert.deepStrictEqual(p.glance.facts.slice(0, 2), [{ label: "Rate", value: "$50/h", call: true }, { label: "Notice", value: "2 weeks", call: true }]);
  await talent.eraseTalent(pool, a); assert.strictEqual((await pool.query("select 1 from tag_edits where item_id = $1", [a])).rowCount, 0);
});

test("someone outside Salesforce still gets a summary from their LinkedIn PDF", () => {
  const { fromProfile, glance } = require("../server/tags");
  const pdf = "Contact\nana@example.com\nTop Skills\nDiseño gráfico\nMicrosoft Word\nMódulos de e-learning\nLanguages\nEspañol (Native or Bilingual)\nInglés (Full Professional)\nCertifications\nAI For Everyone\nAna Example\nSummary\nWith 6+ years in instructional design, I build courses.\nExperience\nExample Learning Co\nSenior Instructional Designer\nDecember 2024 - Present (2 years 1 month)\nArgentina\nLeading design.\n";
  assert.deepStrictEqual(fromProfile(pdf), { job: "Senior Instructional Designer at Example Learning Co, since 2024", years: 6, skills: ["Diseño gráfico", "Módulos de e-learning"], english: "Full professional" });
  const g = glance({ headline: "Instructional Designer", source_text: pdf }, [], [], [], []);
  assert.deepStrictEqual([g.parts.lead, g.parts.good, g.facts, g.written], ["Senior Instructional Designer at Example Learning Co, since 2024", ["6+ years of experience", "Top skills on LinkedIn: Diseño gráfico, Módulos de e-learning"], [{ label: "English", value: "Full professional", call: false, profile: true }], false]);
  assert.strictEqual(fromProfile("x\nExperiencia\nAcme\nPage 1 of 4\n\n5 años 8 meses\nArquitecto\nCRM\noctubre de 2021 - Present (5 años)\n").job, "Arquitecto CRM at Acme, since 2021");
  assert.deepStrictEqual(fromProfile(null), { job: "", years: 0, skills: [], english: "" });
});

test("long LinkedIn headlines are cut down to what they do", () => {
  const h = T.shortHeadline;
  assert.strictEqual(h("Salesforce Technical Architect || 14x Salesforce Certified || 5x Copado Certified || All Star Ranger || Software development"), "Salesforce Technical Architect · Software development");
  assert.strictEqual(h("8x Salesforce Certified | Senior Salesforce Administrator | Salesforce CPQ Specialist"), "Senior Salesforce Administrator · Salesforce CPQ Specialist");
  assert.strictEqual(h("Senior Consultant, Salesforce Marketing Cloud at IBM"), "Senior Consultant, Salesforce Marketing Cloud at IBM", "short ones stay as they are");
  assert.strictEqual(h("27X Salesforce Certified Architect"), "27X Salesforce Certified Architect"); assert.strictEqual(h(""), ""); assert.strictEqual(h(null), "");
  assert.ok(h("word ".repeat(60)).length <= 65);
});

test("summaries are laid out in short points, old paragraphs too", () => {
  const { parse } = require("../server/summary");
  assert.deepStrictEqual(parse("Architect, 9 years.\nStrengths:\n- led two teams\nTo check:\n- Conversational English"), { lead: "Architect, 9 years.", about: "", good: ["Led two teams"], check: ["Conversational English"], english: "" });
  assert.deepStrictEqual(parse("Ranked 1st of 15 for the role. Fit: ex-IBM; led a migration. Gaps: no AMPscript shown. Certifications not checked."), { lead: "", about: "Ranked 1st of 15 for the role.", good: ["Ex-IBM", "Led a migration"], check: ["No AMPscript shown", "Certifications not checked"], english: "" });
  const p = parse("Salesforce developer at a bank. Strong in Apex and LWC. Lists professional English. Started in June, so check his interest in moving.");
  assert.deepStrictEqual([p.lead, p.good, p.check, p.english], ["Salesforce developer at a bank.", ["Strong in Apex and LWC"], ["Started in June, so check his interest in moving"], "Professional"]);
  assert.deepStrictEqual(parse(""), { lead: "", about: "", good: [], check: [], english: "" });
});

test("recent searches, your roles and what the team looks for", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const { Pool } = require("pg"), { ensureSchema } = require("../server/ext"), S = require("../server/searches"), fs = require("fs"), path = require("path");
  const pool = new Pool({ connectionString: DB }), x = "s" + Date.now(), me = x + "@nimbl.ai", kai = x + "k@nimbl.ai";
  t.after(async () => { await pool.query("delete from talent_searches where author like $1", [x + "%"]); await pool.query("delete from talent_saved where author like $1", [x + "%"]); await pool.end(); });
  await pool.query(fs.readFileSync(path.join(__dirname, "../db/schema.sql"), "utf8")); await ensureSchema(pool);
  await S.log(pool, me, "CPQ " + x, 3); await S.log(pool, me.toUpperCase(), "  cpq  " + x, 4); await S.log(pool, me, "LWC " + x, 1);
  let l = await S.list(pool, me);
  assert.deepStrictEqual(l.recent.map((r) => [r.q, r.found]), [["LWC " + x, 1], ["CPQ " + x, 4]]); assert.strictEqual(l.saved, null);
  assert.ok(!l.team.some((r) => r.q.includes(x)), "a refresh isn't a second search");
  await S.log(pool, kai, "cpq " + x, 4); l = await S.list(pool, kai);
  assert.deepStrictEqual(l.recent.map((r) => r.q), ["cpq " + x], "only their own"); assert.strictEqual(l.team.find((r) => r.q.includes(x)).n, 2);
  l = await S.save(pool, me, ["CPQ " + x, "cpq  " + x, "", 5, "Data Engineer"]); assert.deepStrictEqual(l.saved, [{ q: "CPQ " + x, found: 4 }, { q: "Data Engineer", found: null }]);
  assert.strictEqual((await S.list(pool, kai)).saved, null); await assert.rejects(S.save(pool, me, "x"), { status: 400 });
  assert.deepStrictEqual((await S.forget(pool, me, "lwc " + x)).recent.map((r) => r.q), ["CPQ " + x]); assert.strictEqual((await S.forget(pool, me, "")).recent.length, 0);
  assert.strictEqual((await S.list(pool, kai)).recent.length, 1);
});

test("which country a location is in", () => {
  const { countryOf: c, regionOf: r } = require("../server/places");
  const want = { "Greater Buenos Aires": "Argentina", "Bogot\u00e1 D.C. Metropolitan Area": "Colombia", "Timisoara Metropolitan Area": "Romania", "Belgrade Metropolitan Area": "Serbia", "Barcelona, Venezuela": "Venezuela", "Belfast, Northern Ireland, United Kingdom": "United Kingdom", "Albuquerque, New Mexico, United States": "United States", "C\u00f3rdoba": "", "": "" };
  Object.entries(want).forEach(([l, x]) => assert.strictEqual(c(l), x, l));
  assert.ok(r("Serbia") === "Europe" && r("Mexico") === "Latin America" && r("India") === "" && r("") === "");
});

test("a country finds people saved with only a city, and says who can't be placed", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const pool = new Pool({ connectionString: DB, ssl: false }); t.after(() => pool.end());
  const { find } = require("../server/talentsearch"), x = "plc" + Date.now();
  const add = (n, l, h) => pool.query("insert into talent (id, name, location, headline) values ($1,$2,$3,$4)", [x + n, x + " " + n, l, h || "Software Engineer"]);
  t.after(() => 0); await add("a", "Bogot\u00e1 D.C. Metropolitan Area", "Senior Consultant | Developer"); await add("b", "Cali, Colombia"); await add("c", "C\u00f3rdoba"); await add("d", "Lima, Peru"); await add("e", "Colombia", "Learning & Development | eLearning Developer");
  const ask = async (q) => { const v = await find(pool, { q: q + " " + x }, "", "2026-12-31"); return [v.items.map((i) => i.name.slice(-1)).join(""), v.unsure.map((i) => i.name.slice(-1)).join("")]; };
  assert.deepStrictEqual(await ask("dev in Colombia"), ["ba", "c"]);
  assert.deepStrictEqual((await ask("latam devs"))[0].split("").sort().join(""), "abd");
  assert.deepStrictEqual(await ask("europe devs"), ["", "c"]);
  await pool.query("delete from talent where id like $1", [x + "%"]);
});
