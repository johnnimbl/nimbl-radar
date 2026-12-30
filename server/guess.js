// Best guesses for the boxes beside someone's name (Notice, English, US hours) while nobody has checked them.
// Plain rules over what they wrote to us, then their LinkedIn PDF or where they live. Always shown as a
// guess with its reason, never saved, and dropped as soon as the real answer is filled in.
const day = (d) => (d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : "");
const DAY = 86400000;
// Their own sentences, newest first. Questions are left out: "Is it US hours?" isn't an answer.
function sentences(acts) {
  const out = [];
  (acts || []).forEach((a) => {
    if (a.direction !== "Inbound" || a.type === "Note" || a.type === "Client feedback") return;
    String(a.summary || "").replace(/[’‘]/g, "'").replace(/\s+/g, " ").match(/[^.!?]+(?:\.(?=\d)[^.!?]+)*[.!?]*/g)?.forEach((s) => { if (!/\?\s*$/.test(s)) out.push({ s: s.trim(), date: day(a.activity_date) }); });
  });
  return out;
}
// Their words around the part that matters.
function clip(s, at) {
  const MAX = 110; if (s.length <= MAX) return s;
  let from = at > 70 ? s.indexOf(" ", at - 55) + 1 : 0, to = from + MAX;
  if (to >= s.length) to = s.length; else to = s.lastIndexOf(" ", to);
  return (from ? "…" : "") + s.slice(from, to).trim() + (to < s.length ? "…" : "");
}
const first = (list, test, word) => { for (const x of list) { const value = test(x.s, x); if (value) return { value, quote: clip(x.s, Math.max(0, x.s.search(word))), date: x.date }; } return null; };

