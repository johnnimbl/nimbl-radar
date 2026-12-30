// People on jobs: the Hiring page, the jobs on a profile, and the people on each of a company's jobs.
// All three show the same record (server/hiring.js), so moving someone in one place moves them everywhere.
window.RadarHiring = function (ctx) {
  "use strict";
  var J = window.RadarJobStages, RO = window.RadarOutreach, esc = ctx.escapeHtml;
  var company = "", showOut = false, openLog = {}, form = null, q = "";

  function first(t) { return ((t && t.name || "").trim().split(/\s+/)[0]) || "them"; }
  function title(s) { return RO.cleanTitle(s || "") || s || "Job"; }
  function days(m) { return m.stageAt ? Math.max(0, Math.floor((Date.now() - new Date(m.stageAt).getTime()) / 86400000)) : 0; }
  function plural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
  function all() {
    var out = [];
    ctx.talent().forEach(function (t) { t.matches.forEach(function (m) { if (m.status === "added") out.push({ t: t, m: m }); }); });
    return out;
  }
  function find(id) {
    var hit = null;
    ctx.talent().forEach(function (t) { t.matches.forEach(function (m) { if (m.id === id) hit = { t: t, m: m }; }); });
    return hit;
  }
  // What the rest of the app needs to know about the people on a company's jobs.
  function people(l) {
    return all().filter(function (x) { return x.m.leadId === l.id; }).map(function (x) {
      return { id: x.m.id, talentId: x.t.id, name: x.t.name, jobTitle: title(x.m.jobTitle), stage: x.m.stage, reached: x.m.reached, startDate: x.m.startDate, endDate: x.m.endDate };
    });
  }

  /* ---------------- who has been waiting ---------------- */
  function call(x) {
    return ctx.calls().filter(function (s) { return s.talentId === x.t.id && s.status !== "reviewed" && s.callDate && (!s.leadId || s.leadId === x.m.leadId); })[0] || null;
  }
  // { text, late }: one plain line on where this stands.
  function standing(x) {
    var m = x.m, d = days(m), s = m.stage, c = s === "Call Booked" ? call(x) : null;
    if (s === "Placed") return { text: m.startDate ? (m.startDate > ctx.today() ? "Starts " : "Started ") + ctx.fmtDate(m.startDate) : "No start date yet", late: false };
    if (J.isOut(s)) return { text: m.reason || "No reason given", late: false };
    var l = ctx.leads().filter(function (l) { return l.id === m.leadId; })[0], r = l && rolesOf(l).filter(function (r) { return isFor(m, r); })[0];
    if (r && r.closed) return { text: "This job is closed", late: true };
    if (c) {
      var when = ctx.fmtDate(c.callDate) + (c.callTime ? ", " + c.callTime : "") + (c.interviewer ? " with " + c.interviewer : "");
      return c.callDate >= ctx.today() ? { text: "Call " + when, late: false } : { text: "Call was " + when + ". Review it", late: true };
    }
    var ago = d === 0 ? "today" : plural(d, "day") + " ago", late = d >= J.WAIT[s];
    return { text: s === "Contacted" ? "Asked " + ago : s === "Presented" ? (late ? "No answer in " + plural(d, "day") : "Sent " + ago) : s === "Screen Approved" ? (late ? "Not sent yet, approved " + ago : "Approved " + ago) : (d === 0 ? "Since today" : plural(d, "day") + " here"), late: late };
  }
  function waiting() { return all().filter(function (x) { return J.live(x.m.stage) && !dead(x) && standing(x).late; }).sort(function (a, b) { return J.idx(b.m.stage) - J.idx(a.m.stage) || days(b.m) - days(a.m); }); }
  function dead(x) { return ["Lost", "Not a Fit"].indexOf(x.m.leadStatus) !== -1; }

  /* ---------------- pieces ---------------- */
  function who(t, cls) { return '<button type="button" class="' + (cls || "tal-link") + '" data-action="talent-open" data-tid="' + esc(t.id) + '">' + esc(t.name || "(no name)") + '</button>'; }
  function where(m, cls) { return '<button type="button" class="' + (cls || "tm-co") + '" data-action="goto-lead" data-id="' + esc(m.leadId) + '">' + esc(m.company) + '</button>'; }
  function picker(x) {
    if (ctx.readOnly()) return '<span class="ts-pill">' + esc(x.m.stage) + '</span>';
    return '<select class="mini hi-stage" data-hi-stage="' + esc(x.m.id) + '" aria-label="Where ' + esc(first(x.t)) + ' is with this job">' + J.STAGES.map(function (s) { return '<option' + (s === x.m.stage ? " selected" : "") + '>' + s + '</option>'; }).join("") + '</select>';
  }
  function clear(x) { return !x.t.okToShare && J.idx(x.m.stage) >= J.idx("Screen Approved") && J.live(x.m.stage) ? '<span class="hi-late">Not cleared to share</span>' : ""; }
  function line(x) { var s = standing(x); return '<span class="' + (s.late ? "hi-late" : "hi-when") + '">' + esc(s.text) + '</span>'; }
  function bar(m) {
    var at = J.idx(J.isOut(m.stage) ? m.reached : m.stage);
    return '<div class="hi-bar' + (J.isOut(m.stage) ? " hi-off" : "") + '" role="img" aria-label="' + esc(m.stage) + '">' + J.PATH.map(function (s, i) { return '<i title="' + s + '"' + (i <= at ? ' class="on"' : "") + '></i>'; }).join("") + '</div>';
  }
  function history(x) {
    var log = x.m.log.map(function (g) {
      var by = ctx.whoName(g.by), what = g.to ? (g.from ? "<b>" + esc(g.from) + "</b> to <b>" + esc(g.to) + "</b>" : "Picked for this job") : g.from ? "Taken off this job" : "Note";
      return '<li><span class="hi-when">' + ctx.fmtDate(String(g.at).slice(0, 10)) + (by ? " · " + esc(by) : "") + (g.auto ? " · moved by Radar" : "") + '</span><div>' + what + (g.text ? (g.to || g.from ? ". " : ": ") + esc(g.text) : "") + '</div></li>';
    }).join("");
    return '<div class="hi-log">' + (x.m.reasons ? '<p><b>Fits:</b> ' + esc(x.m.reasons) + '</p>' : "") + (x.m.gaps ? '<p><b>Check:</b> ' + esc(x.m.gaps) + '</p>' : "") +
      (log ? '<ul>' + log + '</ul>' : "") +
      (ctx.readOnly() ? "" : '<div class="hi-note"><input type="text" id="hi-note-' + esc(x.m.id) + '" placeholder="Add a note about this job" aria-label="Note about this job"><button type="button" class="btn btn-sm" data-hi="note" data-id="' + esc(x.m.id) + '">Add</button></div>') + '</div>';
  }
  // side "person": on a company's job. side "job": on a profile.
  function row(x, side) {
    var open = !!openLog[x.m.id], n = x.m.log.filter(function (g) { return g.text; }).length;
    return '<div class="hi-row"><div class="hi-main"><div class="hi-top">' + (side === "person" ? who(x.t) : "<strong>" + esc(title(x.m.jobTitle)) + "</strong> <span>at</span> " + where(x.m)) + '</div>' + bar(x.m) +
        '<div class="hi-sub">' + line(x) + clear(x) + '<button type="button" class="btn-link" data-hi="log" data-id="' + esc(x.m.id) + '" aria-expanded="' + open + '">' + (open ? "Hide" : "History and notes" + (n ? " (" + n + ")" : "")) + '</button>' + (ctx.readOnly() ? "" : '<button type="button" class="btn-link jd-del" data-hi="off" data-id="' + esc(x.m.id) + '">Take off this job</button>') + '</div></div>' +
      '<div class="hi-side">' + picker(x) + '</div>' + (open ? history(x) : "") + '</div>';
  }
  function byStage(a, b) { return (J.isOut(a.m.stage)) - (J.isOut(b.m.stage)) || J.idx(b.m.stage) - J.idx(a.m.stage) || days(b.m) - days(a.m); }

  /* ---------------- on a profile ---------------- */
  // One box: the jobs they're on, and jobs that could suit them. Someone not on a job sees the
  // suggestions straight away; for someone who is, they wait behind a link.
  var ideas = { tid: "", key: "", items: null, busy: false, error: false, known: true }, ideasOpen = {}, ideasAll = {};
  function jobs(t) {
    var mine = t.matches.filter(function (m) { return m.status === "added"; }).map(function (m) { return { t: t, m: m }; }).sort(byStage);
    return '<section class="panel tp-panel"><div class="hi-h"><h3>Jobs</h3>' + (ctx.readOnly() ? "" : '<button type="button" class="btn btn-sm" data-hi="pick-job" data-tid="' + esc(t.id) + '">+ Assign to a job</button>') + '</div>' +
      mine.map(function (x) { return row(x, "job"); }).join("") + '<div id="hi-ideas">' + suggested(t) + '</div>' + ctx.notMatches(t) + '</section>';
  }
  function fitOf(n) { return n >= 75 ? ["Strong fit", "3"] : n >= 62 ? ["Good fit", "2"] : ["Maybe", "1"]; }
  function onJob(t) { return t.matches.some(function (m) { return m.status === "added" && J.live(m.stage); }); }
  function loadIdeas(t) {
    var key = [t.stage, t.headline, t.skills.length, (t.files || []).length].concat(t.matches.map(function (m) { return m.id + m.status; })).join("|");
    if (ideas.tid === t.id && ideas.key === key) return;
    ideas = { tid: t.id, key: key, items: ideas.tid === t.id ? ideas.items : null, busy: true, error: false, known: ideas.known };
    var mine = ideas;
    fetch("/api/talent/" + encodeURIComponent(t.id) + "/job-ideas").then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (r) { mine.items = r.items; mine.known = r.known; }).catch(function () { mine.error = true; })
      .then(function () { mine.busy = false; if (mine === ideas) drawIdeas(); });
  }
  function drawIdeas() { var el = document.getElementById("hi-ideas"), t = ctx.talent().filter(function (p) { return p.id === ideas.tid; })[0]; if (el && t) el.innerHTML = suggested(t); }
  function suggested(t) {
    if (t.stage === "Placed" || t.stage === "Not available") return onJob(t) || t.matches.some(function (m) { return m.status === "added"; }) ? "" : '<div class="act-empty">Not on any job yet.</div>';
    loadIdeas(t);
    var on = onJob(t), name = esc(first(t)), none = on ? "" : '<p class="hi-none">' + name + " isn't on a job right now.", list = ideas.items;
    if (!list) return on ? "" : none + (ideas.error ? ' Couldn\'t look for jobs that fit. <button type="button" class="btn-link" data-hi="ideas-retry">Try again</button>' : " Looking through your open jobs…") + '</p>';
    if (!list.length) return on ? "" : none + (ideas.known ? " None of your open jobs looks like a fit." : " Add their CV or LinkedIn PDF and Radar can suggest some.") + '</p>';
    var head = on ? '<button type="button" class="btn-link hi-other" data-hi="ideas-open" data-tid="' + esc(t.id) + '" aria-expanded="' + !!ideasOpen[t.id] + '">' + (ideasOpen[t.id] ? "Hide other jobs" : list.length === 1 ? "1 other job could suit " + name : list.length + " other jobs could suit " + name) + '</button>'
      : none + (list.length === 1 ? " This one could suit them:" : " These could suit them:") + '</p>';
    if (on && !ideasOpen[t.id]) return head;
    var shown = ideasAll[t.id] ? list : list.slice(0, 3);
    return head + '<ul class="hi-ideas">' + shown.map(function (x, i) {
      var f = fitOf(x.score), good = x.why || x.good.join(", "), check = x.gap || x.check.slice(0, 2).join(". ");
      var m = x.matchId ? t.matches.filter(function (m) { return m.id === x.matchId; })[0] : null;
      return '<li><div class="hi-top"><span class="hi-fit hi-fit-' + f[1] + '">' + f[0] + '</span>' + (/^https?:/.test(x.url) ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a>' : '<strong>' + esc(x.title) + '</strong>') + ' <span>at</span> ' + where(x) + '</div>' +
        (good ? '<p><b>Fits:</b> ' + esc(good) + '</p>' : "") + (check ? '<p><b>Check:</b> ' + esc(check) + '</p>' : "") +
        (ctx.readOnly() ? "" : '<div class="hi-do"><button type="button" class="btn btn-sm" data-hi="idea-take" data-tid="' + esc(t.id) + '" data-i="' + i + '" aria-label="Assign to ' + esc(x.title) + '">Assign to this job</button><button type="button" class="btn-link" data-hi="idea-drop" data-tid="' + esc(t.id) + '" data-i="' + i + '">Not a match</button></div>') +
        (m ? ctx.matchDraft(m) : "") + '</li>';
    }).join("") + '</ul>' + (list.length > 3 ? '<button type="button" class="btn-link" data-hi="ideas-all" data-tid="' + esc(t.id) + '">' + (ideasAll[t.id] ? "Show fewer" : "Show " + (list.length - 3) + " more") + '</button>' : "");
  }
  // What the server needs to know about a suggested job to assign it or rule it out.
  function ideaBody(x) { return { matchId: x.matchId, leadId: x.leadId, url: x.url, jobTitle: x.jobTitle, score: x.score, reasons: x.why || x.good.join(", "), gaps: x.gap || x.check.join(". ") }; }

  /* ---------------- on a company ---------------- */
  function rolesOf(l) {
    var out = [];
    if (l.jobTitle || l.jobUrl) out.push({ id: "", title: l.jobTitle || "Main role", url: l.jobUrl || "", closed: !!l.jobClosedAt });
    (l.roleAlerts || []).forEach(function (a) { out.push({ id: a.id, title: a.jobTitle || a.roleType || "Job", url: a.jobUrl || "", closed: !!a.closedAt }); });
    return out;
  }
  function isFor(m, r) { return r.url && m.jobUrl ? r.url === m.jobUrl : RO.roleKey(m.jobTitle) === RO.roleKey(r.title); }
  function groups(l) {
    var rs = rolesOf(l).map(function (r) { return Object.assign(r, { on: [], maybe: [] }); });
    ctx.talent().forEach(function (t) {
      t.matches.forEach(function (m) {
        if (m.leadId !== l.id || m.status === "dismissed") return;
        var r = rs.filter(function (r) { return isFor(m, r); })[0];
        if (!r) { r = { id: null, title: m.jobTitle || "Job", url: m.jobUrl, closed: true, on: [], maybe: [] }; rs.push(r); }
        if (m.status === "added") r.on.push({ t: t, m: m }); else if (t.stage !== "Placed" && t.stage !== "Not available") r.maybe.push({ t: t, m: m });
      });
    });
    return rs;
  }
  // Who in Talent could suit each open job (server/extcandidate.js suggestPeople). The first job without
  // anyone shows its people; the rest wait behind a link so a company with ten jobs stays short.
  var could = { lid: "", key: "", jobs: null, busy: false }, couldOpen = {}, couldAll = {};
  function loadCould(l) {
    var key = [l.status, rolesOf(l).map(function (r) { return r.id + r.closed; }).join(), ctx.talent().map(function (t) { return t.id + t.stage + t.matches.filter(function (m) { return m.leadId === l.id; }).map(function (m) { return m.id + m.status; }).join(); }).join()].join("|");
    if (could.lid === l.id && could.key === key) return;
    could = { lid: l.id, key: key, jobs: could.lid === l.id ? could.jobs : null, busy: true };
    var mine = could;
    fetch("/api/leads/" + encodeURIComponent(l.id) + "/people-ideas").then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (r) { mine.jobs = r.jobs; }).catch(function () { /* the jobs still show without suggestions */ })
      .then(function () { mine.busy = false; if (mine === could) drawCould(); });
  }
  function drawCould() {
    var el = document.querySelector(".hi-co"), l = ctx.leads().filter(function (x) { return x.id === could.lid; })[0];
    if (el && l && el.getAttribute("data-lead") === l.id && !el.contains(document.activeElement && document.activeElement.tagName === "INPUT" ? document.activeElement : null)) el.outerHTML = onCompany(l);
  }
  function couldFor(l, g) {
    var j = could.lid === l.id && could.jobs ? could.jobs.filter(function (j) { return j.roleId === g.id; })[0] : null;
    return j ? j.items.filter(function (x) { return !g.on.some(function (o) { return o.t.id === x.talentId; }); }) : [];
  }
  function couldList(l, g, list, first) {
    if (!list.length) return "";
    var k = l.id + "|" + g.id, open = k in couldOpen ? couldOpen[k] : first, shown = couldAll[k] ? list : list.slice(0, 3);
    return '<div class="hi-could"><button type="button" class="btn-link" data-hi="could-open" data-k="' + esc(k) + '" data-on="' + open + '" aria-expanded="' + open + '">' + (open ? "Hide suggestions" : plural(list.length, "person").replace("persons", "people") + " could suit this job") + '</button>' + (!open ? "" :
      '<ul class="hi-ideas">' + shown.map(function (x) {
        var t = ctx.talent().filter(function (t) { return t.id === x.talentId; })[0], f = fitOf(x.score), good = x.why || x.good.slice(0, 4).join(", "), check = x.gap || x.check[0] || "";
        if (!t) return "";
        return '<li><div class="hi-cand"><div class="hi-top"><span class="hi-fit hi-fit-' + f[1] + '">' + f[0] + '</span>' + who(t) + '</div><p>' + (good ? '<b>Fits:</b> ' + esc(good) + '. ' : "") + (check ? '<b>Check:</b> ' + esc(check) : "") + '</p></div>' +
          (ctx.readOnly() ? "" : '<div class="hi-do"><button type="button" class="btn btn-sm" data-hi="could-take" data-lead="' + esc(l.id) + '" data-role="' + esc(g.id) + '" data-tid="' + esc(t.id) + '" aria-label="Assign ' + esc(t.name) + '">Assign</button><button type="button" class="btn-link" data-hi="could-drop" data-lead="' + esc(l.id) + '" data-role="' + esc(g.id) + '" data-tid="' + esc(t.id) + '" aria-label="' + esc(t.name) + ' is not a match">Not a match</button></div>') + '</li>';
      }).join("") + '</ul>' + (list.length > 3 ? '<button type="button" class="btn-link" data-hi="could-all" data-k="' + esc(k) + '">' + (couldAll[k] ? "Show fewer" : "Show " + (list.length - 3) + " more") + '</button>' : "")) + '</div>';
  }
  function onCompany(l) {
    loadCould(l);
    var ro = ctx.readOnly(), gs = groups(l), add = function (r) { return ro || r.id === null ? "" : '<button type="button" class="btn btn-sm" data-hi="pick-person" data-lead="' + esc(l.id) + '" data-role="' + esc(r.id) + '">+ Add a candidate</button>'; };
    gs.forEach(function (g) { g.could = g.closed || g.id === null ? [] : couldFor(l, g); });
    var shownOne = false, live = gs.filter(function (g) { return g.on.length || !g.closed; });
    live.sort(function (a, b) { return b.on.length - a.on.length || !!b.could.length - !!a.could.length; });
    var empty = live.length && !live.some(function (g) { return g.on.length; }) && could.jobs && could.lid === l.id && !live.some(function (g) { return g.could.length; });
    return '<section class="cc-sec cc-wide hi-co" data-lead="' + esc(l.id) + '"><h3>Candidates by job</h3>' + live.map(function (g) {
      var first = !shownOne && !g.on.length && g.could.length > 0; if (first) shownOne = true;
      return '<div class="hi-job"><div class="hi-h"><h4>' + esc(title(g.title)) + (g.closed ? ' <span class="role-state role-closed">Closed</span>' : "") + '</h4>' + (g.closed ? "" : add(g)) + '</div>' +
        g.on.sort(byStage).map(function (x) { return row(x, "person"); }).join("") + couldList(l, g, g.could, first) + '</div>';
    }).join("") + (empty ? '<p class="hi-when">Nobody in Talent looks like a fit for these yet.</p>' : "") + (gs.length ? "" : '<div class="act-empty">Add a job to this company first.</div>') + '</section>';
  }

  /* ---------------- the Hiring page ---------------- */
  function card(x) {
    return '<div class="kb-card"' + (ctx.readOnly() ? "" : ' draggable="true" data-drag="hire|' + esc(x.m.id) + '"') + '><div class="kb-top">' + who(x.t, "kb-name") + '</div>' +
      '<div class="kb-co">' + esc(title(x.m.jobTitle)) + '</div><div class="kb-co">' + where(x.m, "hi-link") + '</div><div class="kb-meta">' + line(x) + clear(x) + '</div>' +
      (ctx.readOnly() ? "" : '<div class="kb-actions">' + picker(x).replace("mini hi-stage", "mini kb-move") + '</div>') + '</div>';
  }
  function render() {
    var list = all(), cos = {}, names;
    list.forEach(function (x) { cos[x.m.leadId] = x.m.company; });
    if (company && !cos[company]) company = "";
    names = Object.keys(cos).sort(function (a, b) { return cos[a].localeCompare(cos[b]); });
    if (company) list = list.filter(function (x) { return x.m.leadId === company; });
    var out = list.filter(function (x) { return J.isOut(x.m.stage); }), late = waiting().filter(function (x) { return !company || x.m.leadId === company; });
    var head = '<div class="hi-head"><div><h2>Hiring</h2><p class="help">Everyone being considered for a job, and where each one stands. Move someone here and it changes on their profile and the company too.</p></div><div class="hi-tools">' +
      (names.length > 1 ? '<select class="mini" data-hi-co aria-label="Company"><option value="">All companies</option>' + names.map(function (k) { return '<option value="' + esc(k) + '"' + (k === company ? " selected" : "") + '>' + esc(cos[k]) + '</option>'; }).join("") + '</select>' : "") +
      (ctx.readOnly() ? "" : '<button type="button" class="btn btn-primary btn-sm" data-hi="pick-both">+ Assign someone</button>') + '</div></div>';
    if (!list.length) return '<div class="hi">' + head + '<div class="empty"><strong>Nobody is on a job yet.</strong><br>Assign a candidate to a job here, from their profile, or from LinkedIn.</div></div>';
    return '<div class="hi">' + head +
      (late.length ? '<section class="hi-wait"><h3>Waiting too long</h3><ul>' + late.slice(0, 6).map(function (x) { return '<li>' + who(x.t) + ' <span>' + esc(x.m.stage) + ' at ' + esc(x.m.company) + '</span> ' + line(x) + '</li>'; }).join("") + '</ul>' + (late.length > 6 ? '<p class="help">And ' + (late.length - 6) + ' more below.</p>' : "") + '</section>' : "") +
      '<div class="board hi-board">' + J.PATH.map(function (s) {
        var here = list.filter(function (x) { return x.m.stage === s; }).sort(function (a, b) { return standing(b).late - standing(a).late || days(b.m) - days(a.m); });
        return '<div class="board-col' + (here.length ? "" : " is-empty") + '" data-stage="' + s + '" data-board="hiring"><div class="board-head"><span title="' + esc(J.HINT[s]) + '">' + s + '</span><span class="mono">' + here.length + '</span></div><div class="board-body">' +
          (here.length ? here.map(card).join("") : '<div class="board-empty">' + esc(J.HINT[s]) + '</div>') + '</div></div>';
      }).join("") + '</div>' +
      (out.length ? '<button type="button" class="btn-link" data-hi="out">' + (showOut ? "Hide" : "Show") + ' ' + out.length + ' screen rejected or not placed</button>' + (showOut ? '<div class="hi-outs">' + out.map(function (x) { return row(x, "job").replace('<div class="hi-top">', '<div class="hi-top">' + who(x.t) + ': '); }).join("") + '</div>' : "") : "") + '</div>';
  }

  /* ---------------- moving, assigning ---------------- */
  function put(id, body, said) { return ctx.talentApi("PUT", "/api/jobs/" + encodeURIComponent(id), body).then(function (t) { if (t && said) ctx.toast(said); return t; }); }
  function move(id, stage) {
    var x = find(id);
    if (!x || x.m.stage === stage || J.idx(stage) === -1) { ctx.render(); return; }
    if (stage === "Placed" || J.isOut(stage)) { form = { kind: "end", id: id, stage: stage, start: ctx.today(), reason: "", note: "", close: false }; ctx.render(); return; }
    x.m.stage = stage; x.m.stageAt = new Date().toISOString();
    put(id, { stage: stage }, first(x.t) + " moved to " + stage + (stage === "Presented" && !x.t.okToShare ? ". They haven't been cleared to share yet: check that first." : "."));
  }
  // From a call sheet that ended in a no: the same question, with the reason started.
  function reject(id) { if (find(id)) { form = { kind: "end", id: id, stage: "Screen Rejected", start: "", reason: "Not a fit", note: "", close: false }; ctx.render(); } }
  function openJobs() {
    var out = [];
    ctx.leads().forEach(function (l) { if (["Lost", "Not a Fit"].indexOf(l.status) === -1) rolesOf(l).forEach(function (r) { if (!r.closed) out.push({ l: l, r: r }); }); });
    return out;
  }
  function fits(text) { var t = ctx.fold(text); return ctx.fold(q).split(/\s+/).filter(Boolean).every(function (w) { return t.indexOf(w) !== -1; }); }
  function choices() {
    var MAX = 12, rows, t = form.tid ? ctx.talent().filter(function (p) { return p.id === form.tid; })[0] : null, job = form.job;
    if (t) {
      var hint = {}; t.matches.forEach(function (m) { if (m.status === "suggested") hint[m.leadId + "|" + RO.roleKey(m.jobTitle)] = m; });
      rows = openJobs().filter(function (j) { return !t.matches.some(function (m) { return m.status === "added" && m.leadId === j.l.id && isFor(m, j.r); }) && fits(j.l.company + " " + j.r.title); })
        .map(function (j) { j.m = hint[j.l.id + "|" + RO.roleKey(j.r.title)]; return j; })
        .sort(function (a, b) { return !!b.m - !!a.m || (b.l.status === "Won") - (a.l.status === "Won") || (a.l.company || "").localeCompare(b.l.company || ""); });
      return rows.slice(0, MAX).map(function (j) { return '<button type="button" data-hi="do" data-lead="' + esc(j.l.id) + '" data-role="' + esc(j.r.id) + '"><strong>' + esc(title(j.r.title)) + '</strong><span>' + esc(j.l.company) + (j.l.status === "Won" ? " · client" : "") + (j.m ? " · suggested for " + esc(first(t)) : "") + '</span></button>'; }).join("") + more(rows.length, MAX, "jobs");
    }
    rows = ctx.talent().filter(function (p) {
      if (p.stage === "Placed" && !q) return false;
      return !(job && p.matches.some(function (m) { return m.status === "added" && m.leadId === job.lead && isFor(m, job.r); })) && fits([p.name, p.headline, p.location].concat(p.tags || []).join(" "));
    }).map(function (p) { return { p: p, m: job && p.matches.filter(function (m) { return m.status === "suggested" && m.leadId === job.lead && isFor(m, job.r); })[0] }; })
      .sort(function (a, b) { return !!b.m - !!a.m || rank(b.p) - rank(a.p) || (a.p.name || "").localeCompare(b.p.name || ""); });
    return rows.slice(0, MAX).map(function (r) { return '<button type="button" data-hi="' + (job ? "do" : "who") + '" data-tid="' + esc(r.p.id) + '"><strong>' + esc(r.p.name || "(no name)") + '</strong><span>' + esc([window.RadarTags.shortHeadline(r.p.headline), r.p.stage].filter(Boolean).join(" · ")) + (r.m ? " · suggested for this job" : "") + '</span></button>'; }).join("") + more(rows.length, MAX, "people");
  }
  function rank(p) { return { Hotlist: 3, Vetted: 2, "In process": 1 }[p.stage] || 0; }
  function more(n, max, what) { return n ? (n > max ? '<p class="help">' + (n - max) + ' more ' + what + '. Type to narrow it down.</p>' : "") : '<p class="help">Nothing matches' + (q ? " “" + esc(q) + "”" : "") + '.</p>'; }
  function modal() {
    if (!form) return "";
    var h, label;
    if (form.kind === "end") {
      var x = find(form.id); if (!x) { form = null; return ""; }
      var placed = form.stage === "Placed", l = ctx.leads().filter(function (l) { return l.id === x.m.leadId; })[0], r = l && rolesOf(l).filter(function (r) { return isFor(x.m, r) && !r.closed; })[0];
      label = placed ? "Place " + first(x.t) : form.stage;
      h = '<h3>' + (placed ? esc(first(x.t)) + ' got the job' : esc(first(x.t)) + ': ' + form.stage) + '</h3><p class="help">' + esc(title(x.m.jobTitle)) + ' at ' + esc(x.m.company) + '</p>' +
        (placed ? '<label class="hi-f">Start date <input type="date" data-hi-f="start" value="' + esc(form.start) + '"></label>' + (r ? '<label class="hi-check"><input type="checkbox" data-hi-f="close"' + (form.close ? " checked" : "") + '> The job is filled, so mark it closed</label>' : "")
          : '<label class="hi-f">Why? <select data-hi-f="reason"><option value="">Choose a reason</option>' + J.REASONS[form.stage].map(function (s) { return '<option' + (s === form.reason ? " selected" : "") + '>' + s + '</option>'; }).join("") + '</select></label>') +
        '<label class="hi-f">Note (optional) <textarea rows="2" data-hi-f="note">' + esc(form.note) + '</textarea></label>' +
        '<div class="panel-actions"><button type="button" class="btn btn-sm" data-hi="cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-hi="end">' + (placed ? "Mark as placed" : "Save") + '</button></div>';
    } else {
      var t = form.tid ? ctx.talent().filter(function (p) { return p.id === form.tid; })[0] : null;
      label = "Assign to a job";
      h = '<h3>' + (t ? "Which job for " + esc(t.name) + "?" : form.job ? "Who for " + esc(title(form.job.r.title)) + "?" : "Who do you want to assign?") + '</h3>' + (t && t.stage === "Placed" ? '<p class="hi-late">' + esc(first(t)) + ' is already placed.</p>' : "") +
        '<input type="search" id="hi-q" value="' + esc(q) + '" placeholder="' + (t ? "Search jobs and companies" : "Search names, skills and tags") + '" aria-label="Search" autocomplete="off"><div class="hi-list" id="hi-list">' + choices() + '</div>' +
        '<div class="panel-actions"><button type="button" class="btn btn-sm" data-hi="cancel">Cancel</button></div>';
    }
    return '<div class="modal-backdrop" data-hi="backdrop"><div class="modal hi-modal" role="dialog" aria-modal="true" aria-label="' + esc(label) + '">' + h + '</div></div>';
  }
  function pick(f) { form = Object.assign({ kind: "pick" }, f); q = ""; ctx.render(); var i = document.getElementById("hi-q"); if (i) i.focus(); }
  function assign(tid, body) {
    form = null;
    ctx.talentApi("POST", "/api/talent/" + encodeURIComponent(tid) + "/jobs", body).then(function (t) { if (t) ctx.toast(first(t) + " is on the job, as Identified."); });
    ctx.render();
  }

  document.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("[data-hi]") : null; if (!b) return;
    var a = b.getAttribute("data-hi"), id = b.getAttribute("data-id"), tid = b.getAttribute("data-tid"), x;
    if (a === "backdrop") { if (e.target === b) { form = null; ctx.render(); } }
    else if (a === "cancel") { form = null; ctx.render(); }
    else if (a === "log") { openLog[id] = !openLog[id]; ctx.render(); }
    else if (a === "out") { showOut = !showOut; ctx.render(); }
    else if (a === "pick-job") pick({ tid: tid });
    else if (a === "pick-both") pick({});
    else if (a === "who") pick({ tid: tid });
    else if (a === "pick-person") {
      var l = ctx.leads().filter(function (l) { return l.id === b.getAttribute("data-lead"); })[0], r = l && rolesOf(l).filter(function (r) { return r.id === b.getAttribute("data-role"); })[0];
      if (r) pick({ job: { lead: l.id, r: r } });
    }
    else if (a === "do") assign(form.tid || tid, form.job ? { leadId: form.job.lead, roleId: form.job.r.id } : { leadId: b.getAttribute("data-lead"), roleId: b.getAttribute("data-role") });
    else if (a === "ideas-retry") { ideas.key = ""; drawIdeas(); }
    else if (a === "ideas-open") { ideasOpen[tid] = !ideasOpen[tid]; drawIdeas(); }
    else if (a === "ideas-all") { ideasAll[tid] = !ideasAll[tid]; drawIdeas(); }
    else if (a === "idea-take" || a === "idea-drop") {
      x = ideas.tid === tid && ideas.items && ideas.items[+b.getAttribute("data-i")]; if (!x) return;
      ideas.items = ideas.items.filter(function (y) { return y !== x; }); // the list is fetched again once the change is saved
      if (a === "idea-take") { var ib = ideaBody(x); if (!ib.matchId) delete ib.matchId; assign(tid, ib); }
      else { ctx.talentApi("POST", "/api/talent/" + encodeURIComponent(tid) + "/job-ideas/not", ideaBody(x)).then(function (t) { if (t) ctx.toast("Radar won't suggest that job for " + first(t) + " again."); else { ideas.key = ""; drawIdeas(); } }); drawIdeas(); }
    }
    else if (a === "could-open") { couldOpen[b.getAttribute("data-k")] = b.getAttribute("data-on") !== "true"; drawCould(); }
    else if (a === "could-all") { var ck = b.getAttribute("data-k"); couldAll[ck] = !couldAll[ck]; drawCould(); }
    else if (a === "could-take" || a === "could-drop") {
      var cj = (could.jobs || []).filter(function (j) { return j.roleId === b.getAttribute("data-role"); })[0], cx = cj && cj.items.filter(function (x) { return x.talentId === tid; })[0]; if (!cx) return;
      cj.items = cj.items.filter(function (x) { return x !== cx; });
      if (a === "could-take") assign(tid, cx.matchId ? { matchId: cx.matchId } : { leadId: could.lid, roleId: cj.roleId });
      else { ctx.talentApi("POST", "/api/talent/" + encodeURIComponent(tid) + "/job-ideas/not", Object.assign(ideaBody(cx), { leadId: could.lid, url: cj.url, jobTitle: cj.title })).then(function (t) { if (t) ctx.toast("Radar won't suggest " + first(t) + " for this job again."); else { could.key = ""; drawCould(); } }); drawCould(); }
    }
    else if (a === "take") { x = find(id); if (x) assign(x.t.id, { matchId: id }); }
    else if (a === "note") {
      var i = document.getElementById("hi-note-" + id), text = i ? i.value.trim() : "";
      if (!text) { ctx.toast("Write the note first."); return; }
      ctx.talentApi("POST", "/api/jobs/" + encodeURIComponent(id) + "/notes", { text: text });
    }
    else if (a === "off") { x = find(id); if (x && window.confirm("Take " + (x.t.name || "them") + " off this job? If it didn't work out, choose Screen Rejected or Not Placed instead, so you keep the reason.")) ctx.talentApi("DELETE", "/api/jobs/" + encodeURIComponent(id)).then(function (t) { if (t) ctx.toast(first(t) + " is off the " + title(x.m.jobTitle) + " job."); }); }
    else if (a === "end") {
      var f = form; x = find(f.id);
      if (J.isOut(f.stage) && !f.reason) { ctx.toast("Choose a reason. It helps you see why people drop out."); return; }
      form = null;
      put(f.id, { stage: f.stage, startDate: f.start, reason: f.reason, note: f.note }, f.stage === "Placed" ? first(x.t) + " is placed at " + x.m.company + "." : first(x.t) + " is marked " + f.stage + ".").then(function (t) {
        if (!t || !f.close || f.stage !== "Placed") return;
        var l = ctx.leads().filter(function (l) { return l.id === x.m.leadId; })[0], r = l && rolesOf(l).filter(function (r) { return isFor(x.m, r) && !r.closed; })[0];
        if (r) ctx.closeRole(l.id, r.id);
      });
      ctx.render();
    }
  });
  document.addEventListener("change", function (e) {
    var t = e.target; if (!t.getAttribute) return;
    if (t.hasAttribute("data-hi-stage")) move(t.getAttribute("data-hi-stage"), t.value);
    else if (t.hasAttribute("data-hi-co")) { company = t.value; ctx.render(); }
    else if (t.hasAttribute("data-hi-end")) put(t.getAttribute("data-hi-end"), { endDate: t.value });
    else if (t.hasAttribute("data-hi-start")) put(t.getAttribute("data-hi-start"), { startDate: t.value });
    else if (t.hasAttribute("data-hi-f") && form) form[t.getAttribute("data-hi-f")] = t.type === "checkbox" ? t.checked : t.value;
  });
  document.addEventListener("input", function (e) {
    var t = e.target;
    if (t.id === "hi-q" && form) { q = t.value; var el = document.getElementById("hi-list"); if (el) el.innerHTML = choices(); }
    else if (t.getAttribute && t.getAttribute("data-hi-f") === "note" && form) form.note = t.value;
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && form) { form = null; ctx.render(); } });

  return { render: render, modal: modal, jobs: jobs, onCompany: onCompany, people: people, waiting: waiting, standing: standing, move: move, reject: reject, pick: pick, active: function () { return all().filter(function (x) { return J.live(x.m.stage); }).length; }, openForm: function () { return !!form; } };
};
