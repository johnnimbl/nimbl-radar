const test = require("node:test"), assert = require("node:assert");
const O = require("../public/objections");
const item = (id, title) => ({ id, kind: "objection", title, body: "Answer for " + id });
const ALL = ["cost", "timezone", "quality", "legal", "manage", "vendor", "investors", "badexp"].map((k) => item("obj-" + k, k));
const ids = (t, l) => O.match(t, l || ALL).map((x) => x.id.replace("obj-", ""));

test("finds the right answer for what clients say", () => {
  const says = {
    "Thanks John, but we already have a vendor for this.": "vendor", "We’re all set for now, thanks": "vendor",
    "We work with another agency on these": "vendor", "Honestly it looks too expensive for us": "cost",
    "We don't have the budget this quarter": "cost", "How would the time zones work?": "timezone",
    "They'd need to be online during our hours": "timezone", "How is their English level?": "quality",
    "How do you vet people?": "quality", "Who handles tax and compliance?": "legal",
    "I don't have time to manage another person": "manage", "We don't want to outsource this": "investors",
    "We tried nearshore before and it went badly": "badexp", "We got burned by an offshore team": "badexp",
  };
  for (const [t, want] of Object.entries(says)) assert.ok(ids(t).includes(want), t + " -> " + ids(t));
});
test("stays quiet for ordinary replies", () => {
  for (const t of ["", "Sounds good, can we talk Thursday at 4?", "Not interested, thanks.", "Please send me two profiles", "I'm on holiday until January, reach out then",
    "Speak to Dana, she runs delivery", "We just hired someone", "Great, what are your rates?", "Can you send over the W-9 form?", "Happy new year! All good here."]) assert.deepEqual(ids(t), [], t);
});
test("own objections, limits and private reminders", () => {
  const mine = item("pabc", "Security clearance needed");
  assert.deepEqual(ids("We need people with a security clearance", [mine]), ["pabc"]);
  assert.deepEqual(ids("Security is a big topic for us", [mine]), []);
  assert.equal(O.match("too expensive, we have a time zone problem, and english level, and legal", ALL).length, 2);
  assert.equal(O.answer("Say this.\nTODO: fill in"), "Say this.");
  assert.deepEqual(ids("legal", [{ ...item("obj-legal", "x"), body: "TODO: write" }]), []);
  assert.deepEqual(ids("legal", [{ ...item("obj-legal", "x"), kind: "note" }]), []);
});
