// People on jobs:  TEST_DATABASE_URL=postgres://... node --test --test-concurrency=1 tests/*.test.js
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const DB = process.env.TEST_DATABASE_URL;

test("one record per person per job", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  require("pg").types.setTypeParser(1082, (v) => v); // as server/db.js
  const { Pool } = require("pg"), { actorPool } = require("../server/actor"), { ensureSchema } = require("../server/ext");
  const H = require("../server/hiring"), T = require("../server/talent"), S = require("../server/screening"), X = require("../server/extcandidate");
  const raw = new Pool({ connectionString: DB }), pool = actorPool(raw, "john@nimbl.ai"), k = "hi" + Date.now(), q = (s, p) => raw.query(s, p);
  t.after(async () => { await q("delete from talent where id like $1", [k + "%"]); await q("delete from leads where id like $1", [k + "%"]); await raw.end(); });
  await q(fs.readFileSync(path.join(__dirname, "../db/schema.sql"), "utf8")); await ensureSchema(raw);
  const today = new Date().toISOString().slice(0, 10);
  const person = async (n) => { await q("insert into talent (id, name) values ($1,$2)", [k + n, "Person " + n]); return k + n; };
  const lead = (n, title, url) => q("insert into leads (id, company, status, job_title, job_url) values ($1,$2,'Won',$3,$4)", [k + n, "Co " + n, title, url]);
  await lead("L", "Salesforce Developer", "https://j/1"); await lead("M", "Data Engineer", "https://j/3");
  await q("insert into role_alerts (id, lead_id, job_title, job_url) values ($1,$2,'Marketing Cloud Architect','https://j/2')", [k + "r", k + "L"]);
  const on = (p) => p.matches.filter((m) => m.status === "added");

  await t.test("assigning, moving and placing moves the person too", async () => {
    const a = await person("a");
    let p = await H.assign(pool, a, { leadId: k + "L", roleId: k + "r" });
    assert.deepStrictEqual([on(p)[0].stage, on(p)[0].jobTitle, p.stage], ["Identified", "Marketing Cloud Architect", "New"]);
    p = await H.assign(pool, a, { leadId: k + "L", roleId: k + "r" }); assert.strictEqual(on(p).length, 1); // twice is once
    const id = on(p)[0].id;
    p = await H.change(pool, id, { stage: "Presented" }); assert.strictEqual(p.stage, "In process");
    p = await H.change(pool, id, { stage: "Placed", startDate: "2026-12-01", note: "Great fit" });
    assert.deepStrictEqual([p.stage, on(p)[0].startDate, on(p)[0].log[0].text, on(p)[0].log[0].by], ["Placed", "2026-12-01", "Great fit", "john@nimbl.ai"]);
    assert.strictEqual((await X.suggestRoles(pool, { talentId: a })).items.length, 0);
    assert.strictEqual((await T.eraseTalent(pool, a)).status, 409);
    p = await H.change(pool, id, { stage: "Not Placed", reason: "Job closed" });
    assert.deepStrictEqual([p.stage, on(p)[0].reached, on(p)[0].reason], ["New", "Placed", "Job closed"]);
    const h = (await q("select actor, detail from audit_log where lead_id = $1 and action = 'candidate' order by id", [k + "L"])).rows;
    assert.ok(h.some((x) => x.actor === "john@nimbl.ai" && /→ Placed$/.test(x.detail)));
  });

  await t.test("status goes back to what John chose, and old names still work", async () => {
    const b = await person("b");
    await T.updateTalent(pool, b, { stage: "Hotlist" });
    let p = await H.assign(pool, b, { leadId: k + "M", roleId: "" }); assert.strictEqual(p.stage, "Hotlist");
    p = await H.change(pool, on(p)[0].id, { stage: "Contacted" }); assert.strictEqual(p.stage, "In process");
    p = await T.updateTalent(pool, b, { stage: "Not available" }); assert.deepStrictEqual([p.stage, p.baseStage], ["In process", "Not available"]);
    p = await H.unassign(pool, on(p)[0].id); assert.strictEqual(p.stage, "Not available");
    p = await T.updateTalent(pool, b, { stage: "Sourced" }); assert.strictEqual(p.stage, "New");
    await q("update talent set stage = 'Placed' where id = $1", [b]); assert.strictEqual((await T.getTalent(pool, b)).stage, "New"); // only a job can do that
  });

  await t.test("messages, booked calls and sign-offs move them on by themselves, never back", async () => {
    const c = await person("c");
    await q("insert into job_descriptions (id, lead_id, status, content) values ($1,$2,'ready','{\"title\":\"Marketing Cloud Architect\"}')", [k + "jd", k + "L"]);
    const id = on(await H.assign(pool, c, { leadId: k + "L", roleId: k + "r" }))[0].id, at = async () => (await q("select stage from talent_matches where id = $1", [id])).rows[0].stage;
    await T.addActivity(pool, c, { type: "Note", summary: "x" }); assert.strictEqual(await at(), "Identified");
    await X.saveMessages(pool, c, { messages: [{ direction: "Outbound", text: "Old chat", date: "2025-01-01" }] }); assert.strictEqual(await at(), "Identified");
    await X.saveMessages(pool, c, { messages: [{ direction: "Inbound", text: "Hi", date: today }] }); assert.strictEqual(await at(), "Identified");
    await X.saveMessages(pool, c, { messages: [{ direction: "Outbound", text: "About a role", date: today }] }); assert.strictEqual(await at(), "Contacted");
    let s = await S.create(pool, { talentId: c, jdId: k + "jd" }, "john@nimbl.ai"); assert.strictEqual(await at(), "Contacted");
    s = await S.update(pool, s.id, { callDate: today }); assert.strictEqual(await at(), "Call Booked");
    await S.update(pool, s.id, { outcome: { recommendation: "Put forward" } }); await S.review(pool, s.id, "brian@nimbl.ai"); assert.strictEqual(await at(), "Screen Approved");
    await T.addActivity(pool, c, { type: "Put forward", summary: "Sent it", leadId: k + "L" }); assert.strictEqual(await at(), "Presented");
    await T.addActivity(pool, c, { type: "LinkedIn message", summary: "News soon" }); assert.strictEqual(await at(), "Presented");
    assert.ok((await T.getTalent(pool, c)).matches[0].log.filter((x) => x.auto).length === 4);
  });

  await t.test("deleting a booked call sheet undoes the step it caused, and nothing else", async () => {
    const c = await person("u"), id = on(await H.assign(pool, c, { leadId: k + "L", roleId: k + "r" }))[0].id;
    const at = async () => (await q("select stage from talent_matches where id = $1", [id])).rows[0].stage;
    const book = () => S.create(pool, { talentId: c, jdId: k + "jd", callDate: today }, "john@nimbl.ai");
    let s = await book(); assert.strictEqual(await at(), "Call Booked");
    assert.strictEqual((await S.remove(pool, s.id)).movedBack.stage, "Identified"); assert.strictEqual(await at(), "Identified");
    s = await book(); const two = await book(); // a second booked call for the job keeps them there
    assert.strictEqual((await S.remove(pool, s.id)).movedBack, null); await S.remove(pool, two.id); assert.strictEqual(await at(), "Call Booked");
    await H.change(pool, id, { stage: "Identified" });
    s = await book(); await H.change(pool, id, { stage: "Interviewing" }); await S.remove(pool, s.id); assert.strictEqual(await at(), "Interviewing");
    await H.change(pool, id, { stage: "Identified" });
    s = await book(); await S.update(pool, s.id, { status: "done" }); await S.remove(pool, s.id); assert.strictEqual(await at(), "Call Booked");
    assert.strictEqual((await S.remove(pool, "gone")).movedBack, null);
  });

  await t.test("with two jobs, a message about neither moves nobody", async () => {
    const d = await person("d");
    await H.assign(pool, d, { leadId: k + "L", roleId: "" }); await H.assign(pool, d, { leadId: k + "M", roleId: "" });
    let p = await T.addActivity(pool, d, { type: "Email", summary: "Hello" }); assert.deepStrictEqual(on(p).map((m) => m.stage), ["Identified", "Identified"]);
    p = await T.addActivity(pool, d, { type: "Email", summary: "About M", leadId: k + "M" });
    assert.deepStrictEqual(on(p).map((m) => m.leadId === k + "M" ? m.stage : "").filter(Boolean), ["Contacted"]);
  });

  await t.test("a No on the call sheet points at the job, and old step names still work", async () => {
    const c = await person("n"), id = on(await H.assign(pool, c, { leadId: k + "L", roleId: k + "r" }))[0].id;
    const no = async () => { const s = await S.create(pool, { talentId: c, jdId: k + "jd" }, "x@nimbl.ai"); await S.update(pool, s.id, { outcome: { recommendation: "Not a fit" } }); return (await S.review(pool, s.id, "x@nimbl.ai")).rejectId; };
    assert.strictEqual(await no(), id);
    let p = await H.change(pool, id, { stage: "Screen Rejected", reason: "Not a fit" }); assert.deepStrictEqual([on(p)[0].stage, on(p)[0].reason, p.stage], ["Screen Rejected", "Not a fit", "New"]);
    assert.strictEqual(await no(), "");
    p = await H.change(pool, id, { stage: "Sent to client" }); assert.strictEqual(on(p)[0].stage, "Presented"); assert.strictEqual(await no(), "", "already past the call");
  });
  await t.test("records with the old step names move over, and keep how long they've waited", async () => {
    const c = await person("o"), id = on(await H.assign(pool, c, { leadId: k + "L", roleId: k + "r" }))[0].id;
    await q("update talent_matches set stage = 'Screening call', stage_at = '2026-12-01T10:00:00Z' where id = $1", [id]); await q("insert into match_log (match_id, from_stage, to_stage) values ($1,'Shortlisted','Not going ahead')", [id]);
    await ensureSchema(raw);
    const p = await T.getTalent(pool, c), m = on(p)[0]; assert.deepStrictEqual([p.stage, m.stage, m.stageAt], ["In process", "Call Booked", "2026-12-01T10:00:00.000Z"]);
    assert.ok(m.log.some((x) => x.from === "Identified" && x.to === "Not Placed"));
  });
  await t.test("stale pages can't undo a move", async () => {
    const e = await person("e"), id = on(await H.assign(pool, e, { leadId: k + "M", roleId: "" }))[0].id;
    await assert.rejects(T.setMatch(pool, id, "suggested"), { status: 409 });
    await X.markRole(pool, e, { leadId: k + "M", url: "https://j/3", jobTitle: "Data Engineer", how: "dismissed" });
    assert.strictEqual(on(await T.getTalent(pool, e)).length, 1);
    await assert.rejects(H.change(pool, id, { stage: "Hired" }), { status: 400 });
    const both = await Promise.allSettled([H.change(pool, id, { stage: "Contacted" }), H.change(pool, id, { stage: "Screen Approved" })]);
    assert.strictEqual(both.filter((x) => x.status === "rejected" && x.reason.status === 409).length + both.filter((x) => x.status === "fulfilled").length, 2);
  });

  await t.test("people already in a pipeline move over, once", async () => {
    const f = await person("f");
    await q("drop trigger match_stage on talent_matches");
    await q("insert into candidates (id, lead_id, name, stage, contractor) values ($1,$2,'F','Presented','{\"startDate\":\"\"}')", [k + "cd", k + "M"]);
    await q("insert into candidate_notes (candidate_id, note_date, text) values ($1,'2026-12-02','From Talent (match 9/100): x'), ($1,'2026-12-03','Client liked them')", [k + "cd"]);
    await q("insert into talent_matches (id, talent_id, lead_id, status, candidate_id) values ($1,$2,$3,'added',$4)", [k + "mf", f, k + "M", k + "cd"]);
    await ensureSchema(raw); await ensureSchema(raw);
    const p = await T.getTalent(pool, f);
    assert.deepStrictEqual([p.stage, on(p)[0].stage, on(p)[0].log.map((x) => x.text)], ["In process", "Presented", ["Client liked them"]]);
  });
});
