// Calendar and booking, against tests/fake-google.js:  TEST_DATABASE_URL=postgres://... node --test --test-concurrency=1 tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const CT = require("../public/caltime");
const { fakeGoogle } = require("./fake-google");
const DB = process.env.TEST_DATABASE_URL;

test("times: Madrid clocks, clock changes and candidates' time zones", () => {
  assert.strictEqual(new Date(CT.toUtc("2027-01-06", "18:00")).toISOString(), "2027-01-06T17:00:00.000Z");
  assert.strictEqual(new Date(CT.toUtc("2027-03-28", "03:30")).toISOString(), "2027-03-28T01:30:00.000Z"); // the night clocks go forward
  assert.strictEqual(new Date(CT.toUtc("2027-07-06", "00:00")).toISOString(), "2027-07-05T22:00:00.000Z");
  assert.deepStrictEqual(CT.wall(CT.toUtc("2027-01-06", "18:00"), CT.zoneFor("Querétaro, Mexico").zone), { date: "2027-01-06", time: "11:00" });
  assert.strictEqual(CT.zoneFor("São Paulo, Brasil").label, "São Paulo");
  ["Austin, Texas, United States", "Santa Fe, New Mexico", "", "Remote"].forEach((l) => assert.strictEqual(CT.zoneFor(l), null, l));
  assert.strictEqual(CT.monday("2027-01-03"), "2026-12-28");
  assert.strictEqual(CT.invite({ name: "Łukasz Nowak", person: "Kai Manson", booker: "john" }).title, "Łukasz & Kai (J)");
  assert.strictEqual(CT.invite({ name: "Eva H", person: "John Villarde", booker: "John" }).title, "Eva & John");
  const d = CT.invite({ name: "Eva", person: "Kai", role: "Architect", linkedin: "https://x", notes: true }).description;
  assert.strictEqual(d, "Architect\nhttps://x\n\n" + CT.NOTES);
  assert.strictEqual(CT.withNotes("Hello\n\n" + CT.NOTES + "\n\nBye", false), "Hello\n\nBye");
});

