// The candidate side of the Chrome extension: suggested jobs (pure rules), then journey, messages and
// matches against a real database:  TEST_DATABASE_URL=postgres://... node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const X = require("../server/extcandidate");

const role = (o) => Object.assign({ leadId: o.company, status: "Contacted", url: "https://x/" + o.company, posted: "2026-12-01", roleType: "Salesforce Consultant", text: "" }, o);
const MC = role({ company: "MC Co", title: "Marketing Cloud Next Technical Architect", text: "Remote (US), Marketing Cloud Next, Data 360, AMPscript" });
const DATA = role({ company: "Data Co", title: "Sr. Data Engineer (Databricks)", roleType: "Data Engineer (Databricks)", text: "Databricks, Spark, Python" });
const INDIA = role({ company: "Pune Co", title: "Marketing Cloud Consultant", text: "Pune, India, Marketing Cloud, AMPscript" });
const DEV = role({ company: "Dev Co", title: "Salesforce Developer", roleType: "Salesforce Developer", text: "Apex, LWC, Flow" });
const ALL = [MC, DATA, INDIA, DEV];
const names = (p, stored) => X.rank(X.readPerson(p), ALL, stored || [], "2026-12-29").map((r) => r.company);

test("suggested jobs fit the person", () => {
  const architect = { headline: "Marketing Cloud Architect", skills: ["Marketing Cloud Next", "AMPscript", "Data 360"], location: "Warsaw, Poland" };
  assert.deepStrictEqual(names(architect), ["MC Co"]); // not data, not India, not a pure developer job
  assert.deepStrictEqual(names({ headline: "Senior Data Engineer", text: "Databricks Spark Python" }), ["Data Co"]);
  assert.deepStrictEqual(names({ headline: "Salesforce Developer", text: "Apex LWC Flow" }), ["Dev Co"]);
  assert.deepStrictEqual(names({ headline: "Private chef", text: "pasta, marketing" }), []);
  const stored = (status) => [{ id: "m", lead_id: "MC Co", job_title: MC.title, job_url: MC.url, score: 71, reasons: "r", gaps: "", status }];
  assert.deepStrictEqual(names(architect, stored("dismissed")), []);
  assert.deepStrictEqual(names(architect, stored("added")), []);
  assert.strictEqual(X.rank(X.readPerson(architect), ALL, stored("suggested"), "2026-12-29")[0].score, 71);
});

