// Outreach logic shared by the app (window.RadarOutreach) and the tests (require). Pure functions
// over the state the app already loads: no network, no DOM. Radar only drafts: nothing here sends.
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RadarOutreach = api;
}(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  function isIso(d) { return /^\d{4}-\d{2}-\d{2}/.test(String(d || "")); }
  function dayNum(d) { var p = String(d).slice(0, 10).split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000; }
  function daysBetween(from, to) { return isIso(from) && isIso(to) ? Math.round(dayNum(to) - dayNum(from)) : null; }
  function monthName(d) { return isIso(d) ? MONTHS[+String(d).slice(5, 7) - 1] : ""; }
  function words(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim().split(" ").filter(Boolean); }
  function aOrAn(s) { return /^[aeiou]/i.test(String(s || "").trim()) ? "an" : "a"; }
  function countWords(s) { return String(s || "").trim().split(/\s+/).filter(Boolean).length; }

  // ---------------------------------------------------------------- roles

  // A job title without location or programme tags: "Salesforce Technical Architect (LATAM) - Remote"
  // -> "Salesforce Technical Architect".
  function cleanTitle(t) {
    return String(t || "")
      .replace(/\s*[\(\[][^\)\]]*[\)\]]/g, "")
      .replace(/\s+[-–|]\s+(remote|hybrid|on-?site|usa?|us|united states|canada|latam|contract|full[- ]time).*$/i, "")
      .replace(/\s+in the (usa|us|united states).*$/i, "")
      .replace(/\s{2,}/g, " ").trim();
  }
  // Same role, reposted: compare titles without seniority noise or punctuation.
  function roleKey(t) {
    return words(cleanTitle(t)).map(function (w) { return w === "sr" ? "senior" : w === "jr" ? "junior" : w; })
      .filter(function (w) { return ["the", "a", "an", "and", "of", "for", "remote", "usa", "us", "latam", "contract"].indexOf(w) === -1; }).join(" ");
  }

  // Every posting Radar knows for a company: its main role and the roles the scan found since.
  function allRoles(l) {
    var out = [];
    if (l.jobTitle) out.push({ key: "main", title: l.jobTitle, url: l.jobUrl || "", roleType: l.roleType || "", posted: l.datePosted || "", found: l.dateAdded || "", closed: l.jobClosedAt || "", main: true });
    (l.roleAlerts || []).forEach(function (a) {
      if (!a.jobTitle) return;
      out.push({ key: a.id, title: a.jobTitle, url: a.jobUrl || "", roleType: a.roleType || l.roleType || "", posted: a.datePosted || "", found: a.foundAt || "", closed: a.closedAt || "", main: false });
    });
    return out;
  }
  function openRoles(l) { return allRoles(l).filter(function (r) { return !r.closed; }); }
  function roleStart(r) { return isIso(r.posted) ? r.posted : (isIso(r.found) ? r.found : ""); }

  // ---------------------------------------------------------------- candidates

  var ROLE_WORDS = ["architect", "developer", "engineer", "consultant", "analyst", "ba", "admin", "administrator", "lead", "data", "databricks", "deployed"];
  var SKILL_STOP = ["salesforce", "certified", "consultant", "cloud", "platform", "and", "the", "with", "specialist", "associate", "i", "ii", "for", "of"];

  function practiceOf(text) {
    var t = String(text || "").toLowerCase();
    if (/databricks|snowflake|data engineer|\bdbt\b|\betl\b|spark/.test(t)) return "Data";
    if (/forward deployed|\bfde\b/.test(t)) return "FDE";
    if (/salesforce|apex|\blwc\b|sfdc|mulesoft|tableau|agentforce|cpq/.test(t)) return "Salesforce";
    return "";
  }

  // Cleared = John has said this person may be put forward. Nobody else is ever pitched.
  function isCleared(t) {
    return !!(t && t.okToShare === true && ["Placed", "Not available"].indexOf(t.status) === -1 && ["Placed", "Parked"].indexOf(t.stage) === -1);
  }

  // How well one person fits one open role, 0-100, with the reasons in plain words.
  function scoreCandidate(l, role, t) {
    var roleText = [role.title, role.roleType, l.requiredSkills].join(" ");
    var roleWords = words(roleText);
    var p = t.profile || {};
    var who = [t.headline, p.headline, t.seniority, t.practice].join(" ");
    var whoWords = words(who);
    var score = 0, reasons = [], gaps = [];
    var rp = practiceOf(role.title + " " + role.roleType) || practiceOf(roleText);
    var tp = practiceOf(t.practice + " " + who + " " + (t.skills || []).join(" "));
    if (rp && tp && rp === tp) { score += 30; reasons.push(rp + " practice"); }
    else if (rp && tp && rp !== tp) gaps.push("role is " + rp + ", candidate is " + tp);
    var titleHits = ROLE_WORDS.filter(function (w) { return roleWords.indexOf(w) !== -1 && whoWords.indexOf(w) !== -1; });
    if (titleHits.length) { score += Math.min(30, titleHits.length * 15); reasons.push("title: " + titleHits.join(", ")); }
    var hay = " " + roleWords.join(" ") + " ";
    var skillHits = [];
    (t.certifications || []).concat(t.skills || []).forEach(function (s) {
      var ws = words(s).filter(function (w) { return w.length > 2 && SKILL_STOP.indexOf(w) === -1; });
      if (ws.length && ws.every(function (w) { return hay.indexOf(" " + w + " ") !== -1; }) && skillHits.indexOf(s) === -1) skillHits.push(s);
    });
    if (skillHits.length) { score += Math.min(30, skillHits.length * 6); reasons.push(skillHits.slice(0, 4).join(", ")); }
    if (/now|immediate/i.test(t.availability || p.availability || "")) { score += 10; reasons.push("available now"); }
    // A match Claude already scored for this company counts too.
    var stored = (t.matches || []).filter(function (m) { return m.leadId === l.id && m.status !== "dismissed"; })
      .filter(function (m) { return !role.title || roleKey(m.jobTitle) === roleKey(role.title) || !m.jobTitle; })[0];
    if (stored && stored.score > score) { score = stored.score; reasons.unshift("Claude's match " + stored.score); }
    return { score: Math.min(100, score), reasons: reasons, gaps: gaps };
  }

  // Cleared candidates for this company's role, best first. heldBack = people who score well but
  // are not cleared to share yet (counted only; they are never pitched).
  function matchCandidates(l, role, talent) {
    var list = [], heldBack = 0;
    (talent || []).forEach(function (t) {
      var s = scoreCandidate(l, role, t);
      if (!isCleared(t)) {
        // Only people who could be pitched once John clears them: not someone placed or parked.
        if (s.score >= 50 && t.okToShare !== true && isCleared(Object.assign({}, t, { okToShare: true }))) heldBack++;
        return;
      }
      list.push({ talent: t, score: s.score, reasons: s.reasons, gaps: s.gaps });
    });
    list.sort(function (a, b) { return b.score - a.score || String(a.talent.id).localeCompare(String(b.talent.id)); });
    return { list: list, heldBack: heldBack };
  }

  // ---------------------------------------------------------------- the pitch drafts

  // Only anonymised profile fields go into a message: never the name, email, phone, LinkedIn, city,
  // employer names, notes or CV text.
  function candidateFacts(t, role) {
    var p = t.profile || {};
    var head = String(p.headline || "").trim() || [t.seniority, t.practice, "consultant"].filter(Boolean).join(" ");
    var parts = head.split(",");
    var candRole = parts[0].replace(/,?\s*\d+x certified.*$/i, "").trim();
    var focus = parts.slice(1).join(",").replace(/\d+x certified/i, "").trim().replace(/^and\s+/i, "");
    var skills = (p.skills && p.skills.length ? p.skills : (t.skills || [])).slice(0, 3);
    if (!focus && skills.length) focus = skills.length > 1 ? skills.slice(0, -1).join(", ") + " and " + skills[skills.length - 1] : skills[0];
    var country = String(p.location || "").split(",").pop().trim();
    var certs = (p.certifications && p.certifications.length ? p.certifications : (t.certifications || [])).slice();
    var rw = words(role ? role.title + " " + role.roleType : "");
    var best = certs.filter(function (c) { return words(c).some(function (w) { return w.length > 3 && SKILL_STOP.indexOf(w) === -1 && rw.indexOf(w) !== -1; }); })[0] || certs[0] || "";
    var certPhrase = !certs.length ? "" : certs.length === 1 ? "the " + best + " certification"
      : certs.length + " " + (practiceOf(t.practice) === "Salesforce" ? "Salesforce " : "") + "certifications including " + best;
    var avail = String(t.availability || p.availability || "").trim();
    var availText = /now|immediate/i.test(avail) ? "Available now" : (!avail || /^(unknown|to be confirmed|tbc|tbd)/i.test(avail) ? "" : (/^available/i.test(avail) ? avail : "Available " + avail.replace(/^from\b/i, "from")));
    var years = t.yearsExperience ? Math.round(Number(t.yearsExperience)) : 0;
    return { candRole: candRole, focus: focus, country: country, certPhrase: certPhrase, availText: availText, years: years, headline: head };
  }

  function firstName(c) { var n = c && String(c.name || "").trim(); return n ? n.split(/\s+/)[0] : "[Name]"; }

  // Removes anything that would identify the candidate, in case a profile field slipped one in.
  function scrub(text, t) {
    var out = String(text || ""), leaks = [];
    var bits = [t.email, t.phone, t.linkedin].filter(function (x) { return x && String(x).length > 4; });
    String(t.name || "").split(/\s+/).forEach(function (n) { if (n.replace(/[^a-zA-Z\u00c0-\u024f]/g, "").length >= 3) bits.push(n); });
    bits.forEach(function (b) {
      var re = new RegExp("(^|[^\\w\\u00c0-\\u024f])" + String(b).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?=$|[^\\w\\u00c0-\\u024f])", "gi");
      if (re.test(out)) { leaks.push(b); out = out.replace(re, "$1[removed]"); }
    });
    return { text: out, leaks: leaks };
  }

  // Candidate-led messages from the outreach strategy's templates (email day 1, LinkedIn day 3,
  // profile follow-up day 7, close day 10). Every message names one candidate and one open role.
  function pitchDrafts(o) {
    var l = o.lead, role = o.role || { title: l.jobTitle }, t = o.talent, c = o.contact || null;
    var f = candidateFacts(t, role);
    var name = firstName(c);
    var roleT = cleanTitle(role.title) || "open";
    var start = roleStart(role);
    var since = start && daysBetween(start, o.today) >= 14 ? monthName(start) : "";
    var opener = since ? "Hi " + name + ", I saw " + l.company + " has had the " + roleT + " role open since " + since + "."
      : "Hi " + name + ", I saw " + l.company + " is hiring " + aOrAn(roleT) + " " + roleT + ".";
    var who = "I have " + aOrAn(f.candRole) + " " + f.candRole + (f.country ? " in " + f.country : "");
    var bits = [];
    if (f.certPhrase) bits.push(f.certPhrase);
    if (f.years) bits.push(f.years + " years" + (f.focus ? " on " + f.focus : ""));
    else if (f.focus) bits.push("a focus on " + f.focus);
    who += bits.length ? " with " + bits.join(" and ") + "." : ".";
    var hours = f.availText ? f.availText + ", US hours." : "Works US hours.";
    var email = opener + " " + who + " " + hours + " Want the one-page profile?\n\nJohn";
    var month = /now|immediate/i.test(f.availText) ? "now" : (monthName((String(f.availText).match(/\d{4}-\d{2}-\d{2}/) || [""])[0]) ||
      ((String(f.availText).match(new RegExp(MONTHS.join("|"), "i")) || [""])[0]));
    var subject = roleT + " for " + l.company + ": candidate available" + (month ? " " + month : "");
    var hasEmail = !!(c && /@/.test(c.email || ""));
    var shortRole = f.candRole.split(/\s+and\s+/i)[0];
    var linkedin = hasEmail
      ? "Hi " + name + ", sent you a note about " + aOrAn(shortRole) + " " + shortRole + " who matches your open " + roleT + " role. Happy to share the one-pager here if easier."
      : opener + " " + who + " " + hours + " Happy to share the one-page profile here if useful.";
    var followup = "Here's the profile I mentioned. Worth 20 minutes this week?";
    var close = "If the " + roleT + " role is filled, no problem. Who handles contractor hiring there if it opens again?";
    var out = { subject: subject, email: email, linkedin: linkedin, followup: followup, close: close, hasEmail: hasEmail, leaks: [] };
    ["subject", "email", "linkedin", "followup", "close"].forEach(function (k) {
      var s = scrub(out[k], t);
      out[k] = s.text;
      s.leaks.forEach(function (x) { if (out.leaks.indexOf(x) === -1) out.leaks.push(x); });
    });
    out.emailWords = countWords(out.email);
    out.placeholders = /\[Name\]/.test(out.email + out.linkedin);
    return out;
  }

  return {
    MONTHS: MONTHS, daysBetween: daysBetween, monthName: monthName, cleanTitle: cleanTitle, roleKey: roleKey,
    allRoles: allRoles, openRoles: openRoles, roleStart: roleStart, practiceOf: practiceOf, isCleared: isCleared,
    scoreCandidate: scoreCandidate, matchCandidates: matchCandidates, candidateFacts: candidateFacts, pitchDrafts: pitchDrafts, scrub: scrub,
  };
}));
