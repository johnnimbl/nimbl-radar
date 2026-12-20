// Outreach logic in public/outreach.js (no database needed):  node --test tests/outreach.test.js
const test = require("node:test");
const assert = require("node:assert");
const O = require("../public/outreach.js");

const cleared = {
  id: "tal-ana", name: "Ana Ficticia", email: "ana@example.com", phone: "+52 33 1234 5678", linkedin: "https://linkedin.com/in/ana-ficticia",
  location: "Guadalajara, Mexico", okToShare: true, status: "Available", stage: "Hotlist", practice: "Salesforce", seniority: "Senior",
  yearsExperience: 9, availability: "Available now", skills: ["Apex", "LWC", "Field Service"],
  certifications: ["Platform Developer I", "Field Service Lightning Consultant", "Service Cloud Consultant"],
  profile: { headline: "Salesforce Technical Architect and Senior Developer, Field Service and integrations", location: "Mexico" }, matches: [],
};
const notCleared = Object.assign({}, cleared, { id: "tal-bruno", name: "Bruno Ejemplo", okToShare: false });
const lead = { id: "acme", company: "Acme Partners", jobTitle: "Senior Salesforce Developer (LATAM) - Remote", roleType: "Salesforce Developer",
  datePosted: "2026-10-20", dateAdded: "2026-10-22", requiredSkills: "Apex, LWC, Field Service", roleAlerts: [] };

test("only candidates cleared to share are offered", () => {
  const role = O.openRoles(lead)[0];
  const m = O.matchCandidates(lead, role, [notCleared, cleared, Object.assign({}, cleared, { id: "tal-placed", stage: "Placed" })]);
  assert.deepStrictEqual(m.list.map((x) => x.talent.id), ["tal-ana"]);
  assert.strictEqual(m.heldBack, 1);
  assert.ok(m.list[0].score >= 60, "a strong fit scores well: " + m.list[0].score);
});

test("a Databricks role does not match a Salesforce person", () => {
  const data = Object.assign({}, lead, { jobTitle: "Senior Data Engineer (Databricks)", roleType: "Data Engineer (Databricks)", requiredSkills: "Spark, Python" });
  const m = O.matchCandidates(data, O.openRoles(data)[0], [cleared]);
  assert.ok(m.list[0].score < 40, "score " + m.list[0].score);
  assert.ok(m.list[0].gaps.length);
});

test("pitch drafts follow the templates and never identify the candidate", () => {
  const d = O.pitchDrafts({ lead, role: O.openRoles(lead)[0], talent: cleared, contact: { name: "Dana Smith", email: "dana@acme.example" }, today: "2026-12-20" });
  assert.match(d.subject, /^Senior Salesforce Developer for Acme Partners: candidate available now$/);
  assert.match(d.email, /^Hi Dana, I saw Acme Partners has had the Senior Salesforce Developer role open since October\./);
  assert.match(d.email, /in Mexico/);
  assert.match(d.email, /9 years/);
  assert.match(d.email, /Want the one-page profile\?\n\nJohn$/);
  assert.ok(d.emailWords < 80, d.emailWords + " words");
  assert.match(d.linkedin, /^Hi Dana, sent you a note about/);
  assert.match(d.close, /Senior Salesforce Developer role is filled/);
  const all = [d.subject, d.email, d.linkedin, d.followup, d.close].join("\n");
  for (const bit of ["Ana", "Ficticia", "ana@example.com", "1234", "linkedin.com", "Guadalajara"]) assert.ok(!all.includes(bit), "leaked " + bit);
  assert.deepStrictEqual(d.leaks, []);
});

test("a name that slips into the profile is removed and flagged", () => {
  const t = Object.assign({}, cleared, { profile: Object.assign({}, cleared.profile, { headline: "Ana Ficticia, Salesforce architect" }) });
  const d = O.pitchDrafts({ lead, role: O.openRoles(lead)[0], talent: t, contact: null, today: "2026-12-20" });
  assert.ok(!/Ficticia/.test(d.email + d.linkedin));
  assert.ok(d.leaks.length);
  assert.ok(d.placeholders, "no contact chosen: drafts keep [Name]");
  assert.ok(!d.hasEmail);
});

