// The guesses shown beside a name while Notice, English and US hours haven't been checked.
const test = require("node:test"), assert = require("node:assert");
const { guesses } = require("../server/guess");
const TODAY = "2026-12-30";
const from = (text, o = {}) => guesses({ location: o.location, source_text: o.pdf }, text ? [{ direction: o.dir || "Inbound", type: "LinkedIn message", summary: text, activity_date: o.date || "2026-12-20" }] : [], new Set(o.known), TODAY);
const v = (g, k) => (g[k] ? g[k].value : "");

test("English: what they say about it", () => {
  const e = (s) => v(from(s), "English");
  assert.strictEqual(e("Regarding English, I'm at a B2 level."), "B2");
  assert.strictEqual(e("I should mention that I don’t speak English fluently."), "Probably limited");
  assert.strictEqual(e("Unfortunately my English level is not advanced."), "Probably limited");
  assert.strictEqual(e("Yes, my English is improving."), "Still improving");
  assert.strictEqual(e("I use English in my day to day activities"), "Probably strong");
  assert.strictEqual(e("Is the client a full time English assignment?"), "");
  assert.strictEqual(v(from("The roles will be in English, are you fluent in English", { dir: "Outbound" }), "English"), ""); // ours, not theirs
});
test("Notice: their words, then a job that ended lately", () => {
  const n = (s, o) => v(from(s, o), "Notice"), pdf = (end) => "Ana\nExperience\nAcme\nConsultant\nMay 2019 - " + end + "\nEducation\nUBA 2010 - 2015";
  assert.strictEqual(n("I have to give two weeks' notice."), "2 weeks"); assert.strictEqual(n("My notice period is 30 days"), "30 days");
  assert.strictEqual(n("I can start right away"), "Free now"); assert.strictEqual(n("I can start right away", { date: "2026-01-02" }), ""); assert.strictEqual(n("I can't start right away"), "");
  assert.strictEqual(n("Sorry, that was short notice"), "");
  assert.match(from("", { pdf: pdf("November 2026 (7 years)") }).Notice.why, /ended in November 2026/);
  assert.strictEqual(n("", { pdf: pdf("July 2021 (2 years)") }), ""); assert.strictEqual(n("", { pdf: pdf("Present (7 years)") }), "");
});
test("US hours: their words, then where they live", () => {
  const u = (s, location) => v(from(s, { location }), "US hours");
  assert.strictEqual(u("I'm looking for roles aligned with European / CET working hours rather than US time zones.", "Colombia"), "Wants European hours");
  assert.strictEqual(u("I don't work US hours, sorry.", "Peru"), "Probably not");
  assert.strictEqual(u("", "Bogotá D.C. Metropolitan Area"), "Probably yes"); assert.strictEqual(u("", "Greater Nitra Area"), "Partly"); assert.strictEqual(u("", ""), "");
});
test("nothing is guessed once it's known", () => assert.deepStrictEqual(from("My notice period is 30 days", { location: "Peru", known: ["Notice", "English", "US hours"] }), {}));
