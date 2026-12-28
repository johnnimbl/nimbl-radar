// Privacy dates and deleting a candidate:  TEST_DATABASE_URL=postgres://... node --test --test-concurrency=1 tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Pool, types } = require("pg");
types.setTypeParser(1082, (v) => v); // dates stay as text, as in server/db.js
const talent = require("../server/talent");
const screening = require("../server/screening");
const ext = require("../server/ext");

const DB = process.env.TEST_DATABASE_URL;

test("privacy dates and deleting a candidate", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const pool = new Pool({ connectionString: DB, ssl: false });
  t.after(() => pool.end());
  await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
  await ext.ensureSchema(pool);
  const k = "prv" + Date.now();
  const count = async (sql, v) => Number((await pool.query("select count(*) n from " + sql, v)).rows[0].n);

  let a = (await talent.createTalent(pool, { name: "Zoe " + k, linkedin: "https://www.linkedin.com/in/" + k })).talent;
  const b = (await talent.createTalent(pool, { name: "Other " + k })).talent;

  await t.test("a new candidate gets a delete-by date 12 months on, and dates can be changed", async () => {
    assert.ok(a.keepUntil > new Date(Date.now() + 360 * 864e5).toISOString().slice(0, 10));
    assert.strictEqual(a.informedOn, "");
    a = await talent.updateTalent(pool, a.id, { informedOn: "2026-12-28", informedHow: "LinkedIn message", keepUntil: "2027-06-30" });
    assert.deepStrictEqual([a.informedOn, a.informedHow, a.keepUntil], ["2026-12-28", "LinkedIn message", "2027-06-30"]);
    a = await talent.updateTalent(pool, a.id, { informedHow: "made up" });
    assert.strictEqual(a.informedHow, "LinkedIn message");
  });

  const lead = k + "-lead", cand = k + "-cand";
  await pool.query("insert into leads (id, company) values ($1, $2)", [lead, "Co " + k]);
  await pool.query("insert into candidates (id, lead_id, name, stage) values ($1,$2,$3,'Placed')", [cand, lead, a.name]);
  await pool.query("insert into candidate_notes (candidate_id, text) values ($1,'note')", [cand]);
  await pool.query("insert into talent_matches (id, talent_id, lead_id, status, candidate_id) values ($1,$2,$3,'added',$4)", [k + "-m", a.id, lead, cand]);
  await pool.query("insert into audit_log (lead_id, action, detail) values ($1,'candidate',$2)", [lead, "Added candidate " + a.name]);
  await talent.addActivity(pool, a.id, { type: "Call", summary: "spoke" });
  await talent.saveTalentFile(pool, { talentId: a.id, rawName: "cv.pdf", body: Buffer.from("x"), uploadedBy: "x" });
  await screening.create(pool, { talentId: a.id, roleTitle: k }, "x");

  await t.test("someone placed can't be deleted", async () => {
    const r = await talent.eraseTalent(pool, a.id);
    assert.strictEqual(r.status, 409);
    assert.ok(await talent.getTalent(pool, a.id));
    assert.strictEqual(await count("candidates where id = $1", [cand]), 1);
  });
  await t.test("deleting removes the person everywhere, and only them", async () => {
    await pool.query("update candidates set stage = 'Not Placed' where id = $1", [cand]);
    const r = await talent.eraseTalent(pool, a.id);
    assert.deepStrictEqual(r, { ok: true, leadIds: [lead] });
    for (const tb of ["talent_matches", "talent_activities", "talent_files", "screenings"]) assert.strictEqual(await count(tb + " where talent_id = $1", [a.id]), 0, tb);
    assert.strictEqual(await count("talent where id = $1", [a.id]), 0);
    assert.strictEqual(await count("candidates where id = $1", [cand]), 0);
    assert.strictEqual(await count("candidate_notes where candidate_id = $1", [cand]), 0);
    assert.strictEqual(await count("audit_log where position($1 in detail) > 0", [a.name]), 0);
    assert.ok(await talent.getTalent(pool, b.id));
    assert.strictEqual(await count("leads where id = $1", [lead]), 1);
    assert.strictEqual((await talent.eraseTalent(pool, a.id)).status, 404);
  });
});
