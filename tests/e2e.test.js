// End to end against a real server and database:  TEST_DATABASE_URL=postgres://... node --test tests/*.test.js
// Use a throwaway database: the test creates the schema and writes to it.
const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const { PDFDocument, StandardFonts } = require("pdf-lib");

const DB = process.env.TEST_DATABASE_URL;
const PORT = 3999;
const BASE = "http://127.0.0.1:" + PORT;
const root = path.join(__dirname, "..");

// Laid out like LinkedIn's "Save to PDF": a left sidebar, then the name in the largest type.
async function linkedinPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const put = (lines, x, y, size) => lines.forEach((l, i) => page.drawText(l, { x, y: y - i * (size + 6), size, font }));
  put(["Contact", "www.linkedin.com/in/jane-example-123 (LinkedIn)", "jane@example.com", "Top Skills", "Apex", "Change Management", "Certifications", "Salesforce Certified Administrator"], 30, 750, 9);
  put(["Jane Example"], 230, 740, 24);
  put(["Senior Salesforce Consultant", "Bogota, Colombia", "Summary", "Ten years of delivery.", "Experience", "Acme"], 230, 710, 11);
  return Buffer.from(await doc.save());
}

test("notes, won-by, stickies, candidates and the extension API", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const pool = new Pool({ connectionString: DB, ssl: false });
  t.after(() => pool.end());
  await pool.query(fs.readFileSync(path.join(root, "db", "schema.sql"), "utf8"));
  const server = spawn(process.execPath, ["server/index.js"], { cwd: root, env: Object.assign({}, process.env, { DATABASE_URL: DB, PGSSL: "false", PORT: String(PORT), RADAR_TEST_USERS: "1", RADAR_NO_BACKGROUND: "1", NODE_ENV: "test", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" }), stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", (d) => { log += d; });
  server.stderr.on("data", (d) => { log += d; });
  t.after(() => server.kill());
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    await new Promise((r) => setTimeout(r, 200));
    up = await pool.query("select source_saved_at from job_descriptions limit 0").then(() => fetch(BASE + "/auth/me")).then((r) => r.ok, () => false);
  }
  assert.ok(up, "server didn't start:\n" + log);

  const call = async (method, url, body, headers) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(BASE + url, { method, headers: Object.assign({ "x-test-user": "kai@nimbl.ai", "content-type": raw ? "application/octet-stream" : "application/json" }, headers), body: raw ? body : body && JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const id = "lead-e2e-" + Date.now();
  const state = async () => (await call("GET", "/api/state")).data;
  const lead = async () => (await state()).leads.find((l) => l.id === id);
  const save = async (change) => {
    const s = await state();
    change(s.leads.find((l) => l.id === id));
    const r = await call("PUT", "/api/state", s);
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.data.conflicts, []);
  };

  const s0 = await state();
  s0.leads.push({ id, company: "E2E Co " + id, status: "Not Started", priority: "Medium", notes: [{ date: "2026-12-01", text: "Budget signed off" }], contacts: [{ id: id + "-c", name: "Sam Buyer", roles: [], activities: [] }], candidates: [] });
  assert.strictEqual((await call("PUT", "/api/state", s0)).status, 200);

  await t.test("won-by is set automatically and can be changed", async () => {
    await save((l) => { l.status = "Won"; });
    let l = await lead();
    assert.strictEqual(l.wonBy, "kai@nimbl.ai");
    assert.strictEqual(l.wonAt, new Date().toISOString().slice(0, 10));
    await save((x) => { x.wonBy = "Emiliano"; });
    assert.strictEqual((await lead()).wonBy, "Emiliano");
    await save((x) => { delete x.wonBy; x.priority = "High"; }); // a tab that doesn't know the field
    assert.strictEqual((await lead()).wonBy, "Emiliano");
  });
  await t.test("company note pins and unpins; older tabs keep the pin", async () => {
    await save((l) => { l.notes[0].pinned = true; });
    assert.strictEqual((await lead()).notes[0].pinned, true);
    await save((l) => { delete l.notes[0].pinned; l.priority = "Low"; });
    assert.strictEqual((await lead()).notes[0].pinned, true);
    await save((l) => { l.notes[0].pinned = false; });
    assert.strictEqual((await lead()).notes[0].pinned, false);
  });
  await t.test("contact sticky note saves, survives, and clears", async () => {
    await save((l) => { l.contacts[0].sticky = "Prefers mornings"; });
    await save((l) => { delete l.contacts[0].sticky; l.priority = "Medium"; });
    assert.strictEqual((await lead()).contacts[0].sticky, "Prefers mornings");
    await save((l) => { l.contacts[0].sticky = ""; });
    assert.strictEqual((await lead()).contacts[0].sticky, "");
  });

  const slug = "jane-example-123";
  await pool.query("delete from talent where linkedin ilike $1 or linkedin ilike '%sam-ext%'", ["%" + slug + "%"]);
  let talentId;
  await t.test("add a candidate from a LinkedIn PDF, once only", async () => {
    const read = await call("POST", "/api/talent/read", await linkedinPdf(), { "x-file-name": "Profile.pdf" });
    assert.strictEqual(read.status, 200, JSON.stringify(read.data));
    const f = read.data.fields;
    assert.strictEqual(f.name, "Jane Example");
    assert.strictEqual(f.headline, "Senior Salesforce Consultant");
    assert.strictEqual(f.location, "Bogota, Colombia");
    assert.strictEqual(f.linkedin, "https://www.linkedin.com/in/" + slug + "/");
    assert.strictEqual(f.email, "jane@example.com");
    assert.deepStrictEqual(f.skills, ["Apex", "Change Management"]);
    assert.deepStrictEqual(f.certifications, ["Salesforce Certified Administrator"]);
    const made = await call("POST", "/api/talent", Object.assign({}, f, { sourceText: read.data.text }));
    assert.strictEqual(made.status, 200, JSON.stringify(made.data));
    assert.strictEqual(made.data.stage, "New");
    assert.strictEqual(made.data.hasSourceText, true);
    talentId = made.data.id;
    const again = await call("POST", "/api/talent", f);
    assert.strictEqual(again.status, 409);
    assert.strictEqual(again.data.existingId, talentId);
  });
  await t.test("Talent note pins and unpins", async () => {
    const a = await call("POST", "/api/talent/" + talentId + "/activities", { type: "Note", summary: "Only wants remote", pinned: true });
    const act = a.data.activities.find((x) => x.summary === "Only wants remote");
    assert.strictEqual(act.pinned, true);
    const u = await call("PUT", "/api/talent-activities/" + act.id, { pinned: false });
    assert.strictEqual(u.data.activities.find((x) => x.id === act.id).pinned, false);
  });
  await t.test("extension saves a candidate and lookup reports them", async () => {
    const key = (await call("POST", "/api/extension-keys", { label: "e2e" })).data.key;
    const auth = { authorization: "Bearer " + key };
    const li = "https://www.linkedin.com/in/sam-ext/";
    const made = await call("POST", "/api/ext/talent", { name: "Sam Ext", headline: "Trainer", location: "Lima, Peru", linkedin: li, profileText: "Sam Ext\nTrainer" }, auth);
    assert.strictEqual(made.status, 200, JSON.stringify(made.data));
    assert.strictEqual(made.data.stage, "New");
    const look = await call("GET", "/api/ext/lookup?linkedin=" + encodeURIComponent(li) + "&name=Sam%20Ext", null, auth);
    assert.strictEqual(look.data.talent.id, made.data.id);
    assert.strictEqual((await call("POST", "/api/ext/talent", { name: "Sam Ext", linkedin: li }, auth)).status, 409);
  });
  await t.test("an older tab can't bring back a deleted candidate", async () => {
    const made = (await call("POST", "/api/talent", { name: "Gone " + id })).data;
    await save((l) => { l.candidates = [{ id: id + "-gone", name: "Gone " + id, stage: "Identified", notes: [], documents: [] }]; }); // as a page from before Hiring would
    await pool.query("insert into talent_matches (id, talent_id, lead_id, status, candidate_id) values ($1,$2,$3,'added',$4)", [id + "-gm", made.id, id, id + "-gone"]);
    const old = await state();
    assert.strictEqual((await call("DELETE", "/api/talent/" + made.id)).status, 200);
    old.leads.find((l) => l.id === id).priority = "Low";
    await call("PUT", "/api/state", old);
    assert.strictEqual((await pool.query("select 1 from candidates where id = $1", [id + "-gone"])).rowCount, 0);
    assert.strictEqual((await pool.query("select 1 from talent_matches where id = $1", [id + "-gm"])).rowCount, 0);
  });
});
