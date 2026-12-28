// Screening sheets:  TEST_DATABASE_URL=postgres://... node --test --test-concurrency=1 tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const screening = require("../server/screening");
const ext = require("../server/ext");

const DB = process.env.TEST_DATABASE_URL;

test("screening sheets: questions, notes, transcript suggestions and sign-off", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const pool = new Pool({ connectionString: DB, ssl: false });
  t.after(() => pool.end());
  await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
  await ext.ensureSchema(pool); // creates the Talent and screening tables, as on server start
  const stamp = "scr-test-" + Date.now();
  await pool.query("insert into talent (id, name) values ($1,'Test Person'), ($2,'Second Person')", [stamp, stamp + "-2"]);

  let s = await screening.create(pool, { talentId: stamp, roleTitle: stamp, interviewer: "Brian" }, "john@nimbl.ai");
  assert.strictEqual(s.status, "prep");
  const [a, b] = s.questions;

  // Two separate saves to different answers both survive.
  await screening.update(pool, s.id, { answers: { [a.id]: { done: true } } });
  s = await screening.update(pool, s.id, { answers: { [a.id]: { note: "Clear speaker" }, [b.id]: { note: "Yes" } }, callDate: "2026-12-11" });
  assert.deepStrictEqual(s.answers[a.id], { done: true, note: "Clear speaker" });
  assert.strictEqual(s.answers[b.id].note, "Yes");
  assert.strictEqual(s.status, "booked");

  s = await screening.update(pool, s.id, { transcript: "Candidate: My notice period is\ntwo weeks. I can work US hours." });
  assert.strictEqual(s.status, "done");
  assert.strictEqual(s.waitingForClaude, true);

  await pool.query("update screenings set suggestions = $2 where id = $1", [s.id, JSON.stringify({ items: {
    "outcome.notice": { value: "2 weeks", quote: "My notice period is two weeks." },
    "outcome.salary": { value: "5000", quote: "words nobody said" },
    "outcome.english": { value: "Brilliant", quote: "x" },
    "not-a-question": { value: "x" },
    [b.id]: { value: "Happy with US hours", quote: "I can work US hours." },
  } })]);
  s = await screening.get(pool, s.id);
  assert.deepStrictEqual(Object.keys(s.suggestions).sort(), [b.id, "outcome.notice", "outcome.salary"].sort());
  assert.strictEqual(s.suggestions["outcome.notice"].found, true);
  assert.strictEqual(s.suggestions["outcome.salary"].found, false);
  assert.strictEqual(s.outcome.notice, undefined, "nothing counts until applied");

  s = await screening.apply(pool, s.id, ["outcome.notice", b.id]);
  assert.strictEqual(s.outcome.notice, "2 weeks");
  assert.strictEqual(s.outcome.salary, undefined);
  assert.strictEqual(s.answers[b.id].note, "Yes\nFrom the transcript: Happy with US hours");
  assert.strictEqual(s.suggestionCount, 0);
  assert.strictEqual(s.waitingForClaude, false);

  await assert.rejects(screening.review(pool, s.id, "kai@nimbl.ai"), /recommendation/);
  await screening.update(pool, s.id, { outcome: { recommendation: "Second call" } });
  await screening.review(pool, s.id, "kai@nimbl.ai");
  await screening.review(pool, s.id, "kai@nimbl.ai");
  const acts = await pool.query("select * from talent_activities where talent_id = $1", [stamp]);
  assert.strictEqual(acts.rowCount, 1);
  const person = (await pool.query("select screening from talent where id = $1", [stamp])).rows[0];
  assert.strictEqual(person.screening.notice, "2 weeks");

  // The next candidate for the same role gets the edited questions.
  await screening.update(pool, s.id, { questions: [{ id: a.id, q: "Edited question", section: "Role", must: true }] });
  const next = await screening.create(pool, { talentId: stamp + "-2", roleTitle: stamp }, "");
  assert.deepStrictEqual(next.questions.map((q) => q.q), ["Edited question"]);
  await pool.query("delete from talent where id like $1", [stamp + "%"]);
});
