// The quick Nimbl PDF: reading LinkedIn's "Save to PDF" layout and taking out what identifies someone.
const test = require("node:test");
const assert = require("node:assert");
const { PDFDocument } = require("pdf-lib");
const { linkedinPdf } = require("./linkedin-pdf");
const N = require("../server/nimblcv");
const { renderProfilePdf } = require("../server/jdpdf");
const { extractText } = require("../server/textextract");

test("reads LinkedIn's layout", async () => {
  const cv = await N.parseLinkedinPdf(await linkedinPdf());
  assert.strictEqual(cv.headline, "Senior Developer at Acme Corp | Apex and LWC");
  assert.strictEqual(cv.location, "Bogotá, Colombia");
  assert.deepStrictEqual(cv.certifications, ["Salesforce Certified Platform Developer I", "Scrum Master"]);
  assert.deepStrictEqual(cv.jobs.map((j) => [j.company, j.role, j.period, j.place]), [["Acme Corp", "Lead Developer", "Jan 2022 - Present", "Bogotá, Colombia"], ["Acme Corp", "Developer", "Nov 2021 - Jan 2022", ""], ["Salesforce", "Intern", "2018 - 2019", ""]]);
  assert.deepStrictEqual(cv.jobs[0].points, ["Led the Acme Corp platform team.", "Cut costs 2019 - 2021."]);
  assert.deepStrictEqual(cv.jobs[1].points, ["Apex work with Salesforce."]);
  const other = await PDFDocument.create(); other.addPage().drawText("Jane Example CV");
  assert.strictEqual(await N.parseLinkedinPdf(Buffer.from(await other.save())), null);
  assert.strictEqual(await N.parseLinkedinPdf(Buffer.from("not a pdf")), null);
});

test("the anonymous PDF doesn't identify them; the named one keeps contact details out", async () => {
  const cv = await N.parseLinkedinPdf(await linkedinPdf()), t = { id: "tal-jane", name: "Jane Example", skills: ["LWC"], headline: "Developer at Luminor", availability: "Unknown: full-time at Luminor since Oct 2025", english: "Fluent (per Initech, not checked)" };
  const read = async (named) => (await extractText("x.pdf", await renderProfilePdf(Object.assign({}, t, { profile: N.toProfile(cv, t, named) }), { email: "john@nimbl.ai", name: named ? t.name : "" }))).text.replace(/\s+/g, " ");
  const anon = await read(false);
  ["Luminor", "Unknown", "Availability", "Initech", "checked", "Jane", "Example", "Acme", "300 123", "example.com", "Universidad X", "Bogot", "2014"].forEach((x) => assert.ok(!anon.includes(x), x + " leaked"));
  ["Lead Developer", "Jan 2022 - Present", "Server-Side", "Apex work with Salesforce", "2019 - 2021", "BSc Computing", "Colombia"].forEach((x) => assert.ok(anon.includes(x), x + " missing"));
  const named = await read(true);
  ["Luminor", "Unknown", "checked"].forEach((x) => assert.ok(!named.includes(x), x + " leaked"));
  ["Jane Example", "Acme Corp", "Universidad X"].forEach((x) => assert.ok(named.includes(x), x + " missing"));
});

test("other people on the page aren't theirs", () => {
  assert.strictEqual(N.ownText("Jane\nApex\nMore profiles for you\nBob\nMuleSoft"), "Jane\nApex");
  assert.strictEqual(N.ownText("I show more profiles for you daily\nApex"), "I show more profiles for you daily\nApex");
});

test("only plain timing and levels reach a client", () => {
  const { availabilityText } = require("../public/outreach");
  ["Unknown: full-time at Luminor since Oct 2025", "Unknown", "Freelance; capacity unknown", "Runs his own company", "To be confirmed", "Not available now", "Contract with Acme until March", "Full time", ""].forEach((x) => assert.strictEqual(availabilityText(x), "", x));
  assert.strictEqual(availabilityText("Available now"), "Available now");
  assert.strictEqual(availabilityText("Immediately"), "Available now");
  assert.strictEqual(availabilityText("January 2027"), "Available January 2027");
  assert.strictEqual(availabilityText("From 15 February"), "Available from 15 February");
  assert.strictEqual(availabilityText("2 weeks notice"), "2 weeks notice");
  assert.strictEqual(N.englishLevel("Not checked"), "");
  assert.strictEqual(N.englishLevel("Fluent (per his LinkedIn); check on a call"), "Fluent");
  assert.strictEqual(N.englishLevel("Native or bilingual (from his CV, not checked)"), "Native or bilingual");
});

test("works out what a document is", async () => {
  const { fileKind } = require("../server/extcandidate"), b = (s) => Buffer.from(s);
  const is = async (name, body, kind) => assert.strictEqual(await fileKind("detect", name, Buffer.isBuffer(body) ? body : b(body)), kind, name);
  const cv = "Ana Ruiz\nana@x.com\n\nWork Experience\nDeveloper, Acme\n\nEducation\nBSc\n\nSkills\nApex";
  await is("Profile.pdf", await linkedinPdf(), "LinkedIn PDF");
  await is("document.txt", cv, "CV");
  await is("Ana_Ruiz_CV_2026.txt", "Ana Ruiz, developer. Ten years with Salesforce.", "CV");
  await is("Hoja de vida Ana.txt", "Perfil\nAlgo\nExperiencia laboral\nAcme\nEducación\nX", "CV");
  await is("Ana call notes.txt", "Good English. Wants 50 an hour. Skills\nEducation\nSkills", "Call notes");
  await is("meet.txt", "John: How's it going?\nAna: Good thanks\nJohn: Tell me about your role\nAna: I build things\nJohn: Great", "Call notes");
  await is("contract.txt", "This agreement is made between the parties.", "Other");
  await is("photo.png", "x", "Other");
  await is("broken.pdf", "not a pdf", "Other");
  assert.strictEqual(await fileKind("auto", "whatever.pdf", b("x")), "CV");
  assert.strictEqual(await fileKind("Call notes", "x.txt", b(cv)), "Call notes"); // older extensions still choose
});
