// Pulls the plain text out of a dropped document (Word .docx, PDF, text or RTF), so pasted-in call
// notes can be read the same way as typed ones. Nothing is stored here.
const MAX_CHARS = 60000;

function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name || "");
  return m ? m[1].toLowerCase() : "";
}

function tidy(s) {
  return String(s || "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_CHARS);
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

module.exports = { extractText };
