// A candidate's summary, laid out to be read at a glance: { lead, about, good: [], check: [], english }.
// Written like this (what the Edit form saves, and what Claude should write):
//   One line on who they are.
//   Strengths:
//   - short point
//   To check:
//   - short point
// Older ones are paragraphs, so their sentences are sorted into the same three places.
const HEAD = /^(strengths?|fit|good|to check|check|gaps?|concerns?)\s*:?\s*$/i, isCheck = (h) => /check|gap|concern/i.test(h);
const LABEL = /\b(Strengths|Fit|Gaps|Concerns|To check)\s*:\s*/;
// About John's list or a ranking rather than the person: stays on the first line.
const ABOUT = /^(John's|On John's|Ranked|Close match|Best \w+ match)\b/;
const CHECK = /\b(check(?! ?list)|ask(s|ing)?|rather than|more \S+ than|less \S+ than|not checked|not shown|modest|better for|not ready|verify|confirm|not (a|an|his|her|their) |not mentioned|only|no (second|other|project|certif\w+|english|marketing|amp\w+)|lists no|suits|very little|limited|mainly manual)\b/i;
const point = (s) => { s = s.trim().replace(/^[-•*]\s*/, "").replace(/[.;,]+$/, "").trim(); return s && s[0].toUpperCase() + s.slice(1); };
const sentences = (s) => s.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý0-9])/).map((x) => x.trim()).filter(Boolean);

function parse(text) {
  const t = String(text || "").trim(), out = { lead: "", about: "", good: [], check: [], english: "" };
  if (!t) return out;
  if (/\n/.test(t)) {
    let into = "", lead = [];
    t.split(/\n+/).map((l) => l.trim()).filter(Boolean).forEach((l) => {
      if (HEAD.test(l)) into = isCheck(l) ? "check" : "good";
      else if (into) out[into].push(point(l)); else lead.push(l);
    });
    if (into) { out.lead = lead.join(" "); return tidy(out); }
  }
  const parts = t.replace(/\s+/g, " ").split(LABEL), first = sentences(parts[0]);
  if (parts.length > 1) {
    first.forEach((s) => { const k = ABOUT.test(s) ? "about" : "lead"; out[k] = (out[k] + " " + s).trim(); });
    for (let i = 1; i < parts.length; i += 2) sentences(parts[i + 1]).forEach((s) => s.split(/;\s+/).forEach((x) => { const p = point(x); if (p) out[isCheck(parts[i]) || /not checked/i.test(p) ? "check" : "good"].push(p); }));
    return tidy(out);
  }
  while (first.length && ABOUT.test(first[0])) out.about = (out.about + " " + first.shift()).trim();
  out.lead = first.shift() || "";
  first.forEach((s) => out[CHECK.test(s) ? "check" : "good"].push(point(s)));
  return tidy(out);
}
// "Lists professional English" says more next to the rate and notice than in a list of strengths.
function tidy(out) {
  out.good = out.good.filter((p) => { const m = /^Lists ([\w/ -]{2,24}?)(?:-level)? English(?: level)?$/.exec(p); if (m && !out.english) out.english = m[1][0].toUpperCase() + m[1].slice(1); return !m; });
  return out;
}
module.exports = { parse };