const DB = process.env.TEST_DATABASE_URL;
test("journey, messages and matches", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: DB, ssl: false });
  t.after(() => pool.end());
  await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
  await require("../server/ext").ensureSchema(pool);
  const n = Date.now(), id = "tal-x" + n, lead = "lead-x" + n;
  t.after(() => pool.query("delete from leads where id = $1", [lead]).catch(() => {}));
  await pool.query("insert into leads (id, company, status, job_title, job_url, role_type, required_skills) values ($1,'Ext Co','Contacted','Marketing Cloud Architect',$2,'Salesforce Consultant','Marketing Cloud, AMPscript, Journey Builder')", [lead, "https://x/" + n]);
  await pool.query("insert into talent (id, name, headline, linkedin, stage) values ($1,$2,'Marketing Cloud Architect',$3,'Vetted')", [id, "Zoë Test" + n, "https://www.linkedin.com/in/zoe-" + n + "/"]);

  const chat = [{ direction: "Outbound", text: "How's it going?", date: "2026-12-05" }, { direction: "Inbound", text: "Good\n thanks", date: "2026-12-06" }, { direction: "Outbound", text: "ok" }, { direction: "Outbound", text: "ok" }];
  let r = await X.saveMessages(pool, id, { messages: chat });
  assert.strictEqual(r.saved, 4); // the same words twice are two messages
  r = await X.saveMessages(pool, id, { messages: chat.concat({ direction: "Inbound", text: "New one" }) });
  assert.strictEqual(r.saved, 1); // only what Radar didn't have
  assert.strictEqual(r.talent.messages[0].text, "New one");
  assert.strictEqual(r.talent.messages.at(-1).date, "2026-12-05");
  await assert.rejects(X.saveMessages(pool, id, { messages: [] }), { status: 400 });
  await assert.rejects(X.saveMessages(pool, "nobody", { messages: chat }), { status: 404 });

  let j = await X.addNote(pool, id, { text: " Prefers mornings " });
  assert.strictEqual(j.notes[0].text, "Prefers mornings");
  assert.strictEqual(j.messageCount, 5); // notes aren't messages
  assert.deepStrictEqual(j.urgent, []);
  await require("../server/talent").addActivity(pool, j.id, { type: "Note", summary: "Free from March only", pinned: true });
  const uj = await X.journey(pool, j.id);
  assert.deepStrictEqual(uj.urgent.map((n) => n.text), ["Free from March only"]);
  await pool.query("delete from talent_activities where id = $1", [uj.urgent[0].id]);
  j = await X.setAbout(pool, id, { text: "Likes remote", was: "" });
  assert.strictEqual(j.about, "Likes remote");
  await assert.rejects(X.setAbout(pool, id, { text: "Old tab", was: "" }), { status: 409 }); // never over a colleague's edit
  await assert.rejects(X.addNote(pool, id, { text: "  " }), { status: 400 });
  await assert.rejects(X.addNote(pool, "nobody", { text: "x" }), { status: 404 });
  assert.strictEqual(j.needsCv, true);
  j = await X.addFile(pool, id, { name: "cv.pdf", kind: "auto", body: Buffer.from("%PDF-1.4"), email: "kai@nimbl.ai" });
  assert.deepStrictEqual([j.files[0].name, j.files[0].kind, j.files[0].author, j.needsCv], ["cv.pdf", "CV", "kai@nimbl.ai", false]);
  await assert.rejects(X.addFile(pool, id, { name: "x.exe", kind: "CV", body: Buffer.from("x") }), { status: 400 });

  const { nimblPdf } = require("../server/nimblcv"), { linkedinPdf } = require("./linkedin-pdf");
  assert.strictEqual((await nimblPdf(pool, id, {})).status, 422); // the CV above isn't a LinkedIn PDF
  // People who could suit a company's open jobs: a match shows, one marked "not a match" doesn't come back.
  await pool.query("insert into leads (id, company, status, job_title, job_url, role_type, required_skills) values ($1,'Ideas Co','Contacted','Marketing Cloud Developer',$2,'Salesforce Developer','Marketing Cloud, AMPscript, SSJS')", ["ideas" + n, "https://j/ideas" + n]);
  await pool.query("insert into talent (id, name, headline, location, stage) values ($1,'Ida Match','Salesforce Marketing Cloud Developer | AMPscript','Lima, Peru','Sourced')", ["ida" + n]);
  const could = async () => { const j = (await X.suggestPeople(pool, "ideas" + n)).jobs; return [j.length, j[0].roleId, j[0].items.some((x) => x.talentId === "ida" + n)]; };
  assert.deepStrictEqual(await could(), [1, "", true]);
  await X.markRole(pool, "ida" + n, { how: "dismissed", leadId: "ideas" + n, url: "https://j/ideas" + n, jobTitle: "Marketing Cloud Developer", score: 80 });
  assert.deepStrictEqual(await could(), [1, "", false]);
  await pool.query("delete from talent where id = $1", ["ida" + n]); await pool.query("delete from leads where id = $1", ["ideas" + n]);
  // A hidden null character (some CVs have them) used to stop the upload with an error.
  await X.addFile(pool, id, { name: "odd.txt", kind: "CV", body: Buffer.from("Marketing Cloud\u0000 consultant. ".repeat(20)) });
  assert.match((await pool.query("select source_text from talent where id = $1", [id])).rows[0].source_text, /^Marketing Cloud consultant/);
  // The same file twice is kept once, and one can be deleted (only from the person it belongs to).
  const same = { name: "odd (1).txt", kind: "CV", body: Buffer.from("Marketing Cloud\u0000 consultant. ".repeat(20)) }, twice = await X.addFile(pool, id, same);
  assert.deepStrictEqual([twice.already, twice.files.filter((f) => /^odd/.test(f.name)).length], [true, 1]);
  const odd = twice.files.find((f) => /^odd/.test(f.name)).id;
  await assert.rejects(X.deleteFile(pool, "someone-else", odd), { status: 404 });
  assert.ok(!(await X.deleteFile(pool, id, odd)).files.some((f) => f.id === odd));
  await X.addFile(pool, id, { name: "Profile.pdf", kind: "LinkedIn PDF", body: await linkedinPdf() });
  assert.match((await nimblPdf(pool, id, {})).error, /Jane Example's/); // somebody else's PDF is refused
  j = await X.addFile(pool, id, { name: "Profile (1).pdf", kind: "auto", body: await linkedinPdf({ name: "Zoë Test" + n }) });
  assert.strictEqual(j.pdfReady, true);
  assert.strictEqual(j.savedAs, "LinkedIn PDF");
  assert.strictEqual((await nimblPdf(pool, id, { named: true })).name, "Nimbl.ai - Zoë Test" + n);
  assert.ok((await nimblPdf(pool, id, {})).pdf.length > 5000);
  assert.match((await pool.query("select source_text from talent where id = $1", [id])).rows[0].source_text, /Lead Developer/); // job matching reads the PDF

  assert.strictEqual(await X.setFileKind(pool, j.files[0].id, "Other"), id);
  assert.strictEqual((await X.journey(pool, id)).files.find((f) => f.id === j.files[0].id).kind, "Other");
  await assert.rejects(X.setFileKind(pool, j.files[0].id, "Nonsense"), { status: 400 });
  await assert.rejects(X.setFileKind(pool, "nope", "CV"), { status: 404 });

  let s = await X.suggestRoles(pool, { talentId: id });
  const hit = s.items.find((x) => x.leadId === lead);
  assert.ok(hit);
  await X.markRole(pool, id, { leadId: lead, url: hit.url, jobTitle: hit.jobTitle, score: hit.score, how: "dismissed" });
  s = await X.suggestRoles(pool, { talentId: id });
  assert.ok(!s.items.some((x) => x.leadId === lead));

  const L = await require("../server/ext").lookup(pool, { linkedin: "https://www.linkedin.com/in/zoe-" + n });
  assert.strictEqual(L.talent.stage, "Vetted");
  assert.strictEqual(L.contact, null);
  assert.strictEqual((await require("../server/ext").lookup(pool, { linkedin: "", name: "zoe test" + n })).talent.id, id); // from messages: name only
  assert.ok((await X.search(pool, "zoe test" + n)).items.some((h) => h.id === id));
  { const q = "qs" + n; for (const [i, l, h] of [["1", "Greater Buenos Aires", "Salesforce Developer"], ["2", "Lima, Peru", "Salesforce Developer"], ["3", "Rosario, Argentina", "Learning & Development"]]) await pool.query("insert into talent (id, name, location, headline) values ($1,$2,$3,$4)", [q + i, q + " " + i, l, h]);
    const r = await X.search(pool, "dev in Argentina", "john@nimbl.ai"); assert.deepStrictEqual(r.understood, ["In Argentina", "Developer"]); assert.deepStrictEqual(r.items.filter((h) => h.id.startsWith(q)).map((h) => h.id), [q + "1"]);
    const part = await X.search(pool, q.slice(0, -1)); assert.ok(part.items.length === 3 && !part.understood.length, "half a name still works"); await pool.query("delete from talent where id like $1", [q + "%"]); }
  assert.ok((await X.home(pool)).talent.toAnswer.some((p) => p.id === id));
});
