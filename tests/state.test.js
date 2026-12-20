// Saving state keeps server-held values a browser tab doesn't send:  TEST_DATABASE_URL=postgres://... node --test tests/state.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");

const DB = process.env.TEST_DATABASE_URL;

test("message types survive saves, including from tabs that don't send them", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const pool = new Pool({ connectionString: DB, ssl: false });
  t.after(() => pool.end());
  await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
  await require("../server/ext").ensureSchema(pool);
  const { getState, putState } = require("../server/state");
  const id = "lead-state-" + Date.now();
  let s = await getState(pool);
  s.leads.push({ id, company: "State Test Co", status: "Not Started", priority: "Medium", notes: [], documents: [], candidates: [],
    contacts: [{ id: id + "-c", name: "Pat", stage: "Not contacted", activities: [
      { id: id + "-a1", type: "Email", direction: "Outbound", date: "2026-12-01", summary: "pitch", msgType: "Candidate pitch" }] }] });
  await putState(pool, s, { actor: "t@nimbl.ai" });
  const lead = async () => (await getState(pool)).leads.find((l) => l.id === id);
  assert.strictEqual((await lead()).contacts[0].activities[0].msgType, "Candidate pitch");

  // An older tab: no msgType on the activity, and it adds a note to the contact.
  s = await getState(pool);
  const l = s.leads.find((x) => x.id === id);
  delete l.contacts[0].activities[0].msgType;
  l.contacts[0].activities.push({ id: id + "-a2", type: "Note", direction: "Outbound", date: "2026-12-02", summary: "note" });
  const r = await putState(pool, s, { actor: "t@nimbl.ai" });
  assert.deepStrictEqual(r.conflicts, []);
  const acts = (await lead()).contacts[0].activities;
  assert.strictEqual(acts.length, 2);
  assert.strictEqual(acts.find((a) => a.id === id + "-a1").msgType, "Candidate pitch");
  assert.strictEqual(acts.find((a) => a.id === id + "-a2").msgType, "");
});

test("warm routes are saved on their own and browser saves never touch them", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const pool = new Pool({ connectionString: DB, ssl: false });
  t.after(() => pool.end());
  await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
  await require("../server/ext").ensureSchema(pool);
  const { getState, putState } = require("../server/state");
  const { saveWarmRoute } = require("../server/warmroute");
  const id = "lead-warm-" + Date.now();
  let s = await getState(pool);
  s.leads.push({ id, company: "Warm Co", status: "Not Started", priority: "Medium", notes: [], documents: [], candidates: [], contacts: [] });
  await putState(pool, s, { actor: "t@nimbl.ai" });

  const r1 = await saveWarmRoute(pool, id, { status: "found", introducer: "Brian", mutuals: "Ana R." }, "john@nimbl.ai");
  assert.strictEqual(r1.warmRoute.status, "found");
  assert.strictEqual(r1.warmRoute.checkedBy, "john@nimbl.ai");
  assert.strictEqual(r1.warmRoute.askedAt, "");
  const r2 = await saveWarmRoute(pool, id, { status: "asked" }, "john@nimbl.ai");
  assert.match(r2.warmRoute.askedAt, /^\d{4}-\d{2}-\d{2}$/, "asking stamps the date");
  assert.strictEqual(r2.warmRoute.introducer, "Brian", "fields not sent are kept");

  // A tab that loaded before the warm route was set saves the company: the route stays.
  const stale = JSON.parse(JSON.stringify(s));
  stale.leads.find((l) => l.id === id).priority = "High";
  stale.leads.find((l) => l.id === id).rev = (await getState(pool)).leads.find((l) => l.id === id).rev;
  await putState(pool, stale, { actor: "t@nimbl.ai" });
  const l = (await getState(pool)).leads.find((x) => x.id === id);
  assert.strictEqual(l.priority, "High");
  assert.strictEqual(l.warmRoute.status, "asked");
  const hist = await pool.query("select detail from audit_log where lead_id = $1 and action = 'warm' order by id", [id]);
  assert.deepStrictEqual(hist.rows.map((x) => x.detail), ["Warm route: Route found via Brian", "Warm route: Intro asked via Brian"]);
  assert.strictEqual((await saveWarmRoute(pool, "no-such-lead", { status: "none" }, "x")).status, 404);
});
