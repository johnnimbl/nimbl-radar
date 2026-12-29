
(function () {
  "use strict";


  var PRIORITIES = ["High", "Medium", "Low"];
  var STATUSES = ["Not Started", "Researching", "Contacted", "Replied", "Meeting Booked", "Proposal Sent", "Won", "Lost", "Not a Fit"];
  var ACTIVE_STATUSES = ["Contacted", "Replied", "Meeting Booked", "Proposal Sent"];
  var DEAD_STATUSES = ["Lost", "Not a Fit"];
  var CONTACT_ROLES = ["Admin", "Accounting", "HR", "Signatory", "Technical", "Billing"];
  var CONTACT_STAGES = ["Not contacted", "Connection sent", "Request pending", "Connected", "Message sent", "Replied", "Meeting booked", "Not interested", "No response"];
  var ACTIVITY_TYPES = ["LinkedIn connection", "LinkedIn message", "Email", "Call", "Meeting", "Note"];
  // How far along a contact is. "Not interested" outranks everything so it is never auto-suggested away.
  var STAGE_RANK = { "Not contacted": 0, "No response": 0, "Connection sent": 1, "Request pending": 1.5, "Connected": 2, "Message sent": 3, "Replied": 4, "Meeting booked": 5, "Not interested": 99 };
  // Company status a contact's stage pulls the lead up to (forward only).
  var STAGE_TO_STATUS = { "Connection sent": "Contacted", "Request pending": "Contacted", "Connected": "Contacted", "Message sent": "Contacted", "Replied": "Replied", "Meeting booked": "Meeting Booked" };
  var AUTO_ADVANCE_FROM = ["Not Started", "Researching", "Contacted", "Replied", "Meeting Booked"];
  var FOLLOWUP_WINDOW_DAYS = 7;
  // Days until the next nudge once a contact reaches this stage. Edit these to change your rhythm.
  var CADENCE_DAYS = { "Connection sent": 7, "Request pending": 5, "Connected": 2, "Message sent": 5, "Replied": 2, "No response": 14 };
  // The outreach plan every contact follows. "wait" = days after the previous touch (touch 2 counts from
  // the day they accept your connection request). Edit the text or timing here to change the plan.
  var SEQUENCE = [
    { n: 1, name: "Connection request", type: "LinkedIn connection", wait: 0, tip: "Send a LinkedIn connection request with a short note that mentions the role they are hiring for." },
    { n: 2, name: "First message", type: "LinkedIn message", wait: 0, tip: "They accepted: name the open role you saw and offer 2–3 anonymized LATAM profiles." },
    { n: 3, name: "Email follow-up", type: "Email", altType: "LinkedIn message", wait: 5, tip: "Short email repeating the offer. No email on file? Send a second LinkedIn message instead." },
    { n: 4, name: "Value add", type: "LinkedIn message", wait: 5, tip: "Share something useful: a relevant profile, a rate comparison or a hiring tip. No hard ask." },
    { n: 5, name: "Last note", type: "LinkedIn message", wait: 6, tip: "Close the loop: ask if they are the right person (or who is), then stop." }
  ];
  var SEQUENCE_DONE_WAIT = 7; // days after touch 5 before you are nudged to close the contact out
  // Days to wait for a connection request to be accepted. After that, touch 2 asks whether they
  // accepted: yes = a LinkedIn message; no ("Request pending") = an InMail, or an email if Radar has one.
  var PENDING_DAYS = 7;
  var PENDING_TIP = "They haven't accepted your request. Mention you sent one, pick one thing from their profile, name the open role or the harder senior seats, and offer 2–3 anonymised profiles.";
  // If the contact is already past a stage, the earlier touches are counted as done.
  var STAGE_MIN_STEP = { "Connection sent": 1, "Request pending": 1, "Connected": 1, "Message sent": 2 };
  var QUIET_DAYS = 7;            // days without a reply before the app suggests a second person at the company
  var DAILY_NEW_OUTREACH = 10;   // suggested cap for new LinkedIn connection requests per day
  var BOARD_STAGES = ["Not contacted", "Connection sent", "Request pending", "Connected", "Message sent", "Replied", "Meeting booked", "No response", "Not interested"];
  var CANDIDATE_STAGES = ["Identified", "Call booked", "Screen Approved", "Presented", "Interviewing", "Pre-Approved", "Placed", "Not Placed"];
  var PAGE_SIZE_STEP = 8;

  var state = { lastScanned: "", roleTypes: [], leads: [] };
  var filters = { roleType: "All", priority: "All", status: "All", q: "" };
  var expandedId = null;
  var VIEWS = ["home", "leads", "targets", "pipeline", "crm", "talent", "posts", "results", "playbook"];
  var crmLeadId = null;               // the prospect whose full client card is open (CRM tab), if any
  var clientQuery = "";               // CRM list search box
  var inClientCard = false;           // true while the full-page client card is being built (contact cards drop their own timeline)
  var files = [];                     // metadata of uploaded files (the bytes stay on the server)
  var jds = [];                       // job descriptions (Nimbl letterhead PDFs)
  var jdOpen = {};                    // job description id -> editor open
  var jdEdits = {};                   // job description id -> unsaved field values
  var jdNew = {};                     // lead id -> "new job description" form open
  var jdBusy = 0;                     // saves in flight; a background reload must not overwrite them
  var backupInfo = null;              // Google Drive backup status from the server
  var backupOpen = false;             // backup panel open
  var backupBusy = false;
  var extKeys = null;                 // Chrome extension keys (labels only)
  var extNewKey = "";                 // a key just created, shown once
  var uploading = {};                 // "leadId|contactId" -> number of uploads in flight
  var filesPending = 0;               // uploads/deletes in flight; a refresh must not overwrite them
  var FILE_EXTS = ["pdf", "png", "jpg", "jpeg", "webp", "gif", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "rtf"];
  var FILE_MAX_BYTES = 10 * 1024 * 1024;
  var ctOpen = {};                    // client card: contact ids whose detail fields are expanded
  var crmFilter = "Active";           // CRM list filter: Active / Clients / Closed / All
  var CRM_SORTS = [
    { key: "next", label: "Next follow-up" },
    { key: "pain", label: "Most hiring pain" },
    { key: "priority", label: "Priority" },
    { key: "stage", label: "Furthest along" },
    { key: "last", label: "Last touch" },
    { key: "saved", label: "Recently saved" },
    { key: "company", label: "Company A–Z" }
  ];
  var crmSort = "next", crmSortDesc = false, crmLayout = "cards";   // CRM list: sort, direction flip, cards or list
  try {
    var savedCrmView = JSON.parse(window.localStorage.getItem("radar-crm-view") || "{}");
    if (CRM_SORTS.some(function (o) { return o.key === savedCrmView.sort; })) crmSort = savedCrmView.sort;
    if (savedCrmView.layout === "list" || savedCrmView.layout === "cards") crmLayout = savedCrmView.layout;
    crmSortDesc = savedCrmView.desc === true;
  } catch (e) { /* ignore */ }
  function saveCrmView() {
    try { window.localStorage.setItem("radar-crm-view", JSON.stringify({ sort: crmSort, layout: crmLayout, desc: crmSortDesc })); } catch (e) { /* ignore */ }
  }
  var cardMore = false;               // client card: show the full company text instead of the short version
  var tlLimit = 12;                   // client card: how many timeline entries are showing
  var view = "home";
  var pendingTalentHash = "";
  var wonEdit = null;                 // lead id whose "Won by" is being edited
  var pinOpen = null;                 // "lead:<id>" or "talent:<id>": the "pin a note" box that's open
  var stickyEdit = {};                // contact id -> editing its sticky note        // #talent/board or #talent/<id>, applied once the Talent code below has set up
  var pendingFocus = null;            // #lead/<company>/<contact> link (e.g. from the LinkedIn extension), opened once data loads
  (function readHash() {
    var h = (window.location.hash || "").replace(/^#/, "");
    var parts = h.split("/");
    if (VIEWS.indexOf(parts[0]) !== -1) { view = parts[0]; if (view === "crm" && parts[1]) crmLeadId = decodeURIComponent(parts[1]); if (view === "talent" && parts[1]) pendingTalentHash = decodeURIComponent(parts[1]); }
    if (parts[0] === "lead" && parts[1]) pendingFocus = { id: decodeURIComponent(parts[1]), cid: parts[2] ? decodeURIComponent(parts[2]) : "" };
  }());
  var playbook = [];                 // research notes, objection cheat sheet, templates (see server/playbook.js)
  var pbDraft = { body: "", tag: "Research" }; // the note being written/dictated (kept outside the DOM)
  var pbPending = 0;                 // playbook saves in flight
  var NOTE_TAGS = ["Research", "Concern", "Objection heard", "Prospect insight"];
  var TEMPLATE_TAGS = ["Touch 1 · Connection request", "Touch 2 · First message", "Touch 3 · Email", "Touch 4 · Value add", "Touch 5 · Last note", "Reply to an objection", "Other"];
  var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  var dictation = { rec: null, on: false, lang: "en-US" };
  try { dictation.lang = window.localStorage.getItem("radar-dictation-lang") || "en-US"; } catch (e) { /* ignore */ }
  var crmQuery = "";
  var movesAll = false;               // Pipeline: show every next move, not just the top ones
  var draftOpen = {};                 // next-move keys whose draft panel is open
  var draftEdits = {};                // draft id -> text edited on screen before copying
  var MOVES_SHOWN = 8;
  var closedShown = 3;                // Leads tab: how many closed (Not a Fit / Lost) leads are listed
  var boardMore = {};                 // Pipeline board: stages showing all their cards
  var recentAll = false;              // Pipeline: show the full recent-communication list
  var activityForm = null; // the open "Log activity" form, if any (kept outside the DOM so re-renders do not lose it)
  var pageSize = PAGE_SIZE_STEP;
  var readOnly = false;
  var currentUser = null; // { email, name, photo } when Google sign-in is on; null otherwise
  var isOwner = true;       // only the owner connects Drive, manages everyone's keys and changes tracked roles
  var historyOpen = {};     // client card: lead id -> change history showing
  var historyData = {};     // lead id -> { items, loading, error, limit }

  // Who did something, as people read it: "you", "Kai", "Claude". Old entries have no author.
  function myEmail() { return currentUser && currentUser.email ? String(currentUser.email).toLowerCase() : ""; }
  function whoName(email) {
    var e = String(email || "").trim();
    if (!e) return "";
    if (e.indexOf("@") === -1) return e;
    if (myEmail() && e.toLowerCase() === myEmail()) return "you";
    return e.split("@")[0].split(/[._-]+/).filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(" ");
  }
  function byHtml(email, cls) {
    var n = whoName(email);
    return n ? '<span class="' + (cls || "by") + '" title="' + escapeHtml(email) + '">by ' + escapeHtml(n) + '</span>' : "";
  }

  function escapeHtml(s) {
    if (s === null || s === undefined) return "";
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    var parts = iso.split("-");
    if (parts.length !== 3) return iso;
    var months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    var m = parseInt(parts[1], 10) - 1;
    return months[m] + " " + parseInt(parts[2], 10) + ", " + parts[0];
  }

  function pad2(n) { return n < 10 ? "0" + n : "" + n; }

  // Today in the viewer's local calendar, as YYYY-MM-DD.
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function isIsoDate(iso) { return typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso); }

  function dayNum(iso) {
    var p = iso.split("-");
    return Math.round(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)) / 86400000);
  }

  // a - b, in whole days
  function diffDays(a, b) { return dayNum(a) - dayNum(b); }

  function addDays(iso, n) {
    var p = iso.split("-");
    var d = new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10) + n));
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
  }

  function daysSince(iso) {
    if (!isIsoDate(iso)) return null;
    var diff = diffDays(todayStr(), iso);
    return diff >= 0 ? diff : null;
  }

  function statusClass(st) {
    if (ACTIVE_STATUSES.indexOf(st) !== -1) return "st-active";
    if (st === "Won" || st === "Replied") return "st-good";
    if (DEAD_STATUSES.indexOf(st) !== -1) return "st-dead";
    return "";
  }

  function priorityClass(p) {
    return "pill-" + p.toLowerCase();
  }

  function priorityRank(p) {
    return p === "High" ? 0 : p === "Medium" ? 1 : 2;
  }

  function initialsOf(name) {
    var s = (name || "").trim();
    if (!s) return "?";
    var parts = s.split(/\s+/);
    var out = parts[0].charAt(0);
    if (parts.length > 1) out += parts[parts.length - 1].charAt(0);
    return out.toUpperCase();
  }

  function setDeep(obj, path, value) {
    var parts = path.split(".");
    var o = obj;
    for (var i = 0; i < parts.length - 1; i++) o = o[parts[i]];
    o[parts[parts.length - 1]] = value;
  }

  // The Leads tab is for prospecting: companies saved to the CRM live in the CRM tab instead.
  function prospectLeads() { return state.leads.filter(function (l) { return !l.inCrm; }); }

  function newRolesCount() {
    return prospectLeads().filter(function (l) { return l.isNew; }).length;
  }

  function activeOutreachCount() {
    return prospectLeads().filter(function (l) { return ACTIVE_STATUSES.indexOf(l.status) !== -1; }).length;
  }

  function highPriorityCount() {
    return prospectLeads().filter(function (l) { return l.priority === "High"; }).length;
  }

  function isClosedLead(l) { return DEAD_STATUSES.indexOf(l.status) !== -1; }

  // Leads matching the search, role and priority filters (status aside).
  function matchesLeadFilters(l) {
    if (filters.roleType !== "All" && l.roleType !== filters.roleType) return false;
    if (filters.priority !== "All" && l.priority !== filters.priority) return false;
    if (filters.q) {
      var hay = (l.company + " " + l.jobTitle + " " + l.requiredSkills + " " + find.leadTags(l).join(" ")).toLowerCase();
      if (hay.indexOf(filters.q.toLowerCase()) === -1) return false;
    }
    return true;
  }

  // Not a Fit and Lost leads sit in their own section at the bottom of the Leads tab.
  function closedLeads() {
    if (DEAD_STATUSES.indexOf(filters.status) !== -1) return [];
    return prospectLeads().filter(function (l) {
      return isClosedLead(l) && (filters.status === "All") && matchesLeadFilters(l);
    }).sort(function (a, b) { return a.company.localeCompare(b.company); });
  }

  function filteredLeads() {
    return prospectLeads().filter(function (l) {
      if (isClosedLead(l) && DEAD_STATUSES.indexOf(filters.status) === -1) return false;
      if (filters.roleType !== "All" && l.roleType !== filters.roleType) return false;
      if (filters.priority !== "All" && l.priority !== filters.priority) return false;
      if (filters.status !== "All" && l.status !== filters.status) return false;
      if (filters.q) {
        var hay = (l.company + " " + l.jobTitle + " " + l.requiredSkills + " " + find.leadTags(l).join(" ")).toLowerCase();
        if (hay.indexOf(filters.q.toLowerCase()) === -1) return false;
      }
      return true;
    });
  }

  function priorityLeads() {
    return prospectLeads().filter(function (l) {
      return DEAD_STATUSES.indexOf(l.status) === -1 && l.status !== "Won";
    }).sort(function (a, b) {
      var pr = priorityRank(a.priority) - priorityRank(b.priority);
      if (pr !== 0) return pr;
      if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
      return (b.dateAdded || "").localeCompare(a.dateAdded || "");
    }).slice(0, 5);
  }

  function findLead(id) {
    for (var i = 0; i < state.leads.length; i++) if (state.leads[i].id === id) return state.leads[i];
    return null;
  }

  function findContact(l, cid) {
    if (!l || !l.contacts) return null;
    for (var i = 0; i < l.contacts.length; i++) if (l.contacts[i].id === cid) return l.contacts[i];
    return null;
  }

  /* ---------------- CRM helpers ---------------- */

  // Every scheduled follow-up on a live lead, soonest first.
  function allFollowUps() {
    var today = todayStr();
    var out = [];
    state.leads.forEach(function (l) {
      if (DEAD_STATUSES.indexOf(l.status) !== -1) return;
      (l.contacts || []).forEach(function (c) {
        if (c.owner || !isIsoDate(c.nextFollowUp) || c.stage === "Not interested") return;
        out.push({ lead: l, contact: c, days: diffDays(c.nextFollowUp, today) });
      });
    });
    out.sort(function (a, b) {
      if (a.days !== b.days) return a.days - b.days;
      return a.lead.company.localeCompare(b.lead.company);
    });
    return out;
  }

  function dueNowCount() {
    return allFollowUps().filter(function (f) { return f.days <= 0; }).length;
  }

  function leadDueCount(l) {
    var today = todayStr();
    if (DEAD_STATUSES.indexOf(l.status) !== -1) return 0;
    return (l.contacts || []).filter(function (c) {
      return !c.owner && isIsoDate(c.nextFollowUp) && c.stage !== "Not interested" && diffDays(c.nextFollowUp, today) <= 0;
    }).length;
  }

  function notContactedCount() {
    var n = 0;
    state.leads.forEach(function (l) {
      if (DEAD_STATUSES.indexOf(l.status) !== -1) return;
      (l.contacts || []).forEach(function (c) { if (!c.stage || c.stage === "Not contacted") n++; });
    });
    return n;
  }

  function dueLabel(days) {
    if (days < 0) return "Overdue " + (-days) + "d";
    if (days === 0) return "Due today";
    if (days === 1) return "Tomorrow";
    return "In " + days + "d";
  }

  function dueClass(days) {
    return days < 0 ? "due-overdue" : days === 0 ? "due-today" : "due-soon";
  }

  // Which stage would logging this touch move the contact to? "" = leave as is (never moves backward).
  function suggestStage(type, direction, current) {
    var s = "";
    if (type === "LinkedIn connection") s = direction === "Inbound" ? "Connected" : "Connection sent";
    else if (type === "LinkedIn message" || type === "Email" || type === "Call") s = direction === "Inbound" ? "Replied" : "Message sent";
    else if (type === "Meeting") s = "Meeting booked";
    if (!s) return "";
    if (current === "Request pending" && s === "Message sent") return ""; // an InMail or email doesn't connect you
    var cur = STAGE_RANK[current];
    if (cur === undefined) cur = 0;
    return STAGE_RANK[s] > cur ? s : "";
  }

  // Pull the company's status forward when a contact progresses. Never moves backward and never
  // touches Proposal Sent / Won / Lost / Not a Fit.
  function autoAdvanceLead(l, stage) {
    var target = STAGE_TO_STATUS[stage];
    if (!target) return;
    if (AUTO_ADVANCE_FROM.indexOf(l.status) === -1) return;
    if (STATUSES.indexOf(target) > STATUSES.indexOf(l.status)) {
      l.status = target;
      toast(l.company + " moved to " + target + ".");
    }
  }

  function latestTouchDate(c) {
    var best = "";
    (c.activities || []).forEach(function (a) {
      if (a.type !== "Note" && a.date && a.date > best) best = a.date;
    });
    return best;
  }

  function findCandidate(l, cid) {
    if (!l || !l.candidates) return null;
    for (var i = 0; i < l.candidates.length; i++) if (l.candidates[i].id === cid) return l.candidates[i];
    return null;
  }

  function candidateFunnelCounts(l) {
    var counts = {};
    CANDIDATE_STAGES.forEach(function (s) { counts[s] = 0; });
    (l.candidates || []).forEach(function (c) { if (counts.hasOwnProperty(c.stage)) counts[c.stage]++; });
    return counts;
  }

  /* ---- outreach sequence ---- */

  // The plan for one person. Connected people follow SEQUENCE. People who never accepted the request
  // get an InMail instead of LinkedIn messages, or emails when Radar has their address; without an
  // email the plan ends after one last InMail, so InMail credits aren't spent on someone who never replies.
  function planFor(c) {
    if ((c.stage || "") !== "Request pending") return SEQUENCE;
    var em = !!(c.email || "").trim();
    var p = [SEQUENCE[0], { n: 2, name: em ? "First email" : "InMail", via: em ? "email" : "InMail", type: em ? "Email" : "LinkedIn message", wait: 0,
      tip: (em ? "Email them instead of LinkedIn. " : "Send an InMail. ") + PENDING_TIP }];
    if (em) {
      p.push({ n: 3, name: "Email follow-up", via: "email", type: "Email", wait: 5, tip: "Short email repeating the offer." },
        { n: 4, name: "Value add", via: "email", type: "Email", wait: 5, tip: "Share something useful: a relevant profile or a hiring tip. No hard ask." },
        { n: 5, name: "Last note", via: "email", type: "Email", wait: 6, tip: "Close the loop: ask if they are the right person (or who is), then stop." });
    } else {
      p.push({ n: 3, name: "Last note", via: "InMail", type: "LinkedIn message", wait: 7, tip: "One last short InMail: close the loop and ask who the right person is, then stop. (Find their email to keep going by email instead.)" });
    }
    return p;
  }

  function seqStep(c) {
    var n = parseInt(c.sequenceStep, 10);
    if (isNaN(n)) n = 0;
    n = Math.max(n, STAGE_MIN_STEP[c.stage] || 0); // contacts reached before this feature count as already started
    return Math.min(planFor(c).length, Math.max(0, n));
  }

  // Replies and meetings pause the plan; it also ends when all five touches are done.
  function seqPaused(c) {
    var st = c.stage || "Not contacted";
    return st === "Replied" || st === "Meeting booked" || st === "Not interested";
  }

  function seqDone(c) { return seqStep(c) >= planFor(c).length || (c.stage || "") === "No response"; }

  function nextTouch(c) {
    if (seqPaused(c) || seqDone(c)) return null;
    return planFor(c)[seqStep(c)];
  }

  // The channel to use for a touch (touch 3 falls back to LinkedIn when there is no email).
  function touchType(c, t) {
    return t.altType && !(c.email || "").trim() ? t.altType : t.type;
  }

  function touchShort(c, t) {
    return "Touch " + t.n + " · " + t.name + " (" + (t.via || (touchType(c, t) === "Email" ? "email" : "LinkedIn")) + ")";
  }

  function seqStageFloor(c, stage) {
    var m = STAGE_MIN_STEP[stage || c.stage] || 0;
    return Math.max(seqStep(c), m);
  }

  // Days until the next touch, given where the contact will be after this change.
  function sequenceFollowUp(c, stage, step, baseIso) {
    if (stage === "Not interested") return "";
    if (stage === "Replied" || stage === "No response") return cadenceFollowUp(stage, baseIso);
    if (stage === "Meeting booked") return "";
    if (step <= 0) return "";
    var plan = planFor({ stage: stage, email: c.email });
    if (step >= plan.length) return addDays(baseIso, SEQUENCE_DONE_WAIT);
    var t = plan[step];
    var wait = t.wait;
    if (t.n === 2 && stage === "Connection sent") wait = PENDING_DAYS; // a week to see whether they accept
    return addDays(baseIso, wait);
  }

  function renderSequenceBlock(l, c) {
    var step = seqStep(c);
    var plan = planFor(c);
    var dots = plan.map(function (t, i) {
      var cls = i < step ? "seq-dot done" : (i === step && !seqPaused(c) && !seqDone(c) ? "seq-dot now" : "seq-dot");
      return '<span class="' + cls + '" title="Touch ' + t.n + ': ' + escapeHtml(t.name) + '"></span>';
    }).join("");
    var head, body = "";
    var nt = nextTouch(c);
    if (seqPaused(c)) {
      head = (c.stage === "Not interested" ? "Sequence stopped" : "Sequence paused") + " · " + escapeHtml(c.stage);
      body = c.stage === "Not interested" ? "No more messages needed." : "They replied, so the automatic plan is on hold. Handle this one by hand.";
    } else if (seqDone(c)) {
      head = "Sequence complete · " + step + " of " + plan.length + " touches";
      body = (c.stage === "No response" ? "Marked as no response." : "No reply after all " + plan.length + " touches? Mark them No response and move to someone else at the company.");
    } else {
      head = "Touch " + nt.n + " of " + plan.length + " · " + escapeHtml(nt.name) + (nt.via === "InMail" ? " (InMail)" : "");
      body = nt.tip;
      if (nt.n === 2 && (c.stage || "") === "Connection sent") body = "Waiting for them to accept your request. Once they do, send a short LinkedIn message. If they haven't after a week, send an InMail instead (or an email if Radar has their address).";
      if (nt.n === 3 && touchType(c, nt) !== nt.type) body = "No email on file, so send this as a second LinkedIn message. " + nt.tip;
    }
    var controls = "";
    if (!readOnly) {
      var ask = nt && nt.n === 2 && (c.stage || "") === "Connection sent";
      controls = '<div class="seq-controls">' +
        (ask ? '<button type="button" class="btn btn-sm" data-action="req-accepted" data-id="' + l.id + '" data-cid="' + c.id + '">They accepted</button>' +
          '<button type="button" class="btn btn-sm" data-action="req-pending" data-id="' + l.id + '" data-cid="' + c.id + '">Still pending</button>' : '') +
        (nt ? '<button type="button" class="btn btn-sm" data-action="skip-touch" data-id="' + l.id + '" data-cid="' + c.id + '">Skip this touch</button>' : '') +
        '<label class="seq-set">Touches done <select class="mini" data-action="set-seq-step" data-id="' + l.id + '" data-cid="' + c.id + '">' +
          plan.map(function (t, i) { return i; }).concat([plan.length]).map(function (n) { return '<option value="' + n + '"' + (n === step ? " selected" : "") + '>' + n + '</option>'; }).join("") +
        '</select></label>' +
      '</div>';
    }
    return '<div class="seq"><div class="seq-top"><span class="seq-dots" aria-hidden="true">' + dots + '</span><strong>' + head + '</strong></div>' +
      '<div class="seq-tip">' + escapeHtml(body) + '</div>' + controls + '</div>';
  }

  /* ---- who to contact first ---- */

  // How likely this title is the right first call for a tech hire at a smaller company.
  function titleScore(title) {
    var t = (title || "").toLowerCase().trim();
    if (!t) return 0;
    if (/\b(cto|vp|vice president|head of|director|chief|engineering manager|eng manager|founder|co-?founder|ceo|owner|president)\b/.test(t) && !/recruit|talent|hr\b|people|human/.test(t)) return 3;
    if (/recruit|talent|people|human resources|\bhr\b|coo|operations|hiring/.test(t)) return 2;
    return 1;
  }

  function suggestedFirst(l) {
    var best = null, bestScore = -1;
    (l.contacts || []).forEach(function (c) {
      var sc = titleScore(c.title);
      if (sc > bestScore) { best = c; bestScore = sc; }
    });
    return best;
  }

  // Contacts the daily scan found on public pages: shown with "check title" until you confirm,
  // edit their name/title, or log a touch with them.
  function agentFoundContacts(l) { return (l.contacts || []).filter(function (c) { return c.agentFound; }); }
  function markContactChecked(id, cid) {
    var c = findContact(findLead(id), cid);
    if (!c || !c.agentFound) return;
    c.agentFound = false;
    persist();
  }
  function renderAgentFoundNote(l, c) {
    if (!c.agentFound) return "";
    var src = /^https?:\/\//.test(c.sourceUrl || "") ? ' <a href="' + escapeHtml(c.sourceUrl) + '" target="_blank" rel="noopener">where it was found ↗</a>' : '';
    return '<div class="agent-found"><span class="af-tag">Found by the agent</span>' +
      '<span class="af-text">Check ' + escapeHtml((c.name || "this person").split(" ")[0]) + '\'s current title on LinkedIn before reaching out.' + src + '</span>' +
      (readOnly ? "" : '<button type="button" class="btn btn-sm" data-action="contact-checked" data-id="' + l.id + '" data-cid="' + c.id + '">Title checked</button>') + '</div>';
  }

  // The first contact: the one you flagged, otherwise the best fit by title.
  function firstContact(l) {
    var flagged = (l.contacts || []).filter(function (c) { return c.isPrimary; })[0];
    return flagged || suggestedFirst(l);
  }

  function setPrimary(id, cid) {
    var l = findLead(id);
    if (!l) return;
    var target = findContact(l, cid);
    if (!target) return;
    var turningOff = !!target.isPrimary;
    (l.contacts || []).forEach(function (c) { c.isPrimary = false; });
    target.isPrimary = !turningOff;
    persist();
  }

  function lastTouchDays(c) {
    var d = c.lastContacted || latestTouchDate(c);
    return isIsoDate(d) ? diffDays(todayStr(), d) : null;
  }

  // Companies where everyone you have contacted has gone quiet: suggest the next person.
  function secondContactPrompts() {
    var out = [];
    state.leads.forEach(function (l) {
      if (DEAD_STATUSES.indexOf(l.status) !== -1) return;
      var contacts = l.contacts || [];
      // A company where a colleague looks after the relationship: don't go around them.
      if (contacts.some(function (c) { return c.owner; })) return;
      var started = contacts.filter(function (c) { return (c.stage || "Not contacted") !== "Not contacted"; });
      if (!started.length) return;
      var engaged = started.some(function (c) { return c.stage === "Replied" || c.stage === "Meeting booked"; });
      if (engaged) return;
      var quiet = started.filter(function (c) {
        if (c.stage === "Not interested") return false;
        var d = lastTouchDays(c);
        return c.stage === "No response" || (d !== null && d >= QUIET_DAYS);
      });
      var stillActive = started.filter(function (c) { return c.stage !== "Not interested" && c.stage !== "No response"; });
      // Every started contact must be quiet (or closed out) before we suggest someone new.
      if (!quiet.length || stillActive.some(function (c) { return quiet.indexOf(c) === -1; })) return;
      var waiting = quiet[0];
      var days = lastTouchDays(waiting);
      var untouched = contacts.filter(function (c) { return (c.stage || "Not contacted") === "Not contacted"; });
      untouched.sort(function (a, b) { return titleScore(b.title) - titleScore(a.title); });
      out.push({ lead: l, quiet: waiting, days: days, next: untouched[0] || null });
    });
    out.sort(function (a, b) { return (b.days || 0) - (a.days || 0); });
    return out;
  }

  function coverageHtml(l) {
    var have = {};
    (l.contacts || []).forEach(function (c) { (c.roles || []).forEach(function (r) { have[r] = true; }); });
    var pills = CONTACT_ROLES.map(function (r) {
      return '<span class="cov ' + (have[r] ? "cov-yes" : "cov-no") + '">' + (have[r] ? "✓ " : "") + r + '</span>';
    }).join("");
    return '<div class="coverage"><span class="cov-label">Roles covered at this company</span>' + pills + '</div>';
  }

  function newOutreachToday() {
    var today = todayStr(), n = 0;
    state.leads.forEach(function (l) {
      (l.contacts || []).forEach(function (c) {
        (c.activities || []).forEach(function (a) {
          if (a.type === "LinkedIn connection" && a.direction !== "Inbound" && a.date === today) n++;
        });
      });
    });
    return n;
  }

  function cadenceFollowUp(stage, baseIso) {
    var n = CADENCE_DAYS[stage];
    return n ? addDays(baseIso, n) : "";
  }

  function newActId() {
    return "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  }

  function setView(v) {
    view = VIEWS.indexOf(v) !== -1 ? v : "home";
    activityForm = null;
    pitch = null;
    warmEdit = null;
    replyForm = null;
    crmLeadId = null;
    talentId = null;
    talentLog = null;
    stopDictation();
    try { window.history.replaceState(null, "", view === "home" ? window.location.pathname : view === "talent" && talentPage === "board" ? "#talent/board" : "#" + view); } catch (e) { /* ignore */ }
  }

  /* ---------------- rendering ---------------- */

  function renderChip(label, group, value, current) {
    var pressed = current === value ? "true" : "false";
    return '<button class="chip" type="button" aria-pressed="' + pressed + '" data-action="filter" data-group="' + group + '" data-value="' + escapeHtml(value) + '">' + escapeHtml(label) + "</button>";
  }

  function renderStats() {
    var nn = newRolesCount();
    return '' +
      '<div class="stats">' +
        '<div class="stat"><div class="num mono">' + prospectLeads().filter(function (l) { return !isClosedLead(l); }).length + '</div><div class="lbl">Leads to work</div></div>' +
        '<div class="stat' + (nn > 0 ? " stat-highlight" : "") + '"><div class="num mono">' + nn + '</div><div class="lbl">New roles found</div></div>' +
        '<div class="stat"><div class="num mono">' + highPriorityCount() + '</div><div class="lbl">High priority</div></div>' +
        '<div class="stat"><div class="num mono">' + activeOutreachCount() + '</div><div class="lbl">In active outreach</div></div>' +
        '<div class="stat stat-link' + (dueNowCount() > 0 ? " stat-highlight" : "") + '" role="button" tabindex="0" title="Open Follow-ups" data-action="set-view" data-view="pipeline"><div class="num mono">' + dueNowCount() + '</div><div class="lbl">Follow-ups due</div></div>' +
      '</div>';
  }

  function renderNewBanner() {
    var nn = newRolesCount();
    if (nn === 0) return "";
    return '' +
      '<div class="new-banner">' +
        '<span class="new-dot pulse"></span>' +
        '<span><strong>' + nn + ' new role' + (nn === 1 ? "" : "s") + '</strong> found since your last visit.</span>' +
        '<button class="btn btn-sm" type="button" style="margin-left:auto" data-action="mark-all-seen">Mark all as seen</button>' +
      '</div>';
  }

  function renderCaptureBar() {
    var roleChips = state.roleTypes.map(function (r) {
      return '<span class="role-chip">' + escapeHtml(r) + (readOnly || !isOwner ? "" : ' <button type="button" data-action="remove-role" data-role="' + escapeHtml(r) + '" aria-label="Stop tracking ' + escapeHtml(r) + '">×</button>') + '</span>';
    }).join("");
    var roleOpts = state.roleTypes.map(function (r) { return '<option value="' + escapeHtml(r) + '">' + escapeHtml(r) + '</option>'; }).join("");
    return '' +
      '<div class="capture-bar">' +
        '<div class="capture-row">' +
          '<span class="lbl">Tracking</span>' + roleChips +
          (readOnly || !isOwner ? "" : '<input type="text" id="cap-role-name" placeholder="Add a role to track…" style="width:180px"><button class="btn btn-sm" type="button" data-action="add-role">+ Track role</button>') +
        '</div>' +
        (readOnly ? "" : (
        '<div class="capture-row">' +
          '<span class="lbl">Quick add</span>' +
          '<input type="text" id="ql-url" placeholder="Paste a LinkedIn or job-posting URL…" style="flex:1;min-width:220px">' +
          '<input type="text" id="ql-company" placeholder="Company (optional)" style="width:180px">' +
          '<select id="ql-roletype">' + roleOpts + '</select>' +
          '<button class="btn btn-sm btn-primary" type="button" data-action="quick-add">+ Add to Radar</button>' +
        '</div>')) +
        '<p class="help">Paste a link from LinkedIn (or any job board) to capture a lead in one click — it lands in the table below so you or Claude can fill in the rest.</p>' +
      '</div>';
  }

  // Leads tab: a light summary only. The full list lives on the Pipeline tab.
  // Shows cards just for what is due today or overdue (max 3); otherwise one line.
  var FOLLOWUPS_ON_LEADS = 3;
  function renderFollowUps() {
    var all = allFollowUps();
    var due = all.filter(function (f) { return f.days <= 0; });
    var upcoming = all.filter(function (f) { return f.days > 0 && f.days <= FOLLOWUP_WINDOW_DAYS; });
    var link = '<button class="btn-link" type="button" data-action="set-view" data-view="pipeline">Open Follow-ups →</button>';
    if (!due.length) {
      var line;
      if (upcoming.length) {
        var n = upcoming[0];
        line = 'Nothing due today. Next: <strong>' + escapeHtml(n.contact.name || "(unnamed contact)") + '</strong> · ' + escapeHtml(n.lead.company) + ', ' + (n.days === 1 ? 'tomorrow' : 'in ' + n.days + ' days') +
          (upcoming.length > 1 ? ' · ' + (upcoming.length - 1) + ' more this week' : '') + '.';
      } else {
        line = 'Nothing due in the next ' + FOLLOWUP_WINDOW_DAYS + ' days.';
      }
      return '<div class="fu-line"><span>' + line + '</span>' + link + '</div>';
    }
    var shown = due.slice(0, FOLLOWUPS_ON_LEADS);
    var body = shown.map(function (f) {
      var c = f.contact;
      var who = c.name || "(unnamed contact)";
      return '' +
        '<div class="fu-card ' + dueClass(f.days) + '" data-action="goto-lead" data-id="' + f.lead.id + '">' +
          '<span class="due-badge ' + dueClass(f.days) + '">' + dueLabel(f.days) + '</span>' +
          '<div class="pc-main"><div class="nm">' + escapeHtml(who) + ' <span class="fu-co">· ' + escapeHtml(f.lead.company) + '</span></div>' +
          '<div class="rt">' + escapeHtml(c.title || "") + (c.title ? " · " : "") + escapeHtml(c.stage || "Not contacted") + '</div></div>' +
          (readOnly ? "" : '<button class="btn btn-sm" type="button" data-action="followup-log" data-id="' + f.lead.id + '" data-cid="' + c.id + '">Log activity</button>') +
        '</div>';
    }).join("");
    if (due.length > shown.length) body += '<div class="help">+ ' + (due.length - shown.length) + ' more due in Follow-ups.</div>';
    return '<div class="priorities followups"><h3>Due now ' + link + '</h3><div class="priority-list">' + body + '</div></div>';
  }

  function renderPriorities() {
    var items = priorityLeads();
    var body = items.length ? items.map(function (l) {
      return '' +
        '<button type="button" class="priority-card" data-action="goto-lead" data-id="' + l.id + '">' +
          '<span class="pill ' + priorityClass(l.priority) + '">' + l.priority + '</span>' +
          '<div class="pc-main"><div class="nm">' + escapeHtml(l.company) + (l.isNew ? ' <span class="newtag" style="margin-left:6px">NEW</span>' : '') + '</div><div class="rt">' + escapeHtml(l.roleType) + ' · ' + escapeHtml(l.jobTitle) + '</div></div>' +
          '<span class="pill status-pill ' + statusClass(l.status) + '">' + escapeHtml(l.status) + '</span>' +
        '</button>';
    }).join("") : '<div class="priority-empty">Nothing urgent right now — all high-signal leads are either contacted or resolved.</div>';
    return '<div class="priorities"><h3>Top priorities</h3><div class="priority-list">' + body + '</div></div>';
  }

  function renderFilters() {
    var roleChips = renderChip("All roles", "roleType", "All", filters.roleType) +
      state.roleTypes.map(function (r) { return renderChip(r, "roleType", r, filters.roleType); }).join("");
    var statusOpts = '<option value="All"' + (filters.status === "All" ? " selected" : "") + '>All statuses</option>' +
      STATUSES.map(function (s) { return '<option value="' + escapeHtml(s) + '"' + (filters.status === s ? " selected" : "") + '>' + escapeHtml(s) + '</option>'; }).join("");
    var prioChips = renderChip("All priority", "priority", "All", filters.priority) +
      PRIORITIES.map(function (p) { return renderChip(p, "priority", p, filters.priority); }).join("");
    return '' +
      '<div class="filters">' +
        '<div class="chipset">' + roleChips + '</div>' +
        '<div class="chipset">' + prioChips + '</div>' +
        '<select class="mini" data-action="filter-status" aria-label="Filter by outreach status">' + statusOpts + '</select>' +
        '<div class="search">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>' +
          '<input type="text" placeholder="Search company, skill or tag" value="' + escapeHtml(filters.q) + '" data-action="search">' +
        '</div>' +
      '</div>';
  }

  function dueBadgeFor(c) {
    if (c.owner || !isIsoDate(c.nextFollowUp) || c.stage === "Not interested") return "";
    var days = diffDays(c.nextFollowUp, todayStr());
    if (days > FOLLOWUP_WINDOW_DAYS) return "";
    return '<span class="due-badge ' + dueClass(days) + '">' + dueLabel(days) + '</span>';
  }

  function renderActivity(l, c, a) {
    var inbound = a.direction === "Inbound";
    return '' +
      '<div class="activity">' +
        '<div class="act-top">' +
          '<span class="act-type">' + escapeHtml(a.type) + '</span>' +
          (a.type === "Note" ? "" : '<span class="act-dir ' + (inbound ? "act-in" : "act-out") + '">' + (inbound ? "↙ In" : "↗ Out") + '</span>') +
          (inbound ? outcomeBadge(a.outcome) : (a.msgType === "Candidate pitch" ? '<span class="oc-badge oc-pitch">Candidate pitch</span>' : '')) +
          byHtml(a.author, "by act-by") +
          '<span class="act-date">' + fmtDate(a.date) + '</span>' +
          (readOnly ? "" : '<button type="button" class="act-del" data-action="remove-activity" data-id="' + l.id + '" data-cid="' + c.id + '" data-aid="' + escapeHtml(a.id) + '" aria-label="Delete activity">✕</button>') +
        '</div>' +
        (a.summary ? '<div class="act-sum">' + escapeHtml(a.summary) + '</div>' : '') +
      '</div>';
  }

  function renderActivityForm(l, c) {
    var f = activityForm;
    function af(field) { return 'data-action="af-field" data-field="' + field + '"'; }
    var typeOpts = ACTIVITY_TYPES.map(function (t) { return '<option value="' + t + '"' + (f.type === t ? " selected" : "") + '>' + t + '</option>'; }).join("");
    var dirOpts = ["Outbound", "Inbound"].map(function (t) { return '<option value="' + t + '"' + (f.direction === t ? " selected" : "") + '>' + t + '</option>'; }).join("");
    var stageOpts = '<option value=""' + (!f.moveStage ? " selected" : "") + '>Keep: ' + escapeHtml(c.stage || "Not contacted") + '</option>' +
      CONTACT_STAGES.filter(function (s) { return s !== (c.stage || "Not contacted"); }).map(function (s) {
        return '<option value="' + s + '"' + (f.moveStage === s ? " selected" : "") + '>' + s + '</option>';
      }).join("");
    return '' +
      '<div class="activity-form">' +
        '<div class="af-grid">' +
          '<div><label>What happened</label><select ' + af("type") + '>' + typeOpts + '</select></div>' +
          '<div><label>Direction</label><select ' + af("direction") + '>' + dirOpts + '</select></div>' +
          '<div><label>Date</label><input type="date" value="' + escapeHtml(f.date) + '" ' + af("date") + '></div>' +
        '</div>' +
        (f.direction !== "Inbound" && f.type !== "Note" && (RO.warmRoute(l).needsCheck || RO.warmRoute(l).askFirst) ? '<p class="af-touch wr-tip">' + (RO.warmRoute(l).needsCheck ? 'Check warm route first: has anyone looked for a mutual connection or an introducer at ' + escapeHtml(l.company) + '?' : 'There is a warm route here: ask for the intro first.') + '</p>' : '') +
        (f.direction !== "Inbound" && f.type !== "Note" && seqStep(c) < planFor(c).length ? '<p class="af-touch">Counts as touch ' + (seqStep(c) + 1) + ' of ' + planFor(c).length + ' in the outreach plan.</p>' : '') +
        (f.direction === "Inbound" && f.type !== "Note" ? '<div><label>How did the reply go?</label><select ' + af("outcome") + '><option value="">Choose…</option>' +
          OUTCOMES.map(function (o) { return '<option value="' + o[0] + '"' + (f.outcome === o[0] ? ' selected' : '') + '>' + o[1] + ': ' + o[2] + '</option>'; }).join("") + '</select></div>' : '') +
        '<div><label>Summary</label><textarea placeholder="e.g. Sent connection request with the nearshore intro note" ' + af("summary") + '>' + escapeHtml(f.summary) + '</textarea></div>' +
        '<div class="af-grid af-grid-2">' +
          '<div><label>Move contact to stage</label><select ' + af("moveStage") + '>' + stageOpts + '</select></div>' +
          '<div><label>Next follow-up</label><input type="date" value="' + escapeHtml(f.followUp) + '" ' + af("followUp") + '></div>' +
        '</div>' +
        '<div class="af-quick"><span>Follow up in</span>' +
          '<button type="button" class="chip" data-action="af-followup-quick" data-days="3">3 days</button>' +
          '<button type="button" class="chip" data-action="af-followup-quick" data-days="7">1 week</button>' +
          '<button type="button" class="chip" data-action="af-followup-quick" data-days="14">2 weeks</button>' +
          '<button type="button" class="chip" data-action="af-followup-quick" data-days="">No follow-up</button>' +
          (f.followUp && !f.followTouched ? '<span class="af-hint">Suggested from the stage cadence</span>' : '') +
        '</div>' +
        '<div class="row-actions">' +
          '<button type="button" class="btn btn-sm" data-action="cancel-activity">Cancel</button>' +
          '<button type="button" class="btn btn-sm btn-primary" data-action="submit-activity" data-id="' + l.id + '" data-cid="' + c.id + '">Save activity</button>' +
        '</div>' +
      '</div>';
  }

  function renderContactSticky(l, c) {
    if (stickyEdit[c.id] && !readOnly) {
      return '<div class="ct-sticky ct-sticky-edit"><textarea id="sticky-' + escapeHtml(c.id) + '" rows="2" placeholder="Something to remember every time you look at ' + escapeHtml((c.name || "this person").split(" ")[0]) + '">' + escapeHtml(c.sticky || "") + '</textarea>' +
        '<div class="pin-meta"><button type="button" class="btn btn-sm btn-primary" data-action="sticky-save" data-id="' + l.id + '" data-cid="' + c.id + '">Save</button>' +
        '<button type="button" class="btn-link" data-action="sticky-cancel" data-cid="' + c.id + '">Cancel</button></div></div>';
    }
    if (!c.sticky) return readOnly ? '' : '<button type="button" class="btn-link ct-sticky-add" data-action="sticky-edit" data-cid="' + c.id + '">+ Sticky note</button>';
    return '<div class="ct-sticky"><span class="ct-sticky-text">' + escapeHtml(c.sticky) + '</span>' +
      (readOnly ? '' : '<span class="ct-sticky-acts"><button type="button" class="btn-link" data-action="sticky-edit" data-cid="' + c.id + '">Edit</button>' +
        '<button type="button" class="btn-link" data-action="sticky-clear" data-id="' + l.id + '" data-cid="' + c.id + '">Remove</button></span>') + '</div>';
  }

  function renderContactCard(l, c) {
    var d = readOnly ? " disabled" : "";
    var stage = c.stage || "Not contacted";
    var rolesPills = CONTACT_ROLES.map(function (r) {
      var active = c.roles && c.roles.indexOf(r) !== -1;
      return '<button type="button" class="role-pill' + (active ? ' active' : '') + '" data-action="toggle-contact-role" data-id="' + l.id + '" data-cid="' + c.id + '" data-role="' + r + '"' + d + '>' + r + '</button>';
    }).join("");
    var formOpen = view === "leads" && activityForm && activityForm.leadId === l.id && activityForm.cid === c.id;
    var detailsOpen = !inClientCard || !!ctOpen[c.id] || !c.name;
    var acts = (c.activities || []).map(function (a, i) { return { a: a, i: i }; }).sort(function (x, y) {
      var dc = (y.a.date || "").localeCompare(x.a.date || "");
      return dc !== 0 ? dc : y.i - x.i;
    });
    var timeline = acts.length
      ? '<div class="activity-list">' + acts.map(function (x) { return renderActivity(l, c, x.a); }).join("") + '</div>'
      : '<div class="act-empty">No activity logged yet.</div>';
    var lastTouch = acts.filter(function (x) { return x.a.type !== "Note"; })[0];
    var answers = lastTouch && lastTouch.a.direction === "Inbound" && c.stage !== "Not interested" && !c.owner ? answersHtml(lastTouch.a.summary) : "";
    var linkedinOk = /^https?:\/\//.test(c.linkedin || "");
    var fc = firstContact(l);
    var isFirst = fc && fc.id === c.id && (l.contacts || []).length > 0;
    var suggested = !c.isPrimary && isFirst && (l.contacts || []).length > 1;
    var firstBadge = c.isPrimary ? '<span class="first-badge">★ First contact</span>' : (suggested ?
      '<span class="first-suggest-wrap"><span class="first-badge first-suggest" title="Best fit by job title">★ Suggested first</span>' +
      (readOnly ? "" : '<button type="button" class="first-confirm" data-action="toggle-primary" data-id="' + l.id + '" data-cid="' + c.id + '" title="Keep ' + escapeHtml(c.name || "this person") + ' as the first contact">Confirm</button>') + '</span>' : "");
    return '' +
      '<div class="contact-card' + (c.isPrimary ? ' is-primary' : '') + '" data-contact="' + escapeHtml(c.id) + '">' +
        '<div class="contact-head">' +
          '<div class="avatar">' + escapeHtml(initialsOf(c.name)) + '</div>' +
          '<div class="ct-name-wrap"><input class="ct-name-input" type="text" value="' + escapeHtml(c.name) + '" placeholder="Contact name" data-action="edit-contact" data-field="name" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
          firstBadge +
          (c.owner ? '<span class="owner-badge" title="' + escapeHtml(c.owner) + ' looks after this relationship">' + escapeHtml(c.owner) + '\'s contact</span>' : '') +
          '<select class="mini ct-stage" data-action="set-contact-stage" data-id="' + l.id + '" data-cid="' + c.id + '" aria-label="Outreach stage"' + d + '>' +
            CONTACT_STAGES.map(function (s) { return '<option value="' + s + '"' + (stage === s ? " selected" : "") + '>' + s + '</option>'; }).join("") +
          '</select>' +
          (readOnly ? "" : '<button class="btn btn-ghost btn-sm" type="button" data-action="remove-contact" data-id="' + l.id + '" data-cid="' + c.id + '" aria-label="Remove contact">✕</button>') +
        '</div>' +
        renderContactSticky(l, c) +
        renderAgentFoundNote(l, c) +
        (c.name ? renderDeciderRow(l, c) : "") +
        renderEmailFinder(l, c) +
        '<div class="ct-crm">' +
          (c.owner ? '<div class="owner-note">' + escapeHtml(c.owner) + ' looks after ' + escapeHtml((c.name || "this person").split(" ")[0]) +
            ', so Radar doesn\'t suggest messages or follow-ups for them. Check with ' + escapeHtml(c.owner) + ' before reaching out.</div>' : renderSequenceBlock(l, c)) +
          '<div class="ct-meta">' +
            '<span>Last contacted: <strong>' + (c.lastContacted ? fmtDate(c.lastContacted) : "never") + '</strong></span>' +
            (whoName(c.addedBy) ? '<span>Added by ' + escapeHtml(whoName(c.addedBy)) + '</span>' : '') +
            '<label>Next follow-up <input type="date" value="' + escapeHtml(c.nextFollowUp || "") + '" data-action="set-followup" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></label>' +
            dueBadgeFor(c) +
            (linkedinOk ? '<a href="' + escapeHtml(c.linkedin) + '" target="_blank" rel="noopener">LinkedIn ↗</a>' : '') +
            (readOnly || (l.contacts || []).length < 2 || suggested ? "" : '<button type="button" class="btn-link" data-action="toggle-primary" data-id="' + l.id + '" data-cid="' + c.id + '">' + (c.isPrimary ? "Remove first-contact flag" : "Make first contact") + '</button>') +
          '</div>' +
          contactReplySuggestions(l, c).map(function (r) { return renderReplySuggestion(l, r, false); }).join("") + answers +
          (formOpen ? renderActivityForm(l, c) : (readOnly ? "" : '<div class="ct-log-btns"><button class="btn btn-sm" type="button" data-action="open-activity-form" data-id="' + l.id + '" data-cid="' + c.id + '">+ Log activity</button>' +
            ((c.activities || []).some(function (a) { return a.direction !== "Inbound" && a.type !== "Note"; }) ? '<button class="btn btn-sm btn-reply" type="button" data-action="reply-open" data-id="' + l.id + '" data-cid="' + c.id + '">↙ Replied</button>' : '') + '</div>')) +
          (inClientCard ? "" : timeline) +
          renderContactFiles(l, c) +
        '</div>' +
        (inClientCard ? renderContactSummary(l, c, detailsOpen) : "") +
        (detailsOpen ? (
        '<div class="field-row">' +
          '<div><label>Title</label><input type="text" value="' + escapeHtml(c.title) + '" data-action="edit-contact" data-field="title" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
          '<div><label>Phone</label><input type="text" value="' + escapeHtml(c.phone) + '" data-action="edit-contact" data-field="phone" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Email</label><input type="email" value="' + escapeHtml(c.email) + '" data-action="edit-contact" data-field="email" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
          '<div><label>LinkedIn</label><input type="text" value="' + escapeHtml(c.linkedin) + '" data-action="edit-contact" data-field="linkedin" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Location</label><input type="text" value="' + escapeHtml(c.location || "") + '" placeholder="e.g. Atlanta, GA" data-action="edit-contact" data-field="location" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
          '<div><label>Whose contact</label><input type="text" value="' + escapeHtml(c.owner || "") + '" placeholder="Leave empty if it\'s yours, or e.g. Brian" data-action="edit-contact" data-field="owner" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
        '</div>' +
        '<div class="role-pills">' + rolesPills + '</div>'
        ) : "") +
      '</div>';
  }

  // Inside the client card a contact's editable fields stay folded away until asked for.
  function renderContactSummary(l, c, open) {
    var bits = [];
    if (c.title) bits.push(escapeHtml(c.title));
    if (c.location) bits.push(escapeHtml(c.location));
    if (c.email) bits.push('<a href="mailto:' + escapeHtml(c.email) + '">' + escapeHtml(c.email) + '</a>');
    if (c.phone) bits.push(escapeHtml(c.phone));
    return '<div class="ct-summary"><span>' + (bits.length ? bits.join(' · ') : 'No title or contact details yet') + '</span>' +
      '<button type="button" class="btn-link" data-action="ct-toggle" data-cid="' + c.id + '" aria-expanded="' + (open ? "true" : "false") + '">' + (open ? "Hide details" : (readOnly ? "Show details" : "Edit details")) + '</button></div>';
  }

  /* ---------------- Find email ---------------- */

  var findingEmail = {};
  var EMAIL_STATUS = {
    published: { label: "Published", cls: "em-good", tip: "Published by the company or seen on public pages" },
    verified: { label: "Verified", cls: "em-good", tip: "The company's mail server confirmed this address exists" },
    likely: { label: "Likely", cls: "em-mid", tip: "Matches the company's email format; not confirmed" },
    guess: { label: "Best guess, unverified", cls: "em-weak", tip: "A guess from common formats; it may bounce" },
  };

  function emailBadge(status) {
    var s = EMAIL_STATUS[status];
    return s ? '<span class="em-badge ' + s.cls + '" title="' + escapeHtml(s.tip) + '">' + escapeHtml(s.label) + '</span>' : "";
  }

  function renderEmailFinder(l, c) {
    var info = c.emailInfo;
    var busy = !!findingEmail[c.id];
    var btn = function (label) {
      return readOnly ? "" : '<button type="button" class="btn btn-sm" data-action="find-email" data-id="' + l.id + '" data-cid="' + c.id + '"' + (busy ? " disabled" : "") + '>' + (busy ? "Looking…" : label) + '</button>';
    };
    if (!info) return c.email ? "" : '<div class="em-find">' + btn("Find email") + '</div>';
    var src = info.source ? '<span class="em-src">' + escapeHtml(info.source) +
      (/^https?:\/\//.test(info.sourceUrl || "") ? ' <a href="' + escapeHtml(info.sourceUrl) + '" target="_blank" rel="noopener">source ↗</a>' : "") + '</span>' : "";
    var left = typeof info.hunterLeft === "number" ? '<span class="em-left">' + info.hunterLeft + ' Hunter search' + (info.hunterLeft === 1 ? "" : "es") + ' left this month</span>' : "";
    var notes = (info.notes || []).map(function (n) { return '<div class="em-note">' + escapeHtml(n) + '</div>'; }).join("");
    var body;
    if (info.email && info.email === (c.email || "").toLowerCase()) {
      body = '<a href="mailto:' + escapeHtml(info.email) + '">' + escapeHtml(info.email) + '</a>' + emailBadge(info.status) + src;
    } else if (info.email) {
      body = '<span>Found <strong>' + escapeHtml(info.email) + '</strong></span>' + emailBadge(info.status) + src +
        (readOnly ? "" : '<button type="button" class="btn-link" data-action="use-found-email" data-id="' + l.id + '" data-cid="' + c.id + '">' + (c.email ? "Replace " + escapeHtml(c.email) : "Use this") + '</button>');
    } else {
      body = '<span>No email found for ' + escapeHtml((c.name || "this person").split(" ")[0]) + ' at ' + escapeHtml(info.domain || "the company") + '.</span>' +
        (info.guesses && info.guesses.length ? '<details class="em-guesses"><summary>Common formats to try (unverified)</summary><div>' +
          info.guesses.map(function (g) { return '<code>' + escapeHtml(g) + '</code>'; }).join(" ") + '</div></details>' : "");
    }
    return '<div class="em-find em-box"><div class="em-row">' + body + '</div>' + notes +
      '<div class="em-row em-foot"><span>Checked ' + escapeHtml(fmtDate((info.checkedAt || "").slice(0, 10))) + '</span>' + left + btn("Search again") + '</div></div>';
  }

  function findEmail(leadId, cid) {
    if (pendingSave) { toast("Saving your changes first. Try again in a moment."); return; }
    findingEmail[cid] = true; render();
    fetch("/api/contacts/" + encodeURIComponent(cid) + "/find-email", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    }).then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return null; }
      return res.json().catch(function () { return {}; }).then(function (b) {
        if (!res.ok) throw new Error(b.error || ("HTTP " + res.status));
        return fetch("/api/state").then(function (r) { return r.ok ? r.json() : null; }).then(function (fresh) { return { fresh: fresh, result: b }; });
      });
    }).then(function (x) {
      delete findingEmail[cid];
      if (!x) return;
      if (x.fresh) { state = x.fresh; }
      render();
      var info = x.result.info || {};
      var st = EMAIL_STATUS[info.status];
      toast(info.email ? (x.result.emailSet ? "Email saved: " : "Found: ") + info.email + (st ? " (" + st.label + ")" : "") : "No email found. Radar listed the common formats to try.");
    }).catch(function (err) {
      delete findingEmail[cid]; render();
      toast("Couldn't look up the email: " + (err && err.message ? err.message : "unknown error"));
    });
  }

  function useFoundEmail(leadId, cid) {
    var l = findLead(leadId), c = l && findContact(l, cid);
    if (!c || !c.emailInfo || !c.emailInfo.email) return;
    c.email = c.emailInfo.email;
    persist();
    toast("Email saved. It's marked " + ((EMAIL_STATUS[c.emailInfo.status] || {}).label || "found") + ".");
  }

  /* ---------------- Uploaded files ---------------- */

  function fmtSize(n) {
    if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
    if (n >= 1024) return Math.round(n / 1024) + " KB";
    return n + " B";
  }

  function fileExt(name) { var m = /\.([A-Za-z0-9]{1,5})$/.exec(name || ""); return m ? m[1].toLowerCase() : ""; }

  function leadFiles(leadId) { return files.filter(function (f) { return f.leadId === leadId; }); }
  function contactFiles(leadId, cid) { return files.filter(function (f) { return f.leadId === leadId && f.contactId === cid; }); }

  function renderFileItem(l, f, showOwner) {
    var owner = "";
    if (showOwner && f.contactId) {
      var oc = findContact(l, f.contactId);
      if (oc) owner = '<span class="file-owner">' + escapeHtml(oc.name || "(unnamed contact)") + '</span>';
    }
    return '<div class="file-item">' +
      '<span class="file-ext">' + escapeHtml((f.ext || fileExt(f.name) || "file").toUpperCase()) + '</span>' +
      '<a class="file-name" href="/api/files/' + encodeURIComponent(f.id) + '" target="_blank" rel="noopener">' + escapeHtml(f.name) + '</a>' +
      owner +
      '<span class="file-meta">' + fmtSize(f.size) + ' · ' + fmtDate((f.uploadedAt || "").slice(0, 10)) + (whoName(f.uploadedBy) ? ' · by ' + escapeHtml(whoName(f.uploadedBy)) : '') + '</span>' +
      (readOnly ? "" : '<button type="button" class="act-del" data-action="file-remove" data-fid="' + escapeHtml(f.id) + '" aria-label="Delete file ' + escapeHtml(f.name) + '">✕</button>') +
    '</div>';
  }

  function renderUploadButton(l, cid, label) {
    if (readOnly) return "";
    var busy = uploading[l.id + "|" + (cid || "")] > 0;
    return '<label class="btn btn-sm file-btn' + (busy ? ' is-busy' : '') + '">' + (busy ? "Uploading…" : label) +
      '<input type="file" class="file-input" multiple accept="' + FILE_EXTS.map(function (e) { return "." + e; }).join(",") + '" data-action="file-input" data-id="' + l.id + '" data-cid="' + (cid || "") + '"' + (busy ? " disabled" : "") + '></label>';
  }

  function renderContactFiles(l, c) {
    var list = contactFiles(l.id, c.id);
    if (readOnly && !list.length) return "";
    return '<div class="ct-files">' + list.map(function (f) { return renderFileItem(l, f, false); }).join("") +
      renderUploadButton(l, c.id, list.length ? "+ Attach another file" : "+ Attach a file (profile PDF, CV…)") + '</div>';
  }

  function uploadFiles(leadId, cid, fileList) {
    var picked = Array.prototype.slice.call(fileList || []);
    if (!picked.length) return;
    var key = leadId + "|" + (cid || "");
    var ok = picked.filter(function (f) {
      if (FILE_EXTS.indexOf(fileExt(f.name)) === -1) { toast("“" + f.name + "” isn't a supported type. Use a PDF, an image, or an Office, text or CSV file."); return false; }
      if (f.size > FILE_MAX_BYTES) { toast("“" + f.name + "” is over the 10 MB limit."); return false; }
      if (f.size === 0) { toast("“" + f.name + "” is empty."); return false; }
      return true;
    });
    if (!ok.length) return;
    uploading[key] = (uploading[key] || 0) + ok.length;
    filesPending += ok.length;
    render();
    var done = 0;
    var chain = Promise.resolve();
    ok.forEach(function (f) {
      chain = chain.then(function () {
        return fetch("/api/leads/" + encodeURIComponent(leadId) + "/files" + (cid ? "?contactId=" + encodeURIComponent(cid) : ""), {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(f.name) },
          body: f
        }).then(function (res) {
          if (res.status === 401) { window.location.href = "/auth/login"; return null; }
          return res.json().catch(function () { return {}; }).then(function (body) {
            if (!res.ok) throw new Error(body.error || ("HTTP " + res.status));
            return body;
          });
        }).then(function (meta) {
          if (meta && meta.id) { files.push(meta); done++; }
        }).catch(function (err) {
          toast("Couldn't upload “" + f.name + "”: " + (err && err.message ? err.message : "unknown error"));
        }).then(function () {
          uploading[key]--;
          filesPending--;
        });
      });
    });
    chain.then(function () {
      if (done) toast(done === 1 ? "File saved." : done + " files saved.");
      render();
    });
  }

  function removeFile(fid) {
    var f = files.filter(function (x) { return x.id === fid; })[0];
    if (!f) return;
    if (!window.confirm("Delete “" + f.name + "”? This can't be undone.")) return;
    files = files.filter(function (x) { return x.id !== fid; });
    filesPending++;
    render();
    fetch("/api/files/" + encodeURIComponent(fid), { method: "DELETE" }).then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return; }
      if (!res.ok) throw new Error("HTTP " + res.status);
    }).catch(function (err) {
      files.push(f);
      toast("Couldn't delete the file: " + (err && err.message ? err.message : "unknown error"));
      render();
    }).then(function () { filesPending--; });
  }

  function loadFiles() {
    return fetch("/api/files").then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return null; }
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (list) {
      if (!list || filesPending > 0) return;
      if (JSON.stringify(list) !== JSON.stringify(files)) {
        files = list;
        var a = document.activeElement;
        var typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
        if (!typing && !activityForm && !dictation.on && view !== "playbook") render();
      }
    }).catch(function () { /* files are optional; everything else keeps working without them */ });
  }

  /* ---------------- Job descriptions (letterhead PDFs) ---------------- */

  var JD_FIELDS = [
    { k: "title", label: "Role title" },
    { k: "practice", label: "Practice area", half: true },
    { k: "location", label: "Location", half: true },
    { k: "type", label: "Type", half: true },
    { k: "level", label: "Level", half: true },
    { k: "about", label: "About the role", area: 5 },
    { k: "responsibilities", label: "What you will do (one per line)", area: 6, list: true },
    { k: "requirements", label: "What we are looking for (one per line)", area: 6, list: true },
    { k: "niceToHave", label: "Nice to have (one per line)", area: 5, list: true },
    { k: "language", label: "Language", area: 2 },
    { k: "apply", label: "How to apply", area: 3 }
  ];

  function leadJds(leadId) { return jds.filter(function (j) { return j.leadId === leadId; }); }
  function lastPhone() { try { return window.localStorage.getItem("radar-jd-phone") || ""; } catch (e) { return ""; } }

  function jdApi(method, url, body) {
    jdBusy++;
    return fetch(url, { method: method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
      .then(function (res) {
        if (res.status === 401) { window.location.href = "/auth/login"; return null; }
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .finally(function () { jdBusy--; });
  }

  function loadJds() {
    return fetch("/api/job-descriptions").then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return null; }
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || jdBusy > 0) return;
      if (JSON.stringify(data.items) !== JSON.stringify(jds)) {
        jds = data.items;
        var a = document.activeElement;
        var typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
        if (!typing && !activityForm && !dictation.on && view !== "playbook") render();
      }
    }).catch(function () { /* optional feature */ });
  }

  /* ---------------- Talent: candidates and the roles they match ---------------- */

  var talent = [];                    // see server/talent.js
  var talentQuery = "";
  var talentOpen = {};                // candidate id -> dismissed matches shown
  var talentBusy = 0;

  function loadTalent() {
    return fetch("/api/talent").then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return null; }
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || talentBusy > 0) return;
      if (JSON.stringify(data.items) !== JSON.stringify(talent)) {
        talent = data.items;
        var a = document.activeElement;
        var typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
        // Other tabs use Talent too (the pitch panel on each company), so redraw wherever you are.
        if (!typing && !activityForm && !pitch) render();
      }
    }).catch(function () { /* optional feature */ });
  }

  function talentApi(method, url, body) {
    talentBusy++;
    return fetch(url, { method: method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
      .then(function (res) {
        if (res.status === 401) { window.location.href = "/auth/login"; return null; }
        return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || ("HTTP " + res.status)); return j; });
      })
      .then(function (t) {
        if (t && t.id) talent = talent.map(function (x) { return x.id === t.id ? t : x; });
        return t;
      })
      .catch(function (err) { toast("Couldn't save: " + (err && err.message ? err.message : "unknown error")); })
      .finally(function () { talentBusy--; render(); });
  }

  function findTalent(id) { return talent.filter(function (t) { return t.id === id; })[0] || null; }
  function saveTalentField(id, key, value) {
    var t = findTalent(id);
    if (!t) return;
    var body = {}; body[key] = value; t[key] = value;
    talentApi("PUT", "/api/talent/" + encodeURIComponent(id), body);
  }

  function talentDraft(m) {
    var l = findLead(m.leadId);
    var d = l && (l.agentDrafts || []).filter(function (x) { return x.kind === "talent" && x.meta && x.meta.matchId === m.id; })[0];
    return d ? { lead: l, draft: d, contact: findContact(l, d.contactId) } : null;
  }

  // Puts the person into that company's candidate pipeline and marks the match as added.
  function addMatchToPipeline(tid, mid) {
    var t = findTalent(tid);
    var m = t && t.matches.filter(function (x) { return x.id === mid; })[0];
    var l = m && findLead(m.leadId);
    if (!l) { toast("That company isn't loaded. Refresh and try again."); return; }
    var cid = "cd" + Date.now().toString(36);
    l.candidates = l.candidates || [];
    l.candidates.push({
      id: cid, name: t.name || t.headline, jobTitle: m.jobTitle || l.jobTitle || "", linkedin: t.linkedin || "", email: t.email || "",
      phone: t.phone || "", country: t.location || "", stage: "Identified",
      notes: [{ date: todayStr(), text: "From Talent (match " + m.score + "/100): " + (m.reasons || "") + (m.gaps ? " Gaps: " + m.gaps : "") }],
      contractor: { firstName: "", middleName: "", lastName: "", gender: "", payMethod: "", jobTitle: "", paymentRefTemplate: "", mainTask: "", companyName: "", companyTaxId: "", companyAddress: "", companyType: "", birthdate: "", startDate: "", endDate: "" },
      documents: []
    });
    persist();
    m.status = "added"; m.candidateId = cid;
    talentApi("POST", "/api/talent-matches/" + encodeURIComponent(mid) + "/added", { candidateId: cid });
    toast("Added to " + (l.company || "the company") + "'s candidate pipeline.");
  }

  function scoreClass(n) { return n >= 80 ? "tm-hi" : n >= 60 ? "tm-mid" : "tm-lo"; }

  function renderMatchRow(t, m) {
    var l = findLead(m.leadId);
    var td = talentDraft(m);
    var key = "talent-" + m.id;
    var open = !!draftOpen[key];
    var chip = m.source === "market" ? '<span class="tm-src tm-new">New on the market</span>' : (m.inCrm ? '<span class="tm-src">In your CRM</span>' : '<span class="tm-src">In Radar</span>');
    var dead = DEAD_STATUSES.indexOf(m.leadStatus) !== -1;
    var acts = readOnly ? "" : (m.status === "added" ? '<span class="tm-done">✓ In pipeline</span>' :
      m.status === "dismissed" ? '<button type="button" class="btn-link" data-action="match-set" data-tid="' + t.id + '" data-mid="' + m.id + '" data-how="suggested">Restore</button>' :
      '<button type="button" class="btn btn-sm btn-primary" data-action="match-add" data-tid="' + t.id + '" data-mid="' + m.id + '">Add to pipeline</button>' +
      '<button type="button" class="btn-link" data-action="match-set" data-tid="' + t.id + '" data-mid="' + m.id + '" data-how="dismissed">Not a match</button>');
    return '<div class="tm-row' + (m.status === "dismissed" ? ' tm-dismissed' : '') + '" data-match="' + escapeHtml(m.id) + '">' +
      '<div class="tm-score ' + scoreClass(m.score) + '" title="Match score out of 100">' + m.score + '</div>' +
      '<div class="tm-main">' +
        '<div class="tm-role"><button type="button" class="tm-co" data-action="goto-lead" data-id="' + escapeHtml(m.leadId) + '">' + escapeHtml(m.company) + '</button>' +
          (m.jobUrl ? ' · <a href="' + escapeHtml(m.jobUrl) + '" target="_blank" rel="noopener">' + escapeHtml(m.jobTitle || "Role") + ' ↗</a>' : ' · ' + escapeHtml(m.jobTitle || "")) + ' ' + chip +
          (dead ? ' <span class="tm-src tm-dead">' + escapeHtml(m.leadStatus) + '</span>' : '') + '</div>' +
        (m.reasons ? '<div class="tm-why"><span class="cc-lbl">Why</span> ' + escapeHtml(m.reasons) + '</div>' : '') +
        (m.gaps ? '<div class="tm-why"><span class="cc-lbl">Gaps</span> ' + escapeHtml(m.gaps) + '</div>' : '') +
        (td && m.status !== "dismissed" ? '<div class="tm-draft"><button type="button" class="btn btn-sm" data-action="move-toggle" data-key="' + key + '" aria-expanded="' + open + '">' + (open ? 'Hide draft' : 'Draft for ' + escapeHtml(td.contact ? (td.contact.name || "the contact") : "the contact")) + '</button></div>' +
          (open ? renderDraftPanel({ key: key, kind: "talent", lead: td.lead, contact: td.contact, draft: td.draft }) : '') : '') +
      '</div>' +
      '<div class="tm-acts">' + acts + '</div>' +
    '</div>';
  }

  // ---- Talent: home dashboard, stage board and a profile page per person ----

  var TALENT_STAGES = ["Sourced", "Vetted", "Hotlist", "Put forward", "Interviewing", "Placed", "Parked"];
  var TALENT_STAGE_HINT = {
    "Sourced": "Found, not screened yet", "Vetted": "Screened on a call", "Hotlist": "Ready, kept warm",
    "Put forward": "Profile sent to a client", "Interviewing": "In a client process", "Placed": "Working with a client", "Parked": "Not available for now"
  };
  // How often to check in with someone at each stage when no date is set.
  var TALENT_CHECK_DAYS = { "Vetted": 30, "Hotlist": 14, "Put forward": 7, "Interviewing": 7, "Placed": 30 };
  var TALENT_ACT_TYPES = ["Call", "LinkedIn message", "Email", "WhatsApp", "Note", "Put forward", "Client feedback"];
  var SCREEN_OPTS = {
    english: ["Basic", "Conversational", "Professional", "Fluent / C1+"],
    usHours: ["Yes, full overlap", "Partial overlap", "No"],
    certsVerified: ["All verified", "Some verified", "Not verified yet", "None claimed"],
    interest: ["Actively looking", "Open to the right role", "Passive", "Not looking"]
  };
  var talentPage = "home";            // "home" | "board"
  var talentId = null;                // profile open, when set
  var talentFilter = { practice: "", seniority: "" };
  var talentLog = null;               // the "log a touch" form on a profile: { tid, type, direction, date, summary, leadId, nextCheckIn }
  var talentUploading = {};
  if (pendingTalentHash === "board") talentPage = "board"; else if (pendingTalentHash && !/^(screen|calendar|search$)/.test(pendingTalentHash)) talentId = pendingTalentHash;
  var screenings = window.RadarScreening({ escapeHtml: escapeHtml, fmtDate: fmtDate, whoName: whoName, toast: toast, openTalent: openTalent, reloadTalent: loadTalent,
    render: function () { if (screenings && screenings.active()) view = "talent"; render(); } });

  // Tags, summaries and searching Talent in plain words (find.js).
  var find = window.RadarFind({ escapeHtml: escapeHtml, fmtDate: fmtDate, toast: toast, talentApi: talentApi, stagePill: stagePill, talent: function () { return talent; }, readOnly: function () { return readOnly; },
    render: function () { if (find && find.active()) view = "talent"; render(); } });

  // The Calendar page (calendar.js).
  var calendar = window.RadarCalendar({ escapeHtml: escapeHtml, toast: toast, user: function () { return currentUser; }, talent: function () { return talent; },
    fold: function (s) { return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/gi, "l").toLowerCase(); },
    openSheets: function () { view = "talent"; window.history.pushState(null, "", "#talent/screenings"); render(); window.scrollTo(0, 0); },
    booked: function () { screenings.forget(); loadTalent(); },
    render: function () { if (calendar && calendar.active()) view = "talent"; render(); } });

  // Header, main menu, search and the Home page (home.js).
  var home = window.RadarHome({
    escapeHtml: escapeHtml, fmtDate: fmtDate, today: todayStr,
    readOnly: function () { return readOnly; }, user: function () { return currentUser; }, backupHealthy: backupHealthy,
    lastScanned: function () { return state.lastScanned; }, leads: function () { return state.leads; }, talent: function () { return talent; },
    screenings: function () { return screenings; }, calendar: function () { return calendar; },
    freshLeads: function () { return prospectLeads().filter(function (l) { return l.isNew; }); },
    daysLate: function (iso) { return isIsoDate(iso) ? -diffDays(iso, todayStr()) : 0; },
    moves: function () { var q = crmQuery; crmQuery = ""; try { return nextMoves(crmContacts()).moves; } finally { crmQuery = q; } },
    checkIns: function () { return talent.map(function (t) { return { t: t, c: talentCheckIn(t) }; }).filter(function (x) { return x.c && x.c.level !== "soon"; }); },
    replies: function () {
      var out = [];
      state.leads.forEach(function (l) { (l.replySuggestions || []).forEach(function (r) { var c = findContact(l, r.contactId); if (c) out.push({ lead: l, r: r, contact: c }); }); });
      return out;
    },
    counts: function () {
      var live = state.leads.filter(function (l) { return DEAD_STATUSES.indexOf(l.status) === -1; });
      return { overdue: overdueCount(), newRoles: newRolesCount(), crmAlerts: crmAlertCount(), talent: talentDueCount(), replies: replyInboxCount(), posts: postsDueCount(),
        outreach: live.filter(function (l) { return ACTIVE_STATUSES.indexOf(l.status) !== -1; }).length,
        talking: live.filter(function (l) { return l.status !== "Won" && (l.contacts || []).some(function (c) { return c.stage === "Replied" || c.stage === "Meeting booked"; }); }).length,
        won: live.filter(function (l) { return l.status === "Won"; }).length };
    }
  });

  function talentStageIdx(s) { var i = TALENT_STAGES.indexOf(s); return i === -1 ? 0 : i; }
  function talentFirst(t) { return ((t.name || "").trim().split(/\s+/)[0]) || "them"; }
  function talentCountry(t) { var p = (t.location || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean); return p.length ? p[p.length - 1] : ""; }
  function liveMatches(t) { return t.matches.filter(function (m) { return m.status !== "dismissed"; }); }
  function topMatch(t) { return liveMatches(t).filter(function (m) { return m.status === "suggested"; })[0] || null; }

  // Who needs a check-in: a set date that is due within a week, or no date and too long since the last touch.
  function talentCheckIn(t) {
    if (!TALENT_CHECK_DAYS[t.stage]) return null;
    var today = todayStr();
    if (isIsoDate(t.nextCheckIn)) {
      var d = diffDays(t.nextCheckIn, today);
      if (d < 0) return { level: "overdue", label: "Overdue " + (-d) + (d === -1 ? " day" : " days"), sort: d };
      if (d === 0) return { level: "due", label: "Due today", sort: 0 };
      if (d <= 7) return { level: "soon", label: "Due " + fmtDate(t.nextCheckIn).replace(/, \d{4}$/, ""), sort: d };
      return null;
    }
    var limit = TALENT_CHECK_DAYS[t.stage];
    if (!isIsoDate(t.lastContacted)) return { level: "due", label: "No contact logged", sort: 0 };
    var since = diffDays(today, t.lastContacted);
    if (since >= limit) return { level: "overdue", label: since + " days since contact", sort: limit - since };
    return null;
  }
  function talentDueCount() { return talent.filter(function (t) { var c = talentCheckIn(t); return c && c.level !== "soon"; }).length; }

  function talentMatchesQuery(t) {
    var q = talentQuery.trim().toLowerCase();
    if (q && [t.name, t.headline, t.location, t.practice, t.seniority, t.stage].concat(t.skills, t.certifications, t.tags || [], t.certs || []).join(" ").toLowerCase().indexOf(q) === -1) return false;
    if (talentFilter.practice && t.practice !== talentFilter.practice) return false;
    if (talentFilter.seniority && t.seniority !== talentFilter.seniority) return false;
    return true;
  }

  function openTalent(id, logOpen) {
    view = "talent";
    talentId = id;
    talentLog = logOpen ? newTalentLog(findTalent(id)) : null;
    try { window.history.pushState(null, "", "#talent/" + encodeURIComponent(id)); } catch (e) { /* ignore */ }
    render();
    window.scrollTo(0, 0);
  }
  function talentNav(page) {
    view = "talent";
    talentId = null;
    talentLog = null;
    talentPage = page === "board" ? "board" : "home";
    try { window.history.pushState(null, "", talentPage === "board" ? "#talent/board" : "#talent"); } catch (e) { /* ignore */ }
    render();
    window.scrollTo(0, 0);
  }
  function newTalentLog(t) {
    var days = (t && TALENT_CHECK_DAYS[t.stage]) || 14;
    return { tid: t ? t.id : "", type: "Call", direction: "Outbound", date: todayStr(), summary: "", leadId: "", nextCheckIn: addDays(todayStr(), days) };
  }

  function setTalentStage(id, stage) {
    var t = findTalent(id);
    if (!t || t.stage === stage || TALENT_STAGES.indexOf(stage) === -1) { render(); return; }
    t.stage = stage;
    if (stage !== "Sourced" && stage !== "Parked") t.vetted = true;
    talentApi("PUT", "/api/talent/" + encodeURIComponent(id), { stage: stage });
    toast((t.name || "Candidate") + " moved to " + stage + ".");
  }

  function saveTalentLog() {
    var f = talentLog;
    var t = f && findTalent(f.tid);
    if (!t) return;
    if (!f.summary.trim()) { toast("Write what happened first."); return; }
    var bumpStage = f.type === "Put forward" && talentStageIdx(t.stage) < talentStageIdx("Put forward");
    talentLog = null;
    talentApi("POST", "/api/talent/" + encodeURIComponent(t.id) + "/activities", { type: f.type, direction: f.direction, date: f.date, summary: f.summary, leadId: f.leadId, nextCheckIn: f.nextCheckIn })
      .then(function (res) { if (res && bumpStage) setTalentStage(t.id, "Put forward"); });
  }

  function saveScreening(id, key, value) {
    var t = findTalent(id);
    if (!t) return;
    var s = {}; Object.keys(t.screening || {}).forEach(function (k) { s[k] = t.screening[k]; });
    if (value === "" || value == null) delete s[key]; else s[key] = String(value);
    t.screening = s;
    talentApi("PUT", "/api/talent/" + encodeURIComponent(id), { screening: s });
  }

  function uploadTalentFiles(id, fileList, kind) {
    var picked = Array.prototype.slice.call(fileList || []).filter(function (f) {
      if (FILE_EXTS.indexOf(fileExt(f.name)) === -1) { toast("“" + f.name + "” isn't a supported type. Use a PDF, an image, or a Word or text file."); return false; }
      if (f.size > FILE_MAX_BYTES) { toast("“" + f.name + "” is over the 10 MB limit."); return false; }
      if (!f.size) { toast("“" + f.name + "” is empty."); return false; }
      return true;
    });
    if (!picked.length) return;
    talentUploading[id] = (talentUploading[id] || 0) + picked.length;
    render();
    var chain = Promise.resolve();
    picked.forEach(function (f) {
      chain = chain.then(function () {
        return fetch("/api/talent/" + encodeURIComponent(id) + "/files?kind=" + encodeURIComponent(kind || "detect"), {
          method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(f.name) }, body: f
        }).then(function (res) {
          return res.json().then(function (j) {
            if (!res.ok) throw new Error(j.error || ("HTTP " + res.status));
            talent = talent.map(function (x) { return x.id === j.id ? j : x; });
          });
        }).catch(function (err) { toast("Couldn't upload “" + f.name + "”: " + err.message); })
          .finally(function () { talentUploading[id]--; render(); });
      });
    });
  }

  function stagePill(s) { return '<span class="ts-pill ts-' + s.toLowerCase().replace(/\s+/g, "-") + '">' + escapeHtml(s) + '</span>'; }
  function checkBadge(c) { return c ? '<span class="tc-badge tc-' + c.level + '">' + escapeHtml(c.label) + '</span>' : ''; }
  function nameBtn(t, cls) { return '<button type="button" class="' + (cls || "tal-link") + '" data-action="talent-open" data-tid="' + escapeHtml(t.id) + '">' + escapeHtml(t.name || "(no name)") + '</button>'; }

  function renderTalentHeader() {
    var practices = {}, levels = {};
    talent.forEach(function (t) { if (t.practice) practices[t.practice] = 1; if (t.seniority) levels[t.seniority] = 1; });
    function sel(key, label, opts) {
      return '<select class="mini" data-action="talent-filter" data-key="' + key + '" aria-label="' + label + '"><option value="">' + label + ': all</option>' +
        Object.keys(opts).sort().map(function (o) { return '<option' + (talentFilter[key] === o ? ' selected' : '') + '>' + escapeHtml(o) + '</option>'; }).join("") + '</select>';
    }
    return '<div class="tal-head">' +
      '<div class="tal-nav" role="tablist">' +
        '<button type="button" role="tab" class="tal-navbtn" aria-selected="' + (talentPage === "home" && !find.active()) + '" data-action="talent-page" data-page="home">Overview</button>' +
        '<button type="button" role="tab" class="tal-navbtn" aria-selected="' + (talentPage === "board" && !find.active()) + '" data-action="talent-page" data-page="board">Board</button>' +
        '<button type="button" role="tab" class="tal-navbtn" aria-selected="' + find.active() + '" data-find="page">Search</button>' +
      '</div>' +
      '<div class="tal-tools">' +
        (readOnly ? '' : '<button type="button" class="btn btn-sm btn-primary" data-action="tadd-open">+ Add candidate</button>') +
        (find.active() ? '' : sel("practice", "Practice", practices) + sel("seniority", "Seniority", levels) +
        '<input type="search" class="tal-search" placeholder="Search name, skill, location" value="' + escapeHtml(talentQuery) + '" data-action="talent-search" aria-label="Search talent">') +
      '</div>' +
    '</div>';
  }

  // ---- Privacy: told they're in Radar, and when to delete them (server/talent.js) ----
  var INFORMED_HOW = ["LinkedIn message", "Email", "On a call", "They applied"];
  // GDPR: people Nimbl found itself must be told within a month at the latest.
  function privacyIssues(t) {
    var out = [], today = todayStr();
    if (!t.informedOn) {
      var by = addDays(t.createdAt, 30);
      out.push(today > by ? { level: "late", text: "Not told yet, was due " + fmtDate(by) } : { level: "soon", text: "Tell them by " + fmtDate(by) });
    }
    if (!t.keepUntil) out.push({ level: "soon", text: "No delete-by date" });
    else if (t.keepUntil <= today) out.push({ level: "late", text: "Delete-by date passed on " + fmtDate(t.keepUntil) });
    return out;
  }
  function renderPrivacyDue(items) {
    var rows = items.map(function (t) { return { t: t, p: privacyIssues(t) }; }).filter(function (x) { return x.p.length; })
      .sort(function (a, b) { return (a.p[0].level === "late" ? 0 : 1) - (b.p[0].level === "late" ? 0 : 1); });
    if (!rows.length) return '';
    return '<section class="panel tp-panel pv-due"><h3>Privacy to do · ' + rows.length + '</h3>' + rows.map(function (x) {
      return '<div class="th-row"><div class="th-main">' + nameBtn(x.t) + '</div><div class="th-side">' +
        x.p.map(function (i) { return '<span class="pv-tag' + (i.level === "late" ? ' pv-late' : '') + '">' + escapeHtml(i.text) + '</span>'; }).join("") + '</div></div>';
    }).join("") + '</section>';
  }
  function renderTalentPrivacy(t) {
    var d = readOnly ? " disabled" : "", issues = privacyIssues(t);
    return '<section class="panel tp-panel"><h3>Privacy</h3><div class="sc-grid">' +
        '<label class="sc-f"><span>Told we hold their details</span><input type="date" data-action="talent-text" data-tid="' + escapeHtml(t.id) + '" data-key="informedOn" value="' + escapeHtml(t.informedOn || "") + '"' + d + '></label>' +
        '<label class="sc-f"><span>How</span><select class="mini" data-action="talent-text" data-tid="' + escapeHtml(t.id) + '" data-key="informedHow"' + d + '><option value="">Choose…</option>' +
          INFORMED_HOW.map(function (h) { return '<option' + (t.informedHow === h ? ' selected' : '') + '>' + h + '</option>'; }).join("") + '</select></label>' +
        '<label class="sc-f"><span>Delete by</span><input type="date" data-action="talent-text" data-tid="' + escapeHtml(t.id) + '" data-key="keepUntil" value="' + escapeHtml(t.keepUntil || "") + '"' + d + '></label>' +
      '</div>' +
      issues.map(function (i) { return '<span class="pv-tag' + (i.level === "late" ? ' pv-late' : '') + '">' + escapeHtml(i.text) + '</span>'; }).join("") +
      '<p class="th-sub pv-help">Radar reminds you but never deletes anyone by itself. They can ask to see everything here, notes included.</p>' +
      (readOnly ? '' : '<button type="button" class="btn btn-sm pv-del" data-action="talent-erase" data-tid="' + escapeHtml(t.id) + '">Delete this candidate</button>') +
    '</section>';
  }
  function eraseTalent(t) {
    if (!window.confirm("Delete " + (t.name || "this candidate") + " and everything Radar holds about them?\n\nThis removes their profile, files, notes, call sheets, matches and client pipeline entries. It can't be undone.")) return;
    talentBusy++;
    fetch("/api/talent/" + encodeURIComponent(t.id), { method: "DELETE" })
      .then(function (res) {
        if (res.status === 401) { window.location.href = "/auth/login"; return null; }
        return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || ("HTTP " + res.status)); return j; });
      })
      .then(function (j) {
        if (!j) return;
        talent = talent.filter(function (x) { return x.id !== t.id; });
        screenings.forget();
        talentNav("home");
        if (j.leadIds.length) refreshData(true);
        toast("Deleted. Backups in Google Drive still hold older copies.");
      })
      .catch(function (err) { toast(err.message); })
      .finally(function () { talentBusy--; render(); });
  }

  function renderTalentHome(items) {
    var funnel = '<div class="tf-funnel">' + TALENT_STAGES.map(function (s) {
      var n = items.filter(function (t) { return t.stage === s; }).length;
      return '<button type="button" class="tf-cell' + (s === "Parked" ? ' tf-parked' : '') + (n ? '' : ' tf-zero') + '" data-action="talent-page" data-page="board" title="' + escapeHtml(TALENT_STAGE_HINT[s]) + '">' +
        '<span class="tf-lbl">' + s + '</span><span class="tf-num mono">' + n + '</span><span class="tf-hint">' + escapeHtml(TALENT_STAGE_HINT[s]) + '</span></button>';
    }).join("") + '</div>';

    var due = items.map(function (t) { return { t: t, c: talentCheckIn(t) }; }).filter(function (x) { return x.c; })
      .sort(function (a, b) { return a.c.sort - b.c.sort; });
    var dueHtml = due.length ? due.map(function (x) {
      var t = x.t;
      return '<div class="th-row">' +
        '<div class="th-main">' + nameBtn(t) + ' ' + stagePill(t.stage) +
          '<div class="th-sub">' + escapeHtml(t.headline || "") + '</div>' +
          '<div class="th-sub">' + (t.lastContacted ? 'Last contact ' + fmtDate(t.lastContacted) : 'No contact logged yet') + '</div></div>' +
        '<div class="th-side">' + checkBadge(x.c) +
          (readOnly ? '' : '<button type="button" class="btn btn-sm" data-action="talent-log" data-tid="' + escapeHtml(t.id) + '">Log contact</button>') + '</div>' +
      '</div>';
    }).join("") : '<div class="act-empty">Nobody needs a check-in this week.</div>';

    var hot = items.filter(function (t) { return t.stage === "Hotlist"; });
    var hotHtml = hot.length ? hot.map(function (t) {
      var m = topMatch(t);
      return '<div class="th-row">' +
        '<div class="th-main">' + nameBtn(t) +
          '<div class="th-sub">' + escapeHtml([t.headline, talentCountry(t)].filter(Boolean).join(" · ")) + '</div>' +
          '<div class="th-sub">' + (t.availability ? 'Available: ' + escapeHtml(t.availability) : 'Availability not set') + (t.okToShare ? '' : ' · <span class="th-warn">not cleared to share</span>') + '</div></div>' +
        (m ? '<div class="th-side"><span class="tm-score ' + scoreClass(m.score) + '">' + m.score + '</span><span class="th-sub th-right">' + escapeHtml(m.company) + '</span></div>' : '') +
      '</div>';
    }).join("") : '<div class="act-empty">No one on the hotlist yet. Move vetted people you\'d put forward tomorrow into Hotlist on the board.</div>';

    var best = [];
    items.forEach(function (t) {
      if (t.stage === "Placed" || t.stage === "Parked") return;
      t.matches.forEach(function (m) { if (m.status === "suggested" && DEAD_STATUSES.indexOf(m.leadStatus) === -1) best.push({ t: t, m: m }); });
    });
    best.sort(function (a, b) { return b.m.score - a.m.score; });
    var bestHtml = best.length ? best.slice(0, 8).map(function (x) {
      var td = talentDraft(x.m);
      return '<div class="th-row th-match">' +
        '<span class="tm-score ' + scoreClass(x.m.score) + '">' + x.m.score + '</span>' +
        '<div class="th-main">' + nameBtn(x.t) + ' <span class="th-arrow">→</span> <button type="button" class="tm-co" data-action="goto-lead" data-id="' + escapeHtml(x.m.leadId) + '">' + escapeHtml(x.m.company) + '</button>' +
          '<div class="th-sub">' + escapeHtml(x.m.jobTitle || "") + '</div>' +
          '<div class="th-chips">' + (td ? '<span class="tm-src tm-new">Draft ready for ' + escapeHtml(td.contact ? td.contact.name : "contact") + '</span>' : '') +
            (x.t.okToShare ? '' : '<span class="tm-src tm-dead">Not cleared</span>') + '</div></div>' +
      '</div>';
    }).join("") + (best.length > 8 ? '<div class="th-sub">+ ' + (best.length - 8) + ' more on the candidates\' profiles</div>' : '') : '<div class="act-empty">No open matches. Ask Claude to look again when new roles come in.</div>';

    var acts = [];
    items.forEach(function (t) { (t.activities || []).forEach(function (a) { acts.push({ t: t, a: a }); }); });
    acts.sort(function (a, b) { return (b.a.date + b.a.createdAt).localeCompare(a.a.date + a.a.createdAt); });
    var recentHtml = acts.length ? acts.slice(0, 6).map(function (x) {
      return '<div class="th-row th-act"><div class="th-main">' + nameBtn(x.t) + ' <span class="th-sub">· ' + escapeHtml(x.a.type) + ' · ' + fmtDate(x.a.date) + '</span>' +
        '<div class="th-sub th-clip">' + escapeHtml(x.a.summary) + '</div></div></div>';
    }).join("") : '<div class="act-empty">Calls and messages you log on a profile show up here.</div>';

    return funnel +
      '<div class="th-grid">' +
        '<section class="th-panel"><h3>Check in this week <span class="mono th-count">' + due.length + '</span></h3>' + dueHtml + '</section>' +
        '<section class="th-panel"><h3>Hotlist <span class="mono th-count">' + hot.length + '</span></h3>' + hotHtml + '</section>' +
        '<section class="th-panel"><h3>Best open matches</h3>' + bestHtml + '</section>' +
        '<section class="th-panel"><h3>Recent activity</h3>' + recentHtml + '</section>' +
      '</div>' + renderPrivacyDue(items);
  }

  function renderTalentBoard(items) {
    return '<div class="board tb-board">' + TALENT_STAGES.map(function (s) {
      var cards = items.filter(function (t) { return t.stage === s; }).sort(function (a, b) {
        var ca = talentCheckIn(a), cb = talentCheckIn(b);
        return (ca ? ca.sort : 99) - (cb ? cb.sort : 99) || (a.name || "").localeCompare(b.name || "");
      });
      return '<div class="board-col' + (cards.length ? '' : ' is-empty') + '" data-stage="' + s + '" data-board="talent">' +
        '<div class="board-head"><span title="' + escapeHtml(TALENT_STAGE_HINT[s]) + '">' + s + '</span><span class="mono">' + cards.length + '</span></div>' +
        '<div class="board-body">' + (cards.length ? cards.map(renderTalentBoardCard).join("") : '<div class="board-empty">' + escapeHtml(TALENT_STAGE_HINT[s]) + '</div>') + '</div>' +
      '</div>';
    }).join("") + '</div>';
  }

  function renderTalentBoardCard(t) {
    var m = topMatch(t);
    var c = talentCheckIn(t);
    var meta = [t.seniority, talentCountry(t), t.yearsExperience ? t.yearsExperience + "+ yrs" : ""].filter(Boolean);
    return '<div class="kb-card tb-card"' + (readOnly ? '' : ' draggable="true" data-drag="talent|' + escapeHtml(t.id) + '"') + '>' +
      '<div class="kb-top">' + nameBtn(t, "kb-name") + checkBadge(c) + '</div>' +
      '<div class="kb-co">' + escapeHtml(t.headline || t.practice || "") + '</div>' +
      (meta.length ? '<div class="kb-meta">' + meta.map(escapeHtml).join(" · ") + '</div>' : '') + find.chips("talent", t.id, t.tags || [], false, 3) +
      (m ? '<div class="kb-meta"><span class="tb-score ' + scoreClass(m.score) + '">' + m.score + '</span> ' + escapeHtml(m.company) + (liveMatches(t).length > 1 ? ' +' + (liveMatches(t).length - 1) : '') + '</div>' : '') +
      ((t.stage === "Vetted" || t.stage === "Hotlist") && !t.okToShare ? '<div class="kb-meta th-warn">Not cleared to share</div>' : '') +
      (readOnly ? '' : '<div class="kb-actions"><select class="mini kb-move" data-action="talent-stage" data-tid="' + escapeHtml(t.id) + '" aria-label="Move ' + escapeHtml(t.name || "candidate") + ' to stage">' +
        TALENT_STAGES.map(function (s) { return '<option' + (t.stage === s ? ' selected' : '') + '>' + s + '</option>'; }).join("") + '</select></div>') +
    '</div>';
  }

  function renderTalentLogForm(t) {
    var f = talentLog;
    if (!f || f.tid !== t.id) {
      return readOnly ? '' : '<button type="button" class="btn btn-sm" data-action="talent-log" data-tid="' + escapeHtml(t.id) + '">+ Log a call, message or note</button>';
    }
    var cos = {};
    t.matches.forEach(function (m) { if (m.status !== "dismissed") cos[m.leadId] = m.company; });
    function fld(key, label, inner) { return '<label class="tl-f tl-' + key + '"><span>' + label + '</span>' + inner + '</label>'; }
    return '<div class="tl-form">' +
      '<div class="tl-row">' +
        fld("type", "What", '<select class="mini" data-action="tlog-field" data-key="type">' + TALENT_ACT_TYPES.map(function (x) { return '<option' + (f.type === x ? ' selected' : '') + '>' + x + '</option>'; }).join("") + '</select>') +
        fld("direction", "Who started it", '<select class="mini" data-action="tlog-field" data-key="direction"><option value="Outbound"' + (f.direction === "Outbound" ? ' selected' : '') + '>You</option><option value="Inbound"' + (f.direction === "Inbound" ? ' selected' : '') + '>' + escapeHtml(talentFirst(t)) + '</option></select>') +
        fld("date", "Date", '<input type="date" data-action="tlog-field" data-key="date" value="' + escapeHtml(f.date) + '">') +
        (Object.keys(cos).length ? fld("lead", "About a role at", '<select class="mini" data-action="tlog-field" data-key="leadId"><option value="">(none)</option>' +
          Object.keys(cos).map(function (k) { return '<option value="' + escapeHtml(k) + '"' + (f.leadId === k ? ' selected' : '') + '>' + escapeHtml(cos[k]) + '</option>'; }).join("") + '</select>') : '') +
      '</div>' +
      '<textarea rows="3" data-action="tlog-field" data-key="summary" placeholder="What did you talk about? Interest, availability, rate, anything that changed.">' + escapeHtml(f.summary) + '</textarea>' +
      '<div class="tl-row tl-end">' +
        fld("next", "Next check-in", '<input type="date" data-action="tlog-field" data-key="nextCheckIn" value="' + escapeHtml(f.nextCheckIn) + '">') +
        '<div class="tl-btns"><button type="button" class="btn btn-sm" data-action="talent-log-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-action="talent-log-save">Save</button></div>' +
      '</div>' +
    '</div>';
  }

  function renderTalentTimeline(t) {
    var acts = t.activities || [];
    return '<section class="panel tp-panel"><h3>Timeline</h3>' + renderTalentLogForm(t) +
      (acts.length ? '<div class="tp-tl">' + acts.map(function (a) {
        var l = a.leadId ? findLead(a.leadId) : null;
        return '<div class="tp-tl-item">' +
          '<div class="tp-tl-head"><strong>' + escapeHtml(a.type) + '</strong>' + (a.direction === "Inbound" ? ' <span class="tm-src">from ' + escapeHtml(talentFirst(t)) + '</span>' : '') +
            (l ? ' <span class="tm-src">' + escapeHtml(l.company) + '</span>' : '') +
            '<span class="th-sub">' + fmtDate(a.date) + (whoName(a.author) ? ' · ' + escapeHtml(whoName(a.author)) : '') + '</span>' +
            (readOnly ? '' : '<button type="button" class="btn-link tl-pin" data-action="talent-act-pin" data-aid="' + escapeHtml(a.id) + '" data-on="' + (a.pinned ? '0' : '1') + '">' + (a.pinned ? 'Unpin' : 'Pin to top') + '</button>' +
              '<button type="button" class="act-del" data-action="talent-act-del" data-aid="' + escapeHtml(a.id) + '" aria-label="Delete this entry">✕</button>') + '</div>' +
          '<div class="tp-tl-body">' + escapeHtml(a.summary) + '</div></div>';
      }).join("") + '</div>' : '<div class="act-empty">Nothing logged yet. Log your first call or message so Radar knows when to remind you.</div>') +
    '</section>';
  }

  function renderTalentMatches(t) {
    var subs = t.matches.filter(function (m) { return m.status === "added"; });
    var open = t.matches.filter(function (m) { return m.status === "suggested"; });
    var gone = t.matches.filter(function (m) { return m.status === "dismissed"; });
    var subsHtml = subs.map(function (m) {
      var l = findLead(m.leadId);
      var cd = l && m.candidateId ? (l.candidates || []).filter(function (c) { return c.id === m.candidateId; })[0] : null;
      var notes = cd && cd.notes && cd.notes.length ? cd.notes[cd.notes.length - 1] : null;
      return '<div class="tp-sub">' +
        '<span class="tm-score ' + scoreClass(m.score) + '">' + m.score + '</span>' +
        '<div class="th-main"><button type="button" class="tm-co" data-action="goto-lead" data-id="' + escapeHtml(m.leadId) + '">' + escapeHtml(m.company) + '</button> · ' + escapeHtml(m.jobTitle || "") +
          (notes ? '<div class="th-sub th-clip">Latest: ' + escapeHtml(notes.text) + '</div>' : '') + '</div>' +
        '<span class="ts-pill ts-client">' + escapeHtml(cd ? cd.stage : "Removed from pipeline") + '</span>' +
      '</div>';
    }).join("");
    return '<section class="panel tp-panel"><h3>Matches and submissions</h3>' +
      (subs.length ? '<div class="cc-lbl">In client pipelines · ' + subs.length + '</div>' + subsHtml : '') +
      '<div class="cc-lbl tp-gap">Open matches · ' + open.length + '</div>' +
      (open.length ? open.map(function (m) { return renderMatchRow(t, m); }).join("") : '<div class="act-empty">No open matches. Ask Claude to look again when new roles come in.</div>') +
      (gone.length ? '<button type="button" class="btn-link" data-action="talent-gone" data-tid="' + t.id + '">' + (talentOpen[t.id] ? 'Hide' : 'Show') + ' ' + gone.length + ' marked not a match</button>' +
        (talentOpen[t.id] ? gone.map(function (m) { return renderMatchRow(t, m); }).join("") : '') : '') +
    '</section>';
  }

  // ---- Reading pasted screening-call notes ----
  // A plain rule-based reader (no AI in the app): it looks for the usual things John notes on a call
  // and proposes values. Nothing is saved until he reviews them and presses Apply.
  var CN_MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre";

  // The sentence (or line) around the first match of `re`, so the reader judges each topic on its own words.
  function cnAround(text, re) {
    var m = re.exec(text);
    if (!m) return null;
    var start = Math.max(text.lastIndexOf("\n", m.index), text.lastIndexOf(". ", m.index), text.lastIndexOf("; ", m.index));
    var endCandidates = [text.indexOf("\n", m.index), text.indexOf(". ", m.index), text.indexOf("; ", m.index)].filter(function (i) { return i !== -1; });
    var end = endCandidates.length ? Math.min.apply(null, endCandidates) : text.length;
    return text.slice(start === -1 ? 0 : start + 1, end).trim();
  }
  function cnQuote(s) { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > 90 ? s.slice(0, 87) + "…" : s; }

  // Lines under a heading such as "Strengths:" until the next heading-like line or a blank line.
  function cnBlock(text, headRe) {
    var lines = text.split(/\r?\n/), out = [], on = false;
    var anyHead = /^\s*[-*•]?\s*(strengths?|pros|positives|good|concerns?|cons|risks?|red flags?|watch[- ]outs?|gaps?|weaknesses|english|notice|rate|availability|interest|us hours|time ?zone|certs?|certifications?|next steps?|summary|notes?|rating|salary|location)\b[^:\n]{0,20}:/i;
    lines.forEach(function (ln) {
      var h = new RegExp("^\\s*[-*•]?\\s*(?:" + headRe + ")\\b[^:\\n]{0,20}:\\s*(.*)$", "i").exec(ln);
      if (h) { on = true; if (h[1].trim()) out.push(h[1].trim()); return; }
      if (on) {
        if (!ln.trim() && !out.length) return;
        if (!ln.trim() || anyHead.test(ln) || /^\s*[-*•]?\s*(rating|score|overall|next steps?)\b/i.test(ln)) { on = false; return; }
        out.push(ln.replace(/^\s*[-*•]\s*/, "").trim());
      }
    });
    return out.join("\n").trim();
  }

  function readCallNotes(raw) {
    var text = String(raw || "").replace(/ /g, " ");
    var low = text.toLowerCase();
    var found = {};
    function put(key, value, from) { if (value) found[key] = { value: value, from: cnQuote(from) }; }

    var en = cnAround(text, /\b(english|ingl[eé]s)\b/i);
    if (en) {
      var e = en.toLowerCase();
      if (/\b(c1|c2|fluent|native|bilingual|excellent|very good|very strong|flawless)\b/.test(e)) put("english", "Fluent / C1+", en);
      else if (/\b(b1|intermediate|conversational|okay|ok|decent|average|so-so|needs work|improving)\b/.test(e)) put("english", "Conversational", en);
      else if (/\b(a1|a2|basic|poor|weak|limited|struggl\w*)\b/.test(e)) put("english", "Basic", en);
      else if (/\b(b2|good|professional|strong|solid|clear|comfortable|great)\b/.test(e)) put("english", "Professional", en);
    }

    var us = cnAround(text, /\b(us hours|u\.s\. hours|est|edt|cst|cdt|pst|pdt|eastern|central time|pacific|time ?zones?|overlap|horario)\b/i);
    if (us) {
      var u = us.toLowerCase();
      if (/\b(partial|partly|some overlap|half|until \d|till \d|a few hours|limited)\b/.test(u)) put("usHours", "Partial overlap", us);
      else if (/\b(can'?t|cannot|won'?t|not able|unable|no overlap|doesn'?t want|does not want)\b/.test(u)) put("usHours", "No", us);
      else put("usHours", "Yes, full overlap", us);
    }

    var nt = /\b(?:notice(?: period)?|preaviso|aviso)\b[^.\n]{0,40}?(\d+\s*(?:-\s*\d+\s*)?(?:weeks?|wks?|days?|months?|semanas?|d[ií]as|mes(?:es)?))/i.exec(text) ||
      /(\d+\s*(?:-\s*\d+\s*)?(?:weeks?|wks?|days?|months?))(?:'s?)?\s+notice/i.exec(text);
    if (nt) put("notice", nt[1].replace(/\s+/g, " ").replace(/wks?/i, "weeks"), nt[0]);
    else {
      var im = /\b(available immediately|can start immediately|start immediately|immediate start|no notice|right away|asap)\b/i.exec(text);
      if (im) put("notice", "None, can start now", im[0]);
    }

    var it = cnAround(text, /\b(not (?:actively )?looking|not interested|passive|happy where|happy in (?:his|her|their) current|actively looking|looking to move|wants to (?:move|leave|change)|ready to move|keen|very interested|really interested|interested|open to|would consider|right (?:role|opportunity))\b/i);
    if (it) {
      var i2 = it.toLowerCase();
      if (/\b(not interested|not looking)\b/.test(i2) && !/not actively looking/.test(i2)) put("interest", "Not looking", it);
      else if (/\b(passive|not actively looking|happy where|happy in)\b/.test(i2)) put("interest", "Passive", it);
      else if (/\b(actively looking|looking to move|wants to (?:move|leave|change)|ready to move|keen|very interested|really interested)\b/.test(i2)) put("interest", "Actively looking", it);
      else put("interest", "Open to the right role", it);
    }

    var ce = cnAround(text, /\b(certs?|certifications?|credentials?|trailhead)\b/i);
    if (ce) {
      var c = ce.toLowerCase();
      var pending = /\b(not (?:yet )?verified|need(?:s)? to (?:verify|check)|to verify|to check|unverified|haven'?t checked|the (?:other|rest))\b/.test(c);
      var done = /\b\d+\s+(?:verified|checked|confirmed)|(?:verified|checked|confirmed)\s+\d+|\b(some|most|partly|a few)\b[^.]*\b(verified|checked|confirmed)\b/.test(c);
      if (pending && done) put("certsVerified", "Some verified", ce);
      else if (pending) put("certsVerified", "Not verified yet", ce);
      else if (done && /\b(some|most|partly|a few)\b/.test(c)) put("certsVerified", "Some verified", ce);
      else if (/\b(verified|checked|confirmed|all good|valid)\b/.test(c)) put("certsVerified", "All verified", ce);
      else if (/\b(no certs?|no certifications?|none)\b/.test(c)) put("certsVerified", "None claimed", ce);
    }

    var rt = /\b(?:rating|score|overall)\b[^0-9\n]{0,15}([1-5])(?:\s*(?:\/|out of)\s*5)?/i.exec(text) || /\b([1-5])\s*(?:\/|out of)\s*5\b/i.exec(text);
    if (rt) put("rating", rt[1], rt[0]);

    var st = cnBlock(text, "strengths?|pros|positives|good points|highlights");
    if (st) put("strengths", st, st);
    var co = cnBlock(text, "concerns?|cons|risks?|red flags?|watch[- ]outs?|weaknesses|gaps");
    if (co) put("concerns", co, co);

    var top = {};
    var rate = /(?:US?\$|\$|usd\s*)\s?\d[\d,.]*\s*(?:k\b)?(?:\s*(?:\/|per|an|a)\s*(?:h(?:ou)?r|hour|month|mo|year|yr))?/i.exec(text) ||
      /\b\d[\d,.]*\s*(?:usd|dollars)\s*(?:\/|per|an|a)\s*(?:h(?:ou)?r|hour|month|year)\b/i.exec(text);
    if (rate) top.rate = { value: rate[0].replace(/\s+/g, " ").trim(), from: cnQuote(cnAround(text, new RegExp(rate[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))) || rate[0]) };
    var av = new RegExp("\\b(?:available|availability|can start|could start|start(?:ing)?|free)\\b[^.\\n]{0,20}?\\b(?:from|in|on|by|early|mid|end of|late)?\\s*((?:early |mid[- ]|end of |late )?(?:" + CN_MONTHS + ")\\.?(?:\\s+\\d{4})?|immediately|now|asap|in \\d+\\s*weeks?)", "i").exec(text);
    if (av) top.availability = { value: av[1].replace(/^\w/, function (x) { return x.toUpperCase(); }), from: cnQuote(av[0]) };
    else if (found.notice && /now/.test(found.notice.value)) top.availability = { value: "Now", from: found.notice.from };

    // "Check back in March" / "follow up in 3 weeks" -> the next check-in date.
    var cb = new RegExp("\\b(?:check back|check in|follow(?:[- ])?up|call (?:him|her|them)? ?again|reconnect|touch base|speak again|ping (?:him|her|them))\\b[^.\\n]{0,15}?\\bin\\s+(\\d+)\\s*(weeks?|months?|days?)\\b|\\b(?:check back|check in|follow(?:[- ])?up|call (?:him|her|them)? ?again|reconnect|touch base|speak again|ping (?:him|her|them))\\b[^.\\n]{0,15}?\\b(?:in|on|early|mid|end of)\\s+(" + CN_MONTHS + ")\\b", "i").exec(text);
    if (cb) {
      var today = todayStr(), when = "";
      if (cb[1]) when = addDays(today, parseInt(cb[1], 10) * (/^w/i.test(cb[2]) ? 7 : /^m/i.test(cb[2]) ? 30 : 1));
      else {
        var names = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
        var es = { ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, sep: 8, oct: 9, nov: 10, dic: 11 };
        var key = cb[3].toLowerCase().slice(0, 3);
        var mi = names.indexOf(key); if (mi === -1 && key in es) mi = es[key];
        if (mi !== -1) {
          var y = parseInt(today.slice(0, 4), 10), cur = parseInt(today.slice(5, 7), 10) - 1;
          if (mi <= cur) y += 1;
          when = y + "-" + pad2(mi + 1) + "-01";
        }
      }
      if (when) top.nextCheckIn = { value: when, from: cnQuote(cb[0]) };
    }
    return { fields: found, top: top };
  }

  var callPaste = null;               // { tid, text, date, step: "paste" | "review", read, pick: { key: bool }, vet: bool }
  var CN_LABELS = { english: "English", usHours: "US hours", notice: "Notice period", interest: "Interest", certsVerified: "Certifications",
    rating: "Your rating", strengths: "Strengths", concerns: "Concerns", rate: "Rate", availability: "Available from", nextCheckIn: "Next check-in" };

  // Each proposal: { key, where: "screening" | "top", value (what will be saved), shown, was, from }
  function callProposals(t, read) {
    var s = t.screening || {}, out = [];
    Object.keys(read.fields).forEach(function (k) {
      var f = read.fields[k], cur = s[k] || "", val = f.value;
      if ((k === "strengths" || k === "concerns") && cur && cur.indexOf(val) === -1) val = cur + "\n" + val;
      if (val === cur) return;
      out.push({ key: k, where: "screening", value: val, shown: k === "rating" ? f.value + " out of 5" : f.value, was: k === "strengths" || k === "concerns" ? (cur ? "adds to what's there" : "") : cur, from: f.from });
    });
    Object.keys(read.top).forEach(function (k) {
      var f = read.top[k], cur = t[k] || "";
      if (f.value === cur) return;
      out.push({ key: k, where: "top", value: f.value, shown: k === "nextCheckIn" ? fmtDate(f.value) : f.value, was: k === "nextCheckIn" ? (cur ? fmtDate(cur) : "") : cur, from: f.from });
    });
    var order = ["interest", "english", "usHours", "notice", "availability", "rate", "certsVerified", "rating", "strengths", "concerns", "nextCheckIn"];
    return out.sort(function (a, b) { return order.indexOf(a.key) - order.indexOf(b.key); });
  }

  function renderCallPaste(t) {
    var c = callPaste;
    if (!c || c.tid !== t.id) {
      return readOnly ? '' : '<div class="cn-open drop-zone" data-drop="notes" data-tid="' + t.id + '"><button type="button" class="btn btn-sm" data-action="cn-open" data-tid="' + t.id + '">Paste call notes</button>' +
        cnFileButton(t, "or choose a file") +
        '<span class="th-sub">Paste your notes from the screening call, or drop a Word or PDF file here, and Radar fills in what it can find.</span></div>';
    }
    if (c.reading) {
      return '<div class="cn-box cn-reading" role="status">Reading ' + escapeHtml(c.reading) + '…</div>';
    }
    if (c.step === "paste") {
      return '<div class="cn-box drop-zone" data-drop="notes" data-tid="' + t.id + '">' +
        '<label class="sc-f sc-wide"><span>Notes from the call</span><textarea rows="9" data-action="cn-text" placeholder="Paste your notes as they are, or drop a Word or PDF file here: English, US hours, notice, rate, interest, certifications, strengths, concerns...">' + escapeHtml(c.text) + '</textarea></label>' +
        (c.file ? '<div class="th-sub">From ' + escapeHtml(c.file.name) + '</div>' : cnFileButton(t, "Read a Word or PDF file instead")) +
        '<div class="tl-row tl-end"><label class="tl-f"><span>Call date</span><input type="date" data-action="cn-date" value="' + escapeHtml(c.date) + '"></label>' +
        '<div class="tl-btns"><button type="button" class="btn btn-sm" data-action="cn-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-action="cn-read">Read notes</button></div></div>' +
      '</div>';
    }
    var props = callProposals(t, c.read);
    return '<div class="cn-box">' +
      '<div class="cc-lbl">' + (props.length ? 'Found in your notes · untick anything that\'s wrong' : 'Nothing to fill in automatically') + '</div>' +
      (props.length ? '<div class="cn-list">' + props.map(function (p) {
        var on = c.pick[p.key] !== false;
        return '<label class="cn-item' + (on ? '' : ' cn-off') + '"><input type="checkbox" data-action="cn-pick" data-key="' + p.key + '"' + (on ? ' checked' : '') + '>' +
          '<span class="cn-main"><span class="cn-k">' + CN_LABELS[p.key] + '</span> <strong class="cn-v">' + escapeHtml(p.shown).replace(/\n/g, '<br>') + '</strong>' +
            (p.was ? ' <span class="th-sub">(' + (p.was === "adds to what's there" ? p.was : 'was ' + escapeHtml(p.was)) + ')</span>' : '') +
            (p.from && p.from !== p.shown.replace(/\s+/g, " ") ? '<span class="cn-from">“' + escapeHtml(p.from) + '”</span>' : '') + '</span></label>';
      }).join("") + '</div>' : '<p class="th-sub">Radar couldn\'t pick out any fields. The notes still go on the timeline; fill the fields below by hand, or paste the notes into Claude for a full read.</p>') +
      (t.stage === "Sourced" ? '<label class="cn-item"><input type="checkbox" data-action="cn-vet"' + (c.vet ? ' checked' : '') + '><span class="cn-main">Move ' + escapeHtml(talentFirst(t)) + ' to <strong>Vetted</strong></span></label>' : '') +
      (c.file ? '<label class="cn-item"><input type="checkbox" data-action="cn-keep"' + (c.keepFile ? ' checked' : '') + '><span class="cn-main">Keep <strong>' + escapeHtml(c.file.name) + '</strong> in Documents</span></label>' : '') +
      '<p class="th-sub">Your full notes are saved on the timeline as a call on ' + fmtDate(c.date) + '.</p>' +
      '<div class="tl-row tl-end"><button type="button" class="btn-link" data-action="cn-back">← Edit the notes</button>' +
        '<div class="tl-btns"><button type="button" class="btn btn-sm" data-action="cn-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-action="cn-save">Save</button></div></div>' +
    '</div>';
  }

  var CN_EXTS = ["pdf", "docx", "doc", "txt", "rtf", "md"];
  function cnFileButton(t, label) {
    return '<label class="btn-link file-btn cn-file">' + label +
      '<input type="file" class="file-input" accept=".pdf,.docx,.doc,.txt,.rtf,.md" data-action="cn-file" data-tid="' + t.id + '"></label>';
  }
  // Reads the text out of a dropped or chosen notes file on the server, then shows what was found.
  function readNotesFile(tid, file) {
    if (!file) return;
    if (CN_EXTS.indexOf(fileExt(file.name)) === -1) { toast("Radar can read Word (.docx), PDF, text or RTF files."); return; }
    if (file.size > FILE_MAX_BYTES) { toast("“" + file.name + "” is over the 10 MB limit."); return; }
    var prev = callPaste && callPaste.tid === tid ? callPaste : null;
    callPaste = { tid: tid, text: prev ? prev.text : "", date: prev ? prev.date : todayStr(), step: "paste", read: null, pick: {}, vet: true, reading: file.name, file: null, keepFile: true };
    render();
    fetch("/api/extract-text", { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) }, body: file })
      .then(function (res) {
        if (res.status === 401) { window.location.href = "/auth/login"; return null; }
        return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || ("HTTP " + res.status)); return j; });
      })
      .then(function (j) {
        if (!j || !callPaste || callPaste.tid !== tid) return;
        callPaste.reading = "";
        callPaste.text = (callPaste.text.trim() ? callPaste.text.trim() + "\n\n" : "") + j.text;
        callPaste.file = file;
        callPaste.read = readCallNotes(callPaste.text);
        callPaste.step = "review";
        render();
      })
      .catch(function (err) {
        if (callPaste && callPaste.tid === tid) { callPaste.reading = ""; if (!callPaste.text) callPaste = null; }
        toast(err.message || "Couldn't read that file.");
        render();
      });
  }

  function saveCallPaste() {
    var c = callPaste;
    var t = c && findTalent(c.tid);
    if (!t) return;
    var props = callProposals(t, c.read).filter(function (p) { return c.pick[p.key] !== false; });
    var s = {}; Object.keys(t.screening || {}).forEach(function (k) { s[k] = t.screening[k]; });
    var body = {}, next = "";
    props.forEach(function (p) {
      if (p.where === "screening") s[p.key] = p.value;
      else if (p.key === "nextCheckIn") next = p.value;
      else body[p.key] = p.value;
    });
    s.callDate = c.date;
    body.screening = s;
    var stage = t.stage;
    if (t.stage === "Sourced" && c.vet) { body.stage = "Vetted"; stage = "Vetted"; }
    if (!next) next = addDays(c.date > todayStr() ? c.date : todayStr(), TALENT_CHECK_DAYS[stage] || 14);
    var text = c.text.trim();
    var keep = c.file && c.keepFile ? c.file : null;
    callPaste = null;
    if (keep) uploadTalentFiles(t.id, [keep], "Call notes");
    talentApi("PUT", "/api/talent/" + encodeURIComponent(t.id), body).then(function (res) {
      if (!res) return;
      return talentApi("POST", "/api/talent/" + encodeURIComponent(t.id) + "/activities", { type: "Call", direction: "Outbound", date: c.date, summary: "Screening call notes\n\n" + text, nextCheckIn: next });
    }).then(function (res) { if (res) toast("Screening saved" + (props.length ? " with " + props.length + " field" + (props.length === 1 ? "" : "s") + " filled in" : "") + ". Notes are on the timeline."); });
  }

  function renderScreening(t) {
    var s = t.screening || {};
    var d = readOnly ? " disabled" : "";
    function pick(key, label) {
      return '<label class="sc-f"><span>' + label + '</span><select class="mini" data-action="talent-screen" data-tid="' + t.id + '" data-key="' + key + '"' + d + '><option value="">Not checked</option>' +
        SCREEN_OPTS[key].map(function (o) { return '<option' + (s[key] === o ? ' selected' : '') + '>' + escapeHtml(o) + '</option>'; }).join("") + '</select></label>';
    }
    var rating = parseInt(s.rating || "0", 10);
    return '<section class="panel tp-panel"><h3>Screening</h3>' + renderCallPaste(t) +
      '<div class="sc-grid">' +
        '<label class="sc-f"><span>Screening call</span><input type="date" data-action="talent-screen" data-tid="' + t.id + '" data-key="callDate" value="' + escapeHtml(s.callDate || "") + '"' + d + '></label>' +
        pick("interest", "Interest") + pick("english", "English") + pick("usHours", "US hours") + pick("certsVerified", "Certifications") +
        '<label class="sc-f"><span>Notice period</span><input type="text" data-action="talent-screen" data-tid="' + t.id + '" data-key="notice" value="' + escapeHtml(s.notice || "") + '" placeholder="e.g. 2 weeks"' + d + '></label>' +
      '</div>' +
      '<div class="sc-f"><span>Your rating</span><div class="sc-stars" role="radiogroup" aria-label="Your rating">' + [1, 2, 3, 4, 5].map(function (n) {
        return '<button type="button" role="radio" aria-checked="' + (rating === n) + '" class="sc-star' + (n <= rating ? ' on' : '') + '" data-action="talent-rate" data-tid="' + t.id + '" data-n="' + n + '"' + d + ' aria-label="' + n + ' out of 5">★</button>';
      }).join("") + '</div></div>' +
      '<label class="sc-f sc-wide"><span>Strengths</span><textarea rows="2" data-action="talent-screen" data-tid="' + t.id + '" data-key="strengths"' + d + '>' + escapeHtml(s.strengths || "") + '</textarea></label>' +
      '<label class="sc-f sc-wide"><span>Concerns</span><textarea rows="2" data-action="talent-screen" data-tid="' + t.id + '" data-key="concerns"' + d + '>' + escapeHtml(s.concerns || "") + '</textarea></label>' +
    '</section>';
  }

  function renderTalentDocs(t) {
    var hasProfile = !!(t.profile && (t.profile.headline || t.profile.summary));
    var busy = talentUploading[t.id] > 0;
    return '<section class="panel tp-panel"><h3>Documents</h3>' +
      '<div class="file-item"><span class="file-ext">PDF</span>' + (hasProfile ? '<a class="file-name" href="/api/talent/' + encodeURIComponent(t.id) + '/profile.pdf" target="_blank" rel="noopener">Anonymised profile</a>' : '<span class="file-name tal-muted">Anonymised profile (not built yet)</span>') +
        '<span class="file-meta">' + (t.okToShare ? 'Made by Claude, safe to send' : 'Not cleared to share yet') + '</span></div>' +
      (t.files || []).map(function (f) {
        return '<div class="file-item"><span class="file-ext">' + escapeHtml((f.ext || "file").toUpperCase()) + '</span>' +
          '<a class="file-name" href="/api/talent-files/' + encodeURIComponent(f.id) + '" target="_blank" rel="noopener">' + escapeHtml(f.name) + '</a>' +
          '<span class="file-meta">' + (readOnly ? escapeHtml(f.kind) : '<select class="kind-pick" data-action="talent-filekind" data-fid="' + escapeHtml(f.id) + '" aria-label="Type of ' + escapeHtml(f.name) + '">' + ["CV", "LinkedIn PDF", "Call notes", "Other"].map(function (k) { return '<option' + (f.kind === k ? ' selected' : '') + '>' + k + '</option>'; }).join("") + '</select>') + ' · ' + fmtSize(f.size) + ' · ' + fmtDate(f.uploadedAt.slice(0, 10)) + '</span>' +
          (readOnly ? '' : '<button type="button" class="act-del" data-action="talent-file-del" data-fid="' + escapeHtml(f.id) + '" aria-label="Delete ' + escapeHtml(f.name) + '">✕</button>') + '</div>';
      }).join("") +
      (readOnly ? '' : '<div class="td-up drop-zone" data-drop="docs" data-tid="' + escapeHtml(t.id) + '">' +
        '<label class="btn btn-sm file-btn' + (busy ? ' is-busy' : '') + '">' + (busy ? 'Uploading…' : '+ Upload') +
        '<input type="file" class="file-input" multiple accept="' + FILE_EXTS.map(function (e) { return "." + e; }).join(",") + '" data-action="talent-file" data-tid="' + escapeHtml(t.id) + '"' + (busy ? ' disabled' : '') + '></label><span class="th-sub">or drop files here. Radar works out what they are.</span></div>') +
    '</section>';
  }

  // Without a CV or LinkedIn PDF there is little to match on: suggest adding one.
  function renderCvAsk(t) {
    if (readOnly || (t.files || []).some(function (f) { return f.kind === "CV" || f.kind === "LinkedIn PDF"; })) return '';
    var busy = talentUploading[t.id] > 0;
    return '<div class="cv-ask drop-zone" data-drop="cv" data-tid="' + escapeHtml(t.id) + '"><span><strong>Add ' + escapeHtml(talentFirst(t)) + '\'s CV or LinkedIn PDF.</strong> Radar can then match them to jobs properly. On LinkedIn: More, then Save to PDF.</span>' +
      '<label class="btn btn-sm btn-primary file-btn' + (busy ? ' is-busy' : '') + '">' + (busy ? 'Uploading…' : 'Choose a file') + '<input type="file" class="file-input" accept=".pdf,.docx" data-action="talent-file" data-kind="auto" data-tid="' + escapeHtml(t.id) + '"' + (busy ? ' disabled' : '') + '></label></div>';
  }

  function renderTalentPins(t) {
    var pinned = (t.activities || []).filter(function (a) { return a.pinned; });
    var adding = pinOpen === "talent:" + t.id;
    if (!pinned.length && !adding) return '';
    return '<section class="pins" aria-label="Pinned notes">' +
      pinned.map(function (a) {
        return '<div class="pin-note"><div class="pin-text">' + escapeHtml(a.summary) + '</div>' +
          '<div class="pin-meta">' + escapeHtml(a.type) + ' · ' + fmtDate(a.date) + (whoName(a.author) ? ' · ' + escapeHtml(whoName(a.author)) : '') +
          (readOnly ? '' : '<button type="button" class="btn-link" data-action="talent-act-pin" data-aid="' + escapeHtml(a.id) + '" data-on="0">Unpin</button>') + '</div></div>';
      }).join("") +
      (adding ? '<div class="pin-note pin-new"><textarea id="tpin-input" rows="3" placeholder="A note to keep at the top of ' + escapeHtml(talentFirst(t)) + '\'s profile"></textarea>' +
        '<div class="pin-meta"><button type="button" class="btn btn-sm btn-primary" data-action="talent-pin-save" data-tid="' + escapeHtml(t.id) + '">Pin</button><button type="button" class="btn-link" data-action="pin-cancel">Cancel</button></div></div>' : '') +
    '</section>';
  }

  // ---- Add a candidate by hand: drop a CV or LinkedIn PDF to fill the form, or type it ----
  var talentAdd = null;               // { f: {fields}, file, reading, text, existingId }
  function renderTalentAdd() {
    var a = talentAdd;
    if (!a) return '';
    var f = a.f;
    function inp(k, label, ph, type) { return '<label class="ta-f"><span>' + label + '</span><input type="' + (type || "text") + '" data-action="tadd-field" data-key="' + k + '" value="' + escapeHtml(f[k] || "") + '" placeholder="' + escapeHtml(ph || "") + '"></label>'; }
    function sel(k, label, opts) { return '<label class="ta-f"><span>' + label + '</span><select class="mini" data-action="tadd-field" data-key="' + k + '"><option value="">Choose…</option>' + opts.map(function (o) { return '<option' + (f[k] === o ? ' selected' : '') + '>' + o + '</option>'; }).join("") + '</select></label>'; }
    return '<div class="modal-backdrop" data-action="tadd-backdrop"><div class="modal ta-modal" role="dialog" aria-modal="true" aria-label="Add a candidate">' +
      '<h3>Add a candidate</h3>' +
      '<div class="ta-drop drop-zone" data-drop="talent-new">' + (a.reading ? '<strong>Reading ' + escapeHtml(a.reading) + '…</strong>' :
        a.file ? '<strong>' + escapeHtml(a.file.name) + '</strong><span class="th-sub">Details filled in below: check them. The file is kept in their Documents.</span>' :
        '<strong>Drop a CV or LinkedIn PDF here</strong><span class="th-sub">Radar fills in the details. Or <label class="btn-link file-btn">choose a file<input type="file" class="file-input" accept=".pdf,.docx,.doc,.txt,.rtf" data-action="tadd-file"></label>, or just type below.</span>') + '</div>' +
      (a.existingId ? '<div class="tal-warn">This person is already in Talent. <button type="button" class="btn-link" data-action="talent-open" data-tid="' + escapeHtml(a.existingId) + '">Open their profile</button></div>' : '') +
      '<div class="ta-grid">' +
        inp("name", "Name *", "Full name") + inp("linkedin", "LinkedIn link", "https://www.linkedin.com/in/…", "url") +
        inp("headline", "Headline", "e.g. Salesforce Technical Architect") + inp("location", "Based in", "City, Country") +
        sel("practice", "Practice", ["Salesforce", "Data", "AI", "Other"]) + sel("seniority", "Seniority", ["Junior", "Mid", "Senior", "Lead", "Architect", "Principal"]) +
        inp("email", "Email", "", "email") + inp("phone", "Phone", "") +
      '</div>' +
      '<label class="ta-f ta-wide"><span>Skills (comma-separated)</span><input type="text" data-action="tadd-field" data-key="skills" value="' + escapeHtml(f.skills || "") + '"></label>' +
      '<label class="ta-f ta-wide"><span>Certifications (one per line)</span><textarea rows="3" data-action="tadd-field" data-key="certifications">' + escapeHtml(f.certifications || "") + '</textarea></label>' +
      '<label class="ta-f ta-wide"><span>Your notes</span><textarea rows="2" data-action="tadd-field" data-key="notes" placeholder="Where you found them, what they\'re looking for…">' + escapeHtml(f.notes || "") + '</textarea></label>' +
      '<p class="th-sub">They start as <strong>Sourced</strong>. To match them to open roles and write the anonymised profile, ask Claude in a chat: "match ' + escapeHtml(f.name || "this candidate") + ' in Talent".</p>' +
      '<div class="tl-btns ta-btns"><button type="button" class="btn btn-sm" data-action="tadd-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-action="tadd-save"' + (a.reading || a.saving ? ' disabled' : '') + '>' + (a.saving ? 'Adding…' : 'Add to Talent') + '</button></div>' +
    '</div></div>';
  }
  function readTalentFile(file) {
    if (!file || !talentAdd) return;
    if (["pdf", "docx", "doc", "txt", "rtf"].indexOf(fileExt(file.name)) === -1) { toast("Drop a PDF or Word CV, or a LinkedIn PDF."); return; }
    if (file.size > FILE_MAX_BYTES) { toast("That file is over the 10 MB limit."); return; }
    talentAdd.reading = file.name; render();
    fetch("/api/talent/read", { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) }, body: file })
      .then(function (res) { return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || ("HTTP " + res.status)); return j; }); })
      .then(function (j) {
        if (!talentAdd) return;
        var f = talentAdd.f, x = j.fields || {};
        ["name", "headline", "location", "linkedin", "email", "phone"].forEach(function (k) { if (x[k] && !f[k]) f[k] = x[k]; });
        if (x.skills && x.skills.length && !f.skills) f.skills = x.skills.join(", ");
        if (x.certifications && x.certifications.length && !f.certifications) f.certifications = x.certifications.join("\n");
        if (!f.practice && /salesforce|apex|lwc|agentforce/i.test(j.text || "")) f.practice = "Salesforce";
        else if (!f.practice && /databricks|snowflake|data engineer|spark/i.test(j.text || "")) f.practice = "Data";
        talentAdd.text = j.text || ""; talentAdd.file = file; talentAdd.existingId = j.existingId || "";
        talentAdd.reading = ""; render();
      })
      .catch(function (err) { if (talentAdd) { talentAdd.reading = ""; talentAdd.file = null; } toast("Couldn't read that file: " + err.message + ". Type the details instead."); render(); });
  }
  function saveTalentAdd() {
    var a = talentAdd;
    if (!a || a.saving) return;
    var f = a.f;
    if (!(f.name || "").trim()) { toast("Add the candidate's name."); return; }
    a.saving = true; render();
    var body = { name: f.name, linkedin: f.linkedin, headline: f.headline, location: f.location, practice: f.practice, seniority: f.seniority, email: f.email, phone: f.phone,
      skills: f.skills || "", certifications: (f.certifications || "").split("\n"), notes: f.notes, sourceText: a.text || "", source: a.file ? "CV dropped in Radar" : "Added in Radar" };
    fetch("/api/talent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().then(function (j) { if (!res.ok) { var e = new Error(j.error || ("HTTP " + res.status)); e.existingId = j.existingId; throw e; } return j; }); })
      .then(function (t) {
        talent.unshift(t);
        var file = a.file;
        talentAdd = null;
        openTalent(t.id);
        if (file) uploadTalentFiles(t.id, [file], "auto");
        toast(t.name + " added to Talent.");
      })
      .catch(function (err) {
        if (!talentAdd) return;
        talentAdd.saving = false;
        if (err.existingId) talentAdd.existingId = err.existingId;
        toast(err.message); render();
      });
  }

  function renderTalentProfile(t) {
    var d = readOnly ? " disabled" : "";
    var meta = [t.practice, t.seniority, t.yearsExperience ? t.yearsExperience + "+ years" : "", t.location].filter(Boolean);
    var c = talentCheckIn(t);
    return '<div class="tp">' +
      '<div class="tp-topbar"><button type="button" class="btn-link tp-back" data-action="talent-page" data-page="' + talentPage + '">← ' + (talentPage === "board" ? "Board" : "Talent home") + '</button>' +
        (readOnly ? '' : '<button type="button" class="btn btn-sm" data-action="talent-pin-open" data-tid="' + escapeHtml(t.id) + '">+ Pin a note</button>') + '</div>' +
      '<section class="panel tp-head">' +
        '<div class="tp-top">' +
          '<div class="tp-id"><h2>' + escapeHtml(t.name || "(no name)") + '</h2>' +
            (t.headline ? '<div class="tal-headline">' + escapeHtml(t.headline) + '</div>' : '') +
            (meta.length ? '<div class="tal-meta">' + meta.map(escapeHtml).join(" · ") + '</div>' : '') +
            '<div class="tal-links">' + (/^https?:\/\//.test(t.linkedin) ? '<a href="' + escapeHtml(t.linkedin) + '" target="_blank" rel="noopener">LinkedIn ↗</a>' : '') +
              (t.email ? '<a href="mailto:' + escapeHtml(t.email) + '">' + escapeHtml(t.email) + '</a>' : '') + (t.phone ? '<span>' + escapeHtml(t.phone) + '</span>' : '') +
              '<span class="tal-muted">Added ' + fmtDate(t.createdAt) + (whoName(t.addedBy) ? ' by ' + escapeHtml(whoName(t.addedBy)) : '') + '</span></div>' +
          '</div>' +
          '<div class="tal-flags">' +
            '<label class="tp-stage"><span>Stage</span><select class="mini" data-action="talent-stage" data-tid="' + t.id + '"' + d + '>' + TALENT_STAGES.map(function (s) { return '<option' + (t.stage === s ? ' selected' : '') + '>' + s + '</option>'; }).join("") + '</select></label>' +
            '<label class="tal-check' + (t.vetted ? ' on' : '') + '"><input type="checkbox" data-action="talent-bool" data-tid="' + t.id + '" data-key="vetted"' + (t.vetted ? ' checked' : '') + d + '> Vetted</label>' +
            '<label class="tal-check' + (t.okToShare ? ' on' : '') + '"><input type="checkbox" data-action="talent-bool" data-tid="' + t.id + '" data-key="okToShare"' + (t.okToShare ? ' checked' : '') + d + '> OK to share</label>' +
          '</div>' +
        '</div>' +
        find.summary(t) +
        '<div class="tp-facts">' +
          '<label>Available from <input type="text" value="' + escapeHtml(t.availability) + '" placeholder="e.g. January 2027" data-action="talent-text" data-tid="' + t.id + '" data-key="availability"' + d + '></label>' +
          '<label>Rate <input type="text" value="' + escapeHtml(t.rate) + '" placeholder="e.g. $45/h" data-action="talent-text" data-tid="' + t.id + '" data-key="rate"' + d + '></label>' +
          '<div class="tp-fact"><span>Last contact</span><strong>' + (t.lastContacted ? fmtDate(t.lastContacted) : 'Never') + '</strong></div>' +
          '<label>Next check-in <input type="date" value="' + escapeHtml(t.nextCheckIn) + '" data-action="talent-text" data-tid="' + t.id + '" data-key="nextCheckIn"' + d + '>' + checkBadge(c) + '</label>' +
        '</div>' +
        (!t.okToShare ? '<div class="tal-warn">Not cleared to share yet. Tick "OK to share" once ' + escapeHtml(talentFirst(t)) + ' has agreed to be put forward, even anonymously.</div>' : '') +
        renderCvAsk(t) +
      '</section>' +
      renderTalentPins(t) +
      '<div class="tp-grid">' +
        '<div class="tp-col">' + renderTalentTimeline(t) + renderTalentMatches(t) + '</div>' +
        '<div class="tp-col">' + screenings.profilePanel(t) + renderScreening(t) + renderTalentPrivacy(t) + renderTalentDocs(t) +
          '<section class="panel tp-panel"><h3>Skills and certifications</h3>' +
            (t.skills.length || t.certifications.length ? '<div class="tal-skills">' + t.skills.map(function (s) { return '<span class="tal-skill">' + escapeHtml(s) + '</span>'; }).join("") +
              t.certifications.map(function (s) { return '<span class="tal-skill tal-cert" title="Certification">' + escapeHtml(s) + '</span>'; }).join("") + '</div>' : '<div class="act-empty">None recorded.</div>') +
          '</section>' +
          '<section class="panel tp-panel"><h3>Notes</h3>' +
            '<label class="sc-f sc-wide"><span>Your notes</span><textarea rows="4" data-action="talent-text" data-tid="' + t.id + '" data-key="notes"' + d + '>' + escapeHtml(t.notes || "") + '</textarea></label>' +
          '</section>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function renderTalent() {
    if (calendar.active()) return calendar.render();
    if (screenings.active()) return screenings.render();
    if (find.active()) return '<div class="tal">' + renderTalentHeader() + find.render() + '</div>' + renderTalentAdd();
    if (talentId) {
      var t = findTalent(talentId);
      if (t) return renderTalentProfile(t) + renderTalentAdd();
      if (talent.length) talentId = null; else return '<div class="empty">Loading candidate…</div>';
    }
    var items = talent.filter(talentMatchesQuery);
    var body;
    if (!talent.length) {
      body = '<div class="empty"><strong>No candidates yet.</strong><br>Drop a CV or a LinkedIn profile PDF into a chat with Claude and say "add this candidate to Radar".</div>';
    } else if (!items.length) {
      body = '<div class="empty">Nobody matches that search or filter.</div>';
    } else {
      body = talentPage === "board" ? renderTalentBoard(items) : renderTalentHome(items);
    }
    return '<div class="tal">' + renderTalentHeader() + body + renderTalentAdd() +
      '<p class="tal-hint">To add someone, drop their CV or LinkedIn PDF into a chat with Claude and say "add this candidate to Radar". Claude matches them to roles and drafts the outreach.</p>' +
    '</div>';
  }

  /* ---------------- Posts: LinkedIn drafts Claude writes each week ---------------- */

  var posts = [];                     // see server/posts.js
  var postsBusy = 0;
  var postEdits = {};                 // post id -> body being edited (kept out of the DOM between renders)
  var postUrlOpen = {};               // post id -> "Mark posted" form open
  var postAdd = null;                 // { date, hook } while adding an idea
  var postHistoryAll = false;
  var POST_PILLARS = ["Market notes", "Making nearshore work", "Inside the screening", "Career notes", "Building with AI", "Other"];
  var POST_FORMATS = ["Text", "Text + image", "PDF carousel", "Poll", "Video"];

  function loadPosts() {
    return fetch("/api/posts").then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return null; }
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || postsBusy > 0) return;
      if (JSON.stringify(data.items) !== JSON.stringify(posts)) {
        posts = data.items;
        var a = document.activeElement;
        var typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
        if (!typing && (view === "posts" || postsDueCount())) render();
      }
    }).catch(function () { /* optional feature */ });
  }

  function postsApi(method, url, body) {
    postsBusy++;
    return fetch(url, { method: method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
      .then(function (res) {
        if (res.status === 401) { window.location.href = "/auth/login"; return null; }
        return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || ("HTTP " + res.status)); return j; });
      })
      .then(function (p) {
        if (p && p.id) {
          var found = false;
          posts = posts.map(function (x) { if (x.id === p.id) { found = true; return p; } return x; });
          if (!found) posts.unshift(p);
        }
        return p;
      })
      .catch(function (err) { toast("Couldn't save: " + (err && err.message ? err.message : "unknown error")); })
      .finally(function () { postsBusy--; render(); });
  }
  function findPost(id) { return posts.filter(function (p) { return p.id === id; })[0] || null; }
  function savePost(id, body) {
    var p = findPost(id);
    if (!p) return;
    Object.keys(body).forEach(function (k) { p[k] = body[k]; });
    return postsApi("PUT", "/api/posts/" + encodeURIComponent(id), body);
  }

  function openPosts(p) { return p.status === "Draft" || p.status === "Ready"; }
  // Drafts dated today or earlier that haven't gone out yet.
  function postsDueCount() {
    var today = todayStr();
    return posts.filter(function (p) { return openPosts(p) && isIsoDate(p.postDate) && p.postDate <= today; }).length;
  }
  function weekdayName(iso) { return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(iso + "T12:00:00Z").getUTCDay()]; }
  function postWhen(p) {
    if (!isIsoDate(p.postDate)) return "No date";
    var d = diffDays(p.postDate, todayStr());
    var label = weekdayName(p.postDate) + " " + fmtDate(p.postDate).replace(/, \d{4}$/, "");
    return d === 0 ? "Today · " + label : d === 1 ? "Tomorrow · " + label : d < 0 ? label + " · " + (-d) + (d === -1 ? " day" : " days") + " late" : label;
  }
  function postText(p) { return p.id in postEdits ? postEdits[p.id] : p.body; }

  function copyPost(id) {
    var p = findPost(id);
    if (!p) return;
    var text = postText(p);
    var done = function () { toast("Copied. Paste it into LinkedIn, then mark it posted here."); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    else { fallbackCopy(text); done(); }
  }
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }

  function renderPostCard(p) {
    var d = readOnly ? " disabled" : "";
    var text = postText(p);
    var words = (text.trim().match(/\S+/g) || []).length;
    var due = isIsoDate(p.postDate) && p.postDate <= todayStr();
    var dirty = p.id in postEdits && postEdits[p.id] !== p.body;
    return '<section class="pc' + (due ? ' pc-due' : '') + '" data-post="' + escapeHtml(p.id) + '">' +
      '<div class="pc-head">' +
        '<div class="pc-when">' + escapeHtml(postWhen(p)) + '</div>' +
        '<div class="pc-tags"><span class="ts-pill ts-vetted">' + escapeHtml(p.pillar) + '</span><span class="tm-src">' + escapeHtml(p.format) + '</span></div>' +
        '<select class="mini" data-action="post-status" data-pid="' + escapeHtml(p.id) + '" aria-label="Status"' + d + '>' +
          ["Draft", "Ready", "Posted", "Skipped"].map(function (s) { return '<option' + (p.status === s ? ' selected' : '') + '>' + s + '</option>'; }).join("") + '</select>' +
      '</div>' +
      (p.notes ? '<div class="pc-note">' + escapeHtml(p.notes) + '</div>' : '') +
      '<textarea class="pc-body" rows="' + Math.min(18, Math.max(6, Math.ceil(text.length / 70) + (text.match(/\n/g) || []).length)) + '" data-action="post-body" data-pid="' + escapeHtml(p.id) + '" aria-label="Post text"' + d + '>' + escapeHtml(text) + '</textarea>' +
      '<div class="pc-foot">' +
        '<span class="th-sub">' + words + ' words' + (dirty ? ' · unsaved changes' : '') + '</span>' +
        (readOnly ? '' : '<div class="pc-acts">' +
          (dirty ? '<button type="button" class="btn btn-sm" data-action="post-save" data-pid="' + escapeHtml(p.id) + '">Save edits</button>' : '') +
          '<button type="button" class="btn btn-sm" data-action="post-copy" data-pid="' + escapeHtml(p.id) + '">Copy text</button>' +
          '<a class="btn btn-sm" href="https://www.linkedin.com/feed/?shareActive=true" target="_blank" rel="noopener">Open LinkedIn ↗</a>' +
          '<button type="button" class="btn btn-sm btn-primary" data-action="post-posted" data-pid="' + escapeHtml(p.id) + '">Mark posted</button>' +
          '<button type="button" class="btn-link" data-action="post-skip" data-pid="' + escapeHtml(p.id) + '">Skip</button>' +
        '</div>') +
      '</div>' +
      (postUrlOpen[p.id] ? '<div class="pc-url"><label class="tl-f"><span>Link to the post (optional)</span><input type="url" data-action="post-url" data-pid="' + escapeHtml(p.id) + '" placeholder="https://www.linkedin.com/posts/..."></label>' +
        '<div class="tl-btns"><button type="button" class="btn btn-sm" data-action="post-url-cancel" data-pid="' + escapeHtml(p.id) + '">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-action="post-confirm" data-pid="' + escapeHtml(p.id) + '">Done</button></div></div>' : '') +
    '</section>';
  }

  function renderPostHistoryRow(p) {
    return '<div class="ph-row">' +
      '<div class="ph-main"><div><strong>' + escapeHtml(p.hook || (p.body || "").split("\n")[0].slice(0, 90)) + '</strong></div>' +
        '<div class="th-sub">' + (isIsoDate(p.postDate) ? fmtDate(p.postDate) : '') + ' · ' + escapeHtml(p.pillar) + ' · ' + escapeHtml(p.status) +
          (p.postedUrl ? ' · <a href="' + escapeHtml(p.postedUrl) + '" target="_blank" rel="noopener">View on LinkedIn ↗</a>' : '') + '</div></div>' +
      (p.status === "Posted" ? '<label class="ph-out"><span class="th-sub">What it brought</span><input type="text" value="' + escapeHtml(p.outcome) + '" placeholder="e.g. 3 comments from partners, 1 DM from a candidate" data-action="post-outcome" data-pid="' + escapeHtml(p.id) + '"' + (readOnly ? ' disabled' : '') + '></label>' : '') +
      (p.status !== "Posted" && !readOnly ? '<button type="button" class="btn-link" data-action="post-reopen" data-pid="' + escapeHtml(p.id) + '">Bring back</button>' : '') +
    '</div>';
  }

  function renderPosts() {
    var upcoming = posts.filter(openPosts).sort(function (a, b) { return (a.postDate || "9999").localeCompare(b.postDate || "9999"); });
    var done = posts.filter(function (p) { return !openPosts(p); }).sort(function (a, b) { return (b.postDate || "").localeCompare(a.postDate || ""); });
    var since = addDays(todayStr(), -27);
    var posted28 = done.filter(function (p) { return p.status === "Posted" && isIsoDate(p.postDate) && p.postDate >= since; }).length;
    var shown = postHistoryAll ? done : done.slice(0, 8);
    return '<div class="posts">' +
      '<div class="tal-head"><div><h2>LinkedIn posts</h2><p class="tal-hint">Claude drafts two posts each Sunday for Tuesday and Thursday. Edit them, copy one into LinkedIn at about 14:30, reply to comments for the next half hour, then mark it posted. Radar never posts for you.</p></div>' +
        '<div class="ps-stat"><span class="tf-num mono">' + posted28 + '</span><span class="th-sub">posted in the last 4 weeks (goal 8)</span></div></div>' +
      '<div class="cc-lbl">Coming up · ' + upcoming.length + '</div>' +
      (upcoming.length ? upcoming.map(renderPostCard).join("") : '<div class="empty">No drafts waiting. The next ones arrive on Sunday, or ask Claude for a post any time.</div>') +
      (readOnly ? '' : (postAdd ? '<div class="pc pc-add"><div class="tl-row"><label class="tl-f"><span>Date</span><input type="date" data-action="post-add-field" data-key="date" value="' + escapeHtml(postAdd.date) + '"></label>' +
          '<label class="tl-f pc-grow"><span>Idea or first line</span><input type="text" data-action="post-add-field" data-key="hook" value="' + escapeHtml(postAdd.hook) + '" placeholder="e.g. What I ask every architect on a screening call"></label></div>' +
          '<div class="tl-btns"><button type="button" class="btn btn-sm" data-action="post-add-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-action="post-add-save">Add</button></div></div>' :
        '<button type="button" class="btn btn-sm" data-action="post-add">+ Add a post idea</button>')) +
      (done.length ? '<div class="cc-lbl ps-gap">Posted and skipped</div><div class="ph">' + shown.map(renderPostHistoryRow).join("") + '</div>' +
        (done.length > shown.length || postHistoryAll ? '<button type="button" class="btn-link" data-action="post-history">' + (postHistoryAll ? 'Show fewer' : 'Show all ' + done.length) + '</button>' : '') : '') +
    '</div>';
  }

  function jdVal(j, k) {
    var e = jdEdits[j.id];
    if (e && k in e) return e[k];
    if (k === "showClient" || k === "clientLabel" || k === "contactEmail" || k === "contactPhone" || k === "sourceUrl" || k === "sourceText") return j[k];
    var v = (j.content || {})[k];
    return Array.isArray(v) ? v.join("\n") : (v || "");
  }

  function jdTitle(j) {
    var t = (j.content && j.content.title) || "";
    if (t) return t;
    if (j.sourceUrl) { try { return "Posting from " + new URL(j.sourceUrl).hostname.replace(/^www\./, ""); } catch (e) { /* not a URL */ } }
    return "Pasted posting";
  }

  function renderJdEditor(l, j) {
    var d = readOnly ? " disabled" : "";
    function field(f) {
      var v = jdVal(j, f.k);
      var input = f.area
        ? '<textarea rows="' + f.area + '" data-action="jd-field" data-jid="' + j.id + '" data-key="' + f.k + '"' + d + '>' + escapeHtml(v) + '</textarea>'
        : '<input type="text" value="' + escapeHtml(v) + '" data-action="jd-field" data-jid="' + j.id + '" data-key="' + f.k + '"' + d + '>';
      return '<label class="jd-f' + (f.half ? ' jd-half' : '') + '"><span>' + f.label + '</span>' + input + '</label>';
    }
    var show = jdVal(j, "showClient") === true;
    return '<div class="jd-editor">' +
      (j.status === "waiting" ? '<p class="help">Waiting for Claude. In chat, ask: <em>“Do the job description for ' + escapeHtml(l.company) + '.”</em> You can also fill it in yourself below.</p>' : '') +
      '<div class="jd-grid">' + JD_FIELDS.map(field).join("") + '</div>' +
      '<div class="jd-grid">' +
        '<label class="jd-f jd-check"><input type="checkbox" data-action="jd-field" data-jid="' + j.id + '" data-key="showClient"' + (show ? " checked" : "") + d + '><span>Show the client name (' + escapeHtml(l.company) + ') on the PDF</span></label>' +
        (show ? '' : '<label class="jd-f"><span>Describe the client instead (optional)</span><input type="text" placeholder="e.g. US Salesforce consultancy" value="' + escapeHtml(jdVal(j, "clientLabel")) + '" data-action="jd-field" data-jid="' + j.id + '" data-key="clientLabel"' + d + '></label>') +
        '<label class="jd-f jd-half"><span>Your email (footer)</span><input type="email" value="' + escapeHtml(jdVal(j, "contactEmail")) + '" data-action="jd-field" data-jid="' + j.id + '" data-key="contactEmail"' + d + '></label>' +
        '<label class="jd-f jd-half"><span>Your phone (footer)</span><input type="text" value="' + escapeHtml(jdVal(j, "contactPhone")) + '" data-action="jd-field" data-jid="' + j.id + '" data-key="contactPhone"' + d + '></label>' +
      '</div>' +
      '<details class="jd-src"><summary>Original posting</summary>' +
        '<label class="jd-f"><span>Link</span><input type="url" value="' + escapeHtml(jdVal(j, "sourceUrl")) + '" data-action="jd-field" data-jid="' + j.id + '" data-key="sourceUrl"' + d + '></label>' +
        '<label class="jd-f"><span>' + (j.sourceSavedAt ? 'Saved copy of the posting (' + fmtDate(j.sourceSavedAt.slice(0, 10)) + ')' : 'Posting text') + '</span><textarea rows="6" data-action="jd-field" data-jid="' + j.id + '" data-key="sourceText"' + d + '>' + escapeHtml(jdVal(j, "sourceText")) + '</textarea></label>' +
        (!readOnly && j.sourceUrl ? '<button type="button" class="btn btn-sm" data-action="jd-snapshot" data-jid="' + j.id + '">' + (j.sourceSavedAt ? 'Save the posting again' : 'Save a copy of the posting now') + '</button>' : '') +
      '</details>' +
      (readOnly ? '' : '<div class="jd-actions"><button type="button" class="btn btn-sm btn-primary" data-action="jd-save" data-jid="' + j.id + '">Save</button>' +
        (j.status === "waiting" ? '<button type="button" class="btn btn-sm" data-action="jd-save" data-jid="' + j.id + '" data-value="ready">Save as ready</button>' : '') +
        '<button type="button" class="btn-link" data-action="jd-close" data-jid="' + j.id + '">Close</button></div>') +
    '</div>';
  }

  // Each job description belongs to one of the company's roles: "" is the role the company was saved
  // with, otherwise the id of a role found since. One whose role has gone falls back to "".
  function jdRoleKey(l, j) {
    var k = j.roleAlertId || "";
    return k && (l.roleAlerts || []).some(function (a) { return a.id === k; }) ? k : "";
  }
  // "Posted Oct 18, 2026 · 33d ago", shown beside a role's own posting link.
  function postedHtml(date) {
    if (!date) return '';
    var rd = daysSince(date);
    return '<span class="posted-on">Posted ' + fmtDate(date) + (rd !== null ? ' · ' + rd + 'd ago' : '') + '</span>';
  }
  function jdFormKey(leadId, roleKey) { return leadId + "|" + (roleKey || ""); }
  function jdDomId(leadId, roleKey) { return (leadId + "-" + (roleKey || "main")).replace(/[^A-Za-z0-9_-]/g, "_"); }

  function renderJdRow(l, j) {
    var ready = j.status === "ready";
    var pdf = "/api/job-descriptions/" + encodeURIComponent(j.id) + "/pdf";
    var dirty = jdEdits[j.id] && Object.keys(jdEdits[j.id]).length;
    return '<div class="jd-item">' +
      '<div class="jd-row">' +
        '<span class="jd-title">' + escapeHtml(jdTitle(j)) + '</span>' +
        '<span class="jd-chip ' + (ready ? 'jd-ready' : 'jd-wait') + '">' + (ready ? 'Ready' : 'Waiting for Claude') + '</span>' +
        (dirty ? '<span class="jd-chip jd-wait">Unsaved</span>' : '') +
        byHtml(j.createdBy) +
      '</div>' +
      '<div class="jd-row jd-btns">' +
        (ready ? '<a class="btn btn-sm btn-primary" href="' + pdf + '?download=1" data-action="jd-download">Download PDF</a><a class="btn-link" href="' + pdf + '" target="_blank" rel="noopener">Preview ↗</a>' : '') +
        '<button type="button" class="btn-link" data-action="jd-toggle" data-jid="' + j.id + '">' + (jdOpen[j.id] ? 'Hide' : (readOnly ? 'View' : 'Edit')) + '</button>' +
        (readOnly ? '' : '<button type="button" class="btn-link jd-del" data-action="jd-delete" data-jid="' + j.id + '">Delete</button>') +
      '</div>' +
      (jdOpen[j.id] ? renderJdEditor(l, j) : '') +
    '</div>';
  }

  // The button that sits next to a role's own "Job posting" link.
  function renderJdButton(l, roleKey) {
    if (readOnly || jdNew[jdFormKey(l.id, roleKey)]) return '';
    return '<button type="button" class="btn btn-sm jd-make" data-action="jd-new" data-id="' + l.id + '" data-role="' + escapeHtml(roleKey || "") + '">+ Nimbl job description</button>';
  }

  // Under a role: its job descriptions, then the new-description form when it's open.
  function renderRoleJds(l, roleKey, jobUrl) {
    var list = leadJds(l.id).filter(function (j) { return jdRoleKey(l, j) === (roleKey || ""); });
    var fk = jdFormKey(l.id, roleKey), dom = jdDomId(l.id, roleKey);
    var form = !readOnly && jdNew[fk]
      ? '<div class="jd-new">' +
          '<label class="jd-f"><span>Job posting link</span><input type="url" id="jd-new-url-' + dom + '" value="' + escapeHtml(jobUrl || "") + '" placeholder="https://…"></label>' +
          '<label class="jd-f"><span>Or paste the full job description</span><textarea rows="7" id="jd-new-text-' + dom + '" placeholder="Paste the posting here. Pasted text works best: some job sites can\'t be read from a link."></textarea></label>' +
          '<div class="jd-actions"><button type="button" class="btn btn-sm btn-primary" data-action="jd-create" data-id="' + l.id + '" data-role="' + escapeHtml(roleKey || "") + '">Save for Claude</button>' +
          '<button type="button" class="btn-link" data-action="jd-new-cancel" data-id="' + l.id + '" data-role="' + escapeHtml(roleKey || "") + '">Cancel</button></div>' +
          '<p class="help">Then ask Claude in chat to do the job description for ' + escapeHtml(l.company) + '. It comes back here ready to download on the Nimbl letterhead.</p>' +
        '</div>'
      : '';
    if (!list.length && !form) return '';
    return '<div class="jd-panel jd-for-role">' + list.map(function (j) { return renderJdRow(l, j); }).join("") + form + '</div>';
  }

  // Lead detail (pipeline view): every role with its posting link, button and job descriptions.
  function renderJdPanel(l) {
    var roles = [{ key: "", title: l.jobTitle || "Open role", url: l.jobUrl, date: l.datePosted, closed: l.jobClosedAt }].concat((l.roleAlerts || []).map(function (a) {
      return { key: a.id, title: a.jobTitle || a.roleType || "New opening", url: a.jobUrl, date: a.datePosted, closed: a.closedAt };
    }));
    var blocks = roles.map(function (r) {
      var jdsHtml = renderRoleJds(l, r.key, r.url);
      if (readOnly && !jdsHtml) return '';
      return '<div class="jd-role">' +
        '<div class="jd-role-head"><strong>' + escapeHtml(r.title) + '</strong>' + roleStateChip({ closedAt: r.closed, datePosted: r.date }) +
          (r.url ? '<a href="' + escapeHtml(r.url) + '" target="_blank" rel="noopener">Job posting ↗</a>' : '') +
          postedHtml(r.date) +
          renderJdButton(l, r.key) +
        '</div>' + jdsHtml +
      '</div>';
    }).join("");
    return '<div class="jd-panel">' + (blocks || '<p class="help">No job descriptions yet.</p>') + '</div>';
  }

  function createJd(leadId, roleKey) {
    var dom = jdDomId(leadId, roleKey);
    var url = (document.getElementById("jd-new-url-" + dom) || {}).value || "";
    var text = (document.getElementById("jd-new-text-" + dom) || {}).value || "";
    if (!url.trim() && !text.trim()) { toast("Add a link or paste the job description first."); return; }
    jdApi("POST", "/api/leads/" + encodeURIComponent(leadId) + "/job-descriptions", { sourceUrl: url.trim(), sourceText: text, contactPhone: lastPhone(), roleAlertId: roleKey || "" })
      .then(function (j) {
        if (!j) return;
        jds.push(j); jdNew[jdFormKey(leadId, roleKey)] = false;
        render();
        var sn = j.snapshot;
        if (sn && sn.ok) toast("Posting saved (" + sn.words.toLocaleString() + " words), so it's kept even if the job is taken down. Ask Claude in chat to write it up.");
        else if (sn) toast("Saved the link, but Radar couldn't copy the posting: " + sn.error + ". Paste its text into the job description while it's still up.");
        else toast("Saved. Ask Claude in chat to write it up.");
      })
      .catch(function (err) { toast("Couldn't save the job description: " + err.message); });
  }

  function saveJd(jid, status) {
    var j = jds.filter(function (x) { return x.id === jid; })[0];
    if (!j) return;
    var e = jdEdits[jid] || {};
    var body = {};
    var content = Object.assign({}, j.content || {});
    var contentTouched = false;
    Object.keys(e).forEach(function (k) {
      if (["showClient", "clientLabel", "contactEmail", "contactPhone", "sourceUrl", "sourceText"].indexOf(k) !== -1) { body[k] = e[k]; }
      else { content[k] = e[k]; contentTouched = true; }
    });
    if (contentTouched) body.content = content;
    if (status) body.status = status;
    if ("contactPhone" in e) { try { window.localStorage.setItem("radar-jd-phone", e.contactPhone); } catch (err) { /* ignore */ } }
    jdApi("PUT", "/api/job-descriptions/" + encodeURIComponent(jid), body).then(function (saved) {
      if (!saved) return;
      jds = jds.map(function (x) { return x.id === jid ? Object.assign({}, x, saved) : x; });
      delete jdEdits[jid];
      render();
      toast(status === "ready" ? "Saved. The PDF is ready to download." : "Saved.");
    }).catch(function (err) { toast("Couldn't save: " + err.message); });
  }

  function deleteJdItem(jid) {
    var j = jds.filter(function (x) { return x.id === jid; })[0];
    if (!j || !window.confirm("Delete the job description “" + jdTitle(j) + "”?")) return;
    jds = jds.filter(function (x) { return x.id !== jid; });
    delete jdEdits[jid]; delete jdOpen[jid];
    render();
    jdApi("DELETE", "/api/job-descriptions/" + encodeURIComponent(jid)).catch(function (err) {
      jds.push(j); render(); toast("Couldn't delete: " + err.message);
    });
  }

  /* ---------------- Backups (Google Drive) ---------------- */

  function loadBackupStatus() {
    return fetch("/api/backup/status").then(function (res) { return res.ok ? res.json() : null; })
      .then(function (b) { if (b) { backupInfo = b; if (backupOpen) render(); } })
      .catch(function () { /* optional */ });
  }

  function backupAgo(iso) {
    if (!iso) return "never";
    var days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
    return days <= 0 ? "today" : days === 1 ? "yesterday" : days + " days ago";
  }

  function backupHealthy() {
    var b = backupInfo;
    return !!(b && b.connected && b.lastBackupAt && !b.lastError && Date.now() - Date.parse(b.lastBackupAt) < 9 * 86400000);
  }

  function renderBackupPanel() {
    if (!backupOpen) return "";
    var b = backupInfo || {};
    var body;
    if (!b.connected) {
      body = '<p>Radar can save a full copy of everything (leads, contacts, notes, drafts, writing rules, job descriptions and uploaded files) to your Google Drive every week.</p>' +
        (b.configured === false ? '<p class="help">Google sign-in isn\'t set up on this server, so Drive can\'t be connected here.</p>'
          : (isOwner ? '<a class="btn btn-primary btn-sm" href="/auth/drive">Connect Google Drive</a>' : '<p class="help">Only the Radar owner can connect Google Drive.</p>')) +
        '<p class="help">Radar can only see the files it creates. Backups go into a “Nimbl Radar backups” folder.</p>';
    } else {
      body = '<p><strong>Weekly backups to Google Drive are on</strong>' + (b.email ? ' (' + escapeHtml(b.email) + ')' : '') + '.</p>' +
        '<p>Last backup: <strong>' + (b.lastBackupAt ? fmtDate(b.lastBackupAt.slice(0, 10)) + ' (' + backupAgo(b.lastBackupAt) + ')' : 'not yet') + '</strong>' +
        (b.nextDueAt ? ' · next one due ' + fmtDate(b.nextDueAt.slice(0, 10)) : '') + '</p>' +
        (b.lastError ? '<p class="bk-err">The last attempt failed: ' + escapeHtml(b.lastError) + '</p>' : '') +
        '<div class="jd-actions">' +
          '<button type="button" class="btn btn-sm btn-primary" data-action="backup-run"' + (backupBusy ? ' disabled' : '') + '>' + (backupBusy ? 'Backing up…' : 'Back up now') + '</button>' +
          (b.folderUrl ? '<a class="btn-link" href="' + escapeHtml(b.folderUrl) + '" target="_blank" rel="noopener">Open Drive folder ↗</a>' : '') +
          (isOwner ? '<button type="button" class="btn-link" data-action="backup-disconnect">Disconnect</button>' : '') +
        '</div>' +
        '<p class="help">Backups run when Radar is in use and the last one is a week old.</p>';
    }
    return '<div class="bk-panel" role="region" aria-label="Settings">' +
      '<h3 class="bk-h">Backups</h3>' + body +
      '<p class="help"><a href="/api/backup/download">Download a copy to this device</a></p>' +
      '<h3 class="bk-h">How Claude writes for me</h3>' +
      '<p>Who to contact first, your example messages and your answers to common objections. Claude reads these for the morning scan and the LinkedIn posts.</p>' +
      '<div class="jd-actions"><button type="button" class="btn btn-sm" data-action="open-rules">Open</button></div>' +
      renderExtensionSettings() + '</div>';
  }

  function loadExtKeys() {
    return fetch("/api/extension-keys").then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d) { extKeys = d.items; if (backupOpen) render(); } }).catch(function () {});
  }

  function renderExtensionSettings() {
    var keys = extKeys || [];
    var list = keys.map(function (k) {
      var mine = String(k.createdBy || "").toLowerCase() === myEmail();
      return '<li><span class="mono">' + escapeHtml(k.prefix) + '…</span> ' + escapeHtml(k.label || "Chrome extension") +
        (isOwner && k.createdBy && !mine ? ' <strong>' + escapeHtml(whoName(k.createdBy)) + '</strong>' : '') +
        '<span class="help"> · created ' + fmtDate(String(k.createdAt).slice(0, 10)) + (k.lastUsedAt ? ', last used ' + fmtDate(String(k.lastUsedAt).slice(0, 10)) : ', not used yet') + '</span>' +
        (readOnly ? '' : ' <button type="button" class="btn-link jd-del" data-action="ext-key-revoke" data-value="' + escapeHtml(k.id) + '">Revoke</button>') + '</li>';
    }).join("");
    return '<h3 class="bk-h">Chrome extension</h3>' +
      '<p>Use Radar on LinkedIn: see who is already in Radar, save people in one click, insert drafts and log touches.</p>' +
      '<p class="help">1. <a href="/downloads/nimbl-radar-extension.zip" download>Download the extension</a> and unzip it. ' +
      '2. In Chrome open <span class="mono">chrome://extensions</span>, turn on Developer mode, click “Load unpacked” and pick the unzipped folder. ' +
      '3. On the extension\'s settings page click <strong>Sign in with Google</strong> and then Connect. (Or create a key below and paste it in.)</p>' +
      (extNewKey ? '<div class="ext-key"><p><strong>Your new key</strong> (shown once, copy it now):</p><code class="mono" id="ext-new-key">' + escapeHtml(extNewKey) + '</code>' +
        '<div class="jd-actions"><button type="button" class="btn btn-sm btn-primary" data-action="ext-key-copy">Copy key</button><button type="button" class="btn-link" data-action="ext-key-hide">Done</button></div></div>' : '') +
      (list ? (isOwner && keys.some(function (k) { return String(k.createdBy || "").toLowerCase() !== myEmail(); }) ? '<p class="help">Everyone\'s keys are listed. Revoke one to cut off that browser straight away.</p>' : '') + '<ul class="ext-keys">' + list + '</ul>' : '') +
      (readOnly ? '' : '<div class="jd-actions"><button type="button" class="btn btn-sm" data-action="ext-key-new">Create a key for this browser</button></div>');
  }

  function createExtKey() {
    fetch("/api/extension-keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label: "Chrome extension" }) })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) { extNewKey = d.key; return loadExtKeys(); }).then(render)
      .catch(function (err) { toast("Couldn't create a key: " + err.message); });
  }

  function runBackupNow() {
    backupBusy = true; render();
    fetch("/api/backup/run", { method: "POST" }).then(function (res) {
      return res.json().then(function (d) { if (!res.ok) throw new Error(d.error || ("HTTP " + res.status)); return d; });
    }).then(function () { toast("Backup saved to Google Drive."); })
      .catch(function (err) { toast("Backup failed: " + err.message); })
      .then(function () { backupBusy = false; return loadBackupStatus(); }).then(render);
  }

  function disconnectBackup() {
    if (!window.confirm("Stop the weekly Google Drive backups? Backups already in Drive stay there.")) return;
    fetch("/api/backup/disconnect", { method: "POST" }).then(function () { return loadBackupStatus(); }).then(function () { toast("Google Drive disconnected."); render(); });
  }

  function handleBackupReturn() {
    var m = /[?&]backup=([^&]+)/.exec(window.location.search);
    if (!m) return;
    var v = decodeURIComponent(m[1]);
    if (v === "connected") { toast("Google Drive connected. Your first backup is saved."); backupOpen = true; }
    else if (v === "cancelled") toast("Google Drive wasn't connected.");
    else toast("Couldn't connect Google Drive: " + v.replace(/^error:/, ""));
    try { window.history.replaceState(null, "", window.location.pathname + window.location.hash); } catch (e) { /* ignore */ }
  }

  function renderContactsPanel(l) {
    var body = l.contacts.length ? l.contacts.map(function (c) { return renderContactCard(l, c); }).join("") : '<p style="color:var(--ink-soft);margin:4px 0">No contacts yet.</p>';
    var fcN = firstContact(l);
    var hint = (l.contacts.length > 1 && fcN)
      ? '<p class="help" style="margin:0 0 8px">Reach out to <strong>' + escapeHtml(fcN.name || "(unnamed contact)") + '</strong> first' + (fcN.isPrimary ? "." : " (best fit by job title). Use “Make first contact” on a card to choose someone else.") + ' If they go quiet for ' + QUIET_DAYS + ' days, the Pipeline tab suggests the next person.</p>'
      : '';
    return '<h4>Contacts</h4>' + (l.contacts.length ? coverageHtml(l) : '') + hint + body + (readOnly ? "" : '<button class="btn btn-sm" type="button" data-action="add-contact" data-id="' + l.id + '">+ Add contact</button>');
  }

  function renderClientInfoPanel(l) {
    var d = readOnly ? " disabled" : "";
    return '' +
      '<h4>Client info</h4>' +
      '<div class="field-row">' +
        '<div><label>Billing address</label><input type="text" id="ci-address-' + l.id + '" value="' + escapeHtml(l.clientInfo.address) + '"' + d + '></div>' +
        '<div><label>Phone</label><input type="text" id="ci-phone-' + l.id + '" value="' + escapeHtml(l.clientInfo.phone) + '"' + d + '></div>' +
      '</div>' +
      '<div class="field-row">' +
        '<div><label>Tax ID</label><input type="text" id="ci-taxid-' + l.id + '" value="' + escapeHtml(l.clientInfo.taxId) + '"' + d + '></div>' +
        '<div><label>Currency</label><input type="text" id="ci-currency-' + l.id + '" value="' + escapeHtml(l.clientInfo.currency) + '"' + d + '></div>' +
      '</div>' +
      '<div class="field-row field-row-1">' +
        '<div><label>Company LinkedIn</label><input type="url" id="ci-linkedin-' + l.id + '" placeholder="https://www.linkedin.com/company/…" value="' + escapeHtml(l.clientInfo.linkedin || "") + '"' + d + '></div>' +
      '</div>' +
      (readOnly ? "" : '<div class="row-actions"><button class="btn btn-sm" type="button" data-action="save-client-info" data-id="' + l.id + '">Save client info</button></div>');
  }

  function renderDocumentsPanel(l) {
    var docsHtml = l.documents.length ? l.documents.map(function (doc) {
      return '<div class="doc-item"><span>' + escapeHtml(doc.name) + '</span>' + (readOnly ? "" : '<button type="button" data-action="remove-document" data-id="' + l.id + '" data-did="' + doc.id + '" aria-label="Remove document">✕</button>') + '</div>';
    }).join("") : '<p style="color:var(--ink-soft);margin:4px 0">Nothing on the checklist yet.</p>';
    var lf = leadFiles(l.id);
    var filesHtml = (lf.length ? '<div class="file-list">' + lf.map(function (f) { return renderFileItem(l, f, true); }).join("") + '</div>' : '<p class="file-none">No files uploaded yet.</p>') +
      (readOnly ? "" : '<div class="file-actions">' + renderUploadButton(l, "", "Upload file") + '<span class="file-hint">PDF, images or Office files, up to 10 MB each</span></div>');
    return '<h4>Documents</h4>' + filesHtml + '<h5 class="doc-sub">Checklist (names only)</h5><div>' + docsHtml + '</div>' +
      (readOnly ? "" : '<div class="add-note"><input type="text" id="doc-input-' + l.id + '" placeholder="Document name, e.g. SOW pertains to client" style="flex:1;border:1px solid var(--edge);background:var(--paper);color:var(--ink);border-radius:8px;padding:6px 9px;font-size:.8rem;font-family:inherit;"><button class="btn btn-sm" type="button" data-action="add-document" data-id="' + l.id + '">Add</button></div>');
  }

  function renderContractorPanel(l, c) {
    var d = readOnly ? " disabled" : "";
    var k = c.contractor;
    var docsHtml = (c.documents || []).length ? c.documents.map(function (doc) {
      return '<div class="doc-item"><span>' + escapeHtml(doc.name) + '</span>' + (readOnly ? "" : '<button type="button" data-action="remove-candidate-document" data-id="' + l.id + '" data-cid="' + c.id + '" data-did="' + doc.id + '" aria-label="Remove document">✕</button>') + '</div>';
    }).join("") : '<p style="color:var(--ink-soft);margin:4px 0">No documents logged yet.</p>';
    function f(field) { return 'data-action="edit-candidate-field" data-field="' + field + '" data-id="' + l.id + '" data-cid="' + c.id + '"' + d; }
    function opts(list, current) {
      return list.map(function (v) { return '<option value="' + v + '"' + (current === v ? " selected" : "") + '>' + (v || "—") + '</option>'; }).join("");
    }
    return '' +
      '<div class="contractor-panel">' +
        '<h5>Contractor onboarding</h5>' +
        '<div class="field-row">' +
          '<div><label>First name</label><input type="text" value="' + escapeHtml(k.firstName) + '" ' + f("contractor.firstName") + '></div>' +
          '<div><label>Middle name</label><input type="text" value="' + escapeHtml(k.middleName) + '" ' + f("contractor.middleName") + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Last name</label><input type="text" value="' + escapeHtml(k.lastName) + '" ' + f("contractor.lastName") + '></div>' +
          '<div><label>Gender</label><select ' + f("contractor.gender") + '>' + opts(["", "Male", "Female", "Other", "Prefer not to say"], k.gender) + '</select></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Pay method</label><select ' + f("contractor.payMethod") + '>' + opts(["", "Revolut", "Wise", "Bank transfer", "PayPal", "Payoneer"], k.payMethod) + '</select></div>' +
          '<div><label>Job title</label><input type="text" value="' + escapeHtml(k.jobTitle) + '" ' + f("contractor.jobTitle") + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div class="full" style="grid-column:1/-1"><label>Payment reference template</label><input type="text" placeholder="Leave empty for default" value="' + escapeHtml(k.paymentRefTemplate) + '" ' + f("contractor.paymentRefTemplate") + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div class="full" style="grid-column:1/-1"><label>Main task</label><input type="text" value="' + escapeHtml(k.mainTask) + '" ' + f("contractor.mainTask") + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Company name</label><input type="text" value="' + escapeHtml(k.companyName) + '" ' + f("contractor.companyName") + '></div>' +
          '<div><label>Company Tax ID</label><input type="text" value="' + escapeHtml(k.companyTaxId) + '" ' + f("contractor.companyTaxId") + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Company address</label><input type="text" value="' + escapeHtml(k.companyAddress) + '" ' + f("contractor.companyAddress") + '></div>' +
          '<div><label>Company type</label><select ' + f("contractor.companyType") + '>' + opts(["", "Self employed", "LLC", "Corporation", "Freelancer"], k.companyType) + '</select></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Birthdate</label><input type="date" value="' + escapeHtml(k.birthdate) + '" ' + f("contractor.birthdate") + '></div>' +
          '<div><label>Start date</label><input type="date" value="' + escapeHtml(k.startDate) + '" ' + f("contractor.startDate") + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Contract end date</label><input type="date" value="' + escapeHtml(k.endDate || "") + '" ' + f("contractor.endDate") + '></div>' +
          '<div></div>' +
        '</div>' +
        '<h5>Contractor documents</h5>' +
        '<div>' + docsHtml + '</div>' +
        (readOnly ? "" : '<div class="add-note"><input type="text" id="cdoc-input-' + l.id + '-' + c.id + '" placeholder="Document name, e.g. SOW pertains to contractor" style="flex:1;border:1px solid var(--edge);background:var(--surface);color:var(--ink);border-radius:8px;padding:6px 9px;font-size:.8rem;font-family:inherit;"><button class="btn btn-sm" type="button" data-action="add-candidate-document" data-id="' + l.id + '" data-cid="' + c.id + '">Add</button></div>') +
      '</div>';
  }

  function renderCandidateCard(l, c) {
    var d = readOnly ? " disabled" : "";
    var isPlaced = c.stage === "Placed";
    var notesHtml = (c.notes || []).slice().reverse().map(function (n) {
      return '<div class="note"><div class="d">' + fmtDate(n.date) + '</div>' + escapeHtml(n.text) + '</div>';
    }).join("") || '<div class="note" style="color:var(--ink-soft)">No messages logged yet.</div>';
    return '' +
      '<div class="candidate-card">' +
        '<div class="contact-head">' +
          '<div class="avatar">' + escapeHtml(initialsOf(c.name)) + '</div>' +
          '<div class="ct-name-wrap"><input class="ct-name-input" type="text" value="' + escapeHtml(c.name) + '" placeholder="Candidate name" data-action="edit-candidate-field" data-field="name" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
          '<select class="mini" data-action="set-candidate-stage" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '>' +
            CANDIDATE_STAGES.map(function (s) { return '<option value="' + s + '"' + (c.stage === s ? " selected" : "") + '>' + s + '</option>'; }).join("") +
          '</select>' +
          (readOnly ? "" : '<button class="btn btn-ghost btn-sm" type="button" data-action="remove-candidate" data-id="' + l.id + '" data-cid="' + c.id + '" aria-label="Remove candidate">✕</button>') +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Role / title</label><input type="text" value="' + escapeHtml(c.jobTitle) + '" data-action="edit-candidate-field" data-field="jobTitle" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
          '<div><label>LinkedIn</label><input type="text" placeholder="https://linkedin.com/in/…" value="' + escapeHtml(c.linkedin) + '" data-action="edit-candidate-field" data-field="linkedin" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Email</label><input type="email" value="' + escapeHtml(c.email) + '" data-action="edit-candidate-field" data-field="email" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
          '<div><label>Phone</label><input type="text" value="' + escapeHtml(c.phone) + '" data-action="edit-candidate-field" data-field="phone" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
        '</div>' +
        '<div class="field-row">' +
          '<div><label>Country</label><input type="text" value="' + escapeHtml(c.country) + '" data-action="edit-candidate-field" data-field="country" data-id="' + l.id + '" data-cid="' + c.id + '"' + d + '></div>' +
          '<div style="display:flex;align-items:flex-end">' + (c.linkedin ? '<a class="btn btn-sm" href="' + escapeHtml(c.linkedin) + '" target="_blank" rel="noopener">Open LinkedIn ↗</a>' : '') + '</div>' +
        '</div>' +
        '<h5>Messages &amp; notes</h5>' +
        '<div class="notes-list" style="max-height:120px">' + notesHtml + '</div>' +
        (readOnly ? "" : '<div class="add-note"><textarea id="cnote-input-' + l.id + '-' + c.id + '" placeholder="Log a message, call, or reminder…"></textarea><button class="btn btn-sm btn-primary" type="button" data-action="add-candidate-note" data-id="' + l.id + '" data-cid="' + c.id + '">Add</button></div>') +
        (isPlaced ? renderContractorPanel(l, c) : "") +
      '</div>';
  }

  function renderCandidatesPanel(l) {
    var counts = candidateFunnelCounts(l);
    var strip = '<div class="funnel-strip">' + CANDIDATE_STAGES.map(function (s) {
      var n = counts[s];
      var cls = s === "Placed" && n > 0 ? " funnel-good" : (s === "Not Placed" && n > 0 ? " funnel-bad" : "");
      return '<div class="funnel-cell' + cls + '"><div class="funnel-lbl">' + s + '</div><div class="funnel-num mono">' + n + '</div></div>';
    }).join("") + '</div>';
    var cards = (l.candidates || []).length ? l.candidates.map(function (c) { return renderCandidateCard(l, c); }).join("") : '<p style="color:var(--ink-soft)">No candidates in the pipeline for this role yet.</p>';
    return '' +
      '<div class="candidate-pipeline">' +
        '<h4>Candidate pipeline</h4>' +
        strip +
        cards +
        (readOnly ? "" : '<button class="btn btn-sm" type="button" data-action="add-candidate" data-id="' + l.id + '">+ Add candidate</button>') +
      '</div>';
  }

  function renderDetail(l) {
    var primary = l.contacts && l.contacts.length ? l.contacts[0] : null;
    var mailto = primary && primary.email ? '<a href="mailto:' + escapeHtml(primary.email) + '">Email ' + escapeHtml(primary.name || l.company) + ' ↗</a>' : "";
    var notesHtml = l.notes.slice().reverse().map(function (n) {
      return '<div class="note"><div class="d">' + fmtDate(n.date) + (whoName(n.author) ? ' · by ' + escapeHtml(whoName(n.author)) : '') + '</div>' + escapeHtml(n.text) + '</div>';
    }).join("") || '<div class="note" style="color:var(--ink-soft)">No notes yet.</div>';
    var isWon = l.status === "Won";
    var d = readOnly ? " disabled" : "";

    var grid = '' +
      '<div class="detail">' +
        '<div>' +
          '<h4>Company profile</h4><p>' + escapeHtml(l.companyProfile || "—") + '</p>' +
          '<h4>Required skills</h4><p>' + escapeHtml(l.requiredSkills || "—") + '</p>' + '<h4>Tags</h4>' + find.leadChips(l, true) +
          '<h4>End client</h4><p>' + escapeHtml(l.endClient || "—") + '</p>' +
          '<h4>Nearshore fit assessment</h4><p>' + escapeHtml(l.nearshoreFit || "—") + '</p>' +
          '<h4>Links</h4>' +
          '<div class="links">' +
            (l.jobUrl ? '<a href="' + escapeHtml(l.jobUrl) + '" target="_blank" rel="noopener">Job posting ↗</a>' : "") +
            (l.website ? '<a href="' + escapeHtml(l.website) + '" target="_blank" rel="noopener">Company site ↗</a>' : "") +
            linkedinLink(l, "Company LinkedIn") +
            mailto +
          '</div>' +
          '<p class="help">To reach out, ask Claude in chat — e.g. "Draft outreach to ' + escapeHtml(l.company) + '." Claude will use these notes to write the email and create a Gmail draft for you to review before anything is sent.</p>' +
          '<h4>Job descriptions</h4>' + renderJdPanel(l) +
          (isWon ? renderDocumentsPanel(l) : "") +
        '</div>' +
        '<div>' +
          renderCrmSaveBar(l) +
          renderWarmPanel(l) +
          renderPitchPanel(l) +
          '<h4>Priority &amp; status</h4>' +
          '<div class="field-row">' +
            '<div><label>Priority tier</label><select data-action="set-priority" data-id="' + l.id + '"' + d + '>' +
              PRIORITIES.map(function (p) { return '<option value="' + p + '"' + (l.priority === p ? " selected" : "") + '>' + p + '</option>'; }).join("") +
            '</select></div>' +
            '<div><label>Outreach status</label><select data-action="set-status" data-id="' + l.id + '"' + d + '>' +
              STATUSES.map(function (s) { return '<option value="' + escapeHtml(s) + '"' + (l.status === s ? " selected" : "") + '>' + escapeHtml(s) + '</option>'; }).join("") +
            '</select></div>' +
          '</div>' +
          renderContactsPanel(l) +
          (isWon ? renderClientInfoPanel(l) : "") +
          '<h4>Company notes</h4>' +
          '<div class="notes-list">' + notesHtml + '</div>' +
          (readOnly ? "" : '<div class="add-note"><textarea id="note-input-' + l.id + '" placeholder="Log a call, reply, or reminder…"></textarea><button class="btn btn-sm btn-primary" type="button" data-action="add-note" data-id="' + l.id + '">Add</button></div>') +
        '</div>' +
      '</div>';

    return grid + (isWon ? renderCandidatesPanel(l) : "");
  }

  function renderRow(l) {
    var expanded = expandedId === l.id;
    var d = daysSince(l.datePosted);
    var rows = '' +
      '<tr class="lead-row" data-expanded="' + expanded + '" data-action="toggle-row" data-id="' + l.id + '">' +
        '<td>' + (l.isNew ? '<span class="newtag">NEW</span>' : '<svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 6l6 6-6 6"/></svg>') + '</td>' +
        '<td><div class="company-cell"><div><div class="nm">' + escapeHtml(l.company) + (l.status === "Won" ? '<span class="client-badge">Client</span>' : '') +  (leadDueCount(l) > 0 ? '<span class="due-badge due-today" style="margin-left:6px">Follow-up due</span>' : '') + '</div><span class="role-tag">' + escapeHtml(l.jobTitle) + '</span>' + find.leadChips(l, false, 4) + painChip(l) +
          (agentFoundContacts(l).length ? '<span class="ct-hint">' + agentFoundContacts(l).length + (agentFoundContacts(l).length === 1 ? ' person' : ' people') + ' found · check title' + (agentFoundContacts(l).length === 1 ? '' : 's') + '</span>' : '') +
          '</div></div></td>' +
        '<td>' + escapeHtml(l.roleType) + '</td>' +
        '<td><span class="pill ' + priorityClass(l.priority) + '">' + l.priority + '</span></td>' +
        '<td class="mono">' + escapeHtml(l.estSize) + '</td>' +
        '<td><span class="pill status-pill ' + statusClass(l.status) + '">' + escapeHtml(l.status) + '</span></td>' +
        '<td class="mono">' + (d === null ? "—" : d + "d") + '</td>' +
      '</tr>';
    if (expanded) {
      rows += '<tr class="detail-row"><td colspan="7">' + renderDetail(l) + '</td></tr>';
    }
    return rows;
  }

  function renderCrmHiddenNote() {
    var saved = crmLeads();
    if (!saved.length) return "";
    var q = (filters.q || "").trim().toLowerCase();
    var hits = q ? saved.filter(function (l) { return (l.company + " " + l.jobTitle + " " + l.requiredSkills + " " + find.leadTags(l).join(" ")).toLowerCase().indexOf(q) !== -1; }) : [];
    var hitHtml = hits.length ? ' In your CRM: ' + hits.slice(0, 6).map(function (l) {
      return '<button type="button" class="btn-link" data-action="crm-open" data-id="' + l.id + '">' + escapeHtml(l.company) + ' →</button>';
    }).join(" ") : "";
    return '<p class="crm-hidden-note">' + saved.length + (saved.length === 1 ? ' company is' : ' companies are') +
      ' in your CRM and not listed here. <button type="button" class="btn-link" data-action="set-view" data-view="crm">Open Companies</button>' + hitHtml + '</p>';
  }

  function renderTable() {
    var all = filteredLeads();
    if (all.length === 0) {
      return '<div class="table-wrap"><div class="empty">No leads match these filters.</div></div>' + renderCrmHiddenNote() + renderClosedLeads();
    }
    var leads = all.slice(0, pageSize);
    var rows = leads.map(renderRow).join("");
    var remaining = all.length - leads.length;
    return '' +
      '<div class="table-wrap"><table>' +
        '<thead><tr>' +
          '<th></th><th>Company</th><th>Role type</th><th>Priority</th><th>Est. size</th><th>Status</th><th>Days live</th>' +
        '</tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>' +
      (remaining > 0 ? '<div class="show-more-wrap"><button class="btn" type="button" data-action="show-more">Show more (' + remaining + ' more)</button></div>' : '') + renderCrmHiddenNote() + renderClosedLeads();
  }

  function renderClosedLeads() {
    var all = closedLeads();
    if (!all.length) return "";
    var shown = all.slice(0, closedShown);
    var rest = all.length - shown.length;
    return '<div class="closed-leads">' +
      '<div class="sec-head"><h3>Not a fit or lost <span class="ag-count mono">' + all.length + '</span></h3>' +
        '<span class="sec-note">Kept for reference. Change a status back to bring a lead into the list above.</span></div>' +
      '<div class="table-wrap table-closed"><table><tbody>' + shown.map(renderRow).join("") + '</tbody></table></div>' +
      (rest > 0 ? '<div class="show-more-wrap"><button class="btn btn-sm" type="button" data-action="closed-more">See ' + rest + ' more</button></div>' :
        (all.length > 3 ? '<div class="show-more-wrap"><button class="btn-link" type="button" data-action="closed-less">Show fewer</button></div>' : '')) +
    '</div>';
  }

  function renderAddForm() {
    var roleOpts = state.roleTypes.map(function (r) { return '<option value="' + escapeHtml(r) + '">' + escapeHtml(r) + '</option>'; }).join("");
    var prioOpts = PRIORITIES.map(function (p) { return '<option value="' + p + '"' + (p === "Medium" ? " selected" : "") + '>' + p + '</option>'; }).join("");
    return '' +
      '<div class="panel" id="add-panel" hidden>' +
        '<h3>Add a lead</h3>' +
        '<div class="grid2">' +
          '<div class="field"><label>Company name *</label><input type="text" id="af-company"></div>' +
          '<div class="field"><label>Website</label><input type="text" id="af-website" placeholder="https://…"></div>' +
          '<div class="field"><label>Role type *</label><select id="af-roletype">' + roleOpts + '</select></div>' +
          '<div class="field"><label>Job title / signal *</label><input type="text" id="af-jobtitle"></div>' +
          '<div class="field"><label>Job posting URL</label><input type="text" id="af-joburl" placeholder="https://…"></div>' +
          '<div class="field"><label>Date posted</label><input type="date" id="af-dateposted"></div>' +
          '<div class="field"><label>Employment type</label><input type="text" id="af-emptype" placeholder="Full-time, Remote"></div>' +
          '<div class="field"><label>Est. company size</label><input type="text" id="af-size" placeholder="~50-100"></div>' +
          '<div class="field"><label>Priority tier</label><select id="af-priority">' + prioOpts + '</select></div>' +
          '<div class="field"><label>End client (if any)</label><input type="text" id="af-endclient"></div>' +
          '<div class="field full"><label>Company profile</label><textarea id="af-profile"></textarea></div>' +
          '<div class="field full"><label>Required skills</label><textarea id="af-skills"></textarea></div>' +
          '<div class="field full"><label>Nearshore fit assessment</label><textarea id="af-fit"></textarea></div>' +
        '</div>' +
        '<div class="panel-actions">' +
          '<button class="btn" type="button" data-action="cancel-add">Cancel</button>' +
          '<button class="btn btn-primary" type="button" data-action="submit-add">Add lead</button>' +
        '</div>' +
      '</div>';
  }

  function overdueCount() {
    return allFollowUps().filter(function (f) { return f.days < 0; }).length;
  }

  function crmContactsFor(l) {
    return (l.contacts || []).map(function (c) { return { lead: l, contact: c, stage: c.stage || "Not contacted" }; });
  }

  function crmContacts() {
    var q = crmQuery.trim().toLowerCase();
    var out = [];
    state.leads.forEach(function (l) {
      if (DEAD_STATUSES.indexOf(l.status) !== -1) return;
      (l.contacts || []).forEach(function (c) {
        if (q && ((c.name || "") + " " + (c.title || "") + " " + l.company).toLowerCase().indexOf(q) === -1) return;
        out.push({ lead: l, contact: c, stage: c.stage || "Not contacted" });
      });
    });
    return out;
  }

  /* ---------------- Next moves: one ranked list, each with a reason and an owner ---------------- */

  function lastDir(c, dir) {
    var best = "";
    (c.activities || []).forEach(function (a) {
      if (a.type === "Note" || !a.date) return;
      if ((dir === "Inbound") === (a.direction === "Inbound") && a.date > best) best = a.date;
    });
    return best;
  }

  function leadDrafts(l, kind) {
    return (l.agentDrafts || []).filter(function (d) { return !kind || d.kind === kind; });
  }
  // A "thanks for connecting" draft is no use for someone who never accepted, and an InMail is the
  // wrong thing to send someone who did.
  function messageDraft(l, c, touchN) {
    var pending = (c.stage || "") === "Request pending";
    var all = leadDrafts(l, "message").filter(function (d) { return d.contactId === c.id && d.touch === touchN; });
    var fits = all.filter(function (d) {
      var route = (d.meta && d.meta.route) || "";
      if (pending) return route !== "connected" && !/^\s*(thanks|thank you)( so much)? for connecting/i.test(d.body || "");
      return route !== "pending";
    });
    return fits[0] || null;
  }

  function agoText(iso) {
    var d = isIsoDate(iso) ? diffDays(todayStr(), iso) : null;
    if (d === null) return "";
    return d <= 0 ? "today" : d === 1 ? "yesterday" : d + " days ago";
  }

  // Builds the ranked list. items = crmContacts() (already search-filtered, dead companies removed).
  function nextMoves(items) {
    var today = todayStr();
    var moves = [];
    var seenContact = {};
    var leadsInView = {};
    items.forEach(function (i) { leadsInView[i.lead.id] = i.lead; });
    function prioBoost(l) { return (l.priority === "High" ? 12 : l.priority === "Medium" ? 5 : 0) + (l.inCrm ? 6 : 0); }
    function add(m) {
      if (m.contact) {
        var prev = seenContact[m.contact.id];
        if (prev && prev.score >= m.score) return;
        if (prev) moves.splice(moves.indexOf(prev), 1);
        seenContact[m.contact.id] = m;
      }
      moves.push(m);
    }

    items.forEach(function (i) {
      var l = i.lead, c = i.contact, stage = i.stage;
      if (c.owner) return; // someone else's relationship: no follow-ups suggested
      var who = c.name || "(unnamed contact)";
      var nt = nextTouch(c);
      // 1. A reply waiting for an answer
      if (stage === "Replied") {
        var lin = lastDir(c, "Inbound"), lout = lastDir(c, "Outbound");
        if (!lout || (lin && lin >= lout)) {
          add({ key: "reply-" + c.id, kind: "reply", lead: l, contact: c, owner: "you", score: 100 + prioBoost(l),
            action: "Answer " + who + "'s reply",
            why: "They replied" + (lin ? " " + agoText(lin) : "") + ". Replies go cold fast, so answer while the conversation is warm." +
              (confirmedDecider(l) ? "" : " Use it to qualify: \"" + QUALIFY_QUESTIONS[0] + "\""),
            badge: '<span class="due-badge due-overdue">Replied</span>', logLabel: "Log reply" });
          return;
        }
      }
      // 2. Follow-ups that are due
      if (isIsoDate(c.nextFollowUp) && stage !== "Not interested") {
        var days = diffDays(c.nextFollowUp, today);
        if (days <= 0) {
          var whyDue = days < 0 ? "Follow-up is " + (-days) + (days === -1 ? " day" : " days") + " overdue" : "Follow-up is due today";
          var ctx = stage + (c.lastContacted ? ", last touch " + agoText(c.lastContacted) : "");
          if (nt && nt.n === 2 && stage === "Connection sent") {
            var sentAgo = c.lastContacted ? agoText(c.lastContacted) : "";
            add({ key: "due-" + c.id, kind: "accept", lead: l, contact: c, owner: "you",
              score: (days < 0 ? 90 + Math.min(-days, 10) : 70) + prioBoost(l),
              action: "Did " + who + " accept your connection request?",
              why: "You sent it" + (sentAgo ? " " + sentAgo : "") + ". If they accepted, touch 2 is a short LinkedIn message. If not, it's an InMail (or an email if Radar has their address).",
              badge: '<span class="due-badge ' + dueClass(days) + '">' + dueLabel(days) + '</span>', decide: true });
            return;
          }
          add({ key: "due-" + c.id, kind: "due", lead: l, contact: c, owner: nt ? "both" : "you",
            score: (days < 0 ? 90 + Math.min(-days, 10) : 70) + prioBoost(l),
            action: nt ? "Send touch " + nt.n + " (" + (nt.via === "InMail" ? (nt.name === "InMail" ? "InMail" : nt.name.toLowerCase() + " by InMail") : nt.name.toLowerCase()) + ") to " + who : "Follow up with " + who,
            why: whyDue + " (" + ctx + ").",
            badge: '<span class="due-badge ' + dueClass(days) + '">' + dueLabel(days) + '</span>',
            touch: nt, draft: nt ? messageDraft(l, c, nt.n) : null, logLabel: "Log" });
        }
      }
    });

    // 3. New roles posted at CRM companies: one move per company, however many roles came in,
    // with the one message that covers them all.
    crmLeads().forEach(function (l) {
      if (!leadsInView[l.id] && (l.contacts || []).length) return;
      var fresh = unseenAlerts(l);
      if (!fresh.length) return;
      var target = firstContact(l);
      var touched = (l.contacts || []).filter(function (c) { return (c.stage || "Not contacted") !== "Not contacted" && c.stage !== "Not interested"; });
      if (touched.length) target = touched.sort(function (x, y) { return (y.lastContacted || "").localeCompare(x.lastContacted || ""); })[0];
      // When the person to tell is someone else's contact, the move is to pass the roles on to them.
      if (target && target.owner) {
        var ftitles = fresh.map(function (a) { return a.jobTitle || a.roleType || "new"; });
        moves.push({ key: "alerts-" + l.id, kind: "alert", lead: l, contact: null, owner: "you", score: 70 + prioBoost(l), alert: fresh[0], draft: null,
          action: "Let " + target.owner + " know about " + (fresh.length === 1 ? "the new " + ftitles[0] + " role" : fresh.length + " new roles") + " at " + l.company,
          why: (target.name || "Your contact") + " is " + target.owner + "'s contact, so " + target.owner + " is best placed to raise " + (fresh.length === 1 ? "it" : "them") + ".",
          badge: '<span class="due-badge due-overdue">' + (fresh.length === 1 ? 'New role' : fresh.length + ' new roles') + '</span>', logLabel: "Log" });
        return;
      }
      var ids = fresh.map(function (a) { return a.id; });
      var covers = function (d) {
        var m = d.meta || {};
        return (m.alertIds || []).some(function (x) { return ids.indexOf(x) !== -1; }) || ids.indexOf(m.alertId) !== -1;
      };
      var drafts = leadDrafts(l, "reengage").filter(function (d) { return covers(d) && (!target || !d.contactId || d.contactId === target.id); });
      drafts.sort(function (x, y) { return ((y.meta && y.meta.alertIds) || []).length - ((x.meta && x.meta.alertIds) || []).length || String(y.createdAt).localeCompare(String(x.createdAt)); });
      var titles = fresh.map(function (a) { return a.jobTitle || a.roleType || "new"; });
      var what = fresh.length === 1 ? "the new " + titles[0] + " role"
        : fresh.length + " new roles (" + titles.slice(0, 3).join(", ") + (fresh.length > 3 ? " and " + (fresh.length - 3) + " more" : "") + ")";
      var newest = fresh.map(function (a) { return a.datePosted; }).filter(Boolean).sort().pop();
      moves.push({ key: "alerts-" + l.id, kind: "alert", lead: l, contact: target || null, owner: target ? "both" : "agent",
        score: 80 + prioBoost(l), alert: fresh[0], draft: drafts[0] || null,
        action: target ? "Re-engage " + (target.name || "your contact") + " about " + what : "Find who to contact about " + what,
        why: l.company + (fresh.length === 1 ? " posted a new role" : " posted " + fresh.length + " new roles") + (newest ? ", the latest " + agoText(newest) : "") + ". Fresh openings are the easiest reason to get back in touch.",
        badge: '<span class="due-badge due-overdue">' + (fresh.length === 1 ? 'New role' : fresh.length + ' new roles') + '</span>', logLabel: "Log" });
    });

    // 3b. Clients: check-ins that are due, and placements whose contract is ending.
    crmLeads().forEach(function (l) {
      if (l.status !== "Won" || (!leadsInView[l.id] && (l.contacts || []).length)) return;
      var main = firstContact(l);
      var mainName = main ? (main.name || "your contact") : "";
      var ci = l.clientInfo || {};
      if (isIsoDate(ci.nextCheckIn) && ci.nextCheckIn <= today) {
        var od = diffDays(ci.nextCheckIn, today);
        var placedN = placedCandidates(l).length;
        moves.push({ key: "checkin-" + l.id, kind: "checkin", lead: l, contact: main && !main.owner ? main : null, owner: "you",
          score: 75 + Math.min(-od, 10) + prioBoost(l),
          action: main && main.owner ? "Client check-in at " + l.company + " (" + mainName + " is " + main.owner + "'s contact)" : "Check in with " + (mainName || l.company) + " at " + l.company,
          why: "The check-in date you set" + (placedN ? ". " + placedN + (placedN === 1 ? " person placed" : " people placed") + " there" : "") + ". Ask how it's going and whether more roles are coming.",
          badge: '<span class="due-badge ' + dueClass(od) + '">' + dueLabel(od) + '</span>', logLabel: "Log" });
      }
      placedCandidates(l).forEach(function (c) {
        var end = (c.contractor || {}).endDate;
        if (!isIsoDate(end)) return;
        var left = diffDays(end, today);
        if (left > 30 || left < -14) return;
        moves.push({ key: "contract-" + c.id, kind: "contract", lead: l, contact: main && !main.owner ? main : null, owner: "you",
          score: 78 + (left <= 7 ? 8 : 0) + prioBoost(l),
          action: (c.name || "A placement") + "'s contract at " + l.company + (left >= 0 ? " ends " + fmtDate(end) : " ended " + fmtDate(end)),
          why: "Talk to " + (mainName || "the client") + (main && main.owner ? " (through " + main.owner + ")" : "") + " about extending it, or line up the next person.",
          badge: '<span class="due-badge ' + (left <= 7 ? 'due-overdue' : 'due-soon') + '">' + (left >= 0 ? left + 'd left' : 'Ended') + '</span>', logLabel: "Log" });
      });
    });

    // 3c. In conversation but nobody confirmed as the one who decides: qualify before investing in
    // profiles. Uses add(), so a pending reply to the same person (which carries the same hint) wins.
    crmLeads().forEach(function (l) {
      if (!leadsInView[l.id] || DEAD_STATUSES.indexOf(l.status) !== -1 || l.status === "Won") return;
      if (confirmedDecider(l) || !inConversation(l)) return;
      var talking = (l.contacts || []).filter(function (c) {
        return !c.owner && (c.stage === "Replied" || c.stage === "Meeting booked" || (c.activities || []).some(function (a) { return a.direction === "Inbound" && a.type !== "Note"; }));
      }).sort(function (x, y) { return (lastDir(y, "Inbound") || "").localeCompare(lastDir(x, "Inbound") || ""); });
      var c = talking[0];
      if (!c) return;
      var who = c.name || "your contact";
      add({ key: "qualify-" + l.id, kind: "qualify", lead: l, contact: c, owner: "you", score: 66 + prioBoost(l), qualify: true,
        action: "Confirm who decides at " + l.company,
        why: "You're talking to " + who + (c.title ? " (" + c.title + ")" : "") + ", but nobody is confirmed as the decision-maker yet. Ask: " +
          QUALIFY_QUESTIONS.map(function (q) { return "\"" + q + "\""; }).join(" "),
        badge: '<span class="due-badge due-soon">Qualify</span>', logLabel: "Log" });
    });

    // 3d. Candidate offers drafted from Talent matches (one per contact and candidate).
    crmLeads().forEach(function (l) {
      if (!leadsInView[l.id] && (l.contacts || []).length) return;
      if (DEAD_STATUSES.indexOf(l.status) !== -1) return;
      leadDrafts(l, "talent").forEach(function (d) {
        var c = findContact(l, d.contactId);
        if (!c || c.owner || c.stage === "Not interested") return;
        var x = d.meta || {};
        moves.push({ key: "talent-" + (x.matchId || d.id), kind: "talent", lead: l, contact: c, owner: "both", score: 76 + prioBoost(l), draft: d,
          action: "Put forward " + (x.headline ? "a " + x.headline : "a candidate") + " to " + (c.name || "your contact"),
          why: (x.why || "A candidate in Talent matches a role here.") + (x.okToShare === false ? " Check they agreed to be put forward before sending." : ""),
          badge: '<span class="due-badge due-soon">Candidate</span>', logLabel: "Log" });
      });
    });

    // 4. Companies gone quiet: reach a second person
    secondContactPrompts().forEach(function (x) {
      if (!leadsInView[x.lead.id]) return;
      var quietFor = x.days === null ? "has not replied" : "has not replied for " + x.days + " days";
      var nx = x.next;
      var t1 = nx ? nextTouch(nx) : null;
      add({ key: "second-" + x.lead.id, kind: "second", lead: x.lead, contact: nx, owner: nx ? "both" : "agent",
        score: 60 + prioBoost(x.lead),
        action: nx ? "Go wider: connect with " + (nx.name || "the next person") : "Find a second person at " + x.lead.company,
        why: (x.quiet.name || "Your contact") + " " + quietFor + ". Trying someone else at the company often unblocks it.",
        badge: '<span class="due-badge due-today">Go wider</span>',
        touch: t1, draft: nx && t1 ? messageDraft(x.lead, nx, t1.n) : null, logLabel: "Log touch 1" });
    });

    // 5. Companies not approached yet (one first contact each, paced)
    var room = Math.max(0, DAILY_NEW_OUTREACH - newOutreachToday());
    var starts = items.filter(function (i) {
      if (i.contact.owner) return false;
      if (i.stage !== "Not contacted" || isIsoDate(i.contact.nextFollowUp)) return false;
      var started = (i.lead.contacts || []).some(function (c) { return (c.stage || "Not contacted") !== "Not contacted"; });
      if (started) return false;
      var fc = firstContact(i.lead);
      return !fc || fc.id === i.contact.id;
    });
    starts.forEach(function (i) {
      var l = i.lead, c = i.contact;
      var d1 = messageDraft(l, c, 1);
      if (isInmailDraft(d1)) {
        add({ key: "start-" + c.id, kind: "start", lead: l, contact: c, owner: "both",
          score: 35 + prioBoost(l) + 4,
          action: "Send an InMail to " + (c.name || "(unnamed contact)"),
          why: "LinkedIn won't take a connection request for them, so the first touch is an InMail. Nobody at " + l.company + " has been approached yet.",
          badge: '<span class="due-badge due-soon">Not started</span>',
          touch: null, draft: d1, logLabel: "Log InMail", paced: true });
        return;
      }
      var rd = daysSince(l.datePosted);
      var bits = [l.priority + " priority"];
      if (rd !== null) bits.push("role posted " + (rd <= 0 ? "today" : rd + "d ago"));
      if (l.inCrm) bits.push("saved in your CRM");
      add({ key: "start-" + c.id, kind: "start", lead: l, contact: c, owner: "both",
        score: 35 + prioBoost(l) + (rd !== null && rd <= 7 ? 4 : 0),
        action: "Send a connection request to " + (c.name || "(unnamed contact)"),
        why: bits.join(", ") + ". Nobody there has been approached yet." + (c.agentFound ? " Found by the agent, so check the title on LinkedIn first." : ""),
        badge: '<span class="due-badge due-soon">Not started</span>',
        touch: SEQUENCE[0], draft: messageDraft(l, c, 1), logLabel: "Log touch 1", paced: true });
    });

    // 6. CRM companies with nobody to contact
    crmLeads().forEach(function (l) {
      if ((l.contacts || []).length || DEAD_STATUSES.indexOf(l.status) !== -1) return;
      if (crmQuery && l.company.toLowerCase().indexOf(crmQuery.trim().toLowerCase()) === -1) return;
      var sugg = leadDrafts(l, "contact");
      moves.push({ key: "find-" + l.id, kind: "find", lead: l, contact: null, owner: sugg.length ? "both" : "agent",
        score: 50 + prioBoost(l), suggestions: sugg,
        action: sugg.length ? "Pick who to contact at " + l.company : "Find the right person at " + l.company,
        why: "In your CRM since " + fmtDate(l.crmSavedAt) + " with no contacts yet." + (sugg.length ? " The agent found " + sugg.length + (sugg.length === 1 ? " person" : " people") + " worth a look." : ""),
        badge: '<span class="due-badge due-today">No contacts</span>' });
    });

    moves.sort(function (a, b) { return b.score - a.score || a.lead.company.localeCompare(b.lead.company); });
    // keep connection requests within today's pace
    var startsShown = 0;
    moves = moves.filter(function (m) {
      if (!m.paced) return true;
      startsShown++;
      return startsShown <= Math.max(room, 1);
    });
    return { moves: moves, room: room };
  }

  var OWNER_LABEL = { agent: "Agent", you: "You", both: "Agent + You" };

  function ownerTag(owner) {
    if (owner === "both") return '<span class="own own-both" title="The agent prepares it, you send it"><span class="own-a">Agent</span> + <span class="own-y">You</span></span>';
    return '<span class="own own-' + owner + '" title="' + (owner === "agent" ? "The agent does this in the morning scan" : "This one is yours") + '">' + OWNER_LABEL[owner] + '</span>';
  }

  function agentStatus(m) {
    if (m.owner === "you") return "";
    if (m.kind === "find") return m.suggestions && m.suggestions.length ? "" : '<div class="mv-agent">Agent: will look for the right people here in the next morning scan.</div>';
    if (m.draft) return "";
    return '<div class="mv-agent">Agent: will draft the ' + (m.kind === "start" || m.kind === "second" ? "connection note" : "message") + ' in the next morning scan.</div>';
  }

  function renderDraftPanel(m) {
    var d = m.draft;
    var text = draftEdits[d.id] !== undefined ? draftEdits[d.id] : d.body;
    var inmail = isInmailDraft(d);
    var isNote = d.touch === 1 && !inmail;
    var len = text.length;
    var limit = isNote ? 300 : 0; // LinkedIn Premium allows 300 characters in a connection note
    return '<div class="mv-draft">' +
      '<div class="mv-draft-head"><span class="cc-lbl">Draft ' + (inmail ? "InMail" : isNote ? "connection note" : "message") + ' · prepared ' + fmtDate(d.createdAt) + '</span>' +
        '<span class="mv-count' + (limit && len > limit ? ' over' : '') + '">' + len + (limit ? ' / ' + limit : '') + ' characters</span></div>' +
      '<textarea class="mv-text" data-action="draft-edit" data-did="' + escapeHtml(d.id) + '" rows="' + (isNote ? 3 : 6) + '">' + escapeHtml(text) + '</textarea>' +
      (d.meta && d.meta.why ? '<div class="mv-agent">' + escapeHtml(d.meta.why) + '</div>' : '') +
      draftContext(m, d) +
      '<div class="mv-draft-act">' +
        '<button type="button" class="btn btn-sm btn-primary" data-action="draft-copy" data-did="' + escapeHtml(d.id) + '">Copy</button>' +
        (m.contact && /^https?:\/\//.test(m.contact.linkedin || "") ? '<a class="btn btn-sm" href="' + escapeHtml(m.contact.linkedin) + '" target="_blank" rel="noopener">Open LinkedIn ↗</a>' : '') +
        (readOnly ? "" : '<button type="button" class="btn-link" data-action="draft-dismiss" data-id="' + m.lead.id + '" data-did="' + escapeHtml(d.id) + '">Dismiss draft</button>') +
      '</div>' +
      '<p class="mv-hint">Edit it here, copy it, send it yourself, then press Log. Nothing is ever sent for you.</p>' +
    '</div>';
  }

  function renderSuggestions(m) {
    return '<div class="mv-draft">' + m.suggestions.map(function (d) {
      var x = d.meta || {};
      return '<div class="sg-item"><div class="sg-main"><strong>' + escapeHtml(x.name || "(no name)") + '</strong>' + (x.title ? ' · ' + escapeHtml(x.title) : '') +
        (x.why ? '<div class="mv-agent">' + escapeHtml(x.why) + '</div>' : '') +
        (x.linkedin ? '<a href="' + escapeHtml(x.linkedin) + '" target="_blank" rel="noopener">LinkedIn ↗</a>' : '') + '</div>' +
        (readOnly ? "" : '<div class="sg-act"><button type="button" class="btn btn-sm btn-primary" data-action="draft-add-contact" data-id="' + m.lead.id + '" data-did="' + escapeHtml(d.id) + '">Add as contact</button>' +
          '<button type="button" class="btn-link" data-action="draft-dismiss" data-id="' + m.lead.id + '" data-did="' + escapeHtml(d.id) + '">Not right</button></div>') +
      '</div>';
    }).join("") + '</div>';
  }

  function renderMove(m, compact, inCard) {
    var hasPanel = (m.draft && m.contact) || (m.suggestions && m.suggestions.length);
    var open = !!draftOpen[m.key];
    var t = m.touch;
    var logBtn = "";
    if (!readOnly && m.contact && m.decide) {
      logBtn = '<button class="btn btn-sm btn-primary" type="button" data-action="req-accepted" data-id="' + m.lead.id + '" data-cid="' + m.contact.id + '">They accepted</button>' +
        '<button class="btn btn-sm" type="button" data-action="req-pending" data-id="' + m.lead.id + '" data-cid="' + m.contact.id + '">Still pending</button>';
    } else if (!readOnly && m.contact && m.qualify) {
      logBtn = '<button class="btn btn-sm btn-primary" type="button" data-action="dm-set" data-id="' + m.lead.id + '" data-cid="' + m.contact.id + '">' + escapeHtml((m.contact.name || "They").split(" ")[0]) + ' decides</button>' +
        '<button class="btn btn-sm" type="button" data-action="crm-log" data-id="' + m.lead.id + '" data-cid="' + m.contact.id + '">Log</button>';
    } else if (!readOnly && m.contact) {
      logBtn = '<button class="btn btn-sm' + (hasPanel ? '' : ' btn-primary') + '" type="button" data-action="crm-log" data-id="' + m.lead.id + '" data-cid="' + m.contact.id + '">' + (t ? 'Log touch ' + t.n : m.logLabel || 'Log') + '</button>';
    }
    var panelBtn = hasPanel ? '<button class="btn btn-sm btn-primary" type="button" data-action="move-toggle" data-key="' + escapeHtml(m.key) + '" aria-expanded="' + open + '">' + (m.suggestions && m.suggestions.length ? (open ? 'Hide people' : 'See ' + m.suggestions.length + (m.suggestions.length === 1 ? ' person' : ' people')) : (open ? 'Hide draft' : 'Draft ready')) + '</button>' : '';
    return '' +
      '<div class="mv' + (open ? ' is-open' : '') + '" data-kind="' + m.kind + '">' +
        '<div class="mv-tag">' + ownerTag(m.owner) + '</div>' +
        '<div class="mv-main">' +
          '<div class="mv-act">' + escapeHtml(m.action) + '</div>' +
          '<div class="mv-who">' + m.badge + '<span>' + escapeHtml(m.lead.company) + (m.contact && m.contact.title ? ' · ' + escapeHtml(m.contact.title) : '') + '</span></div>' +
          (compact ? '' : '<div class="mv-why"><span class="mv-why-l">Why now</span> ' + escapeHtml(m.why) + '</div>') +
          (compact ? '' : agentStatus(m)) +
        '</div>' +
        '<div class="mv-btns">' + panelBtn + logBtn +
          (inCard ? '' : '<button class="btn btn-sm" type="button" data-action="goto-lead" data-id="' + m.lead.id + '">Open</button>') +
        '</div>' +
        (open && hasPanel ? (m.suggestions && m.suggestions.length ? renderSuggestions(m) : renderDraftPanel(m)) : '') +
      '</div>';
  }

  function draftById(id) {
    for (var i = 0; i < state.leads.length; i++) {
      var ds = state.leads[i].agentDrafts || [];
      for (var j = 0; j < ds.length; j++) if (ds[j].id === id) return { lead: state.leads[i], draft: ds[j] };
    }
    return null;
  }

  function closeDraft(id, how) {
    var hit = draftById(id);
    if (hit) hit.lead.agentDrafts = hit.lead.agentDrafts.filter(function (d) { return d.id !== id; });
    delete draftEdits[id];
    fetch("/api/agent-drafts/" + encodeURIComponent(id) + "/" + how, { method: "POST" }).then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return; }
      if (!res.ok) throw new Error("HTTP " + res.status);
    }).catch(function (err) { toast("Couldn't update the draft: " + (err && err.message ? err.message : "unknown error")); });
  }

  function copyDraft(id) {
    var hit = draftById(id);
    if (!hit) return;
    var text = draftEdits[id] !== undefined ? draftEdits[id] : hit.draft.body;
    var done = function () { toast("Copied. Paste it into LinkedIn or your email, then press Log."); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { toast("Couldn't copy automatically. Select the text and copy it."); });
    } else {
      toast("Couldn't copy automatically. Select the text and copy it.");
    }
  }

  function addSuggestedContact(leadId, id) {
    var l = findLead(leadId);
    var hit = draftById(id);
    if (!l || !hit) return;
    var x = hit.draft.meta || {};
    var cid = "c" + Date.now().toString(36);
    l.contacts.push({ id: cid, name: x.name || "", title: x.title || "", email: "", phone: "", linkedin: x.linkedin || "", roles: [], stage: "Not contacted", nextFollowUp: "", lastContacted: "", sequenceStep: 0, isPrimary: false, agentFound: true, sourceUrl: x.source || "", addedBy: myEmail(), activities: [] });
    closeDraft(id, "used");
    persist();
    toast((x.name || "Contact") + " added to " + l.company + ".");
  }

  function renderActionRow(lead, c, badge, logLabel, primary) {
    var who = c.name || "(unnamed contact)";
    var nt = nextTouch(c);
    var label = nt ? "Log touch " + nt.n : logLabel;
    return '' +
      '<div class="ar">' +
        '<div class="ar-when">' + badge + '</div>' +
        '<div class="ar-main"><div class="nm">' + escapeHtml(who) + (c.isPrimary ? ' <span class="first-badge">★ First</span>' : '') + '</div>' +
          '<div class="rt">' + escapeHtml(lead.company) + (c.title ? ' · ' + escapeHtml(c.title) : '') + '</div></div>' +
        '<div class="ar-next">' + (nt ? '<span class="rt-next">' + escapeHtml(touchShort(c, nt)) + '</span>' : '') +
          '<span class="rt">' + escapeHtml(c.stage || "Not contacted") + (c.lastContacted ? ' · last touch ' + fmtDate(c.lastContacted) : '') + '</span></div>' +
        '<div class="ar-act">' +
          (readOnly ? "" : '<button class="btn btn-sm' + (primary === false ? '' : ' btn-primary') + '" type="button" data-action="crm-log" data-id="' + lead.id + '" data-cid="' + c.id + '">' + label + '</button>') +
          '<button class="btn btn-sm" type="button" data-action="goto-lead" data-id="' + lead.id + '">Open</button>' +
        '</div>' +
      '</div>';
  }


  // A group inside the "Who to contact" list. Empty groups are not drawn at all.
  function renderActionGroup(title, cls, rows, total, aside) {
    if (!rows.length) return "";
    var more = total > rows.length ? '<div class="ag-more">+ ' + (total - rows.length) + ' more</div>' : '';
    return '' +
      '<div class="ag ' + cls + '">' +
        '<div class="ag-head"><h4>' + title + '</h4><span class="ag-count mono">' + total + '</span>' + (aside ? '<span class="ag-aside">' + aside + '</span>' : '') + '</div>' +
        rows.join("") + more +
      '</div>';
  }


  function renderBoardCard(l, c) {
    var who = c.name || "(unnamed contact)";
    var stage = c.stage || "Not contacted";
    var badge = dueBadgeFor(c) || (isIsoDate(c.nextFollowUp) && stage !== "Not interested" ? '<span class="kb-next">Next ' + fmtDate(c.nextFollowUp) + '</span>' : "");
    var step = seqStep(c);
    return '' +
      '<div class="kb-card"' + (readOnly ? "" : ' draggable="true" data-drag="' + l.id + '|' + c.id + '"') + '>' +
        '<div class="kb-top"><button type="button" class="kb-name" data-action="goto-lead" data-id="' + l.id + '" title="Open ' + escapeHtml(l.company) + '">' + escapeHtml(who) + (c.isPrimary ? ' <span class="kb-star" title="First contact">★</span>' : '') + '</button>' + badge + '</div>' +
        '<div class="kb-co">' + escapeHtml(l.company) + (c.title ? ' · ' + escapeHtml(c.title) : '') + '</div>' +
        (c.sticky ? '<div class="kb-sticky" title="' + escapeHtml(c.sticky) + '">' + escapeHtml(shortText(c.sticky, 90)) + '</div>' : '') +
        '<div class="kb-seq" title="Outreach plan: ' + step + ' of ' + planFor(c).length + ' touches' + (c.lastContacted ? ', last touch ' + fmtDate(c.lastContacted) : '') + '">' +
          planFor(c).map(function (t, i) { return '<span class="seq-dot' + (i < step ? ' done' : '') + '"></span>'; }).join("") +
          '<span>' + (c.lastContacted ? 'Last ' + fmtDate(c.lastContacted) : 'No contact yet') + '</span></div>' +
        '<div class="kb-actions">' +
          (readOnly ? "" : '<button class="btn btn-sm" type="button" data-action="crm-log" data-id="' + l.id + '" data-cid="' + c.id + '">Log</button>') +
          (readOnly ? '<button class="btn btn-sm" type="button" data-action="goto-lead" data-id="' + l.id + '">Open</button>' : '<select class="mini kb-move" data-action="set-contact-stage" data-id="' + l.id + '" data-cid="' + c.id + '" aria-label="Move ' + escapeHtml(who) + ' to stage">' +
            BOARD_STAGES.map(function (s) { return '<option value="' + s + '"' + (stage === s ? " selected" : "") + '>' + s + '</option>'; }).join("") + '</select>') +
        '</div>' +
      '</div>';
  }


  var BOARD_COL_LIMIT = 5;

  function renderBoard(items) {
    var cols = BOARD_STAGES.map(function (stage) {
      var cards = items.filter(function (i) { return i.stage === stage; }).sort(function (a, b) {
        var fa = isIsoDate(a.contact.nextFollowUp) ? a.contact.nextFollowUp : "9999-12-31";
        var fb = isIsoDate(b.contact.nextFollowUp) ? b.contact.nextFollowUp : "9999-12-31";
        if (fa !== fb) return fa.localeCompare(fb);
        return (a.contact.name || "").localeCompare(b.contact.name || "");
      });
      var shown = boardMore[stage] ? cards : cards.slice(0, BOARD_COL_LIMIT);
      var hidden = cards.length - shown.length;
      return '' +
        '<div class="board-col' + (cards.length ? '' : ' is-empty') + '" data-stage="' + stage + '">' +
          '<div class="board-head"><span>' + stage + '</span><span class="mono">' + cards.length + '</span></div>' +
          '<div class="board-body">' +
            (cards.length ? shown.map(function (i) { return renderBoardCard(i.lead, i.contact); }).join("") : (readOnly ? "" : '<div class="board-empty">Drop here</div>')) +
            (hidden > 0 ? '<button type="button" class="btn-link board-more" data-action="board-more" data-value="' + escapeHtml(stage) + '">Show ' + hidden + ' more</button>' : '') +
            (boardMore[stage] && cards.length > BOARD_COL_LIMIT ? '<button type="button" class="btn-link board-more" data-action="board-more" data-value="' + escapeHtml(stage) + '">Show fewer</button>' : '') +
          '</div>' +
        '</div>';
    }).join("");
    return '<div class="board">' + cols + '</div>';
  }


  function renderRecentActivity() {
    var all = [];
    state.leads.forEach(function (l) {
      (l.contacts || []).forEach(function (c) {
        (c.activities || []).forEach(function (a, i) { all.push({ lead: l, contact: c, a: a, i: i }); });
      });
    });
    all.sort(function (x, y) {
      var dc = (y.a.date || "").localeCompare(x.a.date || "");
      return dc !== 0 ? dc : y.i - x.i;
    });
    var limit = recentAll ? 25 : 5;
    var rows = all.slice(0, limit).map(function (r) {
      var inbound = r.a.direction === "Inbound";
      return '' +
        '<div class="ra" data-action="goto-lead" data-id="' + r.lead.id + '">' +
          '<span class="ra-date">' + fmtDate(r.a.date) + '</span>' +
          '<span class="ra-main"><strong>' + escapeHtml(r.contact.name || "(unnamed contact)") + '</strong> · ' + escapeHtml(r.lead.company) +
            ' — ' + escapeHtml(r.a.type) + (r.a.type === "Note" ? "" : (inbound ? " ↙ in" : " ↗ out")) +
            (r.a.summary ? ': ' + escapeHtml(r.a.summary.length > 110 ? r.a.summary.slice(0, 107) + "…" : r.a.summary) : '') + '</span>' +
        '</div>';
    }).join("");
    var toggle = all.length > 5 ? '<button type="button" class="btn-link" data-action="recent-more">' + (recentAll ? 'Show fewer' : 'Show more (' + (Math.min(all.length, 25) - 5) + ')') + '</button>' : '';
    return '<div class="crm-section"><div class="sec-head"><h3>Recent communication</h3>' + toggle + '</div>' +
      (rows ? '<div class="recent-list">' + rows + '</div>' : '<div class="ag-empty">Nothing logged yet. Use "Log" on any contact to record a LinkedIn message, email, call or meeting.</div>') + '</div>';
  }

  function renderCrm() {
    var items = crmContacts();
    var today = todayStr();
    var scheduled = items.filter(function (i) { return !i.contact.owner && isIsoDate(i.contact.nextFollowUp) && i.stage !== "Not interested"; }).map(function (i) {
      return { lead: i.lead, contact: i.contact, days: diffDays(i.contact.nextFollowUp, today) };
    }).sort(function (a, b) { return a.days - b.days || a.lead.company.localeCompare(b.lead.company); });
    var overdue = scheduled.filter(function (x) { return x.days < 0; });
    var dueToday = scheduled.filter(function (x) { return x.days === 0; });
    var week = scheduled.filter(function (x) { return x.days >= 1 && x.days <= FOLLOWUP_WINDOW_DAYS; });
    // Start outreach: one person per company (the first contact) until that company has been approached.
    var start = items.filter(function (i) {
      if (i.stage !== "Not contacted" || isIsoDate(i.contact.nextFollowUp)) return false;
      var started = (i.lead.contacts || []).some(function (c) { return (c.stage || "Not contacted") !== "Not contacted"; });
      if (started) return false;
      var fc = firstContact(i.lead);
      return !fc || fc.id === i.contact.id;
    }).sort(function (a, b) {
      return priorityRank(a.lead.priority) - priorityRank(b.lead.priority) || a.lead.company.localeCompare(b.lead.company);
    });
    var seconds = secondContactPrompts();
    var sentToday = newOutreachToday();
    var roomToday = Math.max(0, DAILY_NEW_OUTREACH - sentToday);
    var inConversation = items.filter(function (i) { return i.stage === "Replied" || i.stage === "Meeting booked"; }).length;

    function rowsFor(list, limit, logLabel, primary) {
      return list.slice(0, limit).map(function (x) {
        return renderActionRow(x.lead, x.contact, '<span class="due-badge ' + dueClass(x.days) + '">' + dueLabel(x.days) + '</span>', logLabel, primary);
      });
    }
    var startRows = start.slice(0, Math.min(Math.max(roomToday, 3), 5)).map(function (i) {
      return renderActionRow(i.lead, i.contact, '<span class="due-badge due-soon">Not started</span>', "Start");
    });
    var secondRows = seconds.slice(0, 6).map(function (x) {
      var nx = x.next;
      var quietWho = escapeHtml(x.quiet.name || "(unnamed contact)");
      var quietFor = x.days === null ? "no reply" : "no reply for " + x.days + " days";
      return '' +
        '<div class="ar">' +
          '<div class="ar-when"><span class="due-badge due-today">Go wider</span></div>' +
          '<div class="ar-main"><div class="nm">' + (nx ? 'Reach out to ' + escapeHtml(nx.name || "(unnamed contact)") : 'Add a second contact') + '</div>' +
          '<div class="rt">' + escapeHtml(x.lead.company) + (nx && nx.title ? ' · ' + escapeHtml(nx.title) : '') + '</div></div>' +
          '<div class="ar-next"><span class="rt">' + quietWho + ': ' + quietFor + '</span></div>' +
          '<div class="ar-act">' +
            (readOnly || !nx ? "" : '<button class="btn btn-sm btn-primary" type="button" data-action="crm-log" data-id="' + x.lead.id + '" data-cid="' + nx.id + '">Log touch 1</button>') +
            '<button class="btn btn-sm" type="button" data-action="goto-lead" data-id="' + x.lead.id + '">' + (nx ? 'Open' : 'Add contact') + '</button>' +
          '</div>' +
        '</div>';
    });

    var stats = '' +
      '<div class="stats">' +
        '<div class="stat"><div class="num mono">' + items.length + '</div><div class="lbl">Contacts</div></div>' +
        '<div class="stat"><div class="num mono">' + items.filter(function (i) { return i.stage === "Not contacted"; }).length + '</div><div class="lbl">Not contacted yet</div></div>' +
        '<div class="stat"><div class="num mono">' + inConversation + '</div><div class="lbl">In conversation</div></div>' +
        '<div class="stat' + (overdue.length + dueToday.length > 0 ? " stat-highlight" : "") + '"><div class="num mono">' + (overdue.length + dueToday.length) + '</div><div class="lbl">Contact now</div></div>' +
      '</div>';

    var planText = SEQUENCE.map(function (t) { return t.n + ". " + t.name; }).join(" → ") +
      ". If someone hasn't accepted your request after " + PENDING_DAYS + " days, mark them Request pending: touch 2 becomes an InMail (or an email if Radar has their address), later touches go by email, and without an email the plan ends after one last InMail";

    // Next moves: one ranked list across every company, each with a reason and an owner.
    var nm = nextMoves(items);
    var moves = nm.moves;
    var urgent = moves.filter(function (m) { return m.score >= 70; }).length;
    var status;
    if (!urgent) {
      var nextUp = week[0];
      status = '<div class="todo-clear"><span class="todo-tick" aria-hidden="true">✓</span><span><strong>Nothing overdue or due today.</strong>' +
        (nextUp ? ' Next follow-up: ' + escapeHtml(nextUp.contact.name || "(unnamed contact)") + ' at ' + escapeHtml(nextUp.lead.company) + ', ' + dueLabel(nextUp.days).toLowerCase() + '.' : '') + '</span></div>';
    } else {
      status = '<div class="todo-clear todo-urgent"><strong>' + urgent + (urgent === 1 ? ' move needs' : ' moves need') + ' you today.</strong></div>';
    }
    var shownMoves = movesAll ? moves : moves.slice(0, MOVES_SHOWN);
    var movesHtml = shownMoves.length
      ? '<div class="ag ag-moves"><div class="ag-head"><h4>Next moves</h4><span class="ag-count mono">' + moves.length + '</span><span class="ag-aside">' + sentToday + ' of ' + DAILY_NEW_OUTREACH + ' new requests sent today</span></div>' +
          shownMoves.map(function (m) { return renderMove(m); }).join("") +
          (moves.length > MOVES_SHOWN ? '<div class="ag-more"><button type="button" class="btn-link" data-action="moves-all">' + (movesAll ? 'Show the top ' + MOVES_SHOWN + ' only' : 'Show all ' + moves.length + ' moves') + '</button></div>' : '') +
        '</div>'
      : '';
    var weekRows = week.filter(function (x) { return !moves.some(function (m) { return m.contact && m.contact.id === x.contact.id; }); });
    var groups = movesHtml + renderActionGroup("Coming up · next 7 days", "ag-week", rowsFor(weekRows, 6, "Log", false), weekRows.length);
    if (!groups) {
      groups = '<div class="ag-empty todo-none">' + (items.length ? 'Nothing to do right now and nothing scheduled for the next 7 days.' : 'No contacts yet. Add the people you want to reach on a lead, and they will show up here.') + '</div>';
    }

    return '' +
      stats +
      renderReplyInbox() +
      '<div class="crm-section">' +
        '<div class="sec-head"><h3>Next moves</h3>' +
          '<div class="search crm-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>' +
          '<input type="text" placeholder="Search contact or company" value="' + escapeHtml(crmQuery) + '" data-action="crm-search"></div>' +
        '</div>' +
        '<div class="crm-actions">' + status + groups + '</div>' +
        '<p class="pace">' + (roomToday > 0 ? 'Room for ' + roomToday + ' more new connection request' + (roomToday === 1 ? '' : 's') + ' today. Spreading them across days keeps your LinkedIn account safe.' : 'You have sent ' + sentToday + ' new connection requests today. That is plenty; come back tomorrow.') + '</p>' +
        '<details class="plan-help"><summary>How the five-touch plan works</summary><p>' + escapeHtml(planText) + '. Follow-up dates come from that plan and you can always change one. A reply pauses the plan.</p></details>' +
      '</div>' +
      renderTeamPanel() +
      '<div class="crm-section"><div class="sec-head"><h3>Pipeline</h3><span class="sec-note">' + (readOnly ? "" : "Drag a card or use its menu to move a contact. ") + 'Lost and Not a Fit companies are hidden.</span></div>' + renderBoard(items) + '</div>' +
      renderRecentActivity();
  }

  /* ---------------- CRM tab: saved prospects + full-page client card ---------------- */

  function crmLeads() { return state.leads.filter(function (l) { return l.inCrm; }); }

  // New openings the daily scan found at a company that is already in the CRM.
  // A role only counts as "new" when it was posted recently (or the date is unknown). The scan can
  // find a posting months after it went up; that one still shows under Roles, just not as new.
  var NEW_ROLE_DAYS = 45;
  function alertIsRecent(a) { var d = isIsoDate(a.datePosted) ? daysSince(a.datePosted) : null; return d === null || d <= NEW_ROLE_DAYS; }
  function unseenAlerts(l) { return (l.roleAlerts || []).filter(function (a) { return !a.seen && !a.closedAt && alertIsRecent(a); }); }

  // Roles: the one a company was saved with, plus roles found since. A posting older than this is
  // probably closed, so it's flagged and moved below the fresher roles until someone checks it.
  var STALE_ROLE_DAYS = 60;
  var rolesClosedOpen = {};            // lead id -> "Closed roles" list expanded
  function roleStale(date) { var d = date ? daysSince(date) : null; return d !== null && d > STALE_ROLE_DAYS; }
  function mainRoleAsAlert(l) {
    return { id: "", isMain: true, jobTitle: l.jobTitle, roleType: l.roleType, jobUrl: l.jobUrl, datePosted: l.datePosted,
      note: l.employmentType, foundAt: l.dateAdded, closedAt: l.jobClosedAt };
  }
  function roleStateChip(a) {
    if (a.closedAt) return '<span class="role-state role-closed">Closed</span>';
    if (roleStale(a.datePosted)) return '<span class="role-state role-stale">Probably closed</span>';
    return '';
  }
  function roleActions(l, a) {
    if (readOnly) return '';
    var key = escapeHtml(a.id || "");
    return (!a.isMain && !a.closedAt ? '<button type="button" class="btn-link role-act" data-action="role-promote" data-id="' + l.id + '" data-role="' + key + '">Make main role</button>' : '') +
      '<button type="button" class="btn-link role-act" data-action="role-close" data-id="' + l.id + '" data-role="' + key + '" data-value="' + (a.closedAt ? '0' : '1') + '">' + (a.closedAt ? 'Reopen' : 'Mark closed') + '</button>';
  }

  function setRoleClosed(leadId, key, closed) {
    var l = findLead(leadId);
    if (!l) return;
    var target = key ? (l.roleAlerts || []).filter(function (a) { return a.id === key; })[0] : null;
    if (key && !target) return;
    var before = key ? target.closedAt : l.jobClosedAt;
    var now = closed ? todayStr() : "";
    if (key) target.closedAt = now; else l.jobClosedAt = now;
    if (closed && target) target.seen = true;
    render();
    fetch("/api/leads/" + encodeURIComponent(leadId) + "/roles/closed", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ alertId: key || "", closed: closed }),
    }).then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return; }
      if (!res.ok) throw new Error("HTTP " + res.status);
      toast(closed ? "Marked as closed." : "Reopened.");
    }).catch(function (err) {
      if (key) target.closedAt = before; else l.jobClosedAt = before;
      render();
      toast("Couldn't update the role: " + (err && err.message ? err.message : "unknown error"));
    });
  }

  function promoteRole(leadId, key) {
    if (pendingSave) { toast("Saving your changes first. Try again in a moment."); return; }
    fetch("/api/leads/" + encodeURIComponent(leadId) + "/roles/promote", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ alertId: key }),
    }).then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return null; }
      if (!res.ok) throw new Error("HTTP " + res.status);
      return fetch("/api/state").then(function (r) { return r.ok ? r.json() : null; });
    }).then(function (fresh) {
      if (!fresh) return;
      state = fresh; loadJds(); render();
      toast("Main role changed. The old one is kept under the company's roles.");
    }).catch(function (err) {
      toast("Couldn't change the main role: " + (err && err.message ? err.message : "unknown error"));
    });
  }

  function renderRolesSection(l, skills) {
    var alerts = l.roleAlerts || [];
    var byNewest = function (a, b) { return String(b.datePosted || b.foundAt || "").localeCompare(String(a.datePosted || a.foundAt || "")); };
    var open = alerts.filter(function (a) { return !a.closedAt; }).sort(byNewest);
    var closed = alerts.filter(function (a) { return a.closedAt; }).sort(byNewest);
    var hasMain = !!(l.jobTitle || l.jobUrl);
    var main = mainRoleAsAlert(l);
    var mainClosed = hasMain && !!l.jobClosedAt;
    var mainStale = hasMain && !mainClosed && roleStale(l.datePosted);
    var mainFull = hasMain && !mainClosed && !mainStale;
    var line = function (a) { return renderAlertLine(l, a, false, true); };
    var html = '';
    if (mainFull) {
      html += (alerts.length ? '<h4 style="margin-top:0">When you saved it</h4>' : '') +
        '<div class="role-line"><strong>' + escapeHtml(l.jobTitle || "—") + '</strong>' + (l.roleType ? '<span class="role-tag">' + escapeHtml(l.roleType) + '</span>' : '') + '</div>' +
        '<div class="cc-facts">' + (l.employmentType ? '<span>' + escapeHtml(l.employmentType) + '</span>' : '') + '</div>' +
        (skills ? '<p class="cc-text">' + escapeHtml(skills) + '</p>' : '') + find.leadChips(l, true) +
        '<div class="links role-links">' +
          (l.jobUrl ? '<a href="' + escapeHtml(l.jobUrl) + '" target="_blank" rel="noopener">Job posting ↗</a>' : '') +
          postedHtml(l.datePosted) + renderJdButton(l, "") + roleActions(l, main) +
        '</div>' +
        renderRoleJds(l, "", l.jobUrl);
    }
    if (open.length) {
      html += '<h4' + (mainFull ? '' : ' style="margin-top:0"') + '>' + (mainFull ? 'Found since' : 'Open roles') + '</h4>' +
        '<div class="nr-list">' + open.map(line).join("") + '</div>';
    }
    if (mainStale) html += '<h4>When you saved it</h4><div class="nr-list">' + line(main) + '</div>';
    if (!mainFull && !open.length && !mainStale) html += '<p class="help" style="margin-top:0">No open roles right now.</p>';
    var closedList = (mainClosed ? [main] : []).concat(closed);
    if (closedList.length) {
      var shown = !!rolesClosedOpen[l.id];
      html += '<div class="closed-roles"><button type="button" class="btn-link" data-action="roles-closed-toggle" data-id="' + l.id + '">' +
        (shown ? 'Hide closed roles' : 'Closed roles (' + closedList.length + ')') + '</button>' +
        (shown ? '<div class="nr-list">' + closedList.map(line).join("") + '</div>' : '') + '</div>';
    }
    var count = (hasMain ? 1 : 0) + alerts.length;
    return '<section class="cc-sec"><h3>' + (count > 1 ? 'Roles' : 'Open role') + '</h3>' + html + '</section>';
  }
  function crmAlertCount() {
    return crmLeads().reduce(function (n, l) { return n + unseenAlerts(l).length; }, 0);
  }

  function markAlertsSeen(leadId, alertId) {
    var l = findLead(leadId);
    if (!l) return;
    (l.roleAlerts || []).forEach(function (a) { if (!alertId || a.id === alertId) a.seen = true; });
    render();
    var url = alertId ? "/api/role-alerts/" + encodeURIComponent(alertId) + "/seen" : "/api/leads/" + encodeURIComponent(leadId) + "/role-alerts/seen";
    fetch(url, { method: "POST" }).then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return; }
      if (!res.ok) throw new Error("HTTP " + res.status);
    }).catch(function (err) {
      toast("Couldn't update the alert: " + (err && err.message ? err.message : "unknown error"));
    });
  }

  function renderAlertLine(l, a, withButton, withJds) {
    var rd = a.datePosted ? daysSince(a.datePosted) : null;
    return '<div class="nr-item' + (a.closedAt && withJds ? ' nr-closed' : '') + '">' +
      '<div class="nr-main"><strong>' + escapeHtml(a.jobTitle || a.roleType || "New opening") + '</strong>' +
        (a.roleType ? '<span class="role-tag">' + escapeHtml(a.roleType) + '</span>' : '') +
        (withJds ? roleStateChip(a) : '') +
        '<div class="nr-meta">' + (rd !== null && !withJds ? 'Posted ' + rd + 'd ago · ' : '') + (a.isMain ? 'saved ' : 'found ') + fmtDate(a.foundAt) +
          (a.closedAt && withJds ? ' · closed ' + fmtDate(a.closedAt) : '') +
          (a.jobUrl && !withJds ? ' · <a href="' + escapeHtml(a.jobUrl) + '" target="_blank" rel="noopener">Job posting ↗</a>' : '') + '</div>' +
        (a.note ? '<div class="nr-note">' + escapeHtml(a.note) + '</div>' : '') + (withJds ? a.isMain ? find.leadChips(l, true) : find.chips("alert", a.id, find.forRole(a.jobTitle || "", a.roleType || "", a.note || ""), false) : '') +
        (withJds && (a.jobUrl || a.datePosted || !readOnly) ? '<div class="links role-links">' +
          (a.jobUrl ? '<a href="' + escapeHtml(a.jobUrl) + '" target="_blank" rel="noopener">Job posting ↗</a>' : '') +
          postedHtml(a.datePosted) +
          (a.closedAt ? '' : renderJdButton(l, a.id)) + roleActions(l, a) + '</div>' : '') +
        (withJds ? renderRoleJds(l, a.id, a.jobUrl) : '') +
      '</div>' +
      (withButton && !readOnly ? '<button type="button" class="btn btn-sm" data-action="alert-seen" data-id="' + l.id + '" data-aid="' + escapeHtml(a.id) + '">Mark as seen</button>' : '') +
    '</div>';
  }

  function crmGroupOf(l) {
    if (l.status === "Won") return "Clients";
    if (DEAD_STATUSES.indexOf(l.status) !== -1) return "Closed";
    return "Active";
  }

  // The soonest scheduled follow-up across this company's contacts.
  function leadNextStep(l) {
    var today = todayStr(), best = null;
    (l.contacts || []).forEach(function (c) {
      if (c.owner || !isIsoDate(c.nextFollowUp) || c.stage === "Not interested") return;
      var days = diffDays(c.nextFollowUp, today);
      if (!best || days < best.days) best = { contact: c, days: days };
    });
    return best;
  }

  function leadLastActivity(l) {
    var best = "";
    (l.contacts || []).forEach(function (c) { (c.activities || []).forEach(function (a) { if (a.type !== "Note" && a.date && a.date > best) best = a.date; }); });
    return best;
  }

  function shortText(t, n) {
    t = (t || "").replace(/\s+/g, " ").trim();
    if (t.length <= n) return t;
    var cut = t.slice(0, n);
    var sp = cut.lastIndexOf(" ");
    return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[,;:.\s]+$/, "") + "…";
  }

  function saveToCrm(id) {
    var l = findLead(id);
    if (!l || l.inCrm) return;
    l.inCrm = true;
    l.crmSavedAt = todayStr();
    persist();
    if (expandedId === id) expandedId = null;
    openClient(id); // go straight to its CRM card
    toast(l.company + " saved to your CRM.");
  }

  function removeFromCrm(id) {
    var l = findLead(id);
    if (!l) return;
    l.inCrm = false;
    if (crmLeadId === id) crmLeadId = null;
    try { if (view === "crm") window.history.replaceState(null, "", "#crm"); } catch (e) { /* ignore */ }
    persist();
    toast(l.company + " removed from the CRM. It is still in Leads.");
  }

  function openClient(id) {
    var l = findLead(id);
    if (!l || !l.inCrm) { gotoLead(id); return; }
    view = "crm";
    crmLeadId = id;
    activityForm = null;
    cardMore = false;
    tlLimit = 12;
    stopDictation();
    try { window.history.pushState(null, "", "#crm/" + encodeURIComponent(id)); } catch (e) { /* ignore */ }
    render();
    window.scrollTo(0, 0);
  }

  function closeClient() {
    crmLeadId = null;
    activityForm = null;
    try { window.history.pushState(null, "", "#crm"); } catch (e) { /* ignore */ }
    render();
    window.scrollTo(0, 0);
  }

  function renderCrmSaveBar(l) {
    if (l.inCrm) {
      return '<div class="crm-savebar crm-saved"><span><strong>In your CRM</strong> since ' + fmtDate(l.crmSavedAt) + '</span>' +
        '<button type="button" class="btn btn-sm btn-primary" data-action="crm-open" data-id="' + l.id + '">Open client card →</button>' +
        (readOnly ? "" : '<button type="button" class="btn-link" data-action="crm-remove" data-id="' + l.id + '">Remove from CRM</button>') + '</div>';
    }
    if (readOnly) return "";
    return '<div class="crm-savebar"><span>Good prospect? Keep it in your CRM with its own client card.</span>' +
      '<button type="button" class="btn btn-sm btn-primary" data-action="crm-save" data-id="' + l.id + '">★ Save to CRM</button></div>';
  }

  function renderClientListCard(l) {
    var ns = leadNextStep(l);
    var fc = ns ? ns.contact : firstContact(l);
    var step = fc ? seqStep(fc) : 0;
    var nC = (l.contacts || []).length;
    var dots = SEQUENCE.map(function (t, i) { return '<span class="seq-dot' + (i < step ? ' done' : '') + '"></span>'; }).join("");
    var last = leadLastActivity(l);
    var nextHtml;
    if (ns) {
      nextHtml = '<span class="due-badge ' + dueClass(ns.days) + '">' + dueLabel(ns.days) + '</span> <span class="cl-who">' + escapeHtml(ns.contact.name || "(unnamed contact)") + '</span>';
    } else if ((l.contacts || []).length) {
      nextHtml = '<span class="cl-muted">No follow-up scheduled</span>';
    } else {
      nextHtml = '<span class="cl-muted">No contacts yet</span>';
    }
    return '' +
      '<button type="button" class="cl-card" data-action="crm-open" data-id="' + l.id + '">' +
        '<span class="cl-top"><span class="cl-name">' + escapeHtml(l.company) + '</span><span class="pill ' + priorityClass(l.priority) + '">' + l.priority + '</span></span>' +
        (unseenAlerts(l).length ? '<span class="nr-chip">● ' + unseenAlerts(l).length + ' new role' + (unseenAlerts(l).length === 1 ? '' : 's') + ' posted</span>' : '') +
        '<span class="cl-role">' + escapeHtml(l.jobTitle || l.roleType || "") + ' ' + painChip(l) + '</span>' +
        '<span class="cl-row"><span class="pill status-pill ' + statusClass(l.status) + '">' + escapeHtml(l.status) + '</span>' +
          '<span class="cl-dots" title="Outreach plan: ' + step + ' of ' + SEQUENCE.length + ' touches">' + dots + '</span></span>' +
        '<span class="cl-row cl-next">' + nextHtml + '</span>' +
        '<span class="cl-foot">' + (nC ? nC + (nC === 1 ? ' contact' : ' contacts') : 'Add a contact to start outreach') +
          (last ? ' · last touch ' + fmtDate(last) : (nC ? ' · no touches logged yet' : '')) + '</span>' +
      '</button>';
  }

  // CRM list ordering. Each key has a natural direction (soonest, highest, furthest, newest, A–Z);
  // crmSortDesc flips it (clicking the same column header twice in list view).
  function sortClients(list) {
    var STATUS_ORDER = STATUSES;
    function nextDays(l) { var n = leadNextStep(l); return n ? n.days : 9999; }
    function tie(a, b) { return nextDays(a) - nextDays(b) || priorityRank(a.priority) - priorityRank(b.priority) || a.company.localeCompare(b.company); }
    var cmp = {
      next: function (a, b) {
        var aa = unseenAlerts(a).length ? 0 : 1, ab = unseenAlerts(b).length ? 0 : 1;
        return aa - ab || tie(a, b);
      },
      priority: function (a, b) { return priorityRank(a.priority) - priorityRank(b.priority) || tie(a, b); },
      pain: function (a, b) { return painOf(b).score - painOf(a).score || tie(a, b); },
      stage: function (a, b) {
        var sa = STATUS_ORDER.indexOf(a.status), sb = STATUS_ORDER.indexOf(b.status);
        if (DEAD_STATUSES.indexOf(a.status) !== -1) sa = -1;
        if (DEAD_STATUSES.indexOf(b.status) !== -1) sb = -1;
        var ta = maxStep(a), tb = maxStep(b);
        return sb - sa || tb - ta || tie(a, b);
      },
      last: function (a, b) {
        var la = leadLastActivity(a) || "", lb = leadLastActivity(b) || "";
        if (la !== lb) return la ? (lb ? lb.localeCompare(la) : -1) : 1;
        return tie(a, b);
      },
      saved: function (a, b) { return (b.crmSavedAt || "").localeCompare(a.crmSavedAt || "") || tie(a, b); },
      company: function (a, b) { return a.company.localeCompare(b.company); }
    }[crmSort] || function () { return 0; };
    list.sort(cmp);
    if (crmSortDesc) list.reverse();
    return list;
  }

  function maxStep(l) {
    var ns = leadNextStep(l);
    var fc = ns ? ns.contact : firstContact(l);
    return fc ? seqStep(fc) : 0;
  }

  function renderClientRow(l) {
    var ns = leadNextStep(l);
    var step = maxStep(l);
    var nC = (l.contacts || []).length;
    var dots = SEQUENCE.map(function (t, i) { return '<span class="seq-dot' + (i < step ? ' done' : '') + '"></span>'; }).join("");
    var last = leadLastActivity(l);
    var nAl = unseenAlerts(l).length;
    var next = ns ? '<span class="due-badge ' + dueClass(ns.days) + '">' + dueLabel(ns.days) + '</span> <span class="cl-who">' + escapeHtml(ns.contact.name || "(unnamed contact)") + '</span>'
      : '<span class="cl-muted">' + (nC ? 'None scheduled' : 'No contacts yet') + '</span>';
    return '' +
      '<tr class="lead-row cl-tr" tabindex="0" data-action="crm-open" data-id="' + l.id + '">' +
        '<td><div class="cl-tname">' + escapeHtml(l.company) + '</div>' +
          (nAl ? '<span class="nr-chip">● ' + nAl + ' new role' + (nAl === 1 ? '' : 's') + '</span>' : '') +
          '<div class="cl-trole">' + escapeHtml(l.jobTitle || l.roleType || "") + ' ' + painChip(l) + '</div></td>' +
        '<td><span class="pill ' + priorityClass(l.priority) + '">' + l.priority + '</span></td>' +
        '<td><span class="pill status-pill ' + statusClass(l.status) + '">' + escapeHtml(l.status) + '</span></td>' +
        '<td class="cl-col-touch"><span class="cl-dots" title="Outreach plan: ' + step + ' of ' + SEQUENCE.length + ' touches">' + dots + '</span></td>' +
        '<td class="cl-tnext">' + next + '</td>' +
        '<td class="cl-col-num mono">' + nC + '</td>' +
        '<td class="cl-col-last">' + (last ? fmtDate(last) : '<span class="cl-muted">None</span>') + '</td>' +
      '</tr>';
  }

  function renderClientTable(list) {
    function th(label, key, cls) {
      if (!key) return '<th' + (cls ? ' class="' + cls + '"' : '') + '>' + label + '</th>';
      var on = crmSort === key;
      var arrow = on ? (crmSortDesc ? ' ↑' : ' ↓') : '';
      return '<th' + (cls ? ' class="' + cls + '"' : '') + ' aria-sort="' + (on ? (crmSortDesc ? 'descending' : 'ascending') : 'none') + '">' +
        '<button type="button" class="th-sort' + (on ? ' on' : '') + '" data-action="crm-sort-col" data-value="' + key + '">' + label + arrow + '</button></th>';
    }
    return '<div class="table-wrap cl-table"><table><thead><tr>' +
      th('Company', 'company') + th('Priority', 'priority') + th('Status', 'stage') + th('Touches', 'stage', 'cl-col-touch') +
      th('Next step', 'next') + th('People', '', 'cl-col-num') + th('Last touch', 'last', 'cl-col-last') +
      '</tr></thead><tbody>' + list.map(renderClientRow).join("") + '</tbody></table></div>';
  }

  function renderClients() {
    if (crmLeadId) {
      var open = findLead(crmLeadId);
      if (open && open.inCrm) return renderClientCard(open);
      if (state.leads.length) crmLeadId = null;
    }
    var all = crmLeads();
    var q = clientQuery.trim().toLowerCase();
    var counts = { Active: 0, Clients: 0, Closed: 0, All: all.length };
    all.forEach(function (l) { counts[crmGroupOf(l)]++; });
    var list = all.filter(function (l) {
      if (crmFilter !== "All" && crmGroupOf(l) !== crmFilter) return false;
      return !q || (l.company + " " + (l.jobTitle || "") + " " + (l.roleType || "")).toLowerCase().indexOf(q) !== -1;
    });
    sortClients(list);
    var dueNow = all.filter(function (l) { var n = leadNextStep(l); return n && n.days <= 0 && crmGroupOf(l) === "Active"; }).length;
    var talking = all.filter(function (l) { return l.status === "Replied" || l.status === "Meeting Booked" || l.status === "Proposal Sent"; }).length;
    var stats = '' +
      '<div class="stats">' +
        '<div class="stat"><div class="num mono">' + counts.Active + '</div><div class="lbl">Active prospects</div></div>' +
        '<div class="stat' + (dueNow > 0 ? " stat-highlight" : "") + '"><div class="num mono">' + dueNow + '</div><div class="lbl">Follow-ups due</div></div>' +
        '<div class="stat"><div class="num mono">' + talking + '</div><div class="lbl">In conversation</div></div>' +
        '<div class="stat"><div class="num mono">' + counts.Clients + '</div><div class="lbl">Clients won</div></div>' +
      '</div>';
    var chips = ["Active", "Clients", "Closed", "All"].map(function (g) {
      return '<button class="chip" type="button" aria-pressed="' + (crmFilter === g) + '" data-action="crm-filter" data-value="' + g + '">' + g + ' (' + counts[g] + ')</button>';
    }).join("");
    var body;
    if (!all.length) {
      body = '<div class="empty crm-empty"><strong>No prospects in your CRM yet.</strong><br>When a lead looks worth pursuing, open it in New leads and press <em>★ Save to CRM</em>. It then gets its own full-page client card here, with status, people, outreach plan, timeline and notes in one place.<div style="margin-top:12px"><button class="btn btn-primary" type="button" data-action="set-view" data-view="leads">Go to Leads</button></div></div>';
    } else if (!list.length) {
      body = '<div class="empty">No prospects match this filter.</div>';
    } else {
      body = crmLayout === "list" ? renderClientTable(list) : '<div class="cl-grid">' + list.map(renderClientListCard).join("") + '</div>';
    }
    var alerted = all.filter(function (l) { return unseenAlerts(l).length; });
    var alertBanner = alerted.length ? '<div class="nr-banner"><strong>New openings at ' + alerted.length + (alerted.length === 1 ? ' company' : ' companies') + ' in your CRM.</strong> A fresh role is a good reason to get back in touch. ' +
      alerted.map(function (l) { return '<button type="button" class="btn-link" data-action="crm-open" data-id="' + l.id + '">' + escapeHtml(l.company) + ' →</button>'; }).join(" ") + '</div>' : '';
    return stats + alertBanner +
      '<div class="crm-toolbar cl-toolbar">' +
        '<div class="chipset">' + chips + '</div>' +
        '<div class="cl-controls">' +
        '<label class="cl-sort"><span>Sort</span><select class="mini" data-action="crm-sort" aria-label="Sort prospects">' +
          CRM_SORTS.map(function (o) { return '<option value="' + o.key + '"' + (crmSort === o.key ? ' selected' : '') + '>' + o.label + '</option>'; }).join("") +
        '</select></label>' +
        (crmSortDesc ? '<button type="button" class="btn-link" data-action="crm-sort-reset" title="Back to the normal order">Reversed ✕</button>' : '') +
        '<div class="seg cl-layout" role="group" aria-label="Layout">' +
          '<button type="button" class="seg-btn' + (crmLayout === "cards" ? ' on' : '') + '" aria-pressed="' + (crmLayout === "cards") + '" data-action="crm-layout" data-value="cards">▦ Cards</button>' +
          '<button type="button" class="seg-btn' + (crmLayout === "list" ? ' on' : '') + '" aria-pressed="' + (crmLayout === "list") + '" data-action="crm-layout" data-value="list">☰ List</button>' +
        '</div>' +
        '<div class="search crm-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>' +
        '<input type="text" placeholder="Search prospects" value="' + escapeHtml(clientQuery) + '" data-action="client-search"></div>' +
        '</div>' +
      '</div>' + body;
  }

  function renderTimeline(l) {
    var items = [];
    (l.contacts || []).forEach(function (c) {
      (c.activities || []).forEach(function (a, i) { items.push({ date: a.date || "", i: i, who: c.name || "(unnamed contact)", type: a.type, dir: a.direction, text: a.summary || "", cid: c.id, aid: a.id, by: a.author }); });
    });
    (l.notes || []).forEach(function (n, i) { items.push({ date: n.date || "", i: i, who: "Company note", type: "Note", dir: "", text: n.text || "", company: true, by: n.author, pinned: !!n.pinned }); });
    items.sort(function (a, b) { var dc = b.date.localeCompare(a.date); return dc !== 0 ? dc : b.i - a.i; });
    var shown = items.slice(0, tlLimit);
    var rows = shown.map(function (it) {
      var dirHtml = it.type === "Note" ? "" : '<span class="act-dir ' + (it.dir === "Inbound" ? "act-in" : "act-out") + '">' + (it.dir === "Inbound" ? "↙ In" : "↗ Out") + '</span>';
      return '<div class="tl-item"><div class="tl-date">' + fmtDate(it.date) + '</div><div class="tl-main"><div class="tl-head"><span class="tl-who' + (it.company ? " tl-co" : "") + '">' + escapeHtml(it.who) + '</span><span class="tl-type">' + escapeHtml(it.type) + '</span>' + dirHtml + byHtml(it.by) +
        (readOnly || !it.company ? "" : '<button type="button" class="btn-link tl-pin" data-action="note-pin" data-id="' + l.id + '" data-i="' + it.i + '">' + (it.pinned ? 'Unpin' : 'Pin to top') + '</button>') +
        (readOnly || !it.aid ? "" : '<button type="button" class="act-del" data-action="remove-activity" data-id="' + l.id + '" data-cid="' + it.cid + '" data-aid="' + escapeHtml(it.aid) + '" aria-label="Delete activity">✕</button>') + '</div>' +
        (it.text ? '<div class="tl-text">' + escapeHtml(it.text) + '</div>' : '') + '</div></div>';
    }).join("");
    var more = items.length > shown.length ? '<button type="button" class="btn btn-sm" data-action="tl-more">Show more (' + (items.length - shown.length) + ' older)</button>' : '';
    var note = readOnly ? "" : '<div class="add-note"><textarea id="note-input-' + l.id + '" placeholder="Add a note about this company: a call, an insight, a reminder…"></textarea><button class="btn btn-sm btn-primary" type="button" data-action="add-note" data-id="' + l.id + '">Add note</button></div>';
    return '<section class="cc-sec"><h3>Activity &amp; notes</h3>' + note +
      '<div class="tl">' + (rows || '<div class="ag-empty">Nothing logged yet. Log a touch from a contact above, or add a note.</div>') + '</div>' + more + '</section>';
  }

  // Change history: who changed what on this company, newest first (from the server's audit log).
  function loadHistory(id) {
    var h = historyData[id] || (historyData[id] = { items: null, limit: 15 });
    h.loading = true; h.error = "";
    return fetch("/api/leads/" + encodeURIComponent(id) + "/history").then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (d) { h.items = d.items || []; })
      .catch(function (err) { h.error = err.message; })
      .then(function () { h.loading = false; if (historyOpen[id]) render(); });
  }
  function refreshOpenHistory() {
    Object.keys(historyOpen).forEach(function (id) { if (historyOpen[id]) loadHistory(id); });
  }
  function fmtWhen(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return "";
    var day = fmtDate(iso.slice(0, 10));
    var hh = d.getHours(), mm = d.getMinutes();
    return day + ', ' + (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }
  function renderHistory(l) {
    var open = !!historyOpen[l.id];
    var h = historyData[l.id] || {};
    var head = '<div class="hist-head"><h3>History</h3><button type="button" class="btn-link" data-action="history-toggle" data-id="' + l.id + '" aria-expanded="' + open + '">' + (open ? 'Hide' : 'Show who changed what') + '</button></div>';
    if (!open) return '<section class="cc-sec hist">' + head + '</section>';
    var body;
    if (!h.items) body = '<div class="ag-empty">' + (h.error ? "Couldn't load the history: " + escapeHtml(h.error) : 'Loading…') + '</div>';
    else if (!h.items.length) body = '<div class="ag-empty">No changes recorded yet. From now on, every change to this company is listed here with who made it.</div>';
    else {
      var shown = h.items.slice(0, h.limit || 15);
      body = '<ol class="hist-list">' + shown.map(function (x) {
        return '<li><span class="hist-who">' + escapeHtml(whoName(x.actor) || "Someone") + '</span>' +
          '<span class="hist-what">' + escapeHtml(x.detail) + '</span>' +
          '<time class="hist-when" datetime="' + escapeHtml(x.at) + '">' + escapeHtml(fmtWhen(x.at)) + '</time></li>';
      }).join("") + '</ol>' +
        (h.items.length > shown.length ? '<button type="button" class="btn btn-sm" data-action="history-more" data-id="' + l.id + '">Show more (' + (h.items.length - shown.length) + ' older)</button>' : '');
    }
    return '<section class="cc-sec hist">' + head + body + '</section>';
  }

  /* ---------------- Deal progress (milestones) ---------------- */

  // How far a company has come. Most milestones tick themselves from what Radar already knows;
  // "Need confirmed" (and any milestone you want to mark early) is ticked by hand.
  function candidatesAtLeast(l, stage) {
    var min = CANDIDATE_STAGES.indexOf(stage);
    return (l.candidates || []).some(function (c) { return CANDIDATE_STAGES.indexOf(c.stage) >= min; });
  }
  // Who has been confirmed as the person who decides (clientInfo.decisionMaker = { cid, date }),
  // if they're still on file. A title alone never confirms it: it's asked in conversation.
  function confirmedDecider(l) {
    var dm = l.clientInfo && l.clientInfo.decisionMaker;
    return dm && dm.cid ? findContact(l, dm.cid) || null : null;
  }
  function inConversation(l) {
    return (l.contacts || []).some(function (c) { return c.stage === "Replied" || c.stage === "Meeting booked" || (c.activities || []).some(function (a) { return a.direction === "Inbound" && a.type !== "Note"; }); });
  }
  var MILESTONES = [
    { k: "contact", label: "Contact found", how: "someone is on file to approach",
      auto: function (l) { return (l.contacts || []).some(function (c) { return !!c.name; }); } },
    { k: "talk", label: "In conversation", how: "someone replied",
      auto: inConversation },
    { k: "dm", label: "Decision-maker confirmed", how: "a contact is marked as the one who decides",
      auto: function (l) { return !!confirmedDecider(l); } },
    { k: "need", label: "Need confirmed", how: "", auto: null },
    { k: "call", label: "Intro call held", how: "a meeting or call is logged",
      auto: function (l) { return (l.contacts || []).some(function (c) { return c.stage === "Meeting booked" || (c.activities || []).some(function (a) { return a.type === "Meeting" || a.type === "Call"; }); }); } },
    { k: "profiles", label: "Profiles shared", how: "a candidate reached Presented",
      auto: function (l) { return candidatesAtLeast(l, "Presented"); } },
    { k: "interview", label: "Interviewing", how: "a candidate reached Interviewing",
      auto: function (l) { return (l.candidates || []).some(function (c) { return ["Interviewing", "Pre-Approved", "Placed"].indexOf(c.stage) !== -1; }); } },
    { k: "placed", label: "First placement", how: "a candidate is Placed",
      auto: function (l) { return (l.candidates || []).some(function (c) { return c.stage === "Placed"; }); } }
  ];
  function milestoneDone(l, m) {
    var manual = l.clientInfo && l.clientInfo.milestones && l.clientInfo.milestones[m.k];
    var auto = m.auto ? m.auto(l) : false;
    return { done: !!(auto || manual), auto: auto, date: manual || "" };
  }
  function milestoneCount(l) { return MILESTONES.filter(function (m) { return milestoneDone(l, m).done; }).length; }

  function renderMilestones(l) {
    var n = milestoneCount(l);
    return '<div class="ms"><div class="cc-lbl">Deal progress · ' + n + ' of ' + MILESTONES.length + '</div><div class="ms-strip">' +
      MILESTONES.map(function (m) {
        var st = milestoneDone(l, m);
        var title = st.auto ? "Ticked automatically: " + m.how : (st.done ? "Ticked by hand" + (st.date ? " on " + fmtDate(st.date) : "") + ". Click to untick." : "Click to tick" + (m.how ? " (or it ticks itself when " + m.how + ")" : ""));
        return '<button type="button" class="ms-chip' + (st.done ? ' ms-done' : '') + (st.auto ? ' ms-auto' : '') + '" data-action="ms-toggle" data-id="' + l.id + '" data-key="' + m.k + '" title="' + escapeHtml(title) + '"' +
          (readOnly || st.auto ? ' disabled' : '') + ' aria-pressed="' + st.done + '"><span aria-hidden="true">' + (st.done ? '✓' : '○') + '</span>' + escapeHtml(m.label) + '</button>';
      }).join("") + '</div></div>';
  }

  function toggleMilestone(id, key) {
    var l = findLead(id);
    if (!l) return;
    l.clientInfo = l.clientInfo || emptyClientInfoLocal();
    var ms = Object.assign({}, l.clientInfo.milestones || {});
    if (ms[key]) delete ms[key]; else ms[key] = todayStr();
    l.clientInfo.milestones = ms;
    persist();
  }
  function emptyClientInfoLocal() { return { address: "", phone: "", taxId: "", currency: "USD", linkedin: "" }; }

  // Marks (or unmarks) a contact as the person who decides on bringing in outside talent.
  function setDecider(id, cid) {
    var l = findLead(id);
    if (!l || !findContact(l, cid)) return;
    l.clientInfo = l.clientInfo || emptyClientInfoLocal();
    var cur = l.clientInfo.decisionMaker;
    if (cur && cur.cid === cid) delete l.clientInfo.decisionMaker;
    else l.clientInfo.decisionMaker = { cid: cid, date: todayStr() };
    persist();
  }

  // What to ask so a conversation tells you whether this person decides.
  var QUALIFY_QUESTIONS = [
    "When you bring in outside Salesforce people, who signs off on it?",
    "Who else would want a say before we share profiles?",
    "Is there budget for these roles now, or does it need approving?"
  ];
  function renderDeciderRow(l, c) {
    var dm = confirmedDecider(l);
    var first = (c.name || "this person").split(" ")[0];
    if (dm && dm.id === c.id) {
      return '<div class="dm-row dm-yes"><span class="dm-badge">✓ Confirmed decision-maker</span>' +
        '<span class="dm-sub">since ' + fmtDate(l.clientInfo.decisionMaker.date) + '</span>' +
        (readOnly ? '' : '<button type="button" class="btn-link" data-action="dm-set" data-id="' + l.id + '" data-cid="' + c.id + '">Undo</button>') + '</div>';
    }
    if (dm) return "";
    if (!c.isPrimary && firstContact(l) !== c) return "";
    return '<div class="dm-row"><span class="dm-q">Decision-maker? Not confirmed yet.</span>' +
      '<span class="dm-sub">A title is only a guess. Ask in conversation: "' + escapeHtml(QUALIFY_QUESTIONS[0]) + '"</span>' +
      (readOnly ? '' : '<button type="button" class="btn btn-sm" data-action="dm-set" data-id="' + l.id + '" data-cid="' + c.id + '">' + escapeHtml(first) + ' decides</button>') + '</div>';
  }

  /* ---------------- Client account (Won companies) ---------------- */

  function monthsSince(iso) {
    if (!isIsoDate(iso)) return null;
    var d = diffDays(todayStr(), iso);
    return d < 0 ? null : Math.floor(d / 30.4);
  }

  function placedCandidates(l) { return (l.candidates || []).filter(function (c) { return c.stage === "Placed"; }); }

  function openRoleCount(l) {
    var n = (l.jobTitle || l.jobUrl) && !l.jobClosedAt ? 1 : 0;
    return n + (l.roleAlerts || []).filter(function (a) { return !a.closedAt; }).length;
  }

  function renderAccountPanel(l) {
    var d = readOnly ? " disabled" : "";
    var placed = placedCandidates(l);
    var inProcess = (l.candidates || []).filter(function (c) { return c.stage !== "Placed" && c.stage !== "Not Placed"; });
    var main = firstContact(l);
    var ci = l.clientInfo || {};
    var last = leadLastActivity(l);
    var today = todayStr();
    var due = isIsoDate(ci.nextCheckIn) && ci.nextCheckIn <= today;
    var placedHtml = placed.length ? placed.map(function (c) {
      var k = c.contractor || {};
      var start = k.startDate || "";
      var mo = monthsSince(start);
      var end = k.endDate || "";
      var endDays = isIsoDate(end) ? diffDays(end, today) : null;
      return '<div class="acc-row">' +
        '<div class="acc-who"><strong>' + escapeHtml(c.name || "(no name)") + '</strong>' + ((k.jobTitle || c.jobTitle) ? ' · ' + escapeHtml(k.jobTitle || c.jobTitle) : '') + '</div>' +
        '<div class="acc-meta">' + (start ? 'Started ' + fmtDate(start) + (mo !== null ? ' · ' + (mo === 0 ? 'under a month' : mo + (mo === 1 ? ' month' : ' months')) : '') : 'Start date not set') +
          (endDays !== null ? ' · <span class="' + (endDays <= 30 ? 'acc-warn' : '') + '">Contract ends ' + fmtDate(end) + (endDays >= 0 ? ' (' + endDays + 'd)' : ' (ended)') + '</span>' : '') + '</div>' +
        (readOnly ? '' : '<label class="acc-end">Contract end <input type="date" value="' + escapeHtml(end) + '" data-action="edit-candidate-field" data-field="contractor.endDate" data-id="' + l.id + '" data-cid="' + c.id + '"></label>') +
      '</div>';
    }).join("") : '<p class="acc-empty">Nobody placed yet. Add your placement under Candidate pipeline below and set them to Placed.</p>';
    return '<section class="cc-sec acc"><h3>Client account</h3>' +
      '<div class="acc-stats">' +
        '<div><span class="mono">' + placed.length + '</span> placed</div>' +
        '<div><span class="mono">' + inProcess.length + '</span> in process</div>' +
        '<div><span class="mono">' + openRoleCount(l) + '</span> open role' + (openRoleCount(l) === 1 ? '' : 's') + '</div>' +
        '<div>Last touch <strong>' + (last ? fmtDate(last) : 'none') + '</strong></div>' +
      '</div>' +
      '<div class="acc-main">' +
        (main ? '<div class="acc-contact">Main contact: <strong>' + escapeHtml(main.name || "(unnamed)") + '</strong>' + (main.title ? ' · ' + escapeHtml(main.title) : '') +
          (main.owner ? ' <span class="owner-badge">' + escapeHtml(main.owner) + '\'s contact</span>' : '') + '</div>' : '') +
        '<label class="acc-check">Next check-in <input type="date" value="' + escapeHtml(ci.nextCheckIn || "") + '" data-action="set-checkin" data-id="' + l.id + '"' + d + '>' +
          (due ? '<span class="due-badge due-overdue">Due</span>' : '') + '</label>' +
      '</div>' +
      '<h4>Placed</h4>' + placedHtml +
    '</section>';
  }

  function setCheckIn(id, value) {
    var l = findLead(id);
    if (!l) return;
    l.clientInfo = l.clientInfo || emptyClientInfoLocal();
    l.clientInfo.nextCheckIn = isIsoDate(value) ? value : "";
    persist();
  }

  /* ---------------- Team view ---------------- */

  function teamStats(days) {
    var since = addDays(todayStr(), -days);
    var people = {};
    state.leads.forEach(function (l) {
      (l.contacts || []).forEach(function (c) {
        (c.activities || []).forEach(function (a) {
          var who = String(a.author || "").toLowerCase();
          if (who.indexOf("@") === -1 || !a.date || a.date < since || a.type === "Note") return;
          var p = people[who] = people[who] || { who: who, requests: 0, messages: 0, replies: 0, meetings: 0, reached: {}, replied: {} };
          if (a.direction === "Inbound") { p.replies++; p.replied[c.id] = true; }
          else if (a.type === "LinkedIn connection") { p.requests++; p.reached[c.id] = true; }
          else if (a.type === "Meeting") p.meetings++;
          else { p.messages++; p.reached[c.id] = true; }
        });
      });
    });
    return Object.keys(people).map(function (k) { return people[k]; });
  }

  function renderTeamPanel() {
    var week = teamStats(7), month = teamStats(30);
    if (!month.length) return "";
    var byWho = {};
    month.forEach(function (p) { byWho[p.who] = { month: p, week: null }; });
    week.forEach(function (p) { (byWho[p.who] = byWho[p.who] || { month: null }).week = p; });
    var rows = Object.keys(byWho).sort().map(function (who) {
      var w = byWho[who].week || { requests: 0, messages: 0, replies: 0, meetings: 0 };
      var m = byWho[who].month;
      var reached = m ? Object.keys(m.reached).length : 0;
      var replied = m ? Object.keys(m.replied).filter(function (id) { return m.reached[id]; }).length : 0;
      var rate = reached ? Math.round(100 * replied / reached) + '%' : '–';
      var name = whoName(who);
      return '<tr><th scope="row">' + escapeHtml(name === "you" ? "You" : name) + '</th><td class="mono">' + w.requests + '</td><td class="mono">' + w.messages + '</td><td class="mono">' + w.replies + '</td><td class="mono">' + w.meetings + '</td>' +
        '<td class="mono" title="' + replied + ' of ' + reached + ' people reached in the last 30 days replied">' + rate + '</td></tr>';
    }).join("");
    return '<div class="crm-section"><div class="sec-head"><h3>Team</h3><span class="sec-note">This week, by who logged it. Reply rate covers the last 30 days.</span></div>' +
      '<div class="table-wrap team-table"><table><thead><tr><th>Who</th><th>Requests</th><th>Messages</th><th>Replies</th><th>Meetings</th><th>Reply rate</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  /* ---------------- Content in context (next to a draft) ---------------- */

  function draftContext(m, d) {
    var pending = m.contact && (m.contact.stage || "") === "Request pending";
    var tpls = playbook.filter(function (p) {
      if (p.kind !== "template" || !(p.body || "").trim()) return false;
      if (pending && d.touch === 2) return p.id === "tpl-inmail-pending";
      if (p.id === "tpl-inmail-pending") return false;
      return d.touch > 0 && new RegExp("^Touch " + d.touch + "\\b").test(p.tag || "");
    }).slice(0, 2);
    var ready = leadJds(m.lead.id).filter(function (j) { return j.status === "ready"; });
    var tal = d.kind === "talent" && d.meta && d.meta.talentId ? findTalent(d.meta.talentId) : null;
    if (d.kind === "talent") tpls = [];
    if (!tpls.length && !ready.length && !tal) return "";
    return '<div class="mv-ctx">' +
      tpls.map(function (t) {
        return '<details class="mv-tpl"><summary>Your example: ' + escapeHtml(t.title || t.tag) + '</summary><div class="mv-tpl-body">' + escapeHtml(t.body) + '</div>' +
          (readOnly ? '' : '<button type="button" class="btn-link" data-action="tpl-use" data-did="' + escapeHtml(d.id) + '" data-tid="' + escapeHtml(t.id) + '">Put this in the draft box</button>') + '</details>';
      }).join("") +
      (tal ? '<div class="mv-jds"><span class="cc-lbl">Profile to attach</span> <a href="/api/talent/' + encodeURIComponent(tal.id) + '/profile.pdf" target="_blank" rel="noopener">' + escapeHtml((tal.profile && tal.profile.headline) || tal.headline || "Anonymised profile") + ' (PDF) ↗</a>' + (tal.okToShare ? '' : ' <span class="tal-muted">Not cleared to share yet</span>') + '</div>' : '') +
      (ready.length ? '<div class="mv-jds"><span class="cc-lbl">Job descriptions to attach</span> ' + ready.map(function (j) {
        return '<a href="/api/job-descriptions/' + encodeURIComponent(j.id) + '/pdf" target="_blank" rel="noopener">' + escapeHtml(jdTitle(j)) + ' (PDF) ↗</a>';
      }).join(" ") + '</div>' : '') +
    '</div>';
  }

  function renderClientCard(l) {
    var d = readOnly ? " disabled" : "";
    var statusGroups = [
      ["In progress", ["Not Started", "Researching", "Contacted", "Replied", "Meeting Booked", "Proposal Sent", "Won"]],
      ["Closed", ["Lost", "Not a Fit"]]
    ];
    var statusHtml = statusGroups.map(function (g) {
      return '<div class="seg-group"><span class="seg-label">' + g[0] + '</span><div class="seg">' + g[1].map(function (st) {
        return '<button type="button" class="seg-btn ' + statusClass(st) + '" aria-pressed="' + (l.status === st) + '" data-action="card-status" data-id="' + l.id + '" data-value="' + escapeHtml(st) + '"' + d + '>' + escapeHtml(st) + '</button>';
      }).join("") + '</div></div>';
    }).join("");
    var prioHtml = '<div class="seg">' + PRIORITIES.map(function (pr) {
      return '<button type="button" class="seg-btn seg-prio-' + pr.toLowerCase() + '" aria-pressed="' + (l.priority === pr) + '" data-action="card-priority" data-id="' + l.id + '" data-value="' + pr + '"' + d + '>' + pr + '</button>';
    }).join("") + '</div>';

    // Next step: the company's top move, with its reason and owner; falls back to the schedule.
    var topMove = DEAD_STATUSES.indexOf(l.status) === -1 ? nextMoves(crmContactsFor(l)).moves.filter(function (m) { return m.lead.id === l.id; })[0] : null;
    var ns = leadNextStep(l);
    var nextHtml;
    if (topMove) {
      nextHtml = '<div class="cc-move">' + renderMove(topMove, false, true) + '</div>';
    } else if (ns) {
      var nt = nextTouch(ns.contact);
      nextHtml = '<span class="due-badge ' + dueClass(ns.days) + '">' + dueLabel(ns.days) + '</span>' +
        '<div class="ns-main"><strong>' + escapeHtml(ns.contact.name || "(unnamed contact)") + '</strong>' + (ns.contact.title ? ' · ' + escapeHtml(ns.contact.title) : '') +
        '<div class="ns-sub">' + (nt ? escapeHtml(touchShort(ns.contact, nt)) : escapeHtml(ns.contact.stage || "Not contacted")) + ' · ' + fmtDate(ns.contact.nextFollowUp) + '</div></div>' +
        (readOnly ? "" : '<button type="button" class="btn btn-primary" data-action="crm-log" data-id="' + l.id + '" data-cid="' + ns.contact.id + '">' + (nt ? 'Log touch ' + nt.n : 'Log activity') + '</button>');
    } else {
      var fc = firstContact(l);
      if (fc && (fc.stage || "Not contacted") === "Not contacted") {
        nextHtml = '<span class="due-badge due-soon">Not started</span><div class="ns-main"><strong>Start with ' + escapeHtml(fc.name || "(unnamed contact)") + '</strong>' + (fc.title ? ' · ' + escapeHtml(fc.title) : '') +
          '<div class="ns-sub">' + escapeHtml(nextTouch(fc) ? touchShort(fc, nextTouch(fc)) : "") + '</div></div>' +
          (readOnly ? "" : '<button type="button" class="btn btn-primary" data-action="crm-log" data-id="' + l.id + '" data-cid="' + fc.id + '">Log touch 1</button>');
      } else {
        nextHtml = '<div class="ns-main"><strong>' + ((l.contacts || []).length ? 'No follow-up scheduled' : 'No contacts yet') + '</strong><div class="ns-sub">' +
          ((l.contacts || []).length ? 'Log a touch, or set a follow-up date on a contact below.' : 'Add the person you will reach out to first.') + '</div></div>';
      }
    }

    // Company and roles
    var profile = cardMore ? (l.companyProfile || "—") : (shortText(l.companyProfile, 230) || "—");
    var fit = cardMore ? (l.nearshoreFit || "—") : shortText(l.nearshoreFit, 200);
    var skills = cardMore ? (l.requiredSkills || "") : shortText(l.requiredSkills, 140);
    var hasMore = (l.companyProfile || "").length > 230 || (l.nearshoreFit || "").length > 200 || (l.requiredSkills || "").length > 140;
    var company = '' +
      '<section class="cc-sec"><h3>Company</h3>' +
        '<p class="cc-text">' + escapeHtml(profile) + '</p>' +
        (l.clientInfo && l.clientInfo.linkedinSummary ? '<div class="li-snap"><span class="li-tag">LinkedIn</span> ' + escapeHtml(l.clientInfo.linkedinSummary) +
          (l.clientInfo.linkedinChecked ? ' <span class="li-when">· checked ' + fmtDate(l.clientInfo.linkedinChecked) + '</span>' : '') + '</div>' : '') +
        '<div class="cc-facts">' +
          (l.estSize ? '<span><em>Size</em> ' + escapeHtml(shortText(l.estSize, 60)) + '</span>' : '') +
          (l.endClient ? '<span><em>End client</em> ' + escapeHtml(l.endClient) + '</span>' : '') +
        '</div>' +
        (companyLinkedin(l) || l.website ? '<div class="links">' + linkedinLink(l, "Company LinkedIn") +
          (l.website ? '<a href="' + escapeHtml(l.website) + '" target="_blank" rel="noopener">Company site ↗</a>' : '') + '</div>' : '') +
        (fit ? '<h4>Nearshore fit</h4><p class="cc-text">' + escapeHtml(fit) + '</p>' : '') +
        (hasMore ? '<button type="button" class="btn-link" data-action="card-more">' + (cardMore ? 'Show less' : 'Show full details') + '</button>' : '') +
      '</section>' +
      renderRolesSection(l, skills);

    var isWon = l.status === "Won";
    inClientCard = true;
    var people;
    try { people = renderContactsPanel(l).replace('<h4>Contacts</h4>', ''); } finally { inClientCard = false; }
    return '' +
      '<div class="client-card">' +
        '<div class="cc-back"><button type="button" class="btn btn-sm" data-action="crm-back">← All prospects</button>' +
          (readOnly ? "" : '<button type="button" class="btn-link" data-action="crm-remove" data-id="' + l.id + '">Remove from CRM</button>') + '</div>' +
        '<header class="cc-head">' +
          '<div><h2>' + escapeHtml(l.company) + '</h2><div class="cc-sub">Saved ' + fmtDate(l.crmSavedAt) + (l.estSize ? ' · ' + escapeHtml(shortText(l.estSize, 40)) : '') + (companyLinkedin(l) ? ' · ' + linkedinLink(l) : '') + ' ' + painChip(l) + '</div>' +
            (l.status === "Won" ? renderWonBy(l) : '') + '</div>' +
          (readOnly ? '' : '<button type="button" class="btn btn-sm pin-add-btn" data-action="pin-open" data-id="' + l.id + '">+ Pin a note</button>') +
        '</header>' +
        renderPinnedNotes(l) +
        (unseenAlerts(l).length ? '<section class="nr-panel" aria-label="New roles posted">' +
          '<div class="nr-head"><span class="cc-lbl">New role' + (unseenAlerts(l).length === 1 ? '' : 's') + ' posted recently</span>' +
          (unseenAlerts(l).length > 1 && !readOnly ? '<button type="button" class="btn-link" data-action="alert-seen" data-id="' + l.id + '">Mark all as seen</button>' : '') + '</div>' +
          unseenAlerts(l).map(function (a) { return renderAlertLine(l, a, true); }).join("") +
        '</section>' : '') +
        '<div class="cc-controls">' +
          '<div class="cc-ctl"><div class="cc-lbl">Status</div><div class="seg-wrap">' + statusHtml + '</div></div>' +
          '<div class="cc-ctl"><div class="cc-lbl">Priority</div>' + prioHtml + '</div>' +
        '</div>' +
        renderMilestones(l) +
        '<div class="cc-next"><div class="cc-lbl">Next step</div><div class="ns-row">' + nextHtml + '</div></div>' +
        (isWon ? renderAccountPanel(l) : '') +
        '<div class="cc-grid">' +
          '<div class="cc-main">' +
            '<section class="cc-sec"><h3>People &amp; outreach plan</h3>' + people + '</section>' +
            renderTimeline(l) +
            renderHistory(l) +
          '</div>' +
          '<aside class="cc-side">' + renderWarmPanel(l, "section") + renderPitchPanel(l, "section") + company +
            '<section class="cc-sec"><h3>Client info</h3>' + renderClientInfoPanel(l).replace('<h4>Client info</h4>', '') + '</section>' +
            '<section class="cc-sec"><h3>Documents</h3>' + renderDocumentsPanel(l).replace('<h4>Documents</h4>', '') + '</section>' +
          '</aside>' +
        '</div>' +
        (isWon ? '<section class="cc-sec cc-wide">' + renderCandidatesPanel(l) + '</section>' : '') +
      '</div>';
  }

  // Who won the client, shown at the top of a Won company's card; set automatically, editable.
  function teamNames() {
    var seen = {}, out = [];
    function add(v) { var n = whoName(v) === "you" ? (currentUser && currentUser.name) || v : whoName(v); if (n && !seen[n.toLowerCase()]) { seen[n.toLowerCase()] = 1; out.push(n); } }
    if (currentUser) add(currentUser.name || currentUser.email);
    state.leads.forEach(function (x) {
      if (x.wonBy) add(x.wonBy);
      (x.notes || []).forEach(function (n) { if (n.author && n.author.indexOf("@") !== -1) add(n.author); });
      (x.contacts || []).forEach(function (c) { if (c.owner) add(c.owner); if (c.addedBy && c.addedBy.indexOf("@") !== -1) add(c.addedBy); });
    });
    return out.sort();
  }
  function renderWonBy(l) {
    if (wonEdit === l.id && !readOnly) {
      return '<div class="cc-won"><label>Won by <input type="text" list="team-names" value="' + escapeHtml(whoName(l.wonBy) === "you" ? (currentUser && currentUser.name) || l.wonBy : whoName(l.wonBy)) + '" data-action="won-by" data-id="' + l.id + '" aria-label="Who won this client"></label>' +
        '<datalist id="team-names">' + teamNames().map(function (n) { return '<option value="' + escapeHtml(n) + '">'; }).join("") + '</datalist>' +
        '<button type="button" class="btn-link" data-action="won-cancel">Cancel</button></div>';
    }
    var who = whoName(l.wonBy);
    return '<div class="cc-won"><span class="won-badge">Won' + (who ? ' by ' + escapeHtml(who) : '') + '</span>' + (l.wonAt ? '<span class="won-when">' + fmtDate(l.wonAt) + '</span>' : '') +
      (readOnly ? '' : '<button type="button" class="btn-link" data-action="won-edit" data-id="' + l.id + '">' + (who ? 'Change' : 'Add who won it') + '</button>') + '</div>';
  }
  function renderPinnedNotes(l) {
    var pinned = (l.notes || []).map(function (n, i) { return { n: n, i: i }; }).filter(function (x) { return x.n.pinned; });
    var adding = pinOpen === "lead:" + l.id;
    if (!pinned.length && !adding) return '';
    return '<section class="pins" aria-label="Pinned notes">' +
      pinned.map(function (x) {
        return '<div class="pin-note"><div class="pin-text">' + escapeHtml(x.n.text) + '</div>' +
          '<div class="pin-meta">' + fmtDate(x.n.date) + (whoName(x.n.author) ? ' · ' + escapeHtml(whoName(x.n.author)) : '') +
          (readOnly ? '' : '<button type="button" class="btn-link" data-action="note-pin" data-id="' + l.id + '" data-i="' + x.i + '">Unpin</button>') + '</div></div>';
      }).join("") +
      (adding ? '<div class="pin-note pin-new"><textarea id="pin-input-' + escapeHtml(l.id) + '" rows="3" placeholder="A note to keep at the top of this card"></textarea>' +
        '<div class="pin-meta"><button type="button" class="btn btn-sm btn-primary" data-action="pin-save" data-id="' + l.id + '">Pin</button><button type="button" class="btn-link" data-action="pin-cancel">Cancel</button></div></div>' : '') +
    '</section>';
  }

  function renderCrmModal() {
    if (!activityForm) return "";
    var l = findLead(activityForm.leadId);
    var c = findContact(l, activityForm.cid);
    if (!c) return "";
    return '' +
      '<div class="modal-backdrop" data-action="modal-backdrop">' +
        '<div class="modal" role="dialog" aria-modal="true" aria-label="Log activity">' +
          '<h3>Log activity</h3>' +
          '<p class="help" style="margin:0 0 10px">' + escapeHtml(c.name || "(unnamed contact)") + ' · ' + escapeHtml(l.company) + ' · currently <strong>' + escapeHtml(c.stage || "Not contacted") + '</strong></p>' +
          renderActivityForm(l, c) +
        '</div>' +
      '</div>';
  }

  /* ---------------- playbook ---------------- */

  function newPbId() { return "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }

  function findPb(id) {
    for (var i = 0; i < playbook.length; i++) if (playbook[i].id === id) return playbook[i];
    return null;
  }

  function pbSave(item) {
    pbPending++;
    return fetch("/api/playbook/" + encodeURIComponent(item.id), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: item.kind, title: item.title, body: item.body, tag: item.tag })
    }).then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return; }
      if (!res.ok) throw new Error("HTTP " + res.status);
    }).catch(function (err) {
      toast("Couldn't save that: " + (err && err.message ? err.message : "unknown error") + ". Try again.");
    }).then(function () { pbPending--; });
  }

  function pbDelete(id) {
    pbPending++;
    return fetch("/api/playbook/" + encodeURIComponent(id), { method: "DELETE" }).catch(function () {
      toast("Couldn't delete that item. Try again.");
    }).then(function () { pbPending--; });
  }

  function pbAdd(kind) {
    var item = { id: newPbId(), kind: kind, title: "", body: "", tag: kind === "template" ? TEMPLATE_TAGS[0] : "", createdAt: new Date().toISOString() };
    playbook.push(item);
    pbSave(item);
    render();
    var box = document.querySelector('[data-pid="' + item.id + '"][data-field="title"]');
    if (box) box.focus();
  }

  function pbAddNote() {
    var body = (pbDraft.body || "").trim();
    if (!body) { toast("Type or dictate something first."); return; }
    stopDictation();
    var item = { id: newPbId(), kind: "note", title: "", body: body, tag: pbDraft.tag, createdAt: new Date().toISOString() };
    playbook.push(item);
    pbDraft.body = "";
    pbSave(item);
    render();
    toast("Rule saved. Claude follows it from now on.");
  }

  function pbRemove(id) {
    var item = findPb(id);
    if (!item) return;
    var label = item.kind === "note" ? "this rule" : "“" + (item.title || "this item") + "”";
    if (!window.confirm("Delete " + label + "? This can't be undone.")) return;
    playbook = playbook.filter(function (x) { return x.id !== id; });
    pbDelete(id);
    render();
  }

  function pbCopy(id) {
    var item = findPb(id);
    if (!item) return;
    var text = item.body || "";
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast("Copied."); }, function () { toast("Couldn't copy. Select the text and copy it by hand."); });
    } else {
      toast("Couldn't copy. Select the text and copy it by hand.");
    }
  }

  function stopDictation() {
    if (dictation.rec && dictation.on) { try { dictation.rec.stop(); } catch (e) { /* ignore */ } }
    dictation.on = false;
  }

  function toggleDictation() {
    if (!SpeechRec) return;
    if (dictation.on) { stopDictation(); render(); return; }
    var rec = new SpeechRec();
    rec.lang = dictation.lang;
    rec.continuous = true;
    rec.interimResults = true;
    var base = pbDraft.body ? pbDraft.body.replace(/\s+$/, "") + " " : "";
    var finalText = "";
    rec.onresult = function (ev) {
      var interim = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var r = ev.results[i];
        if (r.isFinal) finalText += r[0].transcript + " "; else interim += r[0].transcript;
      }
      pbDraft.body = base + finalText + interim;
      var ta = document.getElementById("pb-draft");
      if (ta) ta.value = pbDraft.body;
    };
    rec.onerror = function (ev) {
      var code = ev && ev.error;
      if (code === "not-allowed" || code === "service-not-allowed") toast("The microphone is blocked. Allow it from the lock icon in your browser's address bar, then try again.");
      else if (code === "no-speech") toast("Didn't hear anything. Try again.");
      else if (code !== "aborted") toast("Dictation stopped (" + code + ").");
    };
    rec.onend = function () {
      var wasOn = dictation.on;
      dictation.on = false;
      pbDraft.body = (base + finalText).replace(/\s+$/, "");
      if (wasOn || view === "playbook") { if (view === "playbook") render(); }
    };
    dictation.rec = rec;
    dictation.on = true;
    try { rec.start(); } catch (e) { dictation.on = false; toast("Couldn't start the microphone."); }
    render();
  }

  function micIcon() {
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  }

  function fmtIsoDay(iso) {
    var d = iso ? new Date(iso) : null;
    if (!d || isNaN(d.getTime())) return "";
    return fmtDate(d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()));
  }

  function renderPbCard(item, opts) {
    var d = readOnly ? " disabled" : "";
    function f(field) { return 'data-action="pb-edit" data-field="' + field + '" data-pid="' + item.id + '"' + d; }
    var head = '';
    if (item.kind === "note") {
      head = '<span class="pb-tagpill">' + escapeHtml(item.tag || "Note") + '</span><span class="pb-date">' + escapeHtml(fmtIsoDay(item.createdAt)) + '</span>' + (item.title ? '<strong>' + escapeHtml(item.title) + '</strong>' : '');
    } else {
      head = '<input class="pb-title" type="text" placeholder="' + escapeHtml(opts.titlePlaceholder) + '" value="' + escapeHtml(item.title) + '" ' + f("title") + '>';
      if (item.kind === "template") {
        var tags = TEMPLATE_TAGS.slice();
        if (item.tag && tags.indexOf(item.tag) === -1) tags.push(item.tag);
        head += '<select class="mini" ' + f("tag") + ' aria-label="Which touch is this for">' + tags.map(function (t) { return '<option value="' + escapeHtml(t) + '"' + (item.tag === t ? " selected" : "") + '>' + escapeHtml(t) + '</option>'; }).join("") + '</select>';
      }
    }
    return '' +
      '<div class="pb-card">' +
        '<div class="pb-head">' + head +
          '<span class="pb-actions">' +
            (item.kind === "note" ? "" : '<button type="button" class="btn btn-sm" data-action="pb-copy" data-pid="' + item.id + '">Copy</button>') +
            (readOnly ? "" : '<button type="button" class="btn btn-ghost btn-sm" data-action="pb-delete" data-pid="' + item.id + '" aria-label="Delete">✕</button>') +
          '</span>' +
        '</div>' +
        '<textarea class="pb-body" rows="' + Math.min(14, Math.max(3, Math.ceil((item.body || "").length / 110) + (String(item.body || "").match(/\n/g) || []).length)) + '" placeholder="' + escapeHtml(opts.bodyPlaceholder) + '" ' + f("body") + '>' + escapeHtml(item.body) + '</textarea>' +
      '</div>';
  }

  function renderPlaybook() {
    var notes = playbook.filter(function (x) { return x.kind === "note"; }).slice().sort(function (a, b) { return (b.createdAt || "").localeCompare(a.createdAt || ""); });
    var objections = playbook.filter(function (x) { return x.kind === "objection"; });
    var templates = playbook.filter(function (x) { return x.kind === "template"; });
    var tagOpts = NOTE_TAGS.map(function (t) { return '<option value="' + t + '"' + (pbDraft.tag === t ? " selected" : "") + '>' + t + '</option>'; }).join("");
    var langOpts = [["en-US", "English"], ["es-ES", "Español"]].map(function (l) { return '<option value="' + l[0] + '"' + (dictation.lang === l[0] ? " selected" : "") + '>' + l[1] + '</option>'; }).join("");
    var mic = SpeechRec
      ? '<button type="button" class="btn btn-sm mic-btn' + (dictation.on ? ' mic-on' : '') + '" data-action="pb-dictate" aria-pressed="' + dictation.on + '">' + micIcon() + (dictation.on ? ' Stop dictating' : ' Dictate') + '</button>' +
        '<select class="mini" data-action="pb-lang" aria-label="Dictation language"' + (dictation.on ? " disabled" : "") + '>' + langOpts + '</select>'
      : '<span class="help" style="margin:0">Dictation isn\'t available in this browser. Try Chrome, Edge or Safari, or use your keyboard\'s built-in dictation in the box.</span>';
    var form = readOnly ? "" : '' +
      '<div class="pb-form">' +
        '<textarea id="pb-draft" class="pb-body" rows="4" data-action="pb-draft" aria-label="New rule" placeholder="Type or dictate a new rule, or something you learned…">' + escapeHtml(pbDraft.body) + '</textarea>' +
        '<div class="pb-form-row">' + mic +
          '<select class="mini" data-action="pb-tag" aria-label="Note type">' + tagOpts + '</select>' +
          '<button type="button" class="btn btn-sm btn-primary" data-action="pb-add-note">Add rule</button>' +
          (dictation.on ? '<span class="pb-listening">Listening…</span>' : '') +
        '</div>' +
      '</div>';
    return '' +
      '<div class="pb-top"><h2>How Claude writes for me</h2><p class="help">Claude reads this page for the morning scan and the Sunday LinkedIn posts. Change anything here and it follows the new version next time. Changes save by themselves.</p></div>' +
      '<div class="crm-section"><h3>Rules</h3>' +
        '<p class="help" style="margin:0 0 10px">Who to contact first, and anything else Claude should always keep in mind.</p>' +
        '<div class="pb-list">' + (notes.length ? notes.map(function (n) { return renderPbCard(n, { bodyPlaceholder: "Rule" }); }).join("") : '<div class="ag-empty">No rules yet.</div>') + '</div>' +
        form +
      '</div>' +
      '<div class="crm-section"><h3>Example messages</h3>' +
        '<p class="help" style="margin:0 0 10px">Messages that sound like you. Claude copies their style.</p>' +
        '<div class="pb-list">' + (templates.length ? templates.map(function (t) { return renderPbCard(t, { titlePlaceholder: "Name", bodyPlaceholder: "Message text" }); }).join("") : '<div class="ag-empty">No examples yet.</div>') + '</div>' +
        (readOnly ? "" : '<button type="button" class="btn btn-sm" data-action="pb-add" data-kind="template">+ Add example</button>') +
      '</div>' +
      '<div class="crm-section"><h3>Answers to objections</h3>' +
        '<p class="help" style="margin:0 0 10px">When a client says one of these, Radar shows your answer next to their reply. Lines starting with TODO are never shown there.</p>' +
        '<div class="pb-list">' + (objections.length ? objections.map(function (o) { return renderPbCard(o, { titlePlaceholder: "What they say", bodyPlaceholder: "How to answer" }); }).join("") : '<div class="ag-empty">No answers yet.</div>') + '</div>' +
        (readOnly ? "" : '<button type="button" class="btn btn-sm" data-action="pb-add" data-kind="objection">+ Add an answer</button>') +
      '</div>';
  }

  function loadPlaybook() {
    return fetch("/api/playbook").then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return null; }
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (items) {
      if (!items || pbPending > 0) return;
      if (JSON.stringify(items) !== JSON.stringify(playbook)) {
        playbook = items;
        var a = document.activeElement;
        var typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
        if (view === "playbook" && !typing && !dictation.on) render();
      }
    }).catch(function () { /* the playbook is optional; leads keep working without it */ });
  }

  /* ---------------- Pitch a candidate: lead with one cleared person for one open role ---------------- */

  var RO = window.RadarOutreach;
  var pitch = null;                   // the open pitch: { leadId, roleKey, talentId, contactId, edits }
  function firstName(c) { var n = c && String(c.name || "").trim(); return n ? n.split(/\s+/)[0] : "them"; }

  function pitchRoles(l) {
    return RO.openRoles(l).sort(function (a, b) { return (RO.roleStart(a) || "9999").localeCompare(RO.roleStart(b) || "9999"); });
  }
  // People Radar may suggest messages for: not a colleague's contact, not someone who said no.
  function pitchContacts(l) {
    return (l.contacts || []).filter(function (c) { return !c.owner && c.stage !== "Not interested"; });
  }
  function bestPitch(l) {
    var roles = pitchRoles(l);
    var best = null;
    roles.forEach(function (r) {
      var m = RO.matchCandidates(l, r, talent);
      if (m.list[0] && (!best || m.list[0].score > best.match.score)) best = { role: r, match: m.list[0], heldBack: m.heldBack };
    });
    return { roles: roles, best: best };
  }

  function openPitch(leadId, roleKey) {
    var l = findLead(leadId);
    if (!l) return;
    var bp = bestPitch(l);
    var role = bp.roles.filter(function (r) { return r.key === roleKey; })[0] || (bp.best ? bp.best.role : bp.roles[0]);
    var cs = pitchContacts(l);
    var fc = firstContact(l);
    var c = cs.filter(function (x) { return x.isPrimary; })[0] || (fc && cs.indexOf(fc) !== -1 ? fc : cs[0]);
    var m = role ? RO.matchCandidates(l, role, talent) : { list: [] };
    pitch = { leadId: leadId, roleKey: role ? role.key : "", talentId: m.list[0] ? m.list[0].talent.id : "", contactId: c ? c.id : "", edits: {} };
  }

  function pitchContext() {
    var l = pitch && findLead(pitch.leadId);
    if (!l) return null;
    var roles = pitchRoles(l);
    var role = roles.filter(function (r) { return r.key === pitch.roleKey; })[0] || roles[0] || null;
    var m = role ? RO.matchCandidates(l, role, talent) : { list: [], heldBack: 0 };
    var hit = m.list.filter(function (x) { return x.talent.id === pitch.talentId; })[0] || m.list[0] || null;
    var cs = pitchContacts(l);
    var c = cs.filter(function (x) { return x.id === pitch.contactId; })[0] || null;
    var drafts = role && hit ? RO.pitchDrafts({ lead: l, role: role, talent: hit.talent, contact: c, today: todayStr() }) : null;
    if (drafts) Object.keys(pitch.edits).forEach(function (k) { if (pitch.edits[k] !== undefined) drafts[k] = pitch.edits[k]; });
    return { lead: l, roles: roles, role: role, match: m, hit: hit, contacts: cs, contact: c, drafts: drafts };
  }

  function roleOpenText(r) {
    var s = RO.roleStart(r);
    var d = s ? RO.daysBetween(s, todayStr()) : null;
    return d === null ? "date unknown" : d <= 0 ? "posted today" : "open " + d + " day" + (d === 1 ? "" : "s");
  }

  // The short panel on a company: who Radar would pitch, and the button that drafts it.
  function renderPitchPanel(l, wrapTag) {
    if (DEAD_STATUSES.indexOf(l.status) !== -1) return "";
    var bp = bestPitch(l);
    var body;
    if (!bp.roles.length) body = '<p class="pt-muted">No open role on file, so there is nothing specific to pitch against.</p>';
    else if (!bp.best) {
      var held = RO.matchCandidates(l, bp.roles[0], talent).heldBack;
      body = '<p class="pt-muted">No candidate who is cleared to share fits ' + escapeHtml(RO.cleanTitle(bp.roles[0].title)) + '.' +
        (held ? ' ' + held + ' good match' + (held === 1 ? " isn't" : "es aren't") + ' cleared yet: tick "OK to share" in Talent once they agree.' : '') + '</p>';
    } else {
      var h = bp.best.match.talent;
      var weakFit = bp.best.match.score < 50;
      body = '<div class="pt-best"><span class="pt-score mono' + (weakFit ? ' pt-weak' : '') + '" title="Match score">' + bp.best.match.score + '</span>' +
        '<div><strong>' + escapeHtml(RO.candidateFacts(h, bp.best.role).candRole) + '</strong> for <em>' + escapeHtml(RO.cleanTitle(bp.best.role.title)) + '</em>' +
        '<div class="pt-sub">' + (weakFit ? '<span class="pt-gap">Weak fit. </span>' : '') + escapeHtml(bp.best.match.reasons.join(" · ")) + '</div></div></div>' +
        (readOnly ? '' : '<button type="button" class="btn btn-sm btn-primary" data-action="pitch-open" data-id="' + l.id + '" data-rk="' + escapeHtml(bp.best.role.key) + '">Draft the pitch</button>');
    }
    var inner = '<div class="pt-panel' + (wrapTag === "section" ? ' pt-flat' : '') + '"><div class="pt-head"><span class="cc-lbl">Pitch a candidate</span></div>' + body + '</div>';
    return wrapTag === "section" ? '<section class="cc-sec">' + inner + '</section>' : inner;
  }

  function renderPitchModal() {
    var x = pitchContext();
    if (!x) return "";
    var l = x.lead;
    function sel(action, opts, cur) {
      return '<select data-action="' + action + '">' + opts.map(function (o) { return '<option value="' + escapeHtml(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + escapeHtml(o[1]) + '</option>'; }).join("") + '</select>';
    }
    function box(key, label, rows, extra) {
      return '<div class="pt-draft"><div class="pt-draft-head"><label>' + label + '</label>' +
        '<span class="pt-acts"><button type="button" class="btn btn-sm" data-action="pitch-copy" data-key="' + key + '">Copy</button>' + (extra || '') + '</span></div>' +
        '<textarea rows="' + rows + '" data-action="pitch-edit" data-key="' + key + '">' + escapeHtml(x.drafts[key]) + '</textarea></div>';
    }
    var body = "";
    if (!x.role) body = '<p class="help">' + escapeHtml(l.company) + ' has no open role on file. Add the role in New leads first.</p>';
    else if (!x.hit) {
      body = '<p class="help">Nobody who is cleared to share matches this role.' + (x.match.heldBack ? ' ' + x.match.heldBack + ' good match' + (x.match.heldBack === 1 ? " is" : "es are") + ' waiting to be cleared: tick "OK to share" on their Talent profile once they have agreed.' : '') + '</p>';
    }
    var head = '' +
      '<div class="pt-grid">' +
        '<div><label>Open role</label>' + (x.roles.length ? sel("pitch-role", x.roles.map(function (r) { return [r.key, RO.cleanTitle(r.title) + " · " + roleOpenText(r)]; }), x.role && x.role.key) : '<p class="pt-muted">None</p>') + '</div>' +
        '<div><label>Candidate (cleared to share)</label>' + (x.match.list.length ? sel("pitch-talent", x.match.list.map(function (m) { return [m.talent.id, m.score + " · " + RO.candidateFacts(m.talent, x.role).candRole]; }), x.hit && x.hit.talent.id) : '<p class="pt-muted">None cleared</p>') + '</div>' +
        '<div><label>To</label>' + (x.contacts.length ? sel("pitch-contact", [["", "Choose a person"]].concat(x.contacts.map(function (c) { return [c.id, (c.name || "(unnamed)") + (c.title ? " · " + c.title : "") + (c.email ? "" : " · no email")]; })), x.contact ? x.contact.id : "") : '<p class="pt-muted">No contacts yet</p>') + '</div>' +
      '</div>';
    if (x.hit) {
      var notes = [];
      if (x.hit.reasons.length) notes.push('Why: ' + escapeHtml(x.hit.reasons.join(" · ")));
      if (x.hit.gaps.length) notes.push('<span class="pt-gap">Check: ' + escapeHtml(x.hit.gaps.join("; ")) + '</span>');
      var wr = RO.warmRoute(l);
      if (wr.needsCheck) notes.push('<span class="pt-gap">Warm route not checked: look for a mutual connection or an introducer before sending this cold.</span>');
      else if (wr.askFirst) notes.push('<span class="pt-gap">' + escapeHtml(wr.introducer || "Someone") + ' could introduce you: ask for the intro first.</span>');
      if (x.match.heldBack) notes.push(x.match.heldBack + ' other good match' + (x.match.heldBack === 1 ? " isn't" : "es aren't") + ' cleared to share, so ' + (x.match.heldBack === 1 ? "isn't" : "aren't") + ' offered.');
      if (!x.contact) notes.push('<span class="pt-gap">Choose who it goes to; the drafts say [Name] until you do.</span>');
      else if (!x.drafts.hasEmail) notes.push('<span class="pt-gap">No email for ' + escapeHtml(firstName(x.contact)) + ' yet (use Find email on their contact card), so the LinkedIn message below is written as the first touch.</span>');
      if (x.drafts.leaks.length) notes.push('<span class="pt-gap">Removed something that identified the candidate from the draft. Check the profile headline in Talent.</span>');
      if (x.drafts.emailWords > 80) notes.push('<span class="pt-gap">The email is ' + x.drafts.emailWords + ' words; the plan says under 80.</span>');
      var p = x.hit.talent.profile || {};
      var hasPdf = !!(p.headline || p.summary);
      body = '<p class="pt-notes">' + notes.join('<br>') + '</p>' +
        '<div class="pt-draft"><div class="pt-draft-head"><label>Email subject</label><span class="pt-acts"><button type="button" class="btn btn-sm" data-action="pitch-copy" data-key="subject">Copy</button></span></div>' +
        '<input type="text" data-action="pitch-edit" data-key="subject" value="' + escapeHtml(x.drafts.subject) + '"></div>' +
        box("email", "Email · day 1", 6, x.contact ? '<button type="button" class="btn btn-sm btn-primary" data-action="pitch-log" data-key="email">Log as sent</button>' : '') +
        box("linkedin", x.drafts.hasEmail ? "LinkedIn message · day 3" : "LinkedIn message · first touch", 3, x.contact ? '<button type="button" class="btn btn-sm btn-primary" data-action="pitch-log" data-key="linkedin">Log as sent</button>' : '') +
        box("followup", "Follow-up · day 7, with the profile PDF attached", 2, x.contact ? '<button type="button" class="btn btn-sm" data-action="pitch-log" data-key="followup">Log as sent</button>' : '') +
        box("close", "Close · day 10", 2, x.contact ? '<button type="button" class="btn btn-sm" data-action="pitch-log" data-key="close">Log as sent</button>' : '') +
        '<div class="pt-foot">' +
          (hasPdf ? '<a class="btn btn-sm" href="/api/talent/' + encodeURIComponent(x.hit.talent.id) + '/profile.pdf" target="_blank" rel="noopener">Open the one-page profile PDF ↗</a>' : '<span class="pt-gap">No anonymised profile yet for this candidate, so there is no PDF to send.</span>') +
        '</div>';
    }
    return '' +
      '<div class="modal-backdrop" data-action="pitch-backdrop">' +
        '<div class="modal pt-modal" role="dialog" aria-modal="true" aria-label="Pitch a candidate">' +
          '<h3>Pitch a candidate · ' + escapeHtml(l.company) + '</h3>' +
          '<p class="help" style="margin:0 0 10px">Radar only drafts. Copy a message, send it yourself, then press <em>Log as sent</em>. The drafts never include the candidate\'s name or contact details.</p>' +
          head + body +
          '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="pitch-close">Close</button></div>' +
        '</div>' +
      '</div>';
  }

  function copyText(text, msg) {
    var done = function () { toast(msg || "Copied."); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { toast("Couldn't copy automatically. Select the text and copy it."); });
    else toast("Couldn't copy automatically. Select the text and copy it.");
  }

  function pitchCopy(key) {
    var x = pitchContext();
    if (!x || !x.drafts) return;
    var text = key === "email" && x.contact && x.contact.email ? x.drafts.email : x.drafts[key];
    copyText(text, key === "subject" ? "Subject copied." : "Copied. Send it yourself, then press Log as sent.");
  }

  // Hands over to the normal Log activity form, filled in, so stages, follow-ups and the outreach
  // plan move on exactly as for any other touch.
  function pitchLog(key) {
    var x = pitchContext();
    if (!x || !x.drafts || !x.contact) return;
    var channel = key === "linkedin" ? "LinkedIn message" : "Email";
    var label = { email: "email", linkedin: "LinkedIn message", followup: "profile follow-up", close: "close" }[key];
    var text = (key === "email" ? "Subject: " + x.drafts.subject + "\n\n" : "") + x.drafts[key];
    var ref = RO.candidateFacts(x.hit.talent, x.role).candRole;
    pitch = null;
    openActivityForm(x.lead.id, x.contact.id);
    if (!activityForm) return;
    Object.assign(activityForm, { type: channel, direction: "Outbound", summary: "Candidate pitch (" + label + "): " + ref + " for " + RO.cleanTitle(x.role.title) + "\n\n" + text, msgType: "Candidate pitch" });
    applyFormDefaults(x.contact);
  }

  /* ---------------- Pain score and the weekly target list ---------------- */

  var targetsShown = 10;

  function painOf(l) { return RO.painScore(l, todayStr()); }
  function painChip(l, p) {
    p = p || painOf(l);
    if (!p.openRoles || !p.score) return "";
    return '<span class="pain-chip pain-' + p.level.toLowerCase() + '" title="' + escapeHtml("Hiring pain: " + p.reasons.join("; ")) + '">Pain ' + p.score + '</span>';
  }

  function renderTargets() {
    var r = RO.rankTargets(state.leads, todayStr());
    var list = r.list.slice(0, targetsShown);
    var high = r.list.filter(function (x) { return x.pain.level === "High"; }).length;
    var rows = list.map(function (x, i) {
      var l = x.lead, p = x.pain;
      var bp = bestPitch(l);
      var weak = bp.best && bp.best.match.score < 50;
      var cand = bp.best ? '<div class="tg-cand"><span class="pt-score mono' + (weak ? ' pt-weak' : '') + '">' + bp.best.match.score + '</span><span>' + escapeHtml(RO.candidateFacts(bp.best.match.talent, bp.best.role).candRole) + (weak ? ' <em class="pt-gap">(weak fit)</em>' : '') + '</span></div>' +
          (readOnly ? '' : '<button type="button" class="btn btn-sm' + (weak ? '' : ' btn-primary') + '" data-action="pitch-open"" data-id="' + l.id + '" data-rk="' + escapeHtml(bp.best.role.key) + '">Draft the pitch</button>')
        : '<span class="cl-muted">No cleared match' + (bp.roles.length && RO.matchCandidates(l, bp.roles[0], talent).heldBack ? ' (one waiting to be cleared)' : '') + '</span>';
      var fc = firstContact(l);
      var who = fc ? escapeHtml(fc.name || "(unnamed)") + '<div class="tg-sub">' + escapeHtml(fc.stage || "Not contacted") + (fc.email ? '' : ' · no email') + '</div>' : '<span class="cl-muted">No contacts yet</span>';
      return '<tr>' +
        '<td class="mono tg-n">' + (i + 1) + '</td>' +
        '<td><button type="button" class="btn-link tg-co" data-action="goto-lead" data-id="' + l.id + '">' + escapeHtml(l.company) + '</button>' +
          (l.inCrm ? '<span class="tg-crm">CRM</span>' : '') +
          '<div class="tg-sub">' + escapeHtml(p.reasons.join(" · ")) + '</div></td>' +
        '<td>' + painChip(l, p) + '</td>' +
        '<td class="tg-warm">' + warmChip(l) + (readOnly || !RO.warmRoute(l).needsCheck ? '' : '<div><button type="button" class="btn-link" data-action="wr-quick" data-id="' + l.id + '" data-value="none">No route</button> · <button type="button" class="btn-link" data-action="goto-lead" data-id="' + l.id + '">Add one</button></div>') + '</td>' +
        '<td class="tg-who">' + who + '</td>' +
        '<td class="tg-pitch">' + cand + '</td>' +
      '</tr>';
    }).join("");
    return '' +
      '<div class="tg-intro"><h2>This week\'s targets</h2>' +
      '<p class="help">Companies ranked by hiring pain: how long a role has been open, how often it was reposted, and how many similar roles are open at once. Pick about 10 on Monday, match a cleared candidate to each, and lead with that person. ' +
      'Leaves out clients, companies already in conversation, closed companies and companies with no open role' + (r.skipped.colleague ? ', and ' + r.skipped.colleague + ' where a colleague looks after a contact' : '') + '.</p></div>' +
      '<div class="stats">' +
        '<div class="stat"><div class="num mono">' + r.list.length + '</div><div class="lbl">Companies with open roles</div></div>' +
        '<div class="stat' + (high ? ' stat-highlight' : '') + '"><div class="num mono">' + high + '</div><div class="lbl">High pain (50+)</div></div>' +
        '<div class="stat"><div class="num mono">' + r.list.filter(function (x) { return x.pain.days >= 30; }).length + '</div><div class="lbl">A role open 30+ days</div></div>' +
        '<div class="stat"><div class="num mono">' + r.list.filter(function (x) { return RO.warmRoute(x.lead).needsCheck; }).length + '</div><div class="lbl">Warm route not checked</div></div>' +
        '<div class="stat"><div class="num mono">' + RO.introsAsked(state.leads, todayStr(), 28) + '</div><div class="lbl">Intros asked, last 4 weeks</div></div>' +
      '</div>' +
      (list.length ? '<div class="table-wrap tg-table"><table><thead><tr><th>#</th><th>Company and why</th><th>Pain</th><th>Warm route</th><th>First contact</th><th>Best cleared candidate</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<div class="empty">No companies with an open role to target right now.</div>') +
      (r.list.length > targetsShown ? '<div style="margin-top:10px"><button type="button" class="btn btn-sm" data-action="targets-more">Show ' + Math.min(10, r.list.length - targetsShown) + ' more</button></div>' : '');
  }

  /* ---------------- Warm routes: check for an introduction before any cold message ---------------- */

  var warmEdit = null;                // { leadId, f } while the warm route form is open
  var warmBusy = 0;

  function warmChip(l) {
    var w = RO.warmRoute(l);
    var cls = w.needsCheck ? "wr-check" : w.askFirst ? "wr-ask" : (w.status === "asked" || w.status === "introduced") ? "wr-good" : "wr-done";
    var text = w.needsCheck ? "Check warm route" : w.askFirst ? "Ask for the intro" : w.label;
    return '<span class="wr-chip ' + cls + '" title="' + escapeHtml(w.label + (w.introducer ? " · via " + w.introducer : "") + (w.mutuals ? " · mutuals: " + w.mutuals : "")) + '">' + escapeHtml(text) + '</span>';
  }

  function introducers() {
    var seen = {}, out = [];
    function add(n) { n = String(n || "").trim(); if (n && !seen[n.toLowerCase()]) { seen[n.toLowerCase()] = 1; out.push(n); } }
    ["Brian", "Offprem"].forEach(add);
    state.leads.forEach(function (l) { if (l.warmRoute && l.warmRoute.introducer) add(l.warmRoute.introducer); (l.contacts || []).forEach(function (c) { if (c.owner) add(c.owner); }); });
    return out;
  }

  function renderWarmPanel(l, wrapTag) {
    if (["Won", "Lost", "Not a Fit"].indexOf(l.status) !== -1 && !(l.warmRoute && l.warmRoute.status)) return "";
    var w = RO.warmRoute(l);
    var body;
    if (warmEdit && warmEdit.leadId === l.id && !readOnly) {
      var f = warmEdit.f;
      body = '<div class="wr-form">' +
        '<label>Status<select data-action="wr-field" data-key="status">' + RO_WARM_ORDER.map(function (k) { return '<option value="' + k + '"' + (f.status === k ? ' selected' : '') + '>' + escapeHtml(RO.WARM_LABELS[k]) + '</option>'; }).join("") + '</select></label>' +
        '<label>Mutual connections<textarea rows="2" data-action="wr-field" data-key="mutuals" placeholder="Names from LinkedIn\'s mutual connections, e.g. Ana Ruiz (ex-colleague of their VP)">' + escapeHtml(f.mutuals) + '</textarea></label>' +
        '<label>Who could introduce<input type="text" list="wr-people" data-action="wr-field" data-key="introducer" value="' + escapeHtml(f.introducer) + '" placeholder="e.g. Brian, Offprem, a placed consultant"></label>' +
        '<datalist id="wr-people">' + introducers().map(function (n) { return '<option value="' + escapeHtml(n) + '">'; }).join("") + '</datalist>' +
        '<label>Intro asked on<input type="date" data-action="wr-field" data-key="askedAt" value="' + escapeHtml(f.askedAt) + '"></label>' +
        '<label>Note<textarea rows="2" data-action="wr-field" data-key="note" placeholder="What you asked, what they said">' + escapeHtml(f.note) + '</textarea></label>' +
        '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="wr-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-action="wr-save" data-id="' + l.id + '">Save</button></div>' +
      '</div>';
    } else {
      var lines = [];
      if (w.mutuals) lines.push('<div><em>Mutuals</em> ' + escapeHtml(w.mutuals) + '</div>');
      if (w.introducer) lines.push('<div><em>Could introduce</em> ' + escapeHtml(w.introducer) + '</div>');
      if (w.askedAt) lines.push('<div><em>Intro asked</em> ' + fmtDate(w.askedAt) + '</div>');
      if (w.note) lines.push('<div class="wr-note">' + escapeHtml(w.note) + '</div>');
      if (w.checkedAt) lines.push('<div class="wr-when">Checked ' + fmtDate(w.checkedAt) + (whoName(w.checkedBy) ? ' by ' + escapeHtml(whoName(w.checkedBy)) : '') + '</div>');
      var tip = w.needsCheck ? '<p class="wr-tip">Before any cold message: look at mutual connections on LinkedIn, and ask whether Brian, Offprem or a placed consultant knows someone there.</p>'
        : w.askFirst ? '<p class="wr-tip">There is a route: ask ' + escapeHtml(w.introducer || "them") + ' for the intro before writing cold.</p>' : '';
      body = '<div class="wr-top">' + warmChip(l) + '</div>' + tip + (lines.length ? '<div class="wr-lines">' + lines.join("") + '</div>' : '') +
        (readOnly ? '' : '<div class="wr-acts">' +
          (w.needsCheck ? '<button type="button" class="btn btn-sm" data-action="wr-quick" data-id="' + l.id + '" data-value="none">Checked: no route</button>' : '') +
          (w.askFirst ? '<button type="button" class="btn btn-sm btn-primary" data-action="wr-quick" data-id="' + l.id + '" data-value="asked">I asked for the intro</button>' : '') +
          '<button type="button" class="btn-link" data-action="wr-edit" data-id="' + l.id + '">' + (w.needsCheck ? 'Add mutuals or an introducer' : 'Edit') + '</button></div>');
    }
    var inner = '<div class="pt-panel wr-panel' + (wrapTag === "section" ? ' pt-flat' : '') + '"><div class="pt-head"><span class="cc-lbl">Warm route</span></div>' + body + '</div>';
    return wrapTag === "section" ? '<section class="cc-sec">' + inner + '</section>' : inner;
  }
  var RO_WARM_ORDER = ["unchecked", "none", "found", "asked", "introduced", "declined"];

  function openWarmEdit(leadId) {
    var l = findLead(leadId);
    if (!l) return;
    var w = RO.warmRoute(l);
    warmEdit = { leadId: leadId, f: { status: w.status === "unchecked" && !w.mutuals ? "found" : w.status, mutuals: w.mutuals, introducer: w.introducer, askedAt: w.askedAt, note: w.note } };
  }

  function saveWarm(leadId, patch) {
    var l = findLead(leadId);
    if (!l || readOnly) return;
    warmBusy++;
    fetch("/api/leads/" + encodeURIComponent(leadId) + "/warm-route", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) })
      .then(function (res) {
        if (res.status === 401) { window.location.href = "/auth/login"; return null; }
        return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || ("HTTP " + res.status)); return j; });
      })
      .then(function (j) {
        if (!j) return;
        var cur = findLead(leadId);
        if (cur) cur.warmRoute = j.warmRoute;
        warmEdit = null;
        toast("Warm route saved: " + RO.WARM_LABELS[j.warmRoute.status] + ".");
      })
      .catch(function (err) { toast("Couldn't save the warm route: " + (err && err.message ? err.message : "unknown error")); })
      .finally(function () { warmBusy--; render(); refreshOpenHistory(); });
  }

  /* ---------------- Reply tracking: one click when someone answers, with how it went ---------------- */

  var replyForm = null;               // { leadId, cid, channel, outcome, date, note, suggestionId }
  var OUTCOMES = [["positive", "Positive", "Interested, wants profiles or a call"], ["neutral", "Neutral", "Not now, asked a question, pointed elsewhere"], ["negative", "Negative", "Not interested"]];
  var REPLY_CHANNELS = ["Email", "LinkedIn message", "Call", "Meeting"];

  function outcomeBadge(o) {
    if (!o) return "";
    var label = { positive: "Positive", neutral: "Neutral", negative: "Negative" }[o];
    return label ? '<span class="oc-badge oc-' + o + '">' + label + '</span>' : "";
  }

  function lastOutboundChannel(c) {
    var best = null;
    (c.activities || []).forEach(function (a) { if (a.direction !== "Inbound" && a.type !== "Note" && (!best || (a.date || "") >= (best.date || ""))) best = a; });
    return best && REPLY_CHANNELS.indexOf(best.type) !== -1 ? best.type : (best && best.type === "LinkedIn connection" ? "LinkedIn message" : "Email");
  }

  function openReplyForm(leadId, cid, sug) {
    var l = findLead(leadId), c = findContact(l, cid);
    if (!c) return;
    activityForm = null;
    pitch = null;
    replyForm = { leadId: leadId, cid: cid, channel: sug ? sug.channel : lastOutboundChannel(c), outcome: "", date: sug && sug.date ? sug.date : todayStr(),
      note: sug ? (sug.subject ? (/^re:/i.test(sug.subject) ? "" : "Re: ") + sug.subject : "") + (sug.snippet ? (sug.subject ? "\n" : "") + sug.snippet : "") : "", suggestionId: sug ? sug.id : "" };
  }

  function renderReplyModal() {
    var f = replyForm;
    var l = f && findLead(f.leadId), c = l && findContact(l, f.cid);
    if (!c) return "";
    return '' +
      '<div class="modal-backdrop" data-action="reply-backdrop">' +
        '<div class="modal" role="dialog" aria-modal="true" aria-label="Log a reply">' +
          '<h3>' + escapeHtml(c.name || "This contact") + ' replied</h3>' +
          '<p class="help" style="margin:0 0 10px">' + escapeHtml(l.company) + (f.suggestionId ? ' · found in Gmail' : '') + '. Pick how it went; Radar logs the reply, moves ' + escapeHtml(firstName(c)) + ' on and counts it in Results.</p>' +
          '<div class="oc-pick">' + OUTCOMES.map(function (o) {
            return '<button type="button" class="oc-btn oc-' + o[0] + '" aria-pressed="' + (f.outcome === o[0]) + '" data-action="reply-outcome" data-value="' + o[0] + '"><strong>' + o[1] + '</strong><span>' + o[2] + '</span></button>';
          }).join("") + '</div>' +
          '<div class="activity-form rp-form"><div class="af-grid af-grid-2">' +
            '<div><label>Where</label><select data-action="reply-field" data-key="channel">' + REPLY_CHANNELS.map(function (x) { return '<option' + (f.channel === x ? ' selected' : '') + '>' + x + '</option>'; }).join("") + '</select></div>' +
            '<div><label>Date</label><input type="date" data-action="reply-field" data-key="date" value="' + escapeHtml(f.date) + '"></div>' +
          '</div>' +
          '<div><label>What they said (optional)</label><textarea rows="3" data-action="reply-field" data-key="note">' + escapeHtml(f.note) + '</textarea></div></div>' +
          '<div id="reply-answers" aria-live="polite">' + answersHtml(f.note) + '</div>' +
          '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="reply-cancel">Cancel</button>' +
            '<button type="button" class="btn btn-sm btn-primary" data-action="reply-save"' + (f.outcome ? '' : ' disabled') + '>Save reply</button></div>' +
        '</div>' +
      '</div>';
  }

  // John's saved answers to what this client said (see objections.js). Nothing shows when none fits.
  function answersHtml(text) {
    return window.RadarObjections.match(text, playbook).map(function (o) {
      return '<div class="ob-ans"><div class="ob-lbl">Your answer to “' + escapeHtml(o.title) + '”</div><div class="ob-body">' + escapeHtml(o.answer) + '</div></div>';
    }).join("");
  }

  function saveReply() {
    var f = replyForm;
    var l = f && findLead(f.leadId), c = l && findContact(l, f.cid);
    if (!c || !f.outcome) return;
    var date = isIsoDate(f.date) ? f.date : todayStr();
    var label = { positive: "Positive", neutral: "Neutral", negative: "Negative" }[f.outcome];
    c.activities = c.activities || [];
    c.activities.push({ id: newActId(), type: f.channel, direction: "Inbound", date: date, summary: (f.note || "").trim() || "Replied (" + label.toLowerCase() + ")",
      author: myEmail(), msgType: "Reply", outcome: f.outcome });
    var prev = c.stage || "Not contacted";
    var next = f.outcome === "negative" ? "Not interested" : (STAGE_RANK[prev] >= STAGE_RANK["Replied"] && prev !== "Not interested" ? prev : "Replied");
    if (next !== prev) {
      c.activities.push({ id: newActId(), type: "Note", direction: "Outbound", date: todayStr(), summary: "Stage changed: " + prev + " → " + next + " (" + label.toLowerCase() + " reply)", author: myEmail() });
      c.stage = next;
    }
    c.lastContacted = latestTouchDate(c);
    c.agentFound = false;
    c.nextFollowUp = next === "Not interested" ? "" : (next === "Replied" ? addDays(todayStr(), CADENCE_DAYS["Replied"] || 2) : c.nextFollowUp);
    autoAdvanceLead(l, c.stage);
    if (f.suggestionId) decideReply(l, f.suggestionId, "confirmed");
    replyForm = null;
    persist();
    toast(label + " reply logged for " + (c.name || "the contact") + ".");
  }

  function decideReply(l, sid, how) {
    l.replySuggestions = (l.replySuggestions || []).filter(function (r) { return r.id !== sid; });
    fetch("/api/reply-suggestions/" + encodeURIComponent(sid) + "/" + how, { method: "POST" }).then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return; }
      if (!res.ok) throw new Error("HTTP " + res.status);
    }).catch(function (err) { toast("Couldn't update the Gmail reply: " + (err && err.message ? err.message : "unknown error")); });
  }

  function contactReplySuggestions(l, c) { return (l.replySuggestions || []).filter(function (r) { return r.contactId === c.id; }); }

  function renderReplySuggestion(l, r, withWho) {
    var c = findContact(l, r.contactId);
    return '<div class="rs-item"><div class="rs-text"><span class="rs-tag">Gmail</span> ' +
      (withWho ? '<strong>' + escapeHtml((c && c.name) || r.from) + '</strong> · ' + escapeHtml(l.company) + ' · ' : '') +
      (r.channel === "LinkedIn message" ? 'LinkedIn message' : 'Email') + (r.date ? ' · ' + fmtDate(r.date) : '') +
      (r.subject ? '<div class="rs-sub">' + escapeHtml(r.subject) + '</div>' : '') + (r.snippet ? '<div class="rs-snip">' + escapeHtml(r.snippet) + '</div>' : '') + answersHtml((r.subject || "") + "\n" + (r.snippet || "")) + '</div>' +
      (readOnly || !c ? '' : '<div class="rs-acts"><button type="button" class="btn btn-sm btn-primary" data-action="reply-from-gmail" data-id="' + l.id + '" data-sid="' + escapeHtml(r.id) + '">Log reply</button>' +
        '<button type="button" class="btn-link" data-action="reply-dismiss" data-id="' + l.id + '" data-sid="' + escapeHtml(r.id) + '">Not a reply</button></div>') + '</div>';
  }

  // Every reply the scan found in Gmail that still needs a yes or no, across companies.
  function replyInboxCount() {
    var n = 0;
    state.leads.forEach(function (l) { (l.replySuggestions || []).forEach(function (r) { if (findContact(l, r.contactId)) n++; }); });
    return n;
  }

  function renderReplyInbox() {
    var items = [];
    state.leads.forEach(function (l) { (l.replySuggestions || []).forEach(function (r) { if (findContact(l, r.contactId)) items.push({ l: l, r: r }); }); });
    if (!items.length) return "";
    return '<section class="rs-inbox"><div class="rs-head"><strong>' + items.length + ' possible repl' + (items.length === 1 ? 'y' : 'ies') + ' found in Gmail.</strong> Confirm each so it counts, or mark it as not a reply.</div>' +
      items.slice(0, 12).map(function (x) { return renderReplySuggestion(x.l, x.r, true); }).join("") + '</section>';
  }

  /* ---------------- Outreach results: what gets replies ---------------- */

  var resultsRange = "28";            // "28", "90" or "all"

  function pct(x) { return Math.round(x * 100) + "%"; }

  function renderRateTable(title, rows, keyLabel, hint) {
    if (!rows.length) return "";
    return '<section class="rz-sec"><h3>' + title + '</h3>' + (hint ? '<p class="help">' + hint + '</p>' : '') +
      '<div class="table-wrap"><table class="rz-table"><thead><tr><th>' + keyLabel + '</th><th class="num">Sent</th><th class="num">Replies</th><th class="num">Reply rate</th><th class="num">Positive</th><th class="num">Neutral</th><th class="num">Negative</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var hit = r.touches >= 5 && r.rate >= 0.1;
        return '<tr><td>' + escapeHtml(r.key) + '</td><td class="num mono">' + r.touches + '</td><td class="num mono">' + r.replies + '</td>' +
          '<td class="num mono' + (hit ? ' rz-good' : '') + '">' + pct(r.rate) + (r.touches < 5 ? ' <span class="rz-few" title="Fewer than 5 sent: too few to read much into">few</span>' : '') + '</td>' +
          '<td class="num mono">' + (r.positive || "") + '</td><td class="num mono">' + (r.neutral || "") + '</td><td class="num mono">' + (r.negative || "") + '</td></tr>';
      }).join("") + '</tbody></table></div></section>';
  }

  function renderResults() {
    var since = resultsRange === "all" ? "" : addDays(todayStr(), -Number(resultsRange));
    var s = RO.replyStats(state.leads, since);
    var chips = [["28", "Last 4 weeks"], ["90", "Last 90 days"], ["all", "All time"]].map(function (o) {
      return '<button class="chip" type="button" aria-pressed="' + (resultsRange === o[0]) + '" data-action="results-range" data-value="' + o[0] + '">' + o[1] + '</button>';
    }).join("");
    var target = s.people ? (s.peopleRate >= 0.1 ? '<span class="rz-good">On target</span>' : 'Target: at least 1 reply in 10 people') : '';
    var suspects = s.suspects.length ? '<div class="rz-warn"><strong>' + s.suspects.length + ' outbound touch' + (s.suspects.length === 1 ? ' reads' : 'es read') + ' like a reply.</strong> If the other person wrote it, delete it and log it with ↙ Replied so it counts: ' +
      s.suspects.slice(0, 8).map(function (x) { return '<button type="button" class="btn-link" data-action="goto-lead" data-id="' + x.lead.id + '">' + escapeHtml((x.contact.name || "?") + " · " + x.lead.company) + '</button>'; }).join(", ") + '</div>' : '';
    return '' +
      '<div class="tg-intro"><h2>Outreach results</h2><p class="help">Which messages, channels and touches get answers. A reply counts for the last message sent before it. People marked Replied, Meeting booked or Not interested without a logged reply count at their last touch' + (s.fromStage ? ' (' + s.fromStage + ' here)' : '') + '. Log every reply with ↙ Replied, or confirm the ones found in Gmail, so this stays true.</p></div>' +
      renderReplyInbox() +
      '<div class="chipset rz-range">' + chips + '</div>' +
      '<div class="stats">' +
        '<div class="stat"><div class="num mono">' + s.touches + '</div><div class="lbl">Messages sent</div></div>' +
        '<div class="stat"><div class="num mono">' + s.people + '</div><div class="lbl">People reached</div></div>' +
        '<div class="stat' + (s.peopleRate >= 0.1 ? ' stat-highlight' : '') + '"><div class="num mono">' + (s.people ? pct(s.peopleRate) : "–") + '</div><div class="lbl">Replied (' + s.peopleReplied + ' of ' + s.people + ') · ' + target + '</div></div>' +
        '<div class="stat"><div class="num mono">' + s.positive + '</div><div class="lbl">Positive replies</div></div>' +
        '<div class="stat"><div class="num mono">' + s.meetings + '</div><div class="lbl">Meetings booked</div></div>' +
        '<div class="stat"><div class="num mono">' + RO.introsAsked(state.leads, todayStr(), resultsRange === "all" ? 100000 : Number(resultsRange)) + '</div><div class="lbl">Warm intros asked</div></div>' +
      '</div>' + suspects +
      (s.touches ? (
        renderRateTable("By message type", s.byType, "Message", "Candidate pitches are tagged when logged from Draft the pitch; older touches are read from their summary (Touch 2: First message, InMail…).") +
        renderRateTable("By channel", s.byChannel, "Channel") +
        renderRateTable("By touch number", s.byTouch, "Touch", "1 is the first message a person got from Radar's outreach, 2 the second, and so on.") +
        renderRateTable("By role type", s.byRole, "Role type")
      ) : '<div class="empty">No messages logged in this period.</div>');
  }

  function render() {
    var html = '' +
      home.header() +
      (readOnly ? '<div class="readonly-note">This view is read-only — open the artifact in claude.ai as its owner to edit statuses, notes, and contacts.</div>' : '') +
      renderBackupPanel() +
      home.nav(view) +
      (view === "home" ? home.render() : view === "targets" ? renderTargets() : view === "results" ? renderResults() : view === "pipeline" ? renderCrm() : view === "crm" ? renderClients() : view === "talent" ? renderTalent() : view === "posts" ? renderPosts() : view === "playbook" ? renderPlaybook() : (
      renderNewBanner() +
      renderStats() +
      renderFollowUps() +
      renderCaptureBar() +
      renderPriorities() +
      renderAddForm() +
      renderFilters() +
      renderTable() +
      '<p class="help" style="margin-top:14px">New roles are found automatically by a daily scan and appear here with the NEW tag — use ↻ Refresh to load the latest. To change which roles are searched, edit the Tracking list above.</p>'
      )) +
      ((view === "pipeline" || view === "crm" || (activityForm && !(view === "leads" && expandedId === activityForm.leadId))) ? renderCrmModal() : "") +
      (pitch ? renderPitchModal() : "") +
      (replyForm ? renderReplyModal() : "");
    document.getElementById("app").innerHTML = html;
  }

  /* ---------------- persistence ---------------- */


  function toast(msg) {
    var t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }

  // Saving works like this: every edit marks the data "dirty" and schedules a save. Only ONE save is
  // ever in flight; edits made while it is running are sent in the next save, and an older server
  // response is never allowed to overwrite newer edits that are still on screen.
  var saveTimer = null;
  var saveInFlight = false;
  var dirty = false;
  var pendingSave = false; // true while there are unsaved edits or a save is running

  function userIsEditing() {
    var a = document.activeElement;
    var app = document.getElementById("app");
    return !!(a && app && app.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }

  // opts.noRender: the screen already shows the change (e.g. a text box the user just typed in),
  // so don't rebuild the page — that would steal focus and swallow the click they're about to make.
  function persist(opts) {
    if (!(opts && opts.noRender)) render();
    if (readOnly) { toast("Read-only view — changes aren't saved."); return; }
    dirty = true;
    pendingSave = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 300);
  }

  function flushSave() {
    if (saveInFlight || !dirty) return;
    dirty = false;
    saveInFlight = true;
    fetch("/api/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state)
    }).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (freshState) {
      saveInFlight = false;
      var conflicts = freshState.conflicts || [];
      var freshById = {};
      freshState.leads.forEach(function (fl) { freshById[fl.id] = fl; });
      if (conflicts.length) {
        // Someone else (the Chrome extension, Claude, the morning scan or another tab) changed these
        // companies since this tab loaded them. Their version wins; show it instead of ours.
        state.leads = state.leads.map(function (l) { return conflicts.indexOf(l.id) !== -1 && freshById[l.id] ? freshById[l.id] : l; });
        var names = conflicts.map(function (id) { return freshById[id] ? freshById[id].company : id; });
        toast(names.join(", ") + (names.length === 1 ? " was" : " were") + " updated elsewhere, so the latest version is shown. If your last change there is missing, please make it again.");
      }
      if (dirty) {
        // newer edits exist: keep what's on screen, but carry the new revisions so the next save isn't refused
        state.leads.forEach(function (l) { if (freshById[l.id]) l.rev = freshById[l.id].rev; });
        flushSave();
        return;
      }
      pendingSave = false;
      delete freshState.conflicts;
      state = freshState;
      if (conflicts.length || !userIsEditing()) render();
      refreshOpenHistory();
    }).catch(function (err) {
      saveInFlight = false;
      dirty = true; // keep the edits; they go out with the next save
      toast("Couldn't save: " + (err && err.message ? err.message : "unknown error") + ". Retrying…");
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushSave, 5000);
    });
  }

  /* ---------------- actions ---------------- */

  function setStatus(id, val) {
    var l = findLead(id);
    if (!l) return;
    var wasClosed = isClosedLead(l);
    if (val === "Won" && l.status !== "Won") {
      if (!l.wonBy) l.wonBy = myEmail();
      l.wonAt = todayStr();
    }
    l.status = val;
    if (view === "leads" && !l.inCrm && isClosedLead(l) && !wasClosed) {
      if (expandedId === id) expandedId = null;
      toast(l.company + " moved to “Not a fit or lost” at the bottom of the list.");
    } else if (view === "leads" && !l.inCrm && wasClosed && !isClosedLead(l)) {
      toast(l.company + " is back in the main list.");
    }
    persist();
  }

  function setPriority(id, val) {
    var l = findLead(id);
    if (!l) return;
    l.priority = val;
    persist();
  }

  function addContact(id) {
    var l = findLead(id);
    if (!l) return;
    l.contacts.push({ id: "c" + Date.now().toString(36), name: "", title: "", email: "", phone: "", linkedin: "", roles: [], stage: "Not contacted", nextFollowUp: "", lastContacted: "", sequenceStep: 0, isPrimary: false, addedBy: myEmail(), activities: [] });
    var newId = l.contacts[l.contacts.length - 1].id;
    ctOpen[newId] = true;
    persist();
    var box = document.querySelector('.ct-name-input[data-cid="' + newId + '"]');
    if (box) box.focus();
  }

  function removeContact(id, cid) {
    var l = findLead(id);
    if (!l) return;
    l.contacts = l.contacts.filter(function (c) { return c.id !== cid; });
    persist();
  }

  function toggleContactRole(id, cid, role) {
    var l = findLead(id);
    var c = findContact(l, cid);
    if (!c) return;
    if (!c.roles) c.roles = [];
    var idx = c.roles.indexOf(role);
    if (idx === -1) c.roles.push(role); else c.roles.splice(idx, 1);
    persist();
  }

  /* ---- CRM actions ---- */

  // Sequence step once this activity is saved: an outbound touch counts as one more touch.
  function stepAfterLog(c, f, stageAfter) {
    var step = Math.max(seqStep(c), STAGE_MIN_STEP[stageAfter] || 0);
    if (f.direction !== "Inbound" && f.type !== "Note") step = Math.min(planFor({ stage: stageAfter, email: c.email }).length, seqStep(c) + 1);
    // An InMail sent because a connection request wasn't possible counts as touches 1 and 2.
    if (f.inmailFirst && stageAfter === "Request pending") step = Math.max(step, 2);
    return Math.max(step, STAGE_MIN_STEP[stageAfter] || 0);
  }

  function defaultFollowUp(f, c) {
    var existing = c.nextFollowUp || "";
    if (f.type === "Note") return existing;
    var stageAfter = f.moveStage || c.stage || "Not contacted";
    var base = isIsoDate(f.date) ? f.date : todayStr();
    var cadence = sequenceFollowUp(c, stageAfter, stepAfterLog(c, f, stageAfter), base);
    if (cadence) return cadence;
    // No cadence for this stage (e.g. Meeting booked): drop a stale date, keep a future one.
    return existing && existing > todayStr() ? existing : "";
  }

  function applyFormDefaults(c) {
    var f = activityForm;
    if (!f.stageTouched) f.moveStage = suggestStage(f.type, f.direction, c.stage || "Not contacted");
    if (!f.followTouched) f.followUp = defaultFollowUp(f, c);
  }

  function openActivityForm(id, cid) {
    var l = findLead(id);
    var c = findContact(l, cid);
    if (!c) return;
    var stage = c.stage || "Not contacted";
    var nt = nextTouch(c);
    activityForm = {
      leadId: id, cid: cid,
      type: nt ? touchType(c, nt) : (stage === "Not contacted" ? "LinkedIn connection" : "LinkedIn message"),
      direction: "Outbound", date: todayStr(), summary: nt ? "Touch " + nt.n + ": " + nt.name : "", moveStage: "", followUp: "",
      stageTouched: false, followTouched: false
    };
    // LinkedIn wouldn't allow a connection request, so the first touch is an InMail: after it, the
    // person is on the not-accepted (InMail) route with one last InMail a week later.
    if (stage === "Not contacted" && isInmailDraft(messageDraft(l, c, 1))) {
      Object.assign(activityForm, { type: "LinkedIn message", summary: "Touch 1: InMail (a connection request wasn't possible)",
        moveStage: "Request pending", stageTouched: true, inmailFirst: true });
    }
    applyFormDefaults(c);
  }
  function isInmailDraft(d) { return !!(d && d.meta && d.meta.channel === "inmail"); }

  function submitActivity(id, cid) {
    var f = activityForm;
    var l = findLead(id);
    var c = findContact(l, cid);
    if (!f || !c) return;
    if (!c.activities) c.activities = [];
    var date = isIsoDate(f.date) ? f.date : todayStr();
    c.activities.push({
      id: newActId(),
      type: f.type, direction: f.direction, date: date, summary: (f.summary || "").trim(), author: myEmail(), msgType: f.msgType || "", outcome: f.direction === "Inbound" && f.type !== "Note" ? (f.outcome || "") : ""
    });
    c.lastContacted = latestTouchDate(c);
    if (f.type !== "Note") c.agentFound = false; // you have dealt with this person, so the title was checked
    var newStep = stepAfterLog(c, f, f.moveStage || c.stage || "Not contacted"); // before the stage changes
    if (f.moveStage) c.stage = f.moveStage;
    c.sequenceStep = newStep;
    c.nextFollowUp = isIsoDate(f.followUp) ? f.followUp : "";
    if (c.stage === "Not interested") c.nextFollowUp = "";
    activityForm = null;
    autoAdvanceLead(l, c.stage);
    // Logging a touch uses up the drafts for that touch and earlier ones; drafts for later touches stay.
    leadDrafts(l).filter(function (d) {
      return d.contactId === c.id && d.kind !== "contact" && (d.kind === "reengage" || (d.touch || 0) <= newStep);
    }).forEach(function (d) { closeDraft(d.id, "used"); });
    // Getting back in touch with a CRM company answers its new-role alerts.
    if (f.direction !== "Inbound" && f.type !== "Note" && l.inCrm && unseenAlerts(l).length) markAlertsSeen(l.id);
    persist();
  }

  function removeActivity(id, cid, aid) {
    var l = findLead(id);
    var c = findContact(l, cid);
    if (!c) return;
    c.activities = (c.activities || []).filter(function (a) { return a.id !== aid; });
    c.lastContacted = latestTouchDate(c);
    persist();
  }

  function setContactStage(id, cid, stage) {
    var l = findLead(id);
    var c = findContact(l, cid);
    if (!c) return;
    var prev = c.stage || "Not contacted";
    if (prev === stage) { render(); return; }
    var today = todayStr();
    c.stage = stage;
    c.sequenceStep = seqStageFloor(c, stage);
    if (stage === "Not interested") {
      c.nextFollowUp = "";
    } else {
      var due = !isIsoDate(c.nextFollowUp) || c.nextFollowUp <= today; // nothing scheduled, or already due
      var cadence = sequenceFollowUp(c, stage, seqStep(c), today);
      if (cadence && (due || cadence < c.nextFollowUp)) c.nextFollowUp = cadence; // an earlier nudge wins (e.g. they just accepted)
      else if (!cadence && due) c.nextFollowUp = "";
    }
    if (!c.activities) c.activities = [];
    c.activities.push({ id: newActId(), type: "Note", direction: "Outbound", date: today, summary: "Stage changed: " + prev + " → " + stage, author: myEmail() });
    autoAdvanceLead(l, stage);
    persist();
  }

  function skipTouch(id, cid) {
    var l = findLead(id);
    var c = findContact(l, cid);
    var nt = c && nextTouch(c);
    if (!nt) return;
    var today = todayStr();
    c.activities = c.activities || [];
    c.activities.push({ id: newActId(), type: "Note", direction: "Outbound", date: today, summary: "Skipped touch " + nt.n + " (" + nt.name + ")", author: myEmail() });
    c.sequenceStep = nt.n;
    var nxt = sequenceFollowUp(c, c.stage || "Not contacted", seqStep(c), today);
    if (nxt) c.nextFollowUp = nxt;
    persist();
  }

  function setSeqStep(id, cid, value) {
    var c = findContact(findLead(id), cid);
    if (!c) return;
    var n = parseInt(value, 10);
    if (isNaN(n)) return;
    c.sequenceStep = Math.min(planFor(c).length, Math.max(0, n));
    var nxt = sequenceFollowUp(c, c.stage || "Not contacted", seqStep(c), todayStr());
    if (nxt) c.nextFollowUp = nxt;
    persist();
  }

  function setFollowUp(id, cid, value) {
    var c = findContact(findLead(id), cid);
    if (!c) return;
    c.nextFollowUp = isIsoDate(value) ? value : "";
    persist();
  }

  // The company's LinkedIn page, kept in client info (entered by hand or filled in by Claude).
  function companyLinkedin(l) {
    var u = ((l.clientInfo && l.clientInfo.linkedin) || "").trim();
    return /^https?:\/\/([a-z]+\.)?linkedin\.com\//i.test(u) ? u : "";
  }

  function linkedinLink(l, label) {
    var u = companyLinkedin(l);
    return u ? '<a href="' + escapeHtml(u) + '" target="_blank" rel="noopener">' + (label || "LinkedIn") + ' ↗</a>' : "";
  }

  function saveClientInfo(id) {
    var l = findLead(id);
    if (!l) return;
    var prev = l.clientInfo || {};
    var next = {};
    Object.keys(prev).forEach(function (k) { next[k] = prev[k]; });
    next.address = document.getElementById("ci-address-" + id).value.trim();
    next.phone = document.getElementById("ci-phone-" + id).value.trim();
    next.taxId = document.getElementById("ci-taxid-" + id).value.trim();
    next.currency = document.getElementById("ci-currency-" + id).value.trim() || "USD";
    var li = document.getElementById("ci-linkedin-" + id);
    if (li) {
      var v = li.value.trim();
      if (v && !/^https?:\/\//i.test(v)) v = "https://" + v;
      if (v && !/^https?:\/\/([a-z]+\.)?linkedin\.com\//i.test(v)) { toast("That doesn't look like a LinkedIn link. Paste the company's linkedin.com/company/… address."); return; }
      next.linkedin = v;
    }
    l.clientInfo = next;
    persist();
    toast("Client info saved.");
  }

  function addDocument(id) {
    var l = findLead(id);
    if (!l) return;
    var el = document.getElementById("doc-input-" + id);
    var name = el.value.trim();
    if (!name) return;
    l.documents.push({ id: "d" + Date.now().toString(36), name: name });
    persist();
  }

  function removeDocument(id, did) {
    var l = findLead(id);
    if (!l) return;
    l.documents = l.documents.filter(function (doc) { return doc.id !== did; });
    persist();
  }

  function addCandidate(id) {
    var l = findLead(id);
    if (!l) return;
    l.candidates.push({
      id: "cd" + Date.now().toString(36), name: "", jobTitle: l.jobTitle || "", linkedin: "", email: "", phone: "", country: "", stage: "Identified",
      notes: [],
      contractor: { firstName: "", middleName: "", lastName: "", gender: "", payMethod: "", jobTitle: "", paymentRefTemplate: "", mainTask: "", companyName: "", companyTaxId: "", companyAddress: "", companyType: "", birthdate: "", startDate: "", endDate: "" },
      documents: []
    });
    persist();
  }

  function removeCandidate(id, cid) {
    var l = findLead(id);
    if (!l) return;
    l.candidates = l.candidates.filter(function (c) { return c.id !== cid; });
    persist();
  }

  function addCandidateNote(id, cid) {
    var l = findLead(id);
    var c = findCandidate(l, cid);
    if (!c) return;
    var el = document.getElementById("cnote-input-" + id + "-" + cid);
    var text = el.value.trim();
    if (!text) return;
    if (!c.notes) c.notes = [];
    c.notes.push({ date: new Date().toISOString().slice(0, 10), text: text });
    persist();
  }

  function addCandidateDocument(id, cid) {
    var l = findLead(id);
    var c = findCandidate(l, cid);
    if (!c) return;
    var el = document.getElementById("cdoc-input-" + id + "-" + cid);
    var name = el.value.trim();
    if (!name) return;
    c.documents.push({ id: "cd" + Date.now().toString(36), name: name });
    persist();
  }

  function removeCandidateDocument(id, cid, did) {
    var l = findLead(id);
    var c = findCandidate(l, cid);
    if (!c) return;
    c.documents = c.documents.filter(function (doc) { return doc.id !== did; });
    persist();
  }

  function addRoleType() {
    var el = document.getElementById("cap-role-name");
    var v = el.value.trim();
    if (!v) return;
    if (state.roleTypes.indexOf(v) !== -1) { toast(v + " is already tracked."); return; }
    state.roleTypes.push(v);
    el.value = "";
    persist();
    toast("Now tracking " + v + ".");
  }

  function removeRoleType(r) {
    var idx = state.roleTypes.indexOf(r);
    if (idx === -1) return;
    state.roleTypes.splice(idx, 1);
    if (filters.roleType === r) filters.roleType = "All";
    persist();
  }

  // Pull the latest leads from the server (the daily scan adds new ones straight to the database).
  // silent=true is the background refresh used when the tab regains focus.
  function refreshData(silent) {
    if (pendingSave) { if (!silent) toast("Saving your changes first — try again in a moment."); return; }
    var before = state.leads.length;
    var beforeNew = newRolesCount();
    if (!silent || !dictation.on) loadPlaybook();
    loadFiles();
    loadJds();
    loadTalent();
    loadPosts();
    fetch("/api/state").then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return null; }
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (fresh) {
      if (!fresh || pendingSave) return;
      var typing = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      var changed = JSON.stringify(fresh) !== JSON.stringify(state);
      if (silent && (typing || activityForm)) return; // don't disturb something being edited
      if (changed) { state = fresh; render(); }
      if (silent) return;
      var added = state.leads.length - before;
      toast(added > 0
        ? added + " new lead" + (added === 1 ? "" : "s") + " since you last looked. Last scan: " + fmtDate(state.lastScanned) + "."
        : "Up to date. Last scan: " + fmtDate(state.lastScanned) + " — new scans run automatically every day.");
    }).catch(function (err) {
      if (!silent) toast("Couldn't refresh: " + (err && err.message ? err.message : "unknown error"));
    });
  }

  function quickAdd() {
    var urlEl = document.getElementById("ql-url");
    var companyEl = document.getElementById("ql-company");
    var url = urlEl.value.trim();
    var company = companyEl.value.trim();
    var roleType = document.getElementById("ql-roletype").value;
    if (!url && !company) { toast("Paste a job URL or enter a company name first."); return; }
    if (!company) {
      try {
        var host = url.replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
        var base = host.split(".")[0];
        company = base.charAt(0).toUpperCase() + base.slice(1);
      } catch (e) { company = "New lead"; }
    }
    var id = company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") + "-" + Date.now().toString(36);
    var lead = {
      id: id, company: company, website: "", roleType: roleType, jobTitle: "(fill in from posting)",
      jobUrl: url, datePosted: "", dateAdded: new Date().toISOString().slice(0, 10),
      employmentType: "", estSize: "", priority: "Medium", endClient: "", companyProfile: "",
      requiredSkills: "", nearshoreFit: "",
      contacts: [], clientInfo: { address: "", phone: "", taxId: "", currency: "USD", linkedin: "" }, documents: [], candidates: [],
      status: "Researching", isNew: false,
      notes: [{ date: new Date().toISOString().slice(0, 10), text: "Quick-added from a LinkedIn/job link. Ask Claude in chat to research and fill in the company details." }]
    };
    state.leads.unshift(lead);
    urlEl.value = "";
    companyEl.value = "";
    filters = { roleType: "All", priority: "All", status: "All", q: "" };
    expandedId = id;
    pageSize = Math.max(pageSize, 1);
    persist();
    toast("Added — ask Claude in chat to research " + company + " and fill in the details.");
  }

  function gotoLead(id) {
    var gl = findLead(id);
    if (gl && gl.inCrm) { openClient(id); return; }
    if (view !== "leads") setView("leads");
    filters = { roleType: "All", priority: "All", status: "All", q: "" };
    expandedId = id;
    var idx = filteredLeads().map(function (l) { return l.id; }).indexOf(id);
    if (idx !== -1) pageSize = Math.max(pageSize, idx + 1);
    var cidx = closedLeads().map(function (l) { return l.id; }).indexOf(id);
    if (cidx !== -1) closedShown = Math.max(closedShown, cidx + 1);
    render();
    var rowEl = document.querySelector('tr[data-id="' + id + '"]');
    if (rowEl && typeof rowEl.scrollIntoView === "function") rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // Open a company wherever it lives (client card if it's in the CRM, otherwise its row on the Leads tab)
  // and bring one person's card into view.
  function focusLead(id, cid) {
    var l = findLead(id);
    if (!l) {
      try { window.history.replaceState(null, "", "#leads"); } catch (e) { /* ignore */ }
      toast("That company isn't in Radar any more.");
      render();
      return;
    }
    if (l.inCrm) {
      openClient(id);
      try { window.history.replaceState(null, "", "#crm/" + encodeURIComponent(id)); } catch (e) { /* ignore */ }
    } else {
      gotoLead(id);
      try { window.history.replaceState(null, "", "#leads"); } catch (e) { /* ignore */ }
    }
    if (!cid) return;
    setTimeout(function () {
      var card = null;
      document.querySelectorAll(".contact-card[data-contact]").forEach(function (el) { if (el.getAttribute("data-contact") === cid) card = el; });
      if (!card) return;
      card.classList.add("ct-flash");
      if (typeof card.scrollIntoView === "function") card.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(function () { card.classList.remove("ct-flash"); }, 2600);
    }, 120);
  }

  function showMore() {
    pageSize += PAGE_SIZE_STEP;
    render();
  }

  function addNote(id) {
    var l = findLead(id);
    if (!l) return;
    var el = document.getElementById("note-input-" + id);
    var text = el.value.trim();
    if (!text) return;
    var today = new Date().toISOString().slice(0, 10);
    l.notes.push({ date: today, text: text, author: myEmail() });
    persist();
  }

  function markSeen(id) {
    var l = findLead(id);
    if (!l) return;
    l.isNew = false;
    persist();
  }

  function markAllSeen() {
    for (var i = 0; i < state.leads.length; i++) state.leads[i].isNew = false;
    persist();
  }

  function submitAdd() {
    var company = document.getElementById("af-company").value.trim();
    var jobTitle = document.getElementById("af-jobtitle").value.trim();
    if (!company || !jobTitle) { toast("Company name and job title are required."); return; }
    var id = company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") + "-" + Date.now().toString(36);
    var lead = {
      id: id,
      company: company,
      website: document.getElementById("af-website").value.trim(),
      roleType: document.getElementById("af-roletype").value,
      jobTitle: jobTitle,
      jobUrl: document.getElementById("af-joburl").value.trim(),
      datePosted: document.getElementById("af-dateposted").value,
      dateAdded: new Date().toISOString().slice(0, 10),
      employmentType: document.getElementById("af-emptype").value.trim(),
      estSize: document.getElementById("af-size").value.trim(),
      priority: document.getElementById("af-priority").value,
      endClient: document.getElementById("af-endclient").value.trim(),
      companyProfile: document.getElementById("af-profile").value.trim(),
      requiredSkills: document.getElementById("af-skills").value.trim(),
      nearshoreFit: document.getElementById("af-fit").value.trim(),
      contacts: [], clientInfo: { address: "", phone: "", taxId: "", currency: "USD", linkedin: "" }, documents: [], candidates: [],
      status: "Not Started",
      isNew: false,
      notes: [{ date: new Date().toISOString().slice(0, 10), text: "Added manually via dashboard." }]
    };
    state.leads.unshift(lead);
    var panel = document.getElementById("add-panel");
    if (panel) panel.hidden = true;
    persist();
    toast("Lead added.");
  }

  /* ---------------- events ---------------- */

  document.getElementById("app").addEventListener("click", function (e) {
    var t = e.target.closest("[data-action]");
    if (!t) return;
    var action = t.getAttribute("data-action");
    var id = t.getAttribute("data-id");
    var cid = t.getAttribute("data-cid");

    if (action === "toggle-row") {
      expandedId = expandedId === id ? null : id;
      activityForm = null;
      if (expandedId && findLead(id) && findLead(id).isNew) markSeen(id);
      else render();
      return;
    }
    if (action === "filter") {
      var group = t.getAttribute("data-group");
      filters[group] = t.getAttribute("data-value");
      pageSize = PAGE_SIZE_STEP;
      render();
      return;
    }
    if (action === "goto-lead") { var gl = findLead(id); if (gl && gl.inCrm) { openClient(id); } else { gotoLead(id); } return; }
    if (action === "moves-all") { movesAll = !movesAll; render(); return; }
    if (action === "move-toggle") { var mk = t.getAttribute("data-key"); draftOpen[mk] = !draftOpen[mk]; render(); return; }
    if (action === "draft-copy") { copyDraft(t.getAttribute("data-did")); return; }
    if (action === "draft-dismiss") { closeDraft(t.getAttribute("data-did"), "dismissed"); render(); return; }
    if (action === "draft-add-contact") { addSuggestedContact(id, t.getAttribute("data-did")); return; }
    if (action === "closed-more") { closedShown += 10; render(); return; }
    if (action === "closed-less") { closedShown = 3; render(); return; }
    if (action === "board-more") { var bs = t.getAttribute("data-value"); boardMore[bs] = !boardMore[bs]; render(); return; }
    if (action === "recent-more") { recentAll = !recentAll; render(); return; }
    if (action === "alert-seen") { markAlertsSeen(id, t.getAttribute("data-aid")); return; }
    if (action === "role-close") { setRoleClosed(id, t.getAttribute("data-role") || "", t.getAttribute("data-value") === "1"); return; }
    if (action === "role-promote") { promoteRole(id, t.getAttribute("data-role") || ""); return; }
    if (action === "find-email") { findEmail(id, t.getAttribute("data-cid") || ""); return; }
    if (action === "use-found-email") { useFoundEmail(id, t.getAttribute("data-cid") || ""); return; }
    if (action === "roles-closed-toggle") { rolesClosedOpen[id] = !rolesClosedOpen[id]; render(); return; }
    if (action === "file-remove") { removeFile(t.getAttribute("data-fid")); return; }
    if (action === "crm-save") { saveToCrm(id); return; }
    if (action === "crm-remove") { removeFromCrm(id); return; }
    if (action === "crm-open") { openClient(id); return; }
    if (action === "crm-back") { closeClient(); return; }
    if (action === "contact-checked") { markContactChecked(id, cid); return; }
    if (action === "backup-toggle") { backupOpen = !backupOpen; if (!backupOpen) extNewKey = ""; render(); if (backupOpen) { loadBackupStatus(); loadExtKeys(); } return; }
    if (action === "ext-key-new") { createExtKey(); return; }
    if (action === "ext-key-hide") { extNewKey = ""; render(); return; }
    if (action === "ext-key-copy") {
      var kk = extNewKey;
      (navigator.clipboard ? navigator.clipboard.writeText(kk) : Promise.reject()).then(function () { toast("Key copied. Paste it into the extension."); })
        .catch(function () { var el = document.getElementById("ext-new-key"); if (el) { var rg = document.createRange(); rg.selectNodeContents(el); var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rg); } toast("Select the key and copy it."); });
      return;
    }
    if (action === "ext-key-revoke") {
      if (!window.confirm("Revoke this key? The extension using it will stop working until you add a new key.")) return;
      fetch("/api/extension-keys/" + encodeURIComponent(t.getAttribute("data-value")), { method: "DELETE" }).then(loadExtKeys).then(function () { toast("Key revoked."); render(); });
      return;
    }
    if (action === "backup-run") { runBackupNow(); return; }
    if (action === "backup-disconnect") { disconnectBackup(); return; }
    if (action === "jd-new") { var nr = t.getAttribute("data-role") || ""; jdNew[jdFormKey(id, nr)] = true; render(); var nu = document.getElementById("jd-new-text-" + jdDomId(id, nr)); if (nu) nu.focus(); return; }
    if (action === "jd-new-cancel") { jdNew[jdFormKey(id, t.getAttribute("data-role") || "")] = false; render(); return; }
    if (action === "jd-create") { createJd(id, t.getAttribute("data-role") || ""); return; }
    if (action === "jd-toggle") { var tj = t.getAttribute("data-jid"); jdOpen[tj] = !jdOpen[tj]; render(); return; }
    if (action === "jd-close") { jdOpen[t.getAttribute("data-jid")] = false; render(); return; }
    if (action === "jd-save") { saveJd(t.getAttribute("data-jid"), t.getAttribute("data-value") || ""); return; }
    if (action === "jd-delete") { deleteJdItem(t.getAttribute("data-jid")); return; }
    if (action === "jd-snapshot") {
      var sj = t.getAttribute("data-jid");
      t.disabled = true; t.textContent = "Reading the posting…";
      jdApi("POST", "/api/job-descriptions/" + encodeURIComponent(sj) + "/snapshot").then(function (out) {
        if (!out) return;
        jds = jds.map(function (x) { return x.id === sj ? out.jd : x; });
        if (jdEdits[sj]) delete jdEdits[sj].sourceText;
        render();
        toast(out.snapshot.ok ? "Posting saved (" + out.snapshot.words.toLocaleString() + " words)." : "Couldn't copy the posting: " + out.snapshot.error + ".");
      }).catch(function (err) { toast("Couldn't copy the posting: " + err.message); render(); });
      return;
    }
    if (action === "jd-download") { return; }
    if (action === "crm-filter") { crmFilter = t.getAttribute("data-value"); render(); return; }
    if (action === "crm-layout") { crmLayout = t.getAttribute("data-value") === "list" ? "list" : "cards"; saveCrmView(); render(); return; }
    if (action === "crm-sort-col") {
      var sk = t.getAttribute("data-value");
      if (crmSort === sk) { crmSortDesc = !crmSortDesc; } else { crmSort = sk; crmSortDesc = false; }
      saveCrmView(); render(); return;
    }
    if (action === "crm-sort-reset") { crmSortDesc = false; saveCrmView(); render(); return; }
    if (action === "card-more") { cardMore = !cardMore; render(); return; }
    if (action === "ct-toggle") { if (ctOpen[cid]) { delete ctOpen[cid]; } else { ctOpen[cid] = true; } render(); return; }
    if (action === "tl-more") { tlLimit += 12; render(); return; }
    if (action === "history-toggle") { historyOpen[id] = !historyOpen[id]; if (historyOpen[id]) loadHistory(id); render(); return; }
    if (action === "history-more") { var hd = historyData[id]; if (hd) hd.limit = (hd.limit || 15) + 25; render(); return; }
    if (action === "card-status") { setStatus(id, t.getAttribute("data-value")); return; }
    if (action === "won-edit") { wonEdit = id; render(); var wi = document.querySelector('input[data-action="won-by"]'); if (wi) { wi.focus(); wi.select(); } return; }
    if (action === "won-cancel") { wonEdit = null; render(); return; }
    if (action === "pin-open") { var pl = findLead(id); pinOpen = "lead:" + id; render(); var pi = document.getElementById("pin-input-" + id); if (pi) pi.focus(); else if (pl) window.scrollTo(0, 0); return; }
    if (action === "pin-cancel") { pinOpen = null; render(); return; }
    if (action === "pin-save") {
      var pinL = findLead(id), pinEl = document.getElementById("pin-input-" + id);
      var pinText = pinEl ? pinEl.value.trim() : "";
      if (!pinL || !pinText) { toast("Write the note first."); return; }
      pinOpen = null;
      pinL.notes.push({ date: todayStr(), text: pinText, author: myEmail(), pinned: true });
      persist();
      return;
    }
    if (action === "note-pin") {
      var npL = findLead(id), npN = npL && npL.notes[parseInt(t.getAttribute("data-i"), 10)];
      if (!npN) return;
      npN.pinned = !npN.pinned;
      persist();
      toast(npN.pinned ? "Pinned to the top of the card." : "Unpinned.");
      return;
    }
    if (action === "sticky-edit") { stickyEdit[cid] = true; render(); var se = document.getElementById("sticky-" + cid); if (se) se.focus(); return; }
    if (action === "sticky-cancel") { delete stickyEdit[cid]; render(); return; }
    if (action === "sticky-save" || action === "sticky-clear") {
      var stL = findLead(id), stC = stL && findContact(stL, cid);
      if (!stC) return;
      var stEl = document.getElementById("sticky-" + cid);
      stC.sticky = action === "sticky-clear" ? "" : (stEl ? stEl.value.trim() : "");
      delete stickyEdit[cid];
      persist();
      return;
    }
    if (action === "card-priority") { setPriority(id, t.getAttribute("data-value")); return; }
    if (action === "show-more") { showMore(); return; }
    if (action === "mark-all-seen") { markAllSeen(); return; }
    if (action === "add-note") { addNote(id); return; }
    if (action === "add-contact") { addContact(id); return; }
    if (action === "remove-contact") { removeContact(id, cid); return; }
    if (action === "open-rules") { backupOpen = false; extNewKey = ""; setView("playbook"); render(); window.scrollTo(0, 0); return; }
    if (action === "set-view") { setView(t.getAttribute("data-view")); render(); return; }
    if (action === "pitch-open") { activityForm = null; openPitch(id, t.getAttribute("data-rk")); render(); return; }
    if (action === "reply-open") { openReplyForm(id, cid, null); render(); return; }
    if (action === "reply-from-gmail") { var rl = findLead(id); var rs = rl && (rl.replySuggestions || []).filter(function (r) { return r.id === t.getAttribute("data-sid"); })[0]; if (rs) { openReplyForm(id, rs.contactId, rs); render(); } return; }
    if (action === "reply-dismiss") { var dl = findLead(id); if (dl) { decideReply(dl, t.getAttribute("data-sid"), "dismissed"); render(); } return; }
    if (action === "reply-outcome" && replyForm) { replyForm.outcome = t.getAttribute("data-value"); render(); return; }
    if (action === "reply-cancel") { replyForm = null; render(); return; }
    if (action === "reply-backdrop") { if (e.target === t) { replyForm = null; render(); } return; }
    if (action === "reply-save") { saveReply(); return; }
    if (action === "wr-edit") { openWarmEdit(id); render(); return; }
    if (action === "wr-cancel") { warmEdit = null; render(); return; }
    if (action === "wr-save") { if (warmEdit) saveWarm(id, warmEdit.f); return; }
    if (action === "wr-quick") { var wq = t.getAttribute("data-value"); saveWarm(id, wq === "asked" ? { status: "asked", askedAt: todayStr() } : { status: wq }); return; }
    if (action === "results-range") { resultsRange = t.getAttribute("data-value"); render(); return; }
    if (action === "targets-more") { targetsShown += 10; render(); return; }
    if (action === "pitch-close") { pitch = null; render(); return; }
    if (action === "pitch-backdrop") { if (e.target === t) { pitch = null; render(); } return; }
    if (action === "pitch-copy") { pitchCopy(t.getAttribute("data-key")); return; }
    if (action === "pitch-log") { pitchLog(t.getAttribute("data-key")); render(); return; }
    if (action === "crm-log") { openActivityForm(id, cid); render(); return; }
    if (action === "ms-toggle") { toggleMilestone(id, t.getAttribute("data-key")); return; }
    if (action === "match-add") { addMatchToPipeline(t.getAttribute("data-tid"), t.getAttribute("data-mid")); return; }
    if (action === "match-set") {
      var mt = findTalent(t.getAttribute("data-tid"));
      (mt ? mt.matches : []).forEach(function (x) { if (x.id === t.getAttribute("data-mid")) x.status = t.getAttribute("data-how"); });
      talentApi("POST", "/api/talent-matches/" + encodeURIComponent(t.getAttribute("data-mid")) + "/" + t.getAttribute("data-how"));
      return;
    }
    if (action === "talent-open") { talentAdd = null; openTalent(t.getAttribute("data-tid")); return; }
    if (action === "add-candidate-new") { setView("talent"); action = "tadd-open"; }
    if (action === "tadd-open") { talentAdd = { f: {}, file: null, reading: "", text: "", existingId: "" }; render(); var tn = document.querySelector('input[data-action="tadd-field"][data-key="name"]'); if (tn) tn.focus(); return; }
    if (action === "tadd-cancel") { talentAdd = null; render(); return; }
    if (action === "tadd-backdrop") { if (e.target === t) { talentAdd = null; render(); } return; }
    if (action === "tadd-save") { saveTalentAdd(); return; }
    if (action === "talent-pin-open") { pinOpen = "talent:" + t.getAttribute("data-tid"); render(); var tp = document.getElementById("tpin-input"); if (tp) tp.focus(); return; }
    if (action === "talent-pin-save") {
      var tpEl = document.getElementById("tpin-input"), tpText = tpEl ? tpEl.value.trim() : "";
      if (!tpText) { toast("Write the note first."); return; }
      pinOpen = null;
      talentApi("POST", "/api/talent/" + encodeURIComponent(t.getAttribute("data-tid")) + "/activities", { type: "Note", summary: tpText, pinned: true });
      return;
    }
    if (action === "talent-act-pin") { talentApi("PUT", "/api/talent-activities/" + encodeURIComponent(t.getAttribute("data-aid")), { pinned: t.getAttribute("data-on") === "1" }); return; }
    if (action === "theme-toggle") { window.RadarTheme.toggle(); return; }
    if (action === "talent-page") { talentNav(t.getAttribute("data-page")); return; }
    if (action === "talent-log") {
      var lt = findTalent(t.getAttribute("data-tid"));
      if (talentId === (lt && lt.id)) { talentLog = newTalentLog(lt); render(); var ta = document.querySelector('textarea[data-key="summary"]'); if (ta) ta.focus(); }
      else if (lt) openTalent(lt.id, true);
      return;
    }
    if (action === "cn-open") { callPaste = { tid: t.getAttribute("data-tid"), text: "", date: todayStr(), step: "paste", read: null, pick: {}, vet: true }; render(); var cta = document.querySelector('textarea[data-action="cn-text"]'); if (cta) cta.focus(); return; }
    if (action === "post-copy") { copyPost(t.getAttribute("data-pid")); return; }
    if (action === "post-save") { var ps = t.getAttribute("data-pid"); if (ps in postEdits) { var pb = postEdits[ps]; delete postEdits[ps]; savePost(ps, { body: pb }); } return; }
    if (action === "post-posted") { postUrlOpen[t.getAttribute("data-pid")] = true; render(); var pu = document.querySelector('input[data-action="post-url"]'); if (pu) pu.focus(); return; }
    if (action === "post-url-cancel") { delete postUrlOpen[t.getAttribute("data-pid")]; render(); return; }
    if (action === "post-confirm") {
      var pc = t.getAttribute("data-pid"), pin = document.querySelector('input[data-action="post-url"][data-pid="' + pc + '"]');
      var upd = { status: "Posted", postedUrl: pin ? pin.value.trim() : "" };
      if (upd.postedUrl && !/^https:\/\/(www\.)?linkedin\.com\//.test(upd.postedUrl)) { toast("That doesn't look like a LinkedIn link. Leave it empty or paste the post's link."); return; }
      if (pc in postEdits) { upd.body = postEdits[pc]; delete postEdits[pc]; }
      delete postUrlOpen[pc];
      savePost(pc, upd).then(function (r) { if (r) toast("Marked as posted. Reply to comments for the next half hour."); });
      return;
    }
    if (action === "post-skip") { savePost(t.getAttribute("data-pid"), { status: "Skipped" }); return; }
    if (action === "post-reopen") { savePost(t.getAttribute("data-pid"), { status: "Draft" }); return; }
    if (action === "post-history") { postHistoryAll = !postHistoryAll; render(); return; }
    if (action === "post-add") { postAdd = { date: todayStr(), hook: "" }; render(); return; }
    if (action === "post-add-cancel") { postAdd = null; render(); return; }
    if (action === "post-add-save") {
      if (!postAdd || !postAdd.hook.trim()) { toast("Write the idea or first line first."); return; }
      var na = postAdd; postAdd = null;
      postsApi("POST", "/api/posts", { postDate: na.date, hook: na.hook, body: na.hook, pillar: "Other" });
      return;
    }
    if (action === "cn-cancel") { callPaste = null; render(); return; }
    if (action === "cn-back") { if (callPaste) callPaste.step = "paste"; render(); return; }
    if (action === "cn-read") {
      if (!callPaste || !callPaste.text.trim()) { toast("Paste your notes from the call first."); return; }
      callPaste.read = readCallNotes(callPaste.text); callPaste.pick = {}; callPaste.step = "review"; render(); return;
    }
    if (action === "cn-save") { saveCallPaste(); return; }
    if (action === "talent-log-cancel") { talentLog = null; render(); return; }
    if (action === "talent-log-save") { saveTalentLog(); return; }
    if (action === "talent-rate") {
      var rt = findTalent(t.getAttribute("data-tid"));
      var rn = t.getAttribute("data-n");
      if (rt) saveScreening(rt.id, "rating", rt.screening && rt.screening.rating === rn ? "" : rn);
      return;
    }
    if (action === "talent-act-del") { talentApi("DELETE", "/api/talent-activities/" + encodeURIComponent(t.getAttribute("data-aid"))); return; }
    if (action === "talent-erase") { var et = findTalent(t.getAttribute("data-tid")); if (et) eraseTalent(et); return; }
    if (action === "talent-file-del") {
      var tfn = t.closest(".file-item");
      if (!window.confirm("Delete " + (tfn ? tfn.querySelector(".file-name").textContent : "this file") + "? This can't be undone.")) return;
      talentApi("DELETE", "/api/talent-files/" + encodeURIComponent(t.getAttribute("data-fid")));
      return;
    }
    if (action === "talent-gone") { var gid = t.getAttribute("data-tid"); talentOpen[gid] = !talentOpen[gid]; render(); return; }
    if (action === "dm-set") { setDecider(id, cid); return; }
    if (action === "tpl-use") {
      var tp = playbook.filter(function (p) { return p.id === t.getAttribute("data-tid"); })[0];
      if (tp) { draftEdits[t.getAttribute("data-did")] = tp.body; render(); toast("Template copied into the draft box. Fill in the details before sending."); }
      return;
    }
    if (action === "req-accepted") { setContactStage(id, cid, "Connected"); return; }
    if (action === "req-pending") { setContactStage(id, cid, "Request pending"); return; }
    if (action === "modal-backdrop") { if (e.target === t) { activityForm = null; render(); } return; }
    if (action === "open-activity-form") { openActivityForm(id, cid); render(); return; }
    if (action === "cancel-activity") { activityForm = null; render(); return; }
    if (action === "submit-activity") { submitActivity(id, cid); return; }
    if (action === "remove-activity") { removeActivity(id, cid, t.getAttribute("data-aid")); return; }
    if (action === "af-followup-quick") {
      if (activityForm) {
        var n = t.getAttribute("data-days");
        activityForm.followUp = n ? addDays(todayStr(), parseInt(n, 10)) : "";
        activityForm.followTouched = true;
        render();
      }
      return;
    }
    if (action === "followup-log") {
      var fl = findLead(id);
      if (fl && fl.inCrm) { openClient(id); openActivityForm(id, cid); render(); return; }
      openActivityForm(id, cid); gotoLead(id); return;
    }
    if (action === "pb-add-note") { pbAddNote(); return; }
    if (action === "pb-dictate") { toggleDictation(); return; }
    if (action === "pb-add") { pbAdd(t.getAttribute("data-kind")); return; }
    if (action === "pb-delete") { pbRemove(t.getAttribute("data-pid")); return; }
    if (action === "pb-copy") { pbCopy(t.getAttribute("data-pid")); return; }
    if (action === "skip-touch") { skipTouch(id, cid); return; }
    if (action === "toggle-primary") { setPrimary(id, cid); return; }
    if (action === "toggle-contact-role") { toggleContactRole(id, cid, t.getAttribute("data-role")); return; }
    if (action === "save-client-info") { saveClientInfo(id); return; }
    if (action === "add-document") { addDocument(id); return; }
    if (action === "remove-document") { removeDocument(id, t.getAttribute("data-did")); return; }
    if (action === "add-candidate") { addCandidate(id); return; }
    if (action === "remove-candidate") { removeCandidate(id, cid); return; }
    if (action === "add-candidate-note") { addCandidateNote(id, cid); return; }
    if (action === "add-candidate-document") { addCandidateDocument(id, cid); return; }
    if (action === "remove-candidate-document") { removeCandidateDocument(id, cid, t.getAttribute("data-did")); return; }
    if (action === "add-role") { addRoleType(); return; }
    if (action === "remove-role") { removeRoleType(t.getAttribute("data-role")); return; }
    if (action === "refresh-scan") { refreshData(false); return; }
    if (action === "logout") {
      fetch("/auth/logout", { method: "POST" }).then(function () { window.location.href = "/auth/login"; });
      return;
    }
    if (action === "quick-add") { quickAdd(); return; }
    if (action === "open-add") {
      // The form lives on the Leads tab: go there first from any other tab.
      if (!document.getElementById("add-panel")) { setView("leads"); render(); }
      var p = document.getElementById("add-panel");
      if (p) {
        p.hidden = false;
        if (typeof p.scrollIntoView === "function") p.scrollIntoView({ behavior: "smooth", block: "center" });
        var first = document.getElementById("af-company");
        if (first) first.focus({ preventScroll: true });
      }
      return;
    }
    if (action === "cancel-add") {
      var p2 = document.getElementById("add-panel");
      if (p2) p2.hidden = true;
      return;
    }
    if (action === "submit-add") { submitAdd(); return; }
  });

  document.getElementById("app").addEventListener("change", function (e) {
    var t = e.target;
    var action = t.getAttribute("data-action");
    if (!action) return;
    var id = t.getAttribute("data-id");
    var cid = t.getAttribute("data-cid");
    if (action === "file-input") { uploadFiles(id, cid, t.files); return; }
    if (action === "jd-field" && t.type === "checkbox") {
      var cj = t.getAttribute("data-jid");
      if (!jdEdits[cj]) jdEdits[cj] = {};
      jdEdits[cj][t.getAttribute("data-key")] = t.checked;
      render();
      return;
    }
    if (action === "reply-field" && replyForm) { replyForm[t.getAttribute("data-key")] = t.value; return; }
    if (action === "wr-field" && warmEdit) { warmEdit.f[t.getAttribute("data-key")] = t.value; if (t.getAttribute("data-key") === "status" && t.value === "asked" && !warmEdit.f.askedAt) { warmEdit.f.askedAt = todayStr(); render(); } return; }
    if (action === "pitch-role" && pitch) { pitch.roleKey = t.value; pitch.talentId = ""; pitch.edits = {}; var pr = pitchContext(); if (pr && pr.hit) pitch.talentId = pr.hit.talent.id; render(); return; }
    if (action === "pitch-talent" && pitch) { pitch.talentId = t.value; pitch.edits = {}; render(); return; }
    if (action === "pitch-contact" && pitch) { pitch.contactId = t.value; pitch.edits = {}; render(); return; }
    if (action === "set-status") { setStatus(id, t.value); return; }
    if (action === "won-by") { var wl = findLead(id); if (wl) { wl.wonBy = t.value.trim(); wonEdit = null; persist(); } return; }
    if (action === "set-priority") { setPriority(id, t.value); return; }
    if (action === "crm-sort") { crmSort = t.value; crmSortDesc = false; saveCrmView(); render(); return; }
    if (action === "set-contact-stage") { setContactStage(id, cid, t.value); return; }
    if (action === "set-followup") { setFollowUp(id, cid, t.value); return; }
    if (action === "set-checkin") { setCheckIn(id, t.value); return; }
    if (action === "talent-bool") { saveTalentField(t.getAttribute("data-tid"), t.getAttribute("data-key"), t.checked); return; }
    if (action === "talent-stage") { setTalentStage(t.getAttribute("data-tid"), t.value); return; }
    if (action === "tadd-field") { if (talentAdd) talentAdd.f[t.getAttribute("data-key")] = t.value; return; }
    if (action === "tadd-file") { readTalentFile(t.files && t.files[0]); t.value = ""; return; }
    if (action === "talent-screen") { saveScreening(t.getAttribute("data-tid"), t.getAttribute("data-key"), t.value); return; }
    if (action === "talent-filter") { talentFilter[t.getAttribute("data-key")] = t.value; render(); return; }
    if (action === "talent-filekind") { talentApi("PUT", "/api/talent-files/" + encodeURIComponent(t.getAttribute("data-fid")), { kind: t.value }); return; }
    if (action === "talent-file") { uploadTalentFiles(t.getAttribute("data-tid"), t.files, t.getAttribute("data-kind") || ""); return; }
    if (action === "tlog-field") { if (talentLog) talentLog[t.getAttribute("data-key")] = t.value; return; }
    if (action === "cn-date") { if (callPaste && isIsoDate(t.value)) callPaste.date = t.value; return; }
    if (action === "cn-pick") { if (callPaste) { callPaste.pick[t.getAttribute("data-key")] = t.checked; render(); } return; }
    if (action === "cn-vet") { if (callPaste) callPaste.vet = t.checked; return; }
    if (action === "post-status") { savePost(t.getAttribute("data-pid"), { status: t.value }); return; }
    if (action === "post-body") { var pid = t.getAttribute("data-pid"); var bp = findPost(pid); if (bp && t.value !== bp.body) { delete postEdits[pid]; savePost(pid, { body: t.value }); } return; }
    if (action === "post-outcome") { savePost(t.getAttribute("data-pid"), { outcome: t.value }); return; }
    if (action === "post-add-field") { if (postAdd) postAdd[t.getAttribute("data-key")] = t.value; return; }
    if (action === "cn-keep") { if (callPaste) callPaste.keepFile = t.checked; return; }
    if (action === "cn-file") { readNotesFile(t.getAttribute("data-tid"), t.files && t.files[0]); t.value = ""; return; }
    if (action === "talent-text") { saveTalentField(t.getAttribute("data-tid"), t.getAttribute("data-key"), t.value); return; }
    if (action === "set-seq-step") { setSeqStep(id, cid, t.value); return; }
    if (action === "pb-tag") { pbDraft.tag = t.value; return; }
    if (action === "pb-lang") {
      dictation.lang = t.value;
      try { window.localStorage.setItem("radar-dictation-lang", t.value); } catch (e) { /* ignore */ }
      return;
    }
    if (action === "pb-edit") {
      var pbItem = findPb(t.getAttribute("data-pid"));
      if (pbItem) { pbItem[t.getAttribute("data-field")] = t.value; pbSave(pbItem); }
      return;
    }
    if (action === "af-field") {
      var f = activityForm;
      if (!f) return;
      var field = t.getAttribute("data-field");
      f[field] = t.value;
      var fc = findContact(findLead(f.leadId), f.cid);
      if (field === "moveStage") { f.stageTouched = true; if (fc) { applyFormDefaults(fc); render(); } return; }
      if (field === "date") { if (fc) { applyFormDefaults(fc); render(); } return; }
      if (field === "followUp") { f.followTouched = true; return; }
      if ((field === "type" || field === "direction") && fc) { applyFormDefaults(fc); render(); }
      return;
    }
    if (action === "filter-status") { filters.status = t.value; pageSize = PAGE_SIZE_STEP; render(); return; }
    if (action === "edit-contact") {
      var l = findLead(id);
      var c = findContact(l, cid);
      if (c) {
        var ef = t.getAttribute("data-field");
        c[ef] = t.value.trim();
        if (c.agentFound && (ef === "name" || ef === "title")) { c.agentFound = false; persist(); }
        else if (ef === "owner") { persist(); }
        else { persist({ noRender: true }); }
      }
      return;
    }
    if (action === "edit-candidate-field") {
      var l2 = findLead(id);
      var c2 = findCandidate(l2, cid);
      if (c2) { setDeep(c2, t.getAttribute("data-field"), t.value.trim()); persist({ noRender: true }); }
      return;
    }
    if (action === "set-candidate-stage") {
      var l3 = findLead(id);
      var c3 = findCandidate(l3, cid);
      if (c3) { c3.stage = t.value; persist(); }
      return;
    }
  });

  document.getElementById("app").addEventListener("input", function (e) {
    if (e.target.getAttribute("data-action") === "jd-field" && e.target.type !== "checkbox") {
      var ej = e.target.getAttribute("data-jid");
      if (!jdEdits[ej]) jdEdits[ej] = {};
      jdEdits[ej][e.target.getAttribute("data-key")] = e.target.value;
      return;
    }
    if (e.target.getAttribute("data-action") === "tadd-field" && talentAdd) { talentAdd.f[e.target.getAttribute("data-key")] = e.target.value; return; }
    if (e.target.getAttribute("data-action") === "post-body") { postEdits[e.target.getAttribute("data-pid")] = e.target.value; return; }
    if (e.target.getAttribute("data-action") === "post-add-field" && postAdd) { postAdd[e.target.getAttribute("data-key")] = e.target.value; return; }
    if (e.target.getAttribute("data-action") === "cn-text" && callPaste) { callPaste.text = e.target.value; return; }
    if (e.target.getAttribute("data-action") === "tlog-field" && talentLog) { talentLog[e.target.getAttribute("data-key")] = e.target.value; return; }
    if (e.target.getAttribute("data-action") === "talent-search") {
      talentQuery = e.target.value;
      render();
      var ti = document.querySelector('input[data-action="talent-search"]');
      if (ti) { ti.focus(); ti.setSelectionRange(ti.value.length, ti.value.length); }
      return;
    }
    if (e.target.getAttribute("data-action") === "crm-search") {
      crmQuery = e.target.value;
      render();
      var ci = document.querySelector('input[data-action="crm-search"]');
      if (ci) { ci.focus(); ci.setSelectionRange(ci.value.length, ci.value.length); }
      return;
    }
    if (e.target.getAttribute("data-action") === "client-search") {
      clientQuery = e.target.value;
      render();
      var ci2 = document.querySelector('input[data-action="client-search"]');
      if (ci2) { ci2.focus(); ci2.setSelectionRange(ci2.value.length, ci2.value.length); }
      return;
    }
    if (e.target.getAttribute("data-action") === "draft-edit") {
      var did = e.target.getAttribute("data-did");
      draftEdits[did] = e.target.value;
      var cnt = e.target.parentNode.querySelector(".mv-count");
      if (cnt) {
        var lim = /\/ 200/.test(cnt.textContent) ? 200 : 0;
        cnt.textContent = e.target.value.length + (lim ? " / " + lim : "") + " characters";
        cnt.classList.toggle("over", !!lim && e.target.value.length > lim);
      }
      return;
    }
    if (e.target.getAttribute("data-action") === "pb-draft") { pbDraft.body = e.target.value; return; }
    if (e.target.getAttribute("data-action") === "reply-field" && replyForm) {
      replyForm[e.target.getAttribute("data-key")] = e.target.value;
      if (e.target.getAttribute("data-key") === "note") { var ra = document.getElementById("reply-answers"), rh = answersHtml(e.target.value); if (ra && ra.innerHTML !== rh) ra.innerHTML = rh; }
      return;
    }
    if (e.target.getAttribute("data-action") === "wr-field" && warmEdit) { warmEdit.f[e.target.getAttribute("data-key")] = e.target.value; return; }
    if (e.target.getAttribute("data-action") === "pitch-edit" && pitch) { pitch.edits[e.target.getAttribute("data-key")] = e.target.value; return; }
    if (e.target.getAttribute("data-action") === "af-field" && activityForm) {
      activityForm[e.target.getAttribute("data-field")] = e.target.value;
      return;
    }
    if (e.target.getAttribute("data-action") === "search") {
      filters.q = e.target.value;
      pageSize = PAGE_SIZE_STEP;
      render();
      var input = document.querySelector('input[data-action="search"]');
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }
  });

  document.getElementById("app").addEventListener("keydown", function (e) {
    if (e.key === "Escape" && (view === "pipeline" || view === "crm") && activityForm) { activityForm = null; render(); return; }
    if (e.key !== "Enter") return;
    if (e.target.classList && e.target.classList.contains("cl-tr")) { e.preventDefault(); e.target.click(); return; }
    if (e.target.classList && e.target.classList.contains("stat-link")) { e.preventDefault(); e.target.click(); return; }
    var id = e.target.id;
    if (id === "cap-role-name") { e.preventDefault(); addRoleType(); }
    else if (id === "ql-url" || id === "ql-company") { e.preventDefault(); quickAdd(); }
    else if (id && id.indexOf("doc-input-") === 0) { e.preventDefault(); addDocument(id.slice("doc-input-".length)); }
  });

  // Drag a pipeline card onto another column to change that contact's stage.
  var appEl = document.getElementById("app");
  appEl.addEventListener("dragstart", function (e) {
    var card = e.target.closest ? e.target.closest("[data-drag]") : null;
    if (!card || !e.dataTransfer) return;
    e.dataTransfer.setData("text/plain", card.getAttribute("data-drag"));
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("dragging");
  });
  document.addEventListener("dragleave", function (e) {
    if (!e.relatedTarget) Array.prototype.forEach.call(appEl.querySelectorAll(".drop-on"), function (el) { el.classList.remove("drop-on"); });
  });
  appEl.addEventListener("dragend", function () {
    Array.prototype.forEach.call(appEl.querySelectorAll(".dragging, .drop"), function (el) { el.classList.remove("dragging", "drop"); });
  });
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") !== -1; }
  appEl.addEventListener("dragover", function (e) {
    if (hasFiles(e)) {
      // Files can only land on a drop zone; anywhere else the browser would open them in place of Radar.
      e.preventDefault();
      var z = e.target.closest ? e.target.closest("[data-drop]") : null;
      Array.prototype.forEach.call(appEl.querySelectorAll(".drop-on"), function (el) { if (el !== z) el.classList.remove("drop-on"); });
      if (z && !readOnly) { z.classList.add("drop-on"); e.dataTransfer.dropEffect = "copy"; } else e.dataTransfer.dropEffect = "none";
      return;
    }
    var col = e.target.closest ? e.target.closest(".board-col") : null;
    if (!col) return;
    e.preventDefault();
    col.classList.add("drop");
  });
  appEl.addEventListener("dragleave", function (e) {
    var col = e.target.closest ? e.target.closest(".board-col") : null;
    if (col && !col.contains(e.relatedTarget)) col.classList.remove("drop");
  });
  appEl.addEventListener("drop", function (e) {
    if (hasFiles(e)) {
      e.preventDefault();
      Array.prototype.forEach.call(appEl.querySelectorAll(".drop-on"), function (el) { el.classList.remove("drop-on"); });
      var z = e.target.closest ? e.target.closest("[data-drop]") : null;
      if (!z || readOnly) return;
      var files = e.dataTransfer.files;
      if (z.getAttribute("data-drop") === "talent-new") { readTalentFile(files[0]); return; }
      if (z.getAttribute("data-drop") === "cv") { uploadTalentFiles(z.getAttribute("data-tid"), [files[0]], "auto"); return; }
      if (z.getAttribute("data-drop") === "notes") readNotesFile(z.getAttribute("data-tid"), files[0]);
      else uploadTalentFiles(z.getAttribute("data-tid"), files);
      return;
    }
    var col = e.target.closest ? e.target.closest(".board-col") : null;
    if (!col || !e.dataTransfer) return;
    e.preventDefault();
    var parts = (e.dataTransfer.getData("text/plain") || "").split("|");
    if (parts.length !== 2) { render(); return; }
    if (parts[0] === "talent") { if (col.getAttribute("data-board") === "talent") setTalentStage(parts[1], col.getAttribute("data-stage")); else render(); return; }
    if (col.getAttribute("data-board") === "talent") { render(); return; }
    setContactStage(parts[0], parts[1], col.getAttribute("data-stage"));
  });

  function loadState() {
    document.getElementById("app").innerHTML = '<div class="empty">Loading Nimbl Radar…</div>';
    fetch("/auth/me").then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; return null; }
      return res.ok ? res.json() : { enabled: false };
    }).then(function (who) {
      if (!who) return; // redirecting to login
      currentUser = who.user || null;
      isOwner = who.isOwner !== false;
      return fetch("/api/state").then(function (res) {
        if (res.status === 401) { window.location.href = "/auth/login"; return null; }
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      });
    }).then(function (loaded) {
      if (!loaded) return; // redirecting to login
      state = loaded;
      render();
      if (pendingFocus) { var pf = pendingFocus; pendingFocus = null; focusLead(pf.id, pf.cid); }
      loadPlaybook();
      loadFiles();
      loadJds();
      loadTalent();
      loadPosts();
      handleBackupReturn();
      loadBackupStatus().then(render);
    }).catch(function (err) {
      document.getElementById("app").innerHTML =
        '<div class="empty">Couldn\'t load data from the server: ' + escapeHtml(err.message) + '. Is the API running and DATABASE_URL configured?</div>';
    });
  }

  window.addEventListener("popstate", function () {
    var parts = (window.location.hash || "").replace(/^#/, "").split("/");
    var next = VIEWS.indexOf(parts[0]) !== -1 ? parts[0] : "home";
    activityForm = null;
    stopDictation();
    view = next;
    crmLeadId = next === "crm" && parts[1] ? decodeURIComponent(parts[1]) : null;
    talentLog = null;
    talentId = next === "talent" && parts[1] && parts[1] !== "board" ? decodeURIComponent(parts[1]) : null;
    if (next === "talent") talentPage = parts[1] === "board" ? "board" : (talentId ? talentPage : "home");
    if (parts[0] === "lead" && parts[1]) {
      if (state.leads.length) focusLead(decodeURIComponent(parts[1]), parts[2] ? decodeURIComponent(parts[2]) : "");
      return;
    }
    if (state.leads.length) render();
  });

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && state.leads.length) refreshData(true);
  });

  document.title = "Nimbl Radar";
  loadState();
}());
