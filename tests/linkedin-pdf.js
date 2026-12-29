// Builds a PDF laid out like LinkedIn's "Save to PDF", for the tests.
const { PDFDocument, StandardFonts } = require("pdf-lib");

// Same positions and sizes as a real export.
async function linkedinPdf(over) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([612, 792]), p2 = doc.addPage([612, 792]);
  const w = (p, x, y, size, t) => p.drawText(t, { x, y, size, font });
  [[738, 13, "Contact"], [718, 10.5, "jane@example.com"], [694, 11, "www.linkedin.com/in/jane-example"], [679, 11, "(LinkedIn)"], [644, 13, "Top Skills"], [625, 10.5, "Apex"], [607, 10.5, "Flow"],
    [555, 13, "Languages"], [535, 10.5, "Inglés (Professional Working)"], [465, 13, "Certifications"], [446, 10.5, "Salesforce Certified Platform"], [433, 10.5, "Developer I"], [415, 10.5, "Scrum Master"]].forEach((r) => w(p1, 22, ...r));
  [[726, 26, (over || {}).name || "Jane Example"], [705, 12, "Senior Developer at Acme Corp | Apex and"], [691, 12, "LWC"], [675, 12, "Bogotá, Colombia"], [638, 15.8, "Summary"], [612, 12, "Call Jane on +57 300 123 4567 or"], [594, 12, "jane@example.com. Built Server-"], [576, 12, "Side tools for Acme Corp. Studied at Universidad X."],
    [530, 15.8, "Experience"], [500, 12, "Acme Corp"], [485, 10.5, "4 years 2 months"], [465, 11.5, "Lead Developer"], [451, 10.5, "enero de 2022 - Present (4 years)"], [436, 10.5, "Bogotá, Colombia"], [415, 10.5, "Led the Acme Corp platform"], [397, 10.5, "team."], [361, 10.5, "Cut costs 2019 - 2021."],
    [325, 11.5, "Developer"], [311, 10.5, "November 2021 - January 2022 (3 months)"], [14, 9, "Page 1 of 2"]].forEach((r) => w(p1, 224, ...r));
  [[737, 10.5, "Apex work with Salesforce."], [690, 12, "Salesforce"], [674, 11.5, "Intern"], [660, 10.5, "2018 - 2019"], [600, 15.8, "Education"], [574, 12, "Universidad X"], [557, 10.5, "BSc Computing · (2014 - 2018)"]].forEach((r) => w(p2, 224, ...r));
  return Buffer.from(await doc.save());
}

module.exports = { linkedinPdf };
