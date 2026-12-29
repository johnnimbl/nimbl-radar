// Screening sheets in the Talent tab (server/screening.js). app.js hands over what it needs and asks
// for HTML; this file keeps its own state and listens for data-sc attributes.
window.RadarScreening = function (ctx) {
  "use strict";
  var esc = ctx.escapeHtml;
  var STATUS = { prep: "To prepare", booked: "Booked", done: "To review", reviewed: "Reviewed" };
  var OPTS = {
    recommendation: ["Put forward", "Put forward after checks", "Second call", "Not a fit"],
    english: ["Basic", "Conversational", "Professional", "Fluent / C1+"],
    usHours: ["Yes, full overlap", "Partial overlap", "No"]
  };
  var OUT_LABELS = { recommendation: "Recommendation", english: "English", usHours: "US hours", notice: "Notice period", salary: "Salary expectation",
    travel: "Travel and visa", gaps: "Gaps", samples: "Samples asked for", nextStep: "Next step", summary: "Call summary" };
  var data = null, loading = false, loadedAt = 0;     // { items, roles }
  var sheets = {};                      // id -> full sheet
  var tab = {};                         // id -> "prep" | "call" | "after"
  var picks = {};                       // id -> { key: false } for unticked suggestions
  var form = null;                      // new sheet form: { talentId, jdId, roleTitle, interviewer, callDate, callTime }
  var adding = false, find = "";        // "+ New call sheet" on the list: choosing the candidate
  var who = "";                         // dashboard filter
  var queue = {}, timer = null, sending = Promise.resolve(), unsaved = 0;

  function route() {
    var p = (window.location.hash || "").replace(/^#/, "").split("/");
    if (p[0] !== "talent") return null;
    if (p[1] === "screenings") return { page: "list" };
    if (p[1] === "screen" && p[2]) return { page: "sheet", id: decodeURIComponent(p[2]) };
    return null;
  }
  function go(hash) { window.history.pushState(null, "", hash); ctx.render(); window.scrollTo(0, 0); }

  function api(method, url, body, keepalive) {
    return fetch(url, { method: method, keepalive: !!keepalive, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
      .then(function (res) {
        if (res.status === 401) { window.location.href = "/auth/login"; throw new Error("Sign-in required."); }
        return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || "HTTP " + res.status); return j; });
      });
  }
  function say(err) { ctx.toast(err.message || "Something went wrong."); }

  function typing() { var a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== "checkbox"; }
  function load(quiet) {
    if (loading) return; loading = true;
    api("GET", "/api/screenings").then(function (d) {
      var changed = JSON.stringify(d) !== JSON.stringify(data); data = d;
      if (changed && !(quiet && typing())) ctx.render();
    }).catch(function () { if (!data) data = { items: [], roles: [] }; }).finally(function () { loading = false; });
  }
  var fetching = {};
  function loadSheet(id, quiet) {
    if (fetching[id] || (quiet && unsaved)) return; fetching[id] = true;
    api("GET", "/api/screenings/" + encodeURIComponent(id)).then(function (s) {
      if (quiet && (unsaved || typing())) return;
      var changed = JSON.stringify(s) !== JSON.stringify(sheets[id]); sheets[id] = s;
      if (changed) ctx.render();
    }).catch(function (e) { if (!quiet) { sheets[id] = { missing: e.message }; ctx.render(); } }).finally(function () { fetching[id] = false; });
  }

  // Edits are batched, sent one request at a time, and merged by the server.
  function merge(q, patch) {
    Object.keys(patch).forEach(function (k) {
      if (k === "answers") {
        q.answers = q.answers || {};
        Object.keys(patch.answers).forEach(function (a) { q.answers[a] = Object.assign({}, q.answers[a], patch.answers[a]); });
      } else if (k === "outcome" || k === "brief") q[k] = Object.assign({}, q[k], patch[k]);
      else q[k] = patch[k];
    });
    return q;
  }
  function save(id, patch, now) {
    merge(queue[id] || (queue[id] = {}), patch);
    unsaved = 1; mark("Saving…");
    clearTimeout(timer); timer = setTimeout(flush, now ? 0 : 700);
  }
  function flush(keepalive) {
    clearTimeout(timer);
    var ids = Object.keys(queue);
    if (!ids.length) return sending;
    var batch = queue; queue = {};
    sending = sending.then(function () {
      return Promise.all(ids.map(function (id) {
        return api("PUT", "/api/screenings/" + encodeURIComponent(id), batch[id], keepalive === true).then(function (s) {
          var cur = sheets[id]; if (!cur) return;
          ["status", "hasTranscript", "waitingForClaude", "suggestions"].forEach(function (k) { cur[k] = s[k]; });
          var el = document.querySelector("[data-sc-status]"); if (el && document.activeElement !== el) el.value = s.status;
        }).catch(function (e) { queue[id] = merge(batch[id], queue[id] || {}); mark("Not saved: " + e.message); throw e; });
      })).then(function () {
        if (!Object.keys(queue).length) { unsaved = 0; mark("Saved"); }
        data = null;
      }).catch(function () { timer = setTimeout(flush, 5000); });
    });
    return sending;
  }
  function mark(text) { var el = document.querySelector("[data-sc-saved]"); if (el) el.textContent = text; }

  /* ---------------- rendering ---------------- */
  function opt(v, label, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? " selected" : "") + '>' + esc(label) + '</option>'; }
  function when(s) { return s.callDate ? ctx.fmtDate(s.callDate) + (s.callTime ? ", " + esc(s.callTime) : "") : "Not booked"; }
  function pill(s) { return '<span class="scr-pill scr-' + s.status + '">' + STATUS[s.status] + '</span>'; }

  function renderList() {
    if (!data) { load(); return '<div class="tal">' + '<div class="empty">Loading screening sheets…</div></div>'; }
    var people = data.items.map(function (s) { return s.interviewer; }).filter(function (v, i, a) { return v && a.indexOf(v) === i; }).sort();
    var items = data.items.filter(function (s) { return !who || s.interviewer === who; });
    var stats = '<div class="stats">' + Object.keys(STATUS).map(function (k) {
      var n = items.filter(function (s) { return s.status === k; }).length;
      return '<div class="stat' + (k === "done" && n ? " stat-highlight" : "") + '"><div class="num">' + n + '</div><div class="lbl">' + STATUS[k] + '</div></div>';
    }).join("") + '</div>';
    var chips = people.length ? '<div class="filters"><div class="chipset">' + [""].concat(people).map(function (p) {
      return '<button type="button" class="chip" aria-pressed="' + (who === p) + '" data-sc="who" data-v="' + esc(p) + '">' + (p ? esc(p) : "Everyone") + '</button>';
    }).join("") + '</div></div>' : "";
    var table = items.length ? '<div class="table-wrap scr-table"><table><thead><tr><th>Candidate</th><th>Role</th><th>Call</th><th>Who</th><th>Status</th><th>Recommendation</th><th>Next step</th></tr></thead><tbody>' +
      items.map(function (s) {
        return '<tr><td><button type="button" class="btn-link scr-name" data-sc="open" data-id="' + s.id + '">' + esc(s.talentName) + '</button></td>' +
          '<td>' + esc(s.roleTitle) + (s.company ? '<div class="tal-muted">' + esc(s.company) + '</div>' : "") + '</td>' +
          '<td>' + when(s) + '</td><td>' + esc(s.interviewer || "—") + '</td><td>' + pill(s) +
          (s.waitingForClaude ? '<div class="tal-muted">Transcript waiting for Claude</div>' : s.suggestionCount ? '<div class="tal-muted">' + s.suggestionCount + ' suggestions to check</div>' : "") + '</td>' +
          '<td>' + esc(s.outcome.recommendation || "—") + '</td><td>' + esc(s.outcome.nextStep || "—") + '</td></tr>';
      }).join("") + '</tbody></table></div>'
      : '<div class="empty"><strong>No call sheets yet.</strong><br>Start one with "New call sheet".</div>';
    return '<div class="tal">' + (adding ? renderAdd() : '<div class="scr-head"><p class="help">One sheet per candidate per role: what to ask, what they said, and what you decided.</p><button type="button" class="btn btn-primary" data-sc="add">+ New call sheet</button></div>') + stats + chips + table + '</div>';
  }

  // Starting a sheet from the list: pick the person, then the same form as on their profile.
  function people() {
    var words = ctx.fold(find).split(/\s+/).filter(Boolean);
    var hits = ctx.talent().filter(function (t) { var s = ctx.fold([t.name, t.headline, t.location].join(" ")); return words.every(function (w) { return s.indexOf(w) !== -1; }); })
      .sort(function (a, b) { return onJobs(b).length - onJobs(a).length || (a.name || "").localeCompare(b.name || ""); });
    return hits.length ? hits.slice(0, 8).map(function (t) { return '<button type="button" data-sc="add-who" data-id="' + esc(t.id) + '"><strong>' + esc(t.name || "(no name)") + '</strong><span>' + esc([t.headline, onJobs(t).map(function (m) { return "on a job at " + m.company; })[0]].filter(Boolean).join(" · ")) + '</span></button>'; }).join("") +
      (hits.length > 8 ? '<p class="help">' + (hits.length - 8) + ' more. Type to narrow it down.</p>' : "") : '<p class="help">Nobody matches. Add them to Talent first.</p>';
  }
  function onJobs(t) { return (t.matches || []).filter(function (m) { return m.status === "added" && m.stage !== "Placed" && m.stage !== "Not going ahead"; }); }
  function renderAdd() {
    var t = form && ctx.talent().filter(function (p) { return p.id === form.talentId; })[0];
    return '<section class="panel tp-panel scr-add"><h3>New call sheet' + (t ? " for " + esc(t.name) : "") + '</h3>' + (t ? '<button type="button" class="btn-link" data-sc="add-back">Choose someone else</button>' + renderForm(t)
      : '<label class="sc-f sc-wide"><span>Who is the call with?</span><input type="search" id="scr-find" value="' + esc(find) + '" placeholder="Search candidates" autocomplete="off"></label><div class="hi-list" id="scr-people">' + people() + '</div>' +
        '<div class="panel-actions"><button type="button" class="btn btn-sm" data-sc="new-cancel">Cancel</button></div>') + '</section>';
  }
  // The job they're already on, when it has a job description.
  function newForm(id) {
    var t = ctx.talent().filter(function (p) { return p.id === id; })[0], jd = "", RO = window.RadarOutreach;
    onJobs(t || {}).some(function (m) {
      var at = data ? data.roles.filter(function (r) { return r.leadId === m.leadId; }) : [];
      var same = at.filter(function (r) { return RO.roleKey(r.title) === RO.roleKey(m.jobTitle); })[0];
      jd = (same || {}).jdId || ""; return !!jd;
    });
    return { talentId: id, jdId: jd, roleTitle: "", interviewer: "", callDate: "", callTime: "" };
  }

  function area(label, field, value, rows, ph) {
    return '<label class="sc-f sc-wide"><span>' + label + '</span><textarea rows="' + rows + '" data-sc-f="' + field + '" placeholder="' + esc(ph || "") + '">' + esc(value || "") + '</textarea></label>';
  }
  function sections(s) {
    var out = [];
    s.questions.forEach(function (q) {
      var g = out.filter(function (x) { return x.name === q.section; })[0];
      if (!g) out.push(g = { name: q.section, list: [] });
      g.list.push(q);
    });
    return out;
  }

  function renderPrep(s) {
    var terms = s.brief.terms.length ? '<h3 class="tp-gap">Words explained</h3>' + s.brief.terms.map(function (t) {
      return '<details class="scr-term"><summary>' + esc(t.term) + '</summary><p>' + esc(t.meaning) + '</p></details>';
    }).join("") : "";
    var soon = s.status === "prep" || s.status === "booked";
    return (s.preparedAt ? '<p class="tp-note">Claude prepared this on ' + ctx.fmtDate(s.preparedAt) + '. Change anything you like.</p>' : soon ? '<div class="tal-warn scr-soon">These are starter questions. Claude writes better ones, and what to ask ' + esc((s.talentName || "").split(/\s+/)[0] || "them") + ' in particular, on the next weekday morning at about 8:20. Need it sooner? Ask Claude to "prepare the call sheets in Radar".</div>' : "") +
      '<div class="tp-grid"><div class="tp-col"><section class="panel tp-panel"><h3>Before the call</h3>' +
        area("The role in plain English", "brief.summary", s.brief.summary, 6) +
        area("What this role needs", "brief.check", s.brief.check, 3, "What the client won't do without") +
        area("Ask this person in particular", "prepNotes", s.prepNotes, 5, "Gaps in their profile, things to confirm") + terms + '</section></div>' +
      '<div class="tp-col"><section class="panel tp-panel"><h3>Questions for this role</h3><p class="tp-note">Changes carry over to the next candidate screened for this role.</p>' +
        s.questions.map(function (q) {
          return '<div class="scr-edit"><textarea rows="2" data-sc-q="' + q.id + '" aria-label="Question">' + esc(q.q) + '</textarea>' +
            '<div><label class="tal-check' + (q.must ? " on" : "") + '"><input type="checkbox" data-sc-must="' + q.id + '"' + (q.must ? " checked" : "") + '> Must ask</label>' +
            '<button type="button" class="btn-link" data-sc="q-del" data-q="' + q.id + '">Remove</button></div></div>';
        }).join("") +
        '<button type="button" class="btn btn-sm" data-sc="q-add">+ Add question</button></section></div></div>';
  }

  function renderCall(s) {
    var notes = (s.prepNotes || "").trim();
    return '<p class="tp-note">Tell them before you start the transcript in Google Meet.</p>' +
      (notes ? '<section class="panel tp-panel scr-prep"><h3>Ask them in particular</h3><div class="scr-prep-text">' + esc(notes) + '</div></section>' : "") + sections(s).map(function (g) {
      return '<section class="panel tp-panel"><h3>' + esc(g.name) + '</h3>' + g.list.map(function (q) {
        var a = s.answers[q.id] || {};
        return '<div class="scr-q' + (a.done ? " done" : "") + '"><label class="scr-ask"><input type="checkbox" data-sc-done="' + q.id + '"' + (a.done ? " checked" : "") + '><span>' + esc(q.q) +
          (q.must ? ' <em class="scr-must">Must ask</em>' : "") + '</span></label>' + (q.hint ? '<div class="scr-hint">' + esc(q.hint) + '</div>' : "") +
          '<textarea rows="2" data-sc-note="' + q.id + '" placeholder="Their answer" aria-label="Answer">' + esc(a.note || "") + '</textarea></div>';
      }).join("") + '</section>';
    }).join("");
  }

  function renderSuggestions(s) {
    var keys = Object.keys(s.suggestions);
    if (!keys.length) return "";
    var off = picks[s.id] || {};
    return '<section class="panel tp-panel scr-sugg"><h3>Suggested from the transcript</h3><p class="tp-note">Check each one against the quote. Only ticked ones are saved.</p>' +
      keys.map(function (k) {
        var it = s.suggestions[k], isOut = k.indexOf("outcome.") === 0;
        var label = isOut ? OUT_LABELS[k.slice(8)] : (s.questions.filter(function (q) { return q.id === k; })[0] || {}).q;
        var cur = isOut ? s.outcome[k.slice(8)] : (s.answers[k] || {}).note;
        return '<label class="scr-s"><input type="checkbox" data-sc-pick="' + k + '"' + (off[k] === false ? "" : " checked") + '><span><strong>' + esc(label) + '</strong><span class="scr-val">' + esc(it.value) + '</span>' +
          (it.quote ? '<span class="scr-quote">“' + esc(it.quote) + '”</span>' : "") +
          (it.found ? "" : '<span class="scr-warn">Quote not found in the transcript. Check this one.</span>') +
          (cur ? '<span class="tal-muted">' + (isOut ? "Replaces: " : "Adds to: ") + esc(cur) + '</span>' : "") + '</span></label>';
      }).join("") + '<div class="panel-actions"><button type="button" class="btn btn-primary" data-sc="apply">Apply ticked</button></div></section>';
  }

  function renderAfter(s) {
    function pick(k) {
      return '<label class="sc-f"><span>' + OUT_LABELS[k] + '</span><select class="mini" data-sc-f="outcome.' + k + '">' + opt("", "Not set", s.outcome[k] || "") +
        OPTS[k].map(function (o) { return opt(o, o, s.outcome[k]); }).join("") + '</select></label>';
    }
    function text(k, ph) {
      return '<label class="sc-f"><span>' + OUT_LABELS[k] + '</span><input type="text" data-sc-f="outcome.' + k + '" value="' + esc(s.outcome[k] || "") + '" placeholder="' + (ph || "") + '"></label>';
    }
    return '<div class="tp-grid"><div class="tp-col"><section class="panel tp-panel"><h3>Call transcript</h3>' +
        (s.transcriptWanted ? '<div class="tal-warn">Radar adds the transcript by itself after the call, once Google has it ready. <button type="button" class="btn-link" data-sc="pull">Check now</button></div>' : s.transcriptDeleted ? '<p class="tp-note">The transcript was deleted from Radar.</p>' : "") +
        area(s.transcriptWanted ? "Or paste it here" : "Google Meet transcript", "transcript", s.transcript, 10) +
        (s.transcript || s.transcriptWanted ? '<button type="button" class="btn-link" data-sc="forget">' + (s.transcript ? "Delete the transcript" : "Don\'t fetch a transcript for this call") + '</button>' : "") +
        (s.waitingForClaude ? '<div class="tal-warn">Waiting for Claude. Ask Claude to "read the screening transcripts in Radar", then check the suggestions here.</div>' : "") +
      '</section>' + renderSuggestions(s) + '</div>' +
      '<div class="tp-col"><section class="panel tp-panel"><h3>Outcome</h3><div class="sc-grid">' + pick("recommendation") + pick("english") + pick("usHours") +
        text("notice", "e.g. 2 weeks") + text("salary") + '</div>' +
        area("Call summary", "outcome.summary", s.outcome.summary, 3) + area("Gaps", "outcome.gaps", s.outcome.gaps, 2) +
        area("Samples asked for", "outcome.samples", s.outcome.samples, 2) + area("Next step", "outcome.nextStep", s.outcome.nextStep, 1) +
        '<div class="panel-actions">' + (s.status === "reviewed"
          ? '<span class="tal-muted">Reviewed' + (s.reviewedBy ? " by " + esc(ctx.whoName(s.reviewedBy) || s.reviewedBy) : "") + '. Saved to the candidate\'s profile.</span><button type="button" class="btn btn-sm" data-sc="reopen">Reopen</button>'
          : '<button type="button" class="btn btn-primary" data-sc="review">Mark reviewed</button>') + '</div></section></div></div>';
  }

  // The open step survives a refresh in the middle of a call.
  function savedTab(id) { try { var v = window.sessionStorage.getItem("scr-tab-" + id); return /^(prep|call|after)$/.test(v || "") ? v : ""; } catch (e) { return ""; } }
  function renderSheet(id) {
    var s = sheets[id];
    if (!s) { loadSheet(id); return '<div class="tal">' + '<div class="empty">Loading screening sheet…</div></div>'; }
    if (s.missing) return '<div class="tal">' + '<div class="empty">' + esc(s.missing) + '</div></div>';
    // The client's name is only shown while preparing, in case the screen is shared on the call.
    var t = tab[id] || savedTab(id) || (s.status === "done" || s.status === "reviewed" ? "after" : "prep");
    tab[id] = t;
    return '<div class="tp"><div class="tp-topbar"><button type="button" class="btn-link tp-back" data-sc="list">← All call sheets</button><span class="tal-muted" data-sc-saved role="status">' + (unsaved ? "Saving…" : "") + '</span></div>' +
      '<section class="panel tp-head"><div class="tp-top"><div class="tp-id"><h2>' + esc(s.talentName) + '</h2><div class="tal-headline">' + esc(s.roleTitle) + (s.company && t === "prep" ? " · " + esc(s.company) : "") + '</div></div>' +
        '<div class="tal-flags">' + (/^https:\/\/meet\.google\.com\//.test(s.meetLink || "") ? '<a class="btn btn-sm" href="' + esc(s.meetLink) + '" target="_blank" rel="noopener">Join the call</a>' : "") + '<button type="button" class="btn btn-sm" data-sc="candidate" data-id="' + esc(s.talentId) + '">Candidate profile</button><button type="button" class="btn btn-sm btn-ghost" data-sc="remove">Delete sheet</button></div></div>' +
        '<div class="tp-facts"><label>Who\'s calling <input type="text" data-sc-f="interviewer" value="' + esc(s.interviewer) + '" placeholder="e.g. Brian"></label>' +
          '<label>Call date <input type="date" data-sc-f="callDate" value="' + esc(s.callDate) + '"' + (s.inCalendar ? ' disabled title="Move the call in Google Calendar"' : "") + '></label>' +
          '<label>Time <input type="text" data-sc-f="callTime" value="' + esc(s.callTime) + '" placeholder="e.g. 19:00 Spain"' + (s.inCalendar ? ' disabled title="Move the call in Google Calendar"' : "") + '></label>' +
          '<label>Status <select class="mini" data-sc-f="status" data-sc-status' + (s.status === "reviewed" ? " disabled" : "") + '>' +
            Object.keys(STATUS).map(function (k) { return k === "reviewed" && s.status !== "reviewed" ? "" : opt(k, STATUS[k], s.status); }).join("") + '</select></label></div></section>' +
      '<div class="scr-tabs" role="tablist">' + [["prep", "1. Prepare"], ["call", "2. Call"], ["after", "3. After"]].map(function (x) {
        return '<button type="button" role="tab" class="chip" aria-selected="' + (t === x[0]) + '" aria-pressed="' + (t === x[0]) + '" data-sc="tab" data-v="' + x[0] + '">' + x[1] + '</button>';
      }).join("") + '</div>' +
      (t === "prep" ? renderPrep(s) : t === "call" ? renderCall(s) : renderAfter(s)) + '</div>';
  }

  function renderForm(t) {
    var matched = (t.matches || []).map(function (m) { return m.leadId; });
    var roles = data.roles.slice().sort(function (a, b) { return (matched.indexOf(b.leadId) !== -1) - (matched.indexOf(a.leadId) !== -1); });
    return '<div class="scr-new"><label class="sc-f sc-wide"><span>Role</span><select class="mini" data-sc-new="jdId">' + opt("", "Another role (type it below)", form.jdId) +
        roles.map(function (r) { return opt(r.jdId, r.company + ": " + r.title, form.jdId); }).join("") + '</select></label>' +
      (form.jdId ? "" : '<label class="sc-f sc-wide"><span>Role name</span><input type="text" data-sc-new="roleTitle" value="' + esc(form.roleTitle) + '"></label>') +
      '<div class="sc-grid sc-wide"><label class="sc-f"><span>Who\'s calling</span><input type="text" data-sc-new="interviewer" value="' + esc(form.interviewer) + '"></label>' +
      '<label class="sc-f"><span>Call date</span><input type="date" data-sc-new="callDate" value="' + esc(form.callDate) + '"></label>' +
      '<label class="sc-f"><span>Time</span><input type="text" data-sc-new="callTime" value="' + esc(form.callTime) + '"></label></div>' +
      '<div class="panel-actions"><button type="button" class="btn btn-sm" data-sc="new-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-sc="new-save">Create sheet</button></div></div>';
  }
  function profilePanel(t) {
    if (!data) load();
    var mine = data ? data.items.filter(function (s) { return s.talentId === t.id; }) : [];
    return '<section class="panel tp-panel"><h3>Call sheets</h3>' +
      mine.map(function (s) {
        return '<div class="tp-sub"><div><button type="button" class="btn-link scr-name" data-sc="open" data-id="' + s.id + '">' + esc(s.roleTitle) + '</button>' +
          '<div class="tal-muted">' + when(s) + (s.interviewer ? " · " + esc(s.interviewer) : "") + (s.outcome.recommendation ? " · " + esc(s.outcome.recommendation) : "") + '</div></div>' + pill(s) + '</div>';
      }).join("") +
      (data && form && form.talentId === t.id ? renderForm(t) : '<div class="tp-gap"><button type="button" class="btn btn-sm" data-cal="open" data-id="' + esc(t.id) + '">Book a call</button> <button type="button" class="btn btn-sm" data-sc="new" data-id="' + esc(t.id) + '">+ New call sheet</button></div>') +
    '</section>';
  }

  /* ---------------- events ---------------- */
  function current() { var r = route(); return r && r.page === "sheet" ? sheets[r.id] : null; }
  function field(el) {
    if (el.dataset.scNew) {
      form[el.dataset.scNew] = el.value;
      if (el.dataset.scNew === "jdId") ctx.render();
      return;
    }
    var s = current(); if (!s) return;
    var d = el.dataset, patch = {};
    if (d.scF) {
      var p = d.scF.split(".");
      if (p.length === 2) { s[p[0]][p[1]] = el.value; patch[p[0]] = {}; patch[p[0]][p[1]] = el.value; }
      else { s[p[0]] = el.value; patch[p[0]] = el.value; }
    } else if (d.scNote || d.scDone) {
      var id = d.scNote || d.scDone, change = d.scNote ? { note: el.value } : { done: el.checked };
      s.answers[id] = Object.assign({}, s.answers[id], change);
      patch.answers = {}; patch.answers[id] = change;
      if (d.scDone) el.closest(".scr-q").classList.toggle("done", el.checked);
    } else if (d.scQ || d.scMust) {
      s.questions.forEach(function (q) {
        if (q.id === d.scQ) q.q = el.value;
        if (q.id === d.scMust) { q.must = el.checked; el.parentNode.classList.toggle("on", el.checked); }
      });
      patch.questions = s.questions.filter(function (q) { return q.q.trim(); });
    } else if (d.scPick) { (picks[s.id] = picks[s.id] || {})[d.scPick] = el.checked; return; }
    else return;
    save(s.id, patch);
  }
  document.addEventListener("input", function (e) { if (e.target.id !== "scr-find") return; find = e.target.value; var el = document.getElementById("scr-people"); if (el) el.innerHTML = people(); });
  var SEL = "[data-sc-f],[data-sc-note],[data-sc-done],[data-sc-q],[data-sc-must],[data-sc-pick],[data-sc-new]";
  document.addEventListener("input", function (e) { if (e.target.matches && e.target.matches(SEL) && !/^(checkbox)$/.test(e.target.type) && e.target.tagName !== "SELECT") field(e.target); });
  document.addEventListener("change", function (e) {
    var el = e.target;
    if (!el.matches || !el.matches(SEL)) return;
    if (el.type === "checkbox" || el.tagName === "SELECT") field(el);
    // A pasted transcript or a booked date changes what the page shows.
    else if (el.dataset.scF === "transcript") flush().then(function () { ctx.render(); });
  });

  function act(s, path, body) {
    return flush().then(function () {
      if (queue[s.id]) throw new Error("Your last change hasn't saved yet. Check your connection and try again.");
      return api("POST", "/api/screenings/" + s.id + path, body);
    })
      .then(function (n) { sheets[s.id] = n; data = null; ctx.render(); return n; }).catch(say);
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-sc]");
    if (!b) return;
    var a = b.dataset.sc, s = current();
    if (a === "list") { flush().then(function () { data = null; go("#talent/screenings"); }); }
    else if (a === "open") { delete sheets[b.dataset.id]; go("#talent/screen/" + b.dataset.id); }
    else if (a === "who") { who = b.dataset.v; ctx.render(); }
    else if (a === "candidate") { flush().then(function () { data = null; ctx.openTalent(b.dataset.id); }); }
    else if (a === "new" || a === "add-who") { form = newForm(b.dataset.id); ctx.render(); }
    else if (a === "add") { adding = true; form = null; find = ""; ctx.render(); var i = document.getElementById("scr-find"); if (i) i.focus(); }
    else if (a === "add-back") { form = null; ctx.render(); }
    else if (a === "new-cancel") { form = null; adding = false; ctx.render(); }
    else if (a === "new-save") { api("POST", "/api/screenings", form).then(function (n) { form = null; adding = false; data = null; sheets[n.id] = n; go("#talent/screen/" + n.id); }).catch(say); }
    else if (!s) return;
    else if (a === "tab") { tab[s.id] = b.dataset.v; try { window.sessionStorage.setItem("scr-tab-" + s.id, b.dataset.v); } catch (err) { /* ignore */ } ctx.render(); }
    else if (a === "q-add") { s.questions.push({ id: "q" + Date.now().toString(36), section: "Role", q: "", hint: "", must: false }); ctx.render(); var all = document.querySelectorAll("[data-sc-q]"); all[all.length - 1].focus(); }
    else if (a === "q-del") { s.questions = s.questions.filter(function (q) { return q.id !== b.dataset.q; }); save(s.id, { questions: s.questions }, true); ctx.render(); }
    else if (a === "apply") { var off = picks[s.id] || {}; act(s, "/apply", { keys: Object.keys(s.suggestions).filter(function (k) { return off[k] !== false; }) }).then(function () { delete picks[s.id]; }); }
    else if (a === "review") { act(s, "/review").then(function (n) { if (n) { ctx.reloadTalent(); ctx.toast("Reviewed. Added to " + n.talentName + "'s profile."); } }); }
    else if (a === "reopen") act(s, "/reopen");
    else if (a === "pull") { b.disabled = true; flush().then(function () { return api("POST", "/api/screenings/" + s.id + "/transcript"); }).then(function (r) { sheets[s.id] = r.sheet; data = null; ctx.render(); if (r.said) ctx.toast(r.said); }).catch(function (e) { b.disabled = false; say(e); }); }
    else if (a === "forget") {
      if (s.transcript && !window.confirm("Delete the transcript and anything suggested from it? Answers already saved in this sheet or on their profile stay, so clear those yourself. Google keeps its own copy in Drive: delete that too.")) return;
      if (queue[s.id]) delete queue[s.id].transcript;
      flush().then(function () { return api("DELETE", "/api/screenings/" + s.id + "/transcript"); }).then(function (n) { sheets[s.id] = n; data = null; ctx.render(); }).catch(say);
    }
    else if (a === "remove") {
      if (!window.confirm("Delete this screening sheet, including its notes and transcript?" + (s.inCalendar ? " The call stays in Google Calendar: cancel it there if it's off." : ""))) return;
      delete queue[s.id];
      api("DELETE", "/api/screenings/" + s.id).then(function () { data = null; go("#talent/screenings"); }).catch(say);
    }
  });

  // The dashboard and open sheet stay current while someone else is working on them.
  setInterval(function () {
    var r = route();
    if (!r || document.visibilityState !== "visible") return;
    if (r.page === "list") load(true); else loadSheet(r.id, true);
  }, 15000);
  window.addEventListener("pagehide", function () { flush(true); });

  return {
    active: function () { return !!route(); },
    render: function () { var r = route(); return r.page === "list" ? renderList() : renderSheet(r.id); },
    // For the Home page: what's planned. Loads in the background the first time.
    items: function () { if (!loading && Date.now() - loadedAt > 60000) { loadedAt = Date.now(); load(true); } return data ? data.items : []; },
    profilePanel: profilePanel,
    forget: function () { data = null; sheets = {}; } // after a candidate is deleted
  };
};