const EN = /\b(?:english|ingl[eé]s)\b/i;
function english(list) {
  const g = first(list, (s) => {
    if (!EN.test(s) || /\b(?:the|this) (?:role|client|project|position|job)\b/i.test(s)) return "";
    const lvl = /\b([ABC][12])\b/.exec(s); if (lvl) return lvl[1];
    if (/(?:don't|do not|not|no|can't) (?:really )?(?:speak|hablo|fluent|advanced|very good|so good|good)|english(?: level)? (?:is|isn't)(?: not| only)? ?(?:advanced|basic|limited|low|poor|weak)|\b(?:basic|limited|poor|intermediate) (?:level of )?english/i.test(s)) return "Probably limited";
    if (/improv|learning|practi[cs]ing|studying/i.test(s)) return "Still improving";
    if (/fluent|bilingual|native|advanced|day[- ]to[- ]day|every ?day|daily|(?:work|working|worked|speak|use|using)\b.{0,40}\benglish/i.test(s) && !/mostly|depending/i.test(s)) return "Probably strong";
    return "";
  }, EN);
  if (g) return g;
  // Nothing said about it, but they write to us in English.
  const all = list.map((x) => x.s).join(" ").toLowerCase(), n = (re) => (all.match(re) || []).length;
  const en = n(/\b(?:the|and|for|you|with|is|to|have|this|would|thanks)\b/g), other = n(/\b(?:que|para|con|una|por|los|estoy|gracias|você|não|com|uma|obrigad[oa])\b/g);
  return en >= 8 && en > other * 4 ? { value: "Writes in English", why: "Their messages are in English. Speaking not checked" } : null;
}

const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS = [/^(jan|ene)/i, /^(feb|fev)/i, /^mar/i, /^(apr|abr)/i, /^ma[yi]/i, /^jun/i, /^jul/i, /^(aug|ago)/i, /^(sep|set)/i, /^(oct|out)/i, /^nov/i, /^(dec|dic|dez)/i];
const NUM = "(\\d{1,2}|one|two|three|four|six|un|una|dos|tres)";
const UNIT = "(weeks?|months?|days?|semanas?|mes(?:es)?|d[ií]as?)";
const words = { one: 1, un: 1, una: 1, two: 2, dos: 2, three: 3, tres: 3, four: 4, six: 6 };
const span = (m) => { const n = words[m[1].toLowerCase()] || Number(m[1]), u = /^(w|s)/i.test(m[2]) ? "week" : /^m/i.test(m[2]) ? "month" : "day"; return n + " " + u + (n === 1 ? "" : "s"); };
function notice(list, r, today) {
  const fresh = (x) => (Date.parse(today) - Date.parse(x.date)) / DAY <= 90; // "I can start right away" goes out of date
  const g = first(list, (s, x) => {
    const m = new RegExp("\\b" + NUM + "[ -]" + UNIT + "'?s?'?(?: of| de)? (?:notice|aviso|preaviso)", "i").exec(s) || new RegExp("(?:notice(?: period)?|preaviso)\\b[^.\\d]{0,25}?\\b" + NUM + "[ -]" + UNIT, "i").exec(s);
    if (m) return span(m);
    return fresh(x) && !/\bnot\b|n't/i.test(s) && /\b(?:available|start|join|empezar|disponib\w*)\b.{0,25}(?:immediately|right away|straight away|asap|as soon as possible|inmediat\w*)|\bimmediately available\b|\bbetween jobs\b/i.test(s) ? "Free now" : "";
  }, /notice|preaviso|aviso|available|start|join|disponib|empezar|between/i);
  if (g) return g;
  // A LinkedIn PDF whose jobs have all ended, the last one within a year. Older than that, they've more likely stopped updating it.
  const t = "\n" + String(r.source_text || "").replace(/\r/g, ""), at = t.search(/\n(?:Experience|Experiencia|Experiência)\n/);
  if (at === -1) return null;
  const jobs = t.slice(at).split(/\n(?:Education|Educación|Formação acadêmica)\n/)[0];
  if (/[-–]\s*(?:present|current|now|actualidad|presente|atual|o momento)\b/i.test(jobs)) return null;
  const ends = [...jobs.matchAll(/\b\d{4}\s*[-–]\s*([a-zç]{3,10})\.? (?:de )?(\d{4})\b/gi)].map((m) => [Number(m[2]), MONTHS.findIndex((x) => x.test(m[1]))]).filter((x) => x[1] >= 0).sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
  if (!ends) return null;
  const ago = (Number(today.slice(0, 4)) - ends[0]) * 12 + Number(today.slice(5, 7)) - 1 - ends[1];
  return ago >= 0 && ago <= 12 ? { value: "Maybe free now", why: "Their last job on LinkedIn ended in " + NAMES[ends[1]] + " " + ends[0] } : null;
}

const flat = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const NEAR = /argentin|buenos aires|brazil|brasil|sao paulo|rio de janeiro|colombia|bogota|medellin|mexic|guatemala|peru|\blima\b|chile|santiago de|uruguay|montevideo|paraguay|asuncion|bolivia|ecuador|venezuela|costa rica|panama|salvador|honduras|nicaragua|dominican|puerto rico|canada|united states/;
const EUROPE = /spain|espana|portugal|poland|polska|slovak|bratislava|nitra|czech|croatia|zagreb|serbia|belgrade|romania|bulgaria|hungary|lithuania|latvia|estonia|slovenia|macedonia|bosnia|albania|ireland|united kingdom|england|germany|italy|france|netherlands|austria|greece|ukraine|belarus|barcelona|madrid|warsaw/;
function usHours(list, r) {
  const g = first(list, (s) => {
    if (/\b(?:european|europe|cet)\b.{0,20}\b(?:working )?hours\b/i.test(s)) return "Wants European hours";
    if (/(?:rather than|instead of|not|no|avoid|n't)\b.{0,25}\b(?:us|american|est) (?:time|hours|working)/i.test(s)) return "Probably not";
    if (/\b(?:work|working|worked)\b.{0,30}\b(?:us|u\.s\.|american) (?:company|client|clients|team|teams|hours|time)/i.test(s)) return "Probably yes";
    if (/\b(?:us|american) (?:time ?zones?|hours|working hours)\b/i.test(s)) return "Seems open to it";
    return "";
  }, /europ|\bcet\b|\bus\b|u\.s\.|american|\best\b/i);
  if (g) return g;
  const l = flat(r.location);
  if (NEAR.test(l)) return { value: "Probably yes", why: "They live close to US time. Not asked yet" };
  if (EUROPE.test(l)) return { value: "Partly", why: "Europe is 5 to 7 hours ahead of New York. Not asked yet" };
  return null;
}

// acts newest first. Only what's missing gets a guess.
function guesses(r, acts, known, today) {
  const list = sentences(acts), out = {}, day0 = today || new Date().toISOString().slice(0, 10);
  if (!known.has("Notice")) out.Notice = notice(list, r, day0);
  if (!known.has("English")) out.English = english(list);
  if (!known.has("US hours")) out["US hours"] = usHours(list, r);
  Object.keys(out).forEach((k) => { if (!out[k]) delete out[k]; });
  return out;
}
module.exports = { guesses };
