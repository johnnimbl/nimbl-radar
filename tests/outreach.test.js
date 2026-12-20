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
