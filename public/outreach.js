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

  // When someone can start, in words a client may read; "" when it isn't known. The availability box in
  // Radar also holds private notes ("Unknown: full-time at Acme"), so only plain timing words get out:
  // one word that isn't on the list and nothing is shown.
  var TIMING = /^(available|availability|now|immediately|immediate|asap|from|in|after|on|early|mid|late|end|beginning|start|starting|of|the|a|an|and|or|to|until|with|notice|period|weeks?|months?|days?|hours?|per|part|full|time|negotiable|next|year|spring|summer|autumn|winter|q[1-4]|\d{1,4}(st|nd|rd|th|h)?|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/;
  function availabilityText(s) {
    s = String(s || "").trim().replace(/[.;,]+$/, "");
    var ws = s.toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter(Boolean);
    if (!ws.length || !ws.every(function (w) { return TIMING.test(w); })) return "";
    if (/\b(now|immediate|immediately|asap)\b/i.test(s)) return "Available now";
    if (!/\d|notice|next|spring|summer|autumn|winter|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/i.test(s)) return "";
    return /^available/i.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : /notice/i.test(s) ? s : "Available " + s.replace(/^(From|In|After|On|Early|Mid|Late|End|Next)\b/, function (w) { return w.toLowerCase(); });
  }

  // Cleared = John has said this person may be put forward. Nobody else is ever pitched.
  function isCleared(t) {
    return !!(t && t.okToShare === true && ["Placed", "Not available"].indexOf(t.status) === -1 && ["Placed", "Not available"].indexOf(t.stage) === -1);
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
    if ((availabilityText(t.availability) || availabilityText(p.availability)) === "Available now") { score += 10; reasons.push("available now"); }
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
    var availText = availabilityText(t.availability) || availabilityText(p.availability);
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

  // ---------------------------------------------------------------- pain score

  var ACTIVE_CONVERSATION = ["Replied", "Meeting Booked", "Proposal Sent"];
  var NOT_TARGETS = ["Won", "Lost", "Not a Fit"].concat(ACTIVE_CONVERSATION);

  // How hard a company is finding it to hire, 0-100, from what Radar has seen of its postings:
  // how long the oldest open role has been open (a repost counts from the first posting),
  // how many times a role was reposted, and how many similar roles are open at once.
  function painScore(l, today) {
    var groups = {};
    allRoles(l).forEach(function (r) { var k = roleKey(r.title) || r.key; (groups[k] = groups[k] || []).push(r); });
    var open = [], reposts = 0;
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      var live = g.filter(function (r) { return !r.closed; });
      if (!live.length) return;
      // A repost is the same title appearing again at least 14 days after the previous posting;
      // copies of one posting on several job boards (same few days) count once.
      var starts = g.map(roleStart).filter(Boolean).sort();
      var postings = 1, lastCounted = starts[0];
      starts.forEach(function (d) { if (daysBetween(lastCounted, d) >= 14) { postings++; lastCounted = d; } });
      var start = g.map(roleStart).filter(Boolean).sort()[0] || "";
      var days = start ? Math.max(0, daysBetween(start, today)) : 0;
      var dated = g.some(function (r) { return isIso(r.posted); });
      open.push({ key: k, title: cleanTitle(live[0].title), roleType: live[0].roleType || "", start: start, days: days, dated: dated, postings: postings, roleKeys: live.map(function (r) { return r.key; }) });
      reposts += Math.max(0, postings - 1);
    });
    var byType = {};
    open.forEach(function (g) { var t = g.roleType || "Other"; byType[t] = (byType[t] || 0) + 1; });
    var similar = 0, similarType = "";
    Object.keys(byType).forEach(function (t) { if (byType[t] > similar) { similar = byType[t]; similarType = t; } });
    open.sort(function (a, b) { return b.days - a.days; });
    var longest = open[0] || null;
    var d = longest ? longest.days : 0;
    var dayPts = d >= 60 ? 40 : d >= 30 ? 25 + Math.round((d - 30) / 30 * 15) : Math.round(d / 30 * 20);
    var repostPts = Math.min(30, reposts * 15);
    var similarPts = similar >= 2 ? Math.min(30, (similar - 1) * 15) : 0;
    var score = open.length ? Math.min(100, dayPts + repostPts + similarPts) : 0;
    var reasons = [];
    if (longest) reasons.push(longest.title + ": open " + d + " day" + (d === 1 ? "" : "s") + (longest.dated ? "" : " (since Radar found it; no posting date)"));
    if (reposts) reasons.push(reposts === 1 ? "reposted once" : "reposted " + reposts + " times");
    if (similar >= 2) reasons.push(similar + " " + similarType + " roles open at once");
    return { score: score, level: score >= 50 ? "High" : score >= 25 ? "Medium" : "Low", days: d, reposts: reposts, similar: similar,
      openRoles: open.length, longest: longest, roles: open, reasons: reasons };
  }

  // The weekly target list: companies worth a candidate-led message, most pain first. Leaves out
  // clients, closed companies, companies already in conversation, companies with no open role, and
  // companies where a colleague looks after a contact.
  function rankTargets(leads, today) {
    var out = [], skipped = { colleague: 0 };
    (leads || []).forEach(function (l) {
      if (NOT_TARGETS.indexOf(l.status) !== -1) return;
      var p = painScore(l, today);
      if (!p.openRoles) return;
      if ((l.contacts || []).some(function (c) { return c.owner; })) { skipped.colleague++; return; }
      out.push({ lead: l, pain: p });
    });
    var pr = { High: 0, Medium: 1, Low: 2 };
    out.sort(function (a, b) {
      return b.pain.score - a.pain.score || (pr[a.lead.priority] || 1) - (pr[b.lead.priority] || 1) ||
        (b.lead.inCrm ? 1 : 0) - (a.lead.inCrm ? 1 : 0) || String(a.lead.company).localeCompare(String(b.lead.company));
    });
    return { list: out, skipped: skipped };
  }

  // ---------------------------------------------------------------- warm routes

  var WARM_LABELS = { unchecked: "Not checked yet", none: "No warm route", found: "Route found", asked: "Intro asked", introduced: "Intro made", declined: "Intro not possible" };

  // Where a company stands on warm routes. needsCheck: nobody has looked for a mutual connection or
  // an introducer yet, so cold outreach should wait. askFirst: a route was found but the intro wasn't asked.
  function warmRoute(l) {
    var w = l.warmRoute || {};
    var status = WARM_LABELS[w.status] ? w.status : "unchecked";
    var live = ["Won", "Lost", "Not a Fit"].indexOf(l.status) === -1;
    return { status: status, label: WARM_LABELS[status], mutuals: w.mutuals || "", introducer: w.introducer || "", note: w.note || "",
      askedAt: w.askedAt || "", checkedAt: w.checkedAt || "", checkedBy: w.checkedBy || "",
      needsCheck: live && status === "unchecked", askFirst: live && status === "found" };
  }

  // Intros asked in the last `days` days (the strategy's measure: 8 or more in 4 weeks).
  function introsAsked(leads, today, days) {
    return (leads || []).filter(function (l) {
      var w = l.warmRoute || {};
      if (!isIso(w.askedAt) || ["asked", "introduced", "declined"].indexOf(w.status) === -1) return false;
      var d = daysBetween(w.askedAt, today);
      return d !== null && d >= 0 && d < days;
    }).length;
  }

  // ---------------------------------------------------------------- outreach results

  // What kind of message an outbound touch was. Uses the type Radar recorded (e.g. 'Candidate pitch');
  // older touches are read from their summary ("Touch 2: First message", "InMail ...").
  function messageType(a) {
    if (a.msgType) return a.msgType;
    var s = String(a.summary || "");
    if (/inmail/i.test(s)) return "InMail";
    if (/candidate pitch|one-page profile|profile i mentioned/i.test(s)) return "Candidate pitch";
    var m = /^\s*touch\s*(\d)\s*:\s*([^\n(]+)/i.exec(s);
    if (m) {
      var name = m[2].trim().replace(/[.:]+$/, "");
      if (/connection/i.test(name)) return "Connection request";
      return name.charAt(0).toUpperCase() + name.slice(1);
    }
    if (a.type === "LinkedIn connection") return "Connection request";
    if (a.type === "Email") return "Other email";
    if (a.type === "LinkedIn message") return "Other LinkedIn message";
    return a.type;
  }
  function channelOf(a) {
    if (/inmail/i.test(String(a.summary || "") + " " + (a.msgType || ""))) return "LinkedIn InMail";
    return a.type;
  }
  var REPLY_STAGES = ["Replied", "Meeting booked", "Not interested"];
  // Text that reads like the other person's words but was logged as outbound.
  var LOOKS_INBOUND = /sent the following message|\breplied\b|their reply|wrote back|responded/i;

  // Every outbound touch since `since` (YYYY-MM-DD or ""), each marked replied or not. A reply counts
  // for the last outbound touch on or before its date. A contact marked Replied, Meeting booked or Not
  // interested with no reply logged counts at their last touch (fromStage).
  function outreachTouches(leads, since) {
    var out = [], suspects = [];
    (leads || []).forEach(function (l) {
      (l.contacts || []).forEach(function (c) {
        var acts = (c.activities || []).map(function (a, i) { return { a: a, i: i }; }).filter(function (x) { return x.a.type !== "Note"; })
          .sort(function (x, y) { return String(x.a.date || "").localeCompare(String(y.a.date || "")) || x.i - y.i; });
        var touches = [];
        acts.forEach(function (x) {
          var a = x.a;
          if (a.direction === "Inbound") {
            var t = null;
            for (var k = touches.length - 1; k >= 0; k--) if (String(touches[k].date) <= String(a.date || "")) { t = touches[k]; break; }
            if (t && !t.replied) { t.replied = true; t.outcome = a.outcome || ""; }
            return;
          }
          if (LOOKS_INBOUND.test(String(a.summary || "").slice(0, 200))) suspects.push({ lead: l, contact: c, activity: a });
          touches.push({ lead: l, contact: c, activity: a, date: a.date || "", n: touches.length + 1, msgType: messageType(a), channel: channelOf(a),
            roleType: l.roleType || "Unspecified", replied: false, outcome: "", fromStage: false });
        });
        if (touches.length && !touches.some(function (t) { return t.replied; }) && REPLY_STAGES.indexOf(c.stage) !== -1) {
          var last = touches[touches.length - 1];
          last.replied = true; last.fromStage = true; last.outcome = c.stage === "Not interested" ? "negative" : "";
        }
        touches.forEach(function (t) { if (!since || String(t.date) >= since) out.push(t); });
      });
    });
    return { touches: out, suspects: suspects };
  }

  function rateRows(touches, keyFn, order) {
    var by = {};
    touches.forEach(function (t) {
      var k = keyFn(t);
      var r = by[k] = by[k] || { key: k, touches: 0, replies: 0, positive: 0, neutral: 0, negative: 0, unknown: 0 };
      r.touches++;
      if (t.replied) { r.replies++; r[t.outcome || "unknown"]++; }
    });
    var rows = Object.keys(by).map(function (k) { var r = by[k]; r.rate = r.touches ? r.replies / r.touches : 0; return r; });
    rows.sort(order || function (a, b) { return b.touches - a.touches || String(a.key).localeCompare(String(b.key)); });
    return rows;
  }

  // Reply rates by message type, channel, touch number and role type, plus the headline numbers.
  function replyStats(leads, since) {
    var r = outreachTouches(leads, since);
    var t = r.touches;
    var people = {}, repliedPeople = {}, meetings = {};
    t.forEach(function (x) {
      people[x.contact.id] = 1;
      if (x.replied) repliedPeople[x.contact.id] = x.outcome || "unknown";
      if (x.contact.stage === "Meeting booked") meetings[x.contact.id] = 1;
    });
    var nPeople = Object.keys(people).length, nReplied = Object.keys(repliedPeople).length;
    var replies = t.filter(function (x) { return x.replied; });
    return {
      touches: t.length, replies: replies.length, people: nPeople, peopleReplied: nReplied,
      peopleRate: nPeople ? nReplied / nPeople : 0,
      positive: replies.filter(function (x) { return x.outcome === "positive"; }).length,
      fromStage: replies.filter(function (x) { return x.fromStage; }).length,
      meetings: Object.keys(meetings).length,
      byType: rateRows(t, function (x) { return x.msgType; }),
      byChannel: rateRows(t, function (x) { return x.channel; }),
      byTouch: rateRows(t, function (x) { return x.n >= 5 ? "5+" : String(x.n); }, function (a, b) { return String(a.key).localeCompare(String(b.key)); }),
      byRole: rateRows(t, function (x) { return x.roleType; }),
      suspects: r.suspects.filter(function (s) { return !since || String(s.activity.date || "") >= since; }),
    };
  }

  return {
    MONTHS: MONTHS, daysBetween: daysBetween, monthName: monthName, cleanTitle: cleanTitle, roleKey: roleKey,
    availabilityText: availabilityText, allRoles: allRoles, openRoles: openRoles, roleStart: roleStart, practiceOf: practiceOf, isCleared: isCleared,
    scoreCandidate: scoreCandidate, matchCandidates: matchCandidates, candidateFacts: candidateFacts, pitchDrafts: pitchDrafts, scrub: scrub,
    warmRoute: warmRoute, introsAsked: introsAsked, WARM_LABELS: WARM_LABELS,
    messageType: messageType, outreachTouches: outreachTouches, replyStats: replyStats,
    painScore: painScore, rankTargets: rankTargets, NOT_TARGETS: NOT_TARGETS,
  };
}));