test("pain score: days open, reposts and similar roles", () => {
  const l = { id: "x", company: "X", status: "Not Started", jobTitle: "Salesforce Developer (Mid-Senior Level)", roleType: "Salesforce Developer",
    datePosted: "2026-11-02", dateAdded: "2026-11-02", roleAlerts: [
      { id: "a1", jobTitle: "Salesforce Developer (Mid-Senior Level)", roleType: "Salesforce Developer", jobUrl: "u2", datePosted: "2026-12-14", foundAt: "2026-12-14" },
      { id: "a2", jobTitle: "Senior Salesforce Developer - Field Service", roleType: "Salesforce Developer", jobUrl: "u3", datePosted: "2026-12-08", foundAt: "2026-12-08" },
      { id: "a3", jobTitle: "Old closed role", roleType: "Salesforce Developer", jobUrl: "u4", datePosted: "2026-06-01", foundAt: "2026-06-01", closedAt: "2026-07-01" }] };
  const p = O.painScore(l, "2026-12-20");
  assert.strictEqual(p.days, 48, "a repost counts from the first posting");
  assert.strictEqual(p.reposts, 1);
  assert.strictEqual(p.similar, 2, "the closed role does not count");
  assert.strictEqual(p.score, 64);
  assert.strictEqual(p.level, "High");
  assert.strictEqual(O.painScore(Object.assign({}, l, { jobClosedAt: "2026-12-01", roleAlerts: [] }), "2026-12-20").score, 0);
  const fresh = O.painScore({ id: "y", company: "Y", jobTitle: "Data Engineer", datePosted: "2026-12-18", roleAlerts: [] }, "2026-12-20");
  assert.ok(fresh.score < 5);
});

test("weekly targets: most pain first, clients, conversations and colleagues' companies left out", () => {
  const base = { roleAlerts: [], roleType: "Salesforce Developer", contacts: [] };
  const mk = (id, status, posted, extra) => Object.assign({ id, company: id, status, jobTitle: "Dev " + id, datePosted: posted }, base, extra || {});
  const r = O.rankTargets([
    mk("new", "Not Started", "2026-12-15"), mk("old", "Contacted", "2026-10-01"), mk("client", "Won", "2026-09-01"),
    mk("talking", "Meeting Booked", "2026-09-01"), mk("brians", "Not Started", "2026-09-01", { contacts: [{ id: "c", owner: "Brian" }] }),
    mk("closed", "Not Started", "2026-09-01", { jobClosedAt: "2026-10-01" }),
  ], "2026-12-20");
  assert.deepStrictEqual(r.list.map((x) => x.lead.id), ["old", "new"]);
  assert.strictEqual(r.skipped.colleague, 1);
});

test("warm route flags and the intros-asked count", () => {
  assert.ok(O.warmRoute({ status: "Not Started" }).needsCheck);
  assert.ok(!O.warmRoute({ status: "Won" }).needsCheck, "clients aren't flagged");
  assert.ok(O.warmRoute({ status: "Contacted", warmRoute: { status: "found", introducer: "Brian" } }).askFirst);
  assert.ok(!O.warmRoute({ status: "Contacted", warmRoute: { status: "none" } }).needsCheck);
  const leads = [
    { warmRoute: { status: "asked", askedAt: "2026-12-10" } }, { warmRoute: { status: "introduced", askedAt: "2026-11-01" } },
    { warmRoute: { status: "found", askedAt: "" } }, { warmRoute: { status: "declined", askedAt: "2026-12-19" } }, {},
  ];
  assert.strictEqual(O.introsAsked(leads, "2026-12-20", 28), 2);
});
