// Pulls the plain text out of a dropped document (Word .docx, PDF, text or RTF), so pasted-in call
// notes can be read the same way as typed ones. Nothing is stored here.
const MAX_CHARS = 60000;

function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name || "");
  return m ? m[1].toLowerCase() : "";
}

// Some PDFs hide control characters in their text, and the database refuses a null one, so they come out here.
function tidy(s) {
  return String(s || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_CHARS);
}

async function pdfText(buf) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= Math.min(doc.numPages, 40); i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let out = "", lastY = null;
    content.items.forEach((it) => {
      if (!("str" in it)) return;
      const y = it.transform ? Math.round(it.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && !out.endsWith("\n")) out += "\n";
      out += it.str;
      if (it.hasEOL) out += "\n";
      lastY = y;
    });
    pages.push(out.replace(/\n{2,}/g, "\n"));
  }
  await doc.destroy();
  return pages.join("\n\n");
}

// The biggest text on the first page of a PDF: on a LinkedIn "Save to PDF" export and most CVs,
// that's the person's name. Also returns the lines that follow it (headline, location).
async function pdfNameLines(buf) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    const lines = [];
    content.items.forEach((it) => {
      if (!("str" in it) || !it.transform) return;
      const size = Math.round(Math.hypot(it.transform[2], it.transform[3]) * 10) / 10;
      const y = Math.round(it.transform[5]), x = it.transform[4];
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - y) <= 2 && Math.abs(last.x - x) < 400) { last.text += it.str; last.size = Math.max(last.size, size); }
      else lines.push({ text: it.str, size, y, x });
    });
    const real = lines.map((l) => Object.assign(l, { text: l.text.replace(/\s+/g, " ").trim() })).filter((l) => l.text);
    if (!real.length) return null;
    let top = real[0];
    real.forEach((l) => { if (l.size > top.size && l.text.length <= 60) top = l; });
    const i = real.indexOf(top);
    return { name: top.text, after: real.slice(i + 1, i + 6).map((l) => l.text) };
  } finally { await doc.destroy(); }
}

const HEADINGS = /^(contact|contactar|contato|top skills|aptitudes principales|principais compet[eê]ncias|languages|idiomas|certifications|licencias y certificaciones|certifica[cç][oõ]es|honors-awards|publications|summary|extracto|resumo|about|acerca de|experience|experiencia|experi[eê]ncia|education|educaci[oó]n|forma[cç][aã]o acad[eê]mica|skills|habilidades|projects|proyectos|volunteer experience)$/i;

// stop: the person's name. In LinkedIn exports the sidebar runs straight into the name, headline and
// location, so the last sidebar section has to end there.
function section(lines, re, stop) {
  const i = lines.findIndex((l) => re.test(l));
  if (i === -1) return [];
  const out = [];
  for (let j = i + 1; j < lines.length && out.length < 30; j++) {
    if (HEADINGS.test(lines[j]) || lines[j] === stop || /^page \d+ of \d+$/i.test(lines[j])) break;
    out.push(lines[j]);
  }
  return out;
}

