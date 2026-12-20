// Saving state keeps server-held values a browser tab doesn't send:  TEST_DATABASE_URL=postgres://... node --test tests/state.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Pool, types } = require("pg");
types.setTypeParser(1082, (v) => v); // dates as 'YYYY-MM-DD', as server/db.js does for the app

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

test("reply outcomes are kept, and Gmail replies waiting for a decision come with the company", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const pool = new Pool({ connectionString: DB, ssl: false });
  t.after(() => pool.end());
  await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
  await require("../server/ext").ensureSchema(pool);
  const { getState, putState } = require("../server/state");
  const id = "lead-reply-" + Date.now();
  const cid = id + "-c";
  let s = await getState(pool);
  s.leads.push({ id, company: "Reply Co", status: "Contacted", priority: "Medium", notes: [], documents: [], candidates: [],
    contacts: [{ id: cid, name: "Pat", stage: "Replied", activities: [
      { id: id + "-o", type: "Email", direction: "Outbound", date: "2026-12-01", summary: "pitch", outcome: "positive" },
      { id: id + "-i", type: "Email", direction: "Inbound", date: "2026-12-03", summary: "yes please", outcome: "positive", msgType: "Reply" },
      { id: id + "-x", type: "Email", direction: "Inbound", date: "2026-12-04", summary: "odd", outcome: "great" }] }] });
  await putState(pool, s, { actor: "t@nimbl.ai" });
  const acts = async () => (await getState(pool)).leads.find((l) => l.id === id).contacts[0].activities;
  let a = await acts();
  assert.strictEqual(a.find((x) => x.id === id + "-o").outcome, "", "outbound touches carry no outcome");
  assert.strictEqual(a.find((x) => x.id === id + "-i").outcome, "positive");
  assert.strictEqual(a.find((x) => x.id === id + "-x").outcome, "", "unknown outcomes are dropped");

  // An older tab saves without outcomes: they stay.
  s = await getState(pool);
  for (const x of s.leads.find((l) => l.id === id).contacts[0].activities) delete x.outcome;
  s.leads.find((l) => l.id === id).priority = "High";
  await putState(pool, s, { actor: "t@nimbl.ai" });
  a = await acts();
  assert.strictEqual(a.find((x) => x.id === id + "-i").outcome, "positive");

  await pool.query("insert into reply_suggestions (lead_id, contact_id, channel, from_text, subject, received_at, external_id) values ($1,$2,'Email','pat@x.com','Re: profile','2026-12-05',$3), ($1,$2,'Email','pat@x.com','old','2026-12-02',$4)",
    [id, cid, id + "-g1", id + "-g2"]);
  await pool.query("update reply_suggestions set status = 'dismissed' where external_id = $1", [id + "-g2"]);
  const sug = (await getState(pool)).leads.find((l) => l.id === id).replySuggestions;
  assert.strictEqual(sug.length, 1, "only replies still waiting for a decision");
  assert.deepStrictEqual([sug[0].contactId, sug[0].subject, sug[0].date], [cid, "Re: profile", "2026-12-05"]);
  await assert.rejects(pool.query("insert into reply_suggestions (lead_id, external_id) values ($1,$2)", [id, id + "-g1"]), /duplicate/, "the same Gmail message is never suggested twice");
});