test("calendar: connect, privacy, booking, moves and cancellations", { skip: !DB && "set TEST_DATABASE_URL" }, async (t) => {
  const g = fakeGoogle(); process.env.RADAR_FAKE_GOOGLE = await g.listen();
  const cal = require("../server/calendar"), ext = require("../server/ext"), backup = require("../server/backup");
  const pool = new Pool({ connectionString: DB, ssl: false });
  t.after(async () => { await pool.end(); await g.close(); });
  await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
  await ext.ensureSchema(pool); await backup.ensureSettingsTable(pool);
  const me = "john@nimbl.ai", kai = "kai@nimbl.ai", x = "cal" + Date.now(), mon = CT.addDays(CT.monday(new Date().toISOString().slice(0, 10)), 14), wed = CT.addDays(mon, 2);
  const at = (d, h) => ({ dateTime: d + "T" + h + ":00", timeZone: CT.ZONE });
  g.calendars[kai] = { role: "writer", events: [] }; g.calendars[me] = { role: "owner", events: [] }; g.calendars["brian@nimbl.ai"] = { role: "reader", events: [] };
  g.add(kai, { summary: "Dentist", start: at(mon, "10:00"), end: at(mon, "11:00") });
  g.add(kai, { summary: "Igor & Kai (J)", description: "secret note", start: at(mon, "12:00"), end: at(mon, "12:30") });
  g.add(kai, { summary: "Ana & Kai (J)", visibility: "private", start: at(mon, "13:00"), end: at(mon, "13:30") });
  g.add(kai, { summary: "Night train", start: at(mon, "22:00"), end: at(CT.addDays(mon, 1), "02:00") });
  g.add(kai, { summary: "Declined", start: at(wed, "18:00"), end: at(wed, "19:00"), attendees: [{ email: kai, self: true, responseStatus: "declined" }] });
  g.add(kai, { summary: "Reminder", transparency: "transparent", start: { date: wed }, end: { date: CT.addDays(wed, 1) } });
  g.add(me, { summary: "School run", start: at(mon, "09:00"), end: at(mon, "09:30") });
  await pool.query("insert into leads (id, company, status) values ($1,'Bluefin CRM','Contacted')", [x]);
  await pool.query("insert into talent (id, name, linkedin, location) values ($1,'Łukasz Nowak','https://www.linkedin.com/in/" + x + "/','Warsaw, Poland')", [x]);
  await pool.query("insert into talent_matches (talent_id, lead_id, job_title, job_url, score, status) values ($1,$1,'Architect','',80,'suggested')", [x]);
  await pool.query("insert into talent_files (id, talent_id, name, kind, size, data) values ($1,$1,'cv.txt','CV',10,$2)", [x, Buffer.from("Recruiter: a@nimbl.ai\nContact: lukasz.nowak@example.com or +48 600")]);
  const week = (q) => cal.week(pool, me, Object.assign({ start: mon, person: kai }, q));

  assert.strictEqual((await week()).connected, false);
  g.scope = "email"; await assert.rejects(cal.finishConnect(pool, me, "abc", () => true), /ticked/); g.scope = cal.authUrl("s").match(/scope=([^&]+)/) && "https://www.googleapis.com/auth/calendar.events email";
  await assert.rejects(cal.finishConnect(pool, me, "abc", () => false), /Nimbl/);
  await cal.finishConnect(pool, me, "abc", () => true);
  const stored = JSON.stringify((await pool.query("select value from app_settings where key like 'calendar:%'")).rows);
  assert.ok(!stored.includes("rt-secret"), "token is encrypted");
  assert.ok(!JSON.stringify(await backup.buildBackup(pool)).includes("connectedAt"), "and not in backups");

  g.page = 2; // several pages of results
  let w = await week();
  assert.deepStrictEqual(w.events.map((e) => [e.title, e.date === mon ? 0 : 1, e.from, e.to]).slice(0, 5), [["Busy", 0, 600, 660], ["Igor & Kai (J)", 0, 720, 750], ["Busy", 0, 780, 810], ["Busy", 0, 1320, 1440], ["Busy", 1, 0, 120]]);
  assert.ok(!/Dentist|Ana|secret|Declined|Night/.test(JSON.stringify(w)), "private details stay on the server");
  assert.strictEqual(w.canBook, true);
  w = await week({ person: me }); assert.strictEqual(w.events[0].title, "School run");
  w = await week({ person: "brian@nimbl.ai" }); assert.strictEqual(w.canBook, false);

  const c = await cal.candidate(pool, x);
  assert.deepStrictEqual([c.email, c.emailFrom, c.zone.label], ["lukasz.nowak@example.com", "CV", "Poland"]);

  const req = (o) => Object.assign({ person: kai, date: wed, time: "18:00", minutes: 30, talentId: x, roleTitle: "MC Architect", email: "lukasz@example.com", title: "Łukasz & Kai (J)", description: "MC Architect", requestId: require("crypto").randomBytes(12).toString("hex") }, o);
  const bad = (o, re) => assert.rejects(cal.book(pool, me, req(o)), re);
  await bad({ email: "x" }, /email/); await bad({ date: "2020-01-01" }, /passed/); await bad({ minutes: 5 }, /long/); await bad({ person: "boss@x.com" }, /who/);
  await bad({ description: "Architect at Bluefin CRM." }, /mentions Bluefin CRM/); await bad({ date: mon, time: "10:30" }, /something else/); await bad({ person: "brian@nimbl.ai" }, /not add/);
  assert.strictEqual(g.sent.length, 0, "nothing sent by a refused booking");

  const sheet = await require("../server/screening").create(pool, { talentId: x, roleTitle: "MC Architect" }, me);
  g.dropNext = true; const r = req({ notes: true }); // Google books it but the answer is lost
  await assert.rejects(cal.book(pool, me, r), /Press send again/);
  const done = await cal.book(pool, me, r); g.meet = false; const again = await cal.book(pool, me, r);
  assert.deepStrictEqual([done.notes, again.notes], ["on", "manual"], "a refusal by Google Meet doesn't fail the booking");
  assert.strictEqual(g.notes[0].space, "spaces/jQCF");
  assert.strictEqual(g.calendars[kai].events.find((e) => e.id === done.eventId).guestsCanModify, true);
  assert.deepStrictEqual(g.sent, [{ to: ["lukasz@example.com"], title: "Łukasz & Kai (J)", body: "MC Architect" }], "one invitation only");
  assert.strictEqual(done.screeningId, sheet.id, "uses the sheet being prepared");
  const row = async () => (await pool.query("select interviewer, call_date::text d, call_time t, status, call_minutes m, meet_link from screenings where id = $1", [sheet.id])).rows[0];
  assert.deepStrictEqual(await row(), { interviewer: "Kai", d: wed, t: "18:00", status: "booked", m: 30, meet_link: "https://meet.google.com/abc-defg-hij" });
  assert.strictEqual((await pool.query("select email from talent where id = $1", [x])).rows[0].email, "lukasz@example.com");
  await assert.rejects(cal.book(pool, me, Object.assign({}, r, { time: "19:00" })), /already booked/);

  // The transcript, once the call is over.
  const get = async () => (await pool.query("select transcript, status, transcript_state s from screenings where id = $1", [sheet.id])).rows[0];
  g.meet = true; g.call = { live: true, said: [[1, "Hi."], [1, "What's your notice period?"], [2, "Two weeks."], [1, "Thanks"]] };
  await cal.pullTranscripts(pool, 0); assert.strictEqual((await get()).transcript, "", "not before the call");
  await pool.query("update screenings set call_date = current_date - 1 where id = $1", [sheet.id]);
  await pool.query("update screenings set call_notes = false where id = $1", [sheet.id]); g.call.live = false;
  await cal.pullTranscripts(pool, 0); assert.strictEqual((await get()).transcript, "", "not when the invitation didn't say so");
  await pool.query("update screenings set call_notes = true where id = $1", [sheet.id]); g.call.live = true;
  assert.match(await cal.pullOne(pool, sheet.id), /still preparing/); g.call.live = false; await cal.pullTranscripts(pool, 0);
  assert.deepStrictEqual(await get(), { transcript: "Kai Manson: Hi. What's your notice period?\nLukasz: Two weeks.\nKai Manson: Thanks", status: "done", s: "fetched" });
  const gone = await require("../server/screening").forgetTranscript(pool, sheet.id); assert.strictEqual(gone.transcriptDeleted, true);
  await cal.pullTranscripts(pool, 0); await cal.pullOne(pool, sheet.id); assert.strictEqual((await get()).transcript, "", "deleted stays deleted");
  await pool.query("update screenings set status = 'booked', call_date = $2 where id = $1", [sheet.id, wed]);

  // Moved in Google, within the week and then out of it; then cancelled.
  const ev = g.calendars[kai].events.find((e) => e.id === done.eventId), move = (d, a, b) => { const n = g.add(kai, { start: at(d, a), end: at(d, b) }); g.calendars[kai].events.pop(); ev.start = n.start; ev.end = n.end; };
  move(CT.addDays(wed, 1), "11:00", "12:00"); w = await week();
  assert.strictEqual(w.events.find((e) => e.id === ev.id).screeningId, sheet.id);
  assert.deepStrictEqual([(await row()).d, (await row()).t, (await row()).m], [CT.addDays(wed, 1), "11:00", 60]);
  move(CT.addDays(wed, 7), "09:00", "09:30"); await week(); assert.strictEqual((await row()).d, CT.addDays(wed, 7));
  ev.status = "cancelled"; await week({ start: CT.addDays(mon, 7) }); assert.deepStrictEqual([(await row()).status, (await row()).d], ["prep", null]);

  g.revoked = true; await cal.disconnect(pool, me); await cal.finishConnect(pool, me, "abc", () => true).catch(() => {});
  g.revoked = false; await cal.finishConnect(pool, me, "abc", () => true); g.revoked = true;
  w = await week(); assert.strictEqual(w.connected, false); assert.match(w.problem, /Connect it again/);
});