// Proposes a candidate's details from a CV or LinkedIn PDF, for John to check before saving.
async function readCandidate(name, buf) {
  const out = await extractText(name, buf);
  if (out.error) return out;
  const text = out.text;
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const f = {};
  const li = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9%_-]+/i.exec(text.replace(/\s*\n\s*(?=[A-Za-z0-9%_-]+\s*\(LinkedIn\))/g, ""));
  if (li) f.linkedin = "https://www." + li[0].replace(/^(https?:\/\/)?(?:[a-z]{2,3}\.)?/i, "").replace(/\/$/, "") + "/";
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(text);
  if (email) f.email = email[0];
  const phone = /(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{3,4}/.exec(lines.slice(0, 15).join(" "));
  if (phone && phone[0].replace(/\D/g, "").length >= 9) f.phone = phone[0].trim();
  let head = null;
  if (extOf(name) === "pdf") { try { head = await pdfNameLines(buf); } catch (e) { head = null; } }
  if (head && head.name && !HEADINGS.test(head.name) && head.name.split(" ").length <= 6) {
    f.name = head.name;
    // LinkedIn exports: name, headline (one or more lines), then the location, then a heading.
    const cut = head.after.findIndex((l) => HEADINGS.test(l));
    const block = cut === -1 ? head.after.slice(0, 3) : head.after.slice(0, cut);
    const last = block[block.length - 1];
    if (block.length >= 2 && last.length <= 60 && !/[|•@]/.test(last)) { f.location = last; f.headline = block.slice(0, -1).join(" "); }
    else if (block.length) f.headline = block.join(" ");
  } else {
    const first = lines.find((l) => !HEADINGS.test(l) && /^[\p{L} .'-]{4,60}$/u.test(l) && l.split(" ").length >= 2 && l.split(" ").length <= 5);
    if (first) f.name = first;
  }
  if (f.headline && f.headline.length > 200) f.headline = f.headline.slice(0, 200);
  f.skills = section(lines, /^(top skills|aptitudes principales|principais compet[eê]ncias|skills|habilidades)$/i, f.name).filter((l) => l.length <= 60).slice(0, 15);
  // Certificate names wrap onto a second line in LinkedIn exports: join the continuations.
  const certs = [];
  section(lines, /^(certifications|licencias y certificaciones|certifica[cç][oõ]es)$/i, f.name).filter((l) => l.length <= 120).forEach((l) => {
    const starts = /^(salesforce|certified|aws|amazon|microsoft|google|databricks|snowflake|mulesoft|tableau|pmp|scrum|professional|agile|itil|oracle|sap|copado|prosci|csm|psm|azure|ibm|cisco|accredited|safe|hubspot|servicenow)\b/i.test(l);
    if (!certs.length || starts || /^[A-Z0-9]{2,}/.test(l) && !/^[a-z]/.test(l) && certs[certs.length - 1].length > 45) certs.push(l);
    else certs[certs.length - 1] += " " + l;
  });
  f.certifications = certs.slice(0, 20);
  return { text, fields: f };
}

async function docxText(buf) {
  const mammoth = require("mammoth");
  const r = await mammoth.extractRawText({ buffer: buf });
  return r.value.replace(/\n{2,}/g, "\n");
}

// Good enough for notes saved as RTF: drop control words and groups, keep the words.
function rtfText(buf) {
  return buf.toString("latin1")
    .replace(/\\par[d]?\b/g, "\n").replace(/\\line\b/g, "\n")
    .replace(/\\'([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\{\\\*[^{}]*\}/g, "").replace(/\\[a-z]+-?\d* ?/gi, "").replace(/[{}]/g, "");
}

// Returns { text } or { status, error }.
async function extractText(name, buf) {
  const ext = extOf(name);
  if (!Buffer.isBuffer(buf) || !buf.length) return { status: 400, error: "The file was empty." };
  try {
    let text;
    if (ext === "pdf") text = await pdfText(buf);
    else if (ext === "docx") text = await docxText(buf);
    else if (ext === "txt" || ext === "md") text = buf.toString("utf8");
    else if (ext === "rtf") text = rtfText(buf);
    else if (ext === "doc") return { status: 415, error: "Old Word files (.doc) can't be read. In Word, use Save As and pick .docx or PDF, then drop it again." };
    else return { status: 415, error: "Radar can read Word (.docx), PDF, text or RTF files." };
    text = tidy(text);
    if (!text) return { status: 422, error: ext === "pdf" ? "No text found in that PDF. If it's a scan or a photo, copy the text out and paste it instead." : "No text found in that file." };
    return { text };
  } catch (err) {
    console.error("extractText", ext, err && err.message);
    return { status: 422, error: "Couldn't read that file. Open it, copy the text and paste it instead." };
  }
}

module.exports = { extractText, readCandidate };
