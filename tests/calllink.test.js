// A private call-sheet link opens one sheet and nothing more.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const { Pool } = require("pg");
const screening = require("../server/screening"), link = require("../server/calllink");
const url = process.env.TEST_DATABASE_URL;

test("call link", { skip: !url }, async () => {
  const pool = new Pool({ connectionString: url, ssl: false });
  try {
    for (const f of ["../db/schema.sql", "../server/audit_schema.sql"]) await pool.query(fs.readFileSync(path.join(__dirname, f), "utf8"));
    const id = "link-" + Date.now();
    await pool.query("insert into talent (id, name, rate, summary) values ($1,'Link Person','SECRET-rate','SECRET-summary')", [id]);
    const a = await screening.create(pool, { talentId: id, roleTitle: "Role " + id }, "x"), b = await screening.create(pool, { talentId: id, roleTitle: "Role " + id }, "x");
    await pool.query("update screenings set transcript = 'SECRET-words' where id = $1", [a.id]);
    const { path: p1 } = await link.create(pool, a.id, "x"), hash = p1.split("#")[1], gone = { status: 404 };
    assert.match(p1, /^\/c#[2-9a-zA-Z]{10}$/);
    const seen = await link.read(pool, hash);
    const jd = require("node:crypto").createHmac("sha256", "x").update("x").digest("base64url");
    assert.ok(!/SECRET|transcript"|talentId|leadId/.test(JSON.stringify(seen)));
    for (const bad of ["", "x", hash.slice(1), hash.slice(0, 9) + (hash[9] === "a" ? "b" : "a"), b.id + "." + jd, a.id + "." + "A".repeat(43)]) await assert.rejects(link.read(pool, bad), gone);
    await assert.rejects(link.jdOf(pool, hash), gone); // the job description has its own key, and it opens nothing else
    // A link from before short codes: gets one when it's next looked at, the same each time.
    await pool.query("update screening_links set code_mark = null where screening_id = $1", [a.id]);
    await assert.rejects(link.read(pool, hash), gone);
    assert.strictEqual((await link.current(pool, a.id)).path, p1);
    await link.read(pool, hash);
    const q = seen.questions[0].id;
    await link.write(() => pool, pool, hash, { answers: { [q]: { note: "yes" }, nope: { note: "no" } }, status: "reviewed", brief: { summary: "changed" }, transcript: "changed" });
    const now = await screening.get(pool, a.id);
    assert.deepStrictEqual(now.answers, { [q]: { note: "yes" } });
    assert.ok(now.status !== "reviewed" && now.brief.summary !== "changed" && now.transcript === "SECRET-words");
    const next = await link.create(pool, a.id, "x");
    await assert.rejects(link.read(pool, hash), gone);
    await link.off(pool, a.id);
    await assert.rejects(link.read(pool, next.path.split("#")[1]), gone);
    await pool.query("delete from talent where id = $1", [id]);
  } finally { await pool.end(); }
});
