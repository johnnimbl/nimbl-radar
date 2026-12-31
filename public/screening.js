// Screening sheets in the Talent tab (server/screening.js). app.js hands over what it needs and asks
// for HTML; this file keeps its own state and listens for data-sc attributes.
window.RadarScreening = function (ctx) {
  "use strict";
  var esc = ctx.escapeHtml;
  var STATUS = { prep: "To prepare", booked: "Booked", done: "To review", reviewed: "Reviewed" };
  // What each kind of call covers. Notes on hidden questions are kept, and a question with notes always shows.
  var DEPTH = { quick: ["Quick intro", "about 15 min", "How they speak, how they come across, and a project or two."],
    standard: ["Screening", "about 30 min", "The quick intro, plus the must-ask questions for this role."],
    deep: ["In depth", "about 45 min", "Every question for this role."] };
  var OPTS = {
    presence: ["Great", "OK", "Weak"],
    recommendation: ["Put forward", "Put forward after checks", "Second call", "Not a fit"],
    english: ["Basic", "Conversational", "Professional", "Fluent / C1+"],
    usHours: ["Yes, full overlap", "Partial overlap", "No"]
  };
  var OUT_LABELS = { presence: "How they came across", recommendation: "Recommendation", english: "English", usHours: "US hours", notice: "Notice period", salary: "Rate",
    travel: "Travel and visa", gaps: "Gaps", samples: "Samples asked for", nextStep: "Next step", summary: "Call summary" };
  var data = null, loading = false, loadedAt = 0;     // { items, roles }
  var sheets = {};                      // id -> full sheet
  var tab = {};                         // id -> "prep" | "call" | "after"
  var picks = {};                       // id -> { key: false } for unticked suggestions
  var form = null;                      // new sheet form: { talentId, jdId, roleTitle, interviewer, callDate, callTime }
  var adding = false, find = "";        // "+ New call sheet" on the list: choosing the candidate
  var who = "";                         // dashboard filter
  var editing = {};                     // id + part -> true while its text boxes are open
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
      var was = JSON.stringify((sheets[id] || {}).files), changed = JSON.stringify(s) !== JSON.stringify(sheets[id]); sheets[id] = s;
      // Someone typing answers elsewhere shouldn't reload the document being read here.
      if (changed && !(quiet && tab[id] === "docs" && JSON.stringify(s.files) === was)) ctx.render();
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
    var table = items.length ? '<div class="table-wrap scr-table"><table><thead><tr><th>Candidate</th><th>Role</th><th>Call</th><th>Who</th><th>Status</th><th>Recommendation</th><th>Next step</th><th></th></tr></thead><tbody>' +
      items.map(function (s) {
        return '<tr><td><button type="button" class="btn-link scr-name" data-sc="open" data-id="' + s.id + '">' + esc(s.talentName) + '</button></td>' +
          '<td>' + esc(s.roleTitle) + (s.company ? '<div class="tal-muted">' + esc(s.company) + '</div>' : "") + '</td>' +
          '<td>' + when(s) + '</td><td>' + esc(s.interviewer || "—") + '</td><td>' + pill(s) +
          (s.waitingForClaude ? '<div class="tal-muted">Transcript waiting for Claude</div>' : s.suggestionCount ? '<div class="tal-muted">' + s.suggestionCount + ' suggestions to check</div>' : "") + '</td>' +
          '<td>' + esc(s.outcome.recommendation || "—") + '</td><td>' + esc(s.outcome.nextStep || "—") + '</td><td>' + delBtn(s) + '</td></tr>';
      }).join("") + '</tbody></table></div>'
      : '<div class="empty"><strong>No call sheets yet.</strong><br>Start one with "New call sheet".</div>';
    return '<div class="tal">' + (adding ? renderAdd() : '<div class="scr-head"><p class="help">One sheet per candidate per role: what to ask, what they said, and what you decided.</p><button type="button" class="btn btn-primary" data-sc="add">+ New call sheet</button></div>') + stats + chips + table + '</div>';
  }

  // Starting a sheet from the list: pick the person, then the same form as on their profile.
  function people() {
    var words = ctx.fold(find).split(/\s+/).filter(Boolean);
    var hits = ctx.talent().filter(function (t) { var s = ctx.fold([t.name, t.headline, t.location].join(" ")); return words.every(function (w) { return s.indexOf(w) !== -1; }); })
      .sort(function (a, b) { return onJobs(b).length - onJobs(a).length || (a.name || "").localeCompare(b.name || ""); });
    return hits.length ? hits.slice(0, 8).map(function (t) { return '<button type="button" data-sc="add-who" data-id="' + esc(t.id) + '"><strong>' + esc(t.name || "(no name)") + '</strong><span>' + esc([window.RadarTags.shortHeadline(t.headline), onJobs(t).map(function (m) { return "on a job at " + m.company; })[0]].filter(Boolean).join(" · ")) + '</span></button>'; }).join("") +
      (hits.length > 8 ? '<p class="help">' + (hits.length - 8) + ' more. Type to narrow it down.</p>' : "") : '<p class="help">Nobody matches. Add them to Talent first.</p>';
  }
  function onJobs(t) { return (t.matches || []).filter(function (m) { return m.status === "added" && window.RadarJobStages.live(m.stage); }); }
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
    return { talentId: id, jdId: jd, depth: "quick", roleTitle: "", interviewer: "", callDate: "", callTime: "" };
  }

  function area(label, field, value, rows, ph) {
    return '<label class="ck-f"><span>' + label + '</span><textarea rows="' + rows + '" data-sc-f="' + field + '" placeholder="' + esc(ph || "") + '">' + esc(value || "") + '</textarea></label>';
  }
  function text(label, field, value, ph, type, off) {
    return '<label class="ck-f"><span>' + label + '</span><input type="' + (type || "text") + '" data-sc-f="' + field + '" value="' + esc(value || "") + '" placeholder="' + esc(ph || "") + '"' + (off ? ' disabled title="Move the call in Google Calendar"' : "") + '></label>';
  }
  // Big buttons for a choice, as on the first call kits. Pressing the chosen one again clears it.
  function seg(field, options, cur) {
    return '<div class="ck-seg" role="group">' + options.map(function (o) { return '<button type="button" aria-pressed="' + (o[0] === cur) + '" data-sc="choose" data-f="' + field + '" data-v="' + esc(o[0]) + '">' + esc(o[1]) + '</button>'; }).join("") + '</div>';
  }
  function same(list) { return list.map(function (o) { return [o, o]; }); }
  function first(s) { return (s.talentName || "").trim().split(/\s+/)[0] || "them"; }
  // Plain text with "- " lines as a proper list.
  function rich(t) {
    var h = "", list = false;
    String(t || "").split(/\n/).forEach(function (ln) {
      var m = /^\s*[-•*]\s+(.*)$/.exec(ln);
      if (m) { if (!list) { h += "<ul>"; list = true; } h += "<li>" + esc(m[1]) + "</li>"; }
      else { if (list) { h += "</ul>"; list = false; } if (ln.trim()) h += "<p>" + esc(ln.trim()) + "</p>"; }
    });
    return h + (list ? "</ul>" : "");
  }
  function notesFor(s) { return String(s.prepNotes || "").replace(/^\s*ask .{1,40} in particular:?\s*/i, "").trim(); }
  function shown(s) {
    return s.questions.filter(function (q) {
      var a = s.answers[q.id] || {};
      return s.depth === "deep" || q.quick || (s.depth === "standard" && q.must) || a.done || (a.note || "").trim();
    });
  }
  function depthPicker(s) {
    return '<div class="ck-card ck-kind"><h3>What kind of call is this?</h3><div class="ck-seg" role="group">' + Object.keys(DEPTH).map(function (k) {
      return '<button type="button" aria-pressed="' + (s.depth === k) + '" data-sc="depth" data-v="' + k + '"><strong>' + DEPTH[k][0] + '</strong><small>' + DEPTH[k][1] + '</small></button>'; }).join("") + '</div><p class="ck-sub">' + DEPTH[s.depth][2] + " " + shown(s).length + ' questions.</p></div>';
  }
  function edit(s, part, label) { var on = editing[s.id + part]; return '<button type="button" class="btn-link" data-sc="edit" data-part="' + part + '">' + (on ? "Done" : label || "Edit") + '</button>'; }
  function sections(s) {
    var out = [];
    shown(s).forEach(function (q) {
      var g = out.filter(function (x) { return x.name === q.section; })[0];
      if (!g) out.push(g = { name: q.section, list: [] });
      g.list.push(q);
    });
    return out;
  }

  // A private link to this sheet alone, for someone who shouldn't see the rest of Radar (server/calllink.js).
  var sharing = {}, links = {};
  function renderShare(s) {
    if (!sharing[s.id]) return "";
    var l = links[s.id], to = esc((s.interviewer || "").split(" ")[0]);
    return '<div class="ck-card ck-share"><div class="ck-h"><h3>' + (to ? "Send this sheet to " + to : "Send this sheet to someone") + '</h3><button type="button" class="btn-link" data-sc="share">Close</button></div>' +
      (!l ? '<p class="ck-sub">Loading…</p>' : !l.path ? '<p>They can read the preparation, fill in the answers and finish the notes, without signing in. They\'ll see the client\'s name, the job description, and the CV, work samples and LinkedIn page, but nothing else in Radar.</p><button type="button" class="btn btn-primary" data-sc="link-new">Make a private link</button>'
        : '<div class="ck-link"><input type="text" readonly id="ck-link" aria-label="Private link" value="' + esc(window.location.origin + l.path) + '"><button type="button" class="btn btn-primary" data-sc="link-copy">Copy link</button></div>' +
          '<p class="ck-sub">Works until ' + ctx.fmtDate(l.until) + ', or until you save the call to their profile. ' + (l.finishedAt ? "<strong>They\'ve finished the notes.</strong>" : l.openedAt ? "It\'s been opened." : "Not opened yet.") + ' Anyone with the link can open it, so send it only to the person making the call.</p>' +
          '<button type="button" class="btn-link" data-sc="link-new">Make a new link</button> <button type="button" class="btn-link jd-del" data-sc="link-off">Turn it off</button>') + '</div>';
  }
  function setLink(s, method) {
    return api(method, "/api/screenings/" + s.id + "/link").then(function (l) { links[s.id] = l; ctx.render(); return l; }).catch(say);
  }
  function clientCard(s) {
    var c = s.client || {}, links = (c.site ? '<a href="' + esc(c.site) + '" target="_blank" rel="noopener noreferrer">' + (c.careers ? "Careers page" : "Website") + ' ↗</a>' : "") + (c.linkedin ? '<a href="' + esc(c.linkedin) + '" target="_blank" rel="noopener noreferrer">LinkedIn page ↗</a>' : "");
    return s.company && (c.about || links) ? '<div class="ck-card"><h3>The client: ' + esc(s.company) + '</h3>' + (c.about ? '<p>' + esc(c.about) + '</p>' : "") + (links ? '<p class="ck-links">' + links + '</p>' : "") + '</div>' : "";
  }
  function renderPrep(s) {
    var soon = s.status === "prep" || s.status === "booked", b = s.brief, n = notesFor(s), a = s.about || {}, name = esc(first(s));
    var role = editing[s.id + "role"], who = editing[s.id + "who"], qs = editing[s.id + "qs"];
    return depthPicker(s) +
      '<div class="ck-card"><div class="ck-h"><h3>The role in 30 seconds</h3>' + edit(s, "role") + '</div>' + (role ? area("In plain English", "brief.summary", b.summary, 6) + area("What they must have", "brief.check", b.check, 4, "What the client won't do without")
        : (rich(b.summary) || '<p class="ck-sub">Nothing written yet.</p>') + (b.check ? '<h4>What they must have</h4>' + rich(b.check) : "")) + '<p class="ck-warn">Don\'t name the client or quote a rate on the call.</p></div>' + clientCard(s) +
      '<div class="ck-card"><div class="ck-h"><h3>About ' + name + '</h3>' + edit(s, "who") + '</div>' + (a.headline || a.location ? '<p><strong>' + esc(window.RadarTags.shortHeadline(a.headline)) + '</strong>' + (a.location ? (a.headline ? "<br>" : "") + esc(a.location) : "") + '</p>' : "") + (a.summary && !/^ranked /i.test(a.summary) ? '<p>' + esc(a.summary) + '</p>' : "") +
        (who ? area("Worth asking " + name, "prepNotes", s.prepNotes, 7, "Gaps in their profile, things to confirm. Start each line with a dash.") : n ? '<h4>Worth asking ' + name + '</h4>' + rich(n) : '<p class="ck-sub">Nothing noted to ask them in particular.</p>') + '</div>' +
      (b.terms.length ? '<div class="ck-card"><h3>Words explained</h3>' + b.terms.map(function (t) { return '<details><summary>' + esc(t.term) + '</summary><p>' + esc(t.meaning) + '</p></details>'; }).join("") + '</div>' : "") +
      '<div class="ck-card"><div class="ck-h"><h3>The questions</h3>' + edit(s, "qs", "Change them") + '</div>' + (qs ? '<p class="ck-sub">Changes carry over to the next candidate for this role.</p>' + s.questions.map(function (q) {
          return '<div class="scr-edit"><textarea rows="2" data-sc-q="' + q.id + '" aria-label="Question">' + esc(q.q) + '</textarea><div><label class="tal-check' + (q.quick ? " on" : "") + '"><input type="checkbox" data-sc-quick="' + q.id + '"' + (q.quick ? " checked" : "") + '> In the quick intro</label>' +
            '<label class="tal-check' + (q.must ? " on" : "") + '"><input type="checkbox" data-sc-must="' + q.id + '"' + (q.must ? " checked" : "") + '> Must ask</label><button type="button" class="btn-link" data-sc="q-del" data-q="' + q.id + '">Remove</button></div></div>';
        }).join("") + '<button type="button" class="btn btn-sm" data-sc="q-add">+ Add question</button>'
        : '<ol class="ck-ol">' + shown(s).map(function (q) { return '<li>' + esc(q.q) + '</li>'; }).join("") + '</ol>') +
      '</div>' + (s.preparedAt ? '<p class="ck-sub">Claude prepared this on ' + ctx.fmtDate(s.preparedAt) + '.</p>' : soon ? '<p class="ck-sub">Claude adds questions for this role on the next weekday morning, at about 8:20. The quick intro is ready now. Need the rest sooner? Ask Claude to "prepare the call sheets in Radar".</p>' : "") +
      '<button type="button" class="btn btn-primary ck-next" data-sc="tab" data-v="call">Start the call</button>';
  }

  function renderCall(s) {
    var n = notesFor(s), asked = false, about = !n ? "" : '<details class="ck-card ck-about"' + (s.depth === "quick" ? "" : " open") + '><summary>' + (s.depth === "quick" ? "If there's time: worth asking " : "Worth asking ") + esc(first(s)) + '</summary>' + rich(n) + '</details>';
    var html = sections(s).map(function (g) {
      var before = !asked && /^(practicalities|close)$/i.test(g.name) ? about : ""; if (before) asked = true;
      return before + '<h4 class="ck-sec">' + esc(g.name) + '</h4>' + g.list.map(function (q) {
        var a = s.answers[q.id] || {};
        return '<div class="ck-card scr-q' + (a.done ? " done" : "") + '"><label class="scr-ask"><input type="checkbox" data-sc-done="' + q.id + '"' + (a.done ? " checked" : "") + '><span>' + esc(q.q) + (q.must && s.depth !== "quick" ? ' <em class="scr-must">must ask</em>' : "") + '</span></label>' +
          (q.hint ? '<p class="ck-hint">' + esc(q.hint) + '</p>' : "") + '<textarea rows="2" data-sc-note="' + q.id + '" placeholder="Their answer" aria-label="Answer: ' + esc(q.q) + '">' + esc(a.note || "") + '</textarea></div>';
      }).join("");
    }).join("");
    return depthPicker(s) + html + (asked ? "" : about) + '<button type="button" class="btn btn-primary ck-next" data-sc="tab" data-v="after">Finish and add your notes</button>';
  }

  function renderSuggestions(s) {
    var keys = Object.keys(s.suggestions);
    if (!keys.length) return "";
    var off = picks[s.id] || {};
    return '<section class="ck-card scr-sugg"><h3>Suggested from the transcript</h3><p class="ck-sub">Check each one against the quote. Only ticked ones are saved.</p>' +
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

  function recap(s) {
    var o = s.outcome, out = ["Call with " + s.talentName, s.roleTitle], add = function (l, v) { if (v) out.push(l + ": " + v); };
    out.push(""); ["presence", "english", "recommendation", "usHours", "notice", "salary", "gaps", "samples", "nextStep"].forEach(function (k) { add(OUT_LABELS[k], o[k]); });
    if (o.summary) out.push("", o.summary);
    s.questions.forEach(function (q) { var n = ((s.answers[q.id] || {}).note || "").trim(); if (n) out.push("", q.q, "> " + n); });
    return out.join("\n");
  }
  function renderAfter(s) {
    var o = s.outcome, more = o.gaps || o.samples || o.nextStep;
    return renderSuggestions(s) +
      '<div class="ck-card"><div class="ck-two ck-money">' + text("Rate they\'re asking for", "outcome.salary", o.salary, "e.g. $45 an hour") + text("Notice period", "outcome.notice", o.notice, "e.g. 2 weeks") + '</div>' +
        (s.about.rate && s.about.rate !== o.salary ? '<p class="ck-sub">Their profile says ' + esc(s.about.rate) + '.</p>' : "") + '<h3>How did they come across?</h3>' + seg("outcome.presence", same(OPTS.presence), o.presence) +
        '<h3>Their English</h3>' + seg("outcome.english", same(OPTS.english), o.english) +
        '<h3>Put them forward?</h3>' + seg("outcome.recommendation", [["Put forward", "Yes"], ["Put forward after checks", "Yes, after checks"], ["Second call", "Second call"], ["Not a fit", "No"]], o.recommendation) +
        area("Overall impression", "outcome.summary", o.summary, 4, "A line or two is enough") + '</div>' +
      '<div class="ck-card"><h3>US hours</h3>' + seg("outcome.usHours", same(OPTS.usHours), o.usHours) +
        '<details' + (more ? " open" : "") + '><summary>Gaps, samples and next step</summary>' + area("Gaps", "outcome.gaps", o.gaps, 2) + area("Samples asked for", "outcome.samples", o.samples, 2) + area("Next step", "outcome.nextStep", o.nextStep, 2) + '</details></div>' +
      '<details class="ck-card"' + (s.transcriptWanted || s.transcriptDeleted || (s.transcript && s.status !== "reviewed") ? " open" : "") + '><summary>Call transcript' + (s.transcript ? "" : " (optional)") + '</summary>' +
        (s.transcriptWanted ? '<p class="ck-sub">Radar adds it by itself after the call, once Google has it ready. <button type="button" class="btn-link" data-sc="pull">Check now</button></p>' : s.transcriptDeleted ? '<p class="ck-sub">The transcript was deleted from Radar.</p>' : "") +
        (s.waitingForClaude ? '<p class="ck-warn">Waiting for Claude, who reads it on the next weekday morning at about 8:20. Sooner? Ask Claude to "read the screening transcripts in Radar".</p>' : "") +
        area(s.transcriptWanted ? "Or paste it here" : "Paste it from Google Meet", "transcript", s.transcript, 8) +
        (s.transcript || s.transcriptWanted ? '<button type="button" class="btn-link" data-sc="forget">' + (s.transcript ? "Delete the transcript" : "Don\'t fetch a transcript for this call") + '</button>' : "") + '</details>' +
      '<details class="ck-card"><summary>Everything in one summary</summary><pre id="ck-recap">' + esc(recap(s)) + '</pre><button type="button" class="btn btn-sm" data-sc="copy">Copy summary</button></details>' +
      (s.status === "reviewed" ? '<div class="ck-done"><span>✓ Reviewed' + (s.reviewedBy ? " by " + esc(ctx.whoName(s.reviewedBy) || s.reviewedBy) : "") + '. It\'s on ' + esc(first(s)) + '\'s profile.</span><button type="button" class="btn btn-sm" data-sc="reopen">Reopen</button></div>'
        : '<button type="button" class="btn btn-primary ck-next" data-sc="review">Save to ' + esc(first(s)) + '\'s profile</button>');
  }

  function renderDocs(s) {
    var files = s.files || [], some = files.some(function (f) { return !f.caller; });
    return (files.length ? window.RadarDocs.render(files.map(function (f) { return { name: f.name, sub: f.kind + " · " + ctx.fmtDate(f.date) + (f.caller ? "" : " · only in Radar"), url: "/api/talent-files/" + encodeURIComponent(f.id) }; })) : '<div class="ck-card"><p class="ck-sub">No documents yet.</p></div>') +
      '<p class="ck-sub">Someone with the private link can open CVs, work samples and LinkedIn PDFs.' + (some ? ' The ones marked "only in Radar" stay hidden from them. To share one, change its type to "Work sample" on the profile.' : "") + ' <button type="button" class="btn-link" data-sc="candidate" data-id="' + esc(s.talentId) + '">Add or change documents</button></p>';
  }
  // The open step survives a refresh in the middle of a call.
  function savedTab(id) { try { var v = window.sessionStorage.getItem("scr-tab-" + id); return /^(prep|call|after|docs)$/.test(v || "") ? v : ""; } catch (e) { return ""; } }
  function renderSheet(id) {
    var s = sheets[id];
    if (!s) { loadSheet(id); return '<div class="tal">' + '<div class="empty">Loading screening sheet…</div></div>'; }
    if (s.missing) return '<div class="tal">' + '<div class="empty">' + esc(s.missing) + '</div></div>';
    var t = tab[id] || savedTab(id) || (s.status === "done" || s.status === "reviewed" ? "after" : "prep");
    tab[id] = t;
    var det = editing[s.id + "det"];
    return '<div class="ck"><div class="ck-top"><button type="button" class="btn-link" data-sc="list">← All call sheets</button><span class="ck-sub" data-sc-saved role="status">' + (unsaved ? "Saving…" : "") + '</span></div>' +
      '<header class="ck-head"><div><h2>' + esc(s.talentName) + '</h2><p>' + esc(s.roleTitle) + (s.company ? " · " + esc(s.company) : "") + '<br>' + when(s) + (s.interviewer ? " · " + esc(s.interviewer) + " is calling" : "") + ' ' + edit(s, "det", "Change") + '</p></div>' +
        '<div class="ck-btns">' + (/^https:\/\/meet\.google\.com\//.test(s.meetLink || "") ? '<a class="btn btn-primary" href="' + esc(s.meetLink) + '" target="_blank" rel="noopener">Join the call</a>' : "") +
          (s.jdId ? '<a class="btn" href="/api/job-descriptions/' + encodeURIComponent(s.jdId) + '/pdf" target="_blank" rel="noopener">Job description</a>' : "") + '<button type="button" class="btn" data-sc="candidate" data-id="' + esc(s.talentId) + '">Their profile</button>' +
          (/^https:\/\/([a-z]+\.)?linkedin\.com\//.test((s.about || {}).linkedin || "") ? '<a class="btn" href="' + esc(s.about.linkedin) + '" target="_blank" rel="noopener">LinkedIn</a>' : "") +
          (s.status === "reviewed" ? "" : '<button type="button" class="btn" data-sc="share" aria-expanded="' + !!sharing[s.id] + '">Share the sheet</button>') + '</div></header>' + renderShare(s) +
      (det ? '<div class="ck-card"><div class="ck-two">' + text("Who\'s calling", "interviewer", s.interviewer, "e.g. Brian") + text("Call date", "callDate", s.callDate, "", "date", s.inCalendar) + text("Time", "callTime", s.callTime, "e.g. 19:00 Spain", "", s.inCalendar) +
        '<label class="ck-f"><span>Status</span><select data-sc-f="status" data-sc-status' + (s.status === "reviewed" ? " disabled" : "") + '>' + Object.keys(STATUS).map(function (k) { return k === "reviewed" && s.status !== "reviewed" ? "" : opt(k, STATUS[k], s.status); }).join("") + '</select></label></div>' +
        '<button type="button" class="btn-link jd-del" data-sc="remove">Delete this call sheet</button></div>' : "") +
      '<div class="ck-tabs" role="tablist">' + [["prep", "1. Prepare"], ["call", "2. Call"], ["after", "3. Notes"], ["docs", "Documents"]].map(function (x) {
        return '<button type="button" role="tab" aria-selected="' + (t === x[0]) + '" data-sc="tab" data-v="' + x[0] + '">' + x[1] + '</button>';
      }).join("") + '</div>' + (t === "prep" ? renderPrep(s) : t === "call" ? renderCall(s) : t === "docs" ? renderDocs(s) : renderAfter(s)) + '</div>';
  }

  function renderForm(t) {
    var matched = (t.matches || []).map(function (m) { return m.leadId; });
    var roles = data.roles.slice().sort(function (a, b) { return (matched.indexOf(b.leadId) !== -1) - (matched.indexOf(a.leadId) !== -1); });
    return '<div class="scr-new"><label class="sc-f sc-wide"><span>Role</span><select class="mini" data-sc-new="jdId">' + opt("", "Another role (type it below)", form.jdId) +
        roles.map(function (r) { return opt(r.jdId, r.company + ": " + r.title, form.jdId); }).join("") + '</select></label>' +
      (form.jdId ? "" : '<label class="sc-f sc-wide"><span>Role name</span><input type="text" data-sc-new="roleTitle" value="' + esc(form.roleTitle) + '"></label>') +
      '<label class="sc-f sc-wide"><span>Kind of call</span><select class="mini" data-sc-new="depth">' + Object.keys(DEPTH).map(function (k) { return opt(k, DEPTH[k][0] + ", " + DEPTH[k][1], form.depth); }).join("") + '</select></label>' +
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
          '<div class="tal-muted">' + when(s) + (s.interviewer ? " · " + esc(s.interviewer) : "") + (s.outcome.recommendation ? " · " + esc(s.outcome.recommendation) : "") + '</div></div><div class="scr-end">' + pill(s) + delBtn(s) + '</div></div>';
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
    } else if (d.scQ || d.scMust || d.scQuick) {
      s.questions.forEach(function (q) {
        if (q.id === d.scQ) q.q = el.value;
        if (q.id === d.scQuick) { q.quick = el.checked; el.parentNode.classList.toggle("on", el.checked); }
        if (q.id === d.scMust) { q.must = el.checked; el.parentNode.classList.toggle("on", el.checked); }
      });
      patch.questions = s.questions.filter(function (q) { return q.q.trim(); });
    } else if (d.scPick) { (picks[s.id] = picks[s.id] || {})[d.scPick] = el.checked; return; }
    else return;
    save(s.id, patch);
  }
  document.addEventListener("input", function (e) { if (e.target.id !== "scr-find") return; find = e.target.value; var el = document.getElementById("scr-people"); if (el) el.innerHTML = people(); });
  var SEL = "[data-sc-f],[data-sc-note],[data-sc-done],[data-sc-q],[data-sc-must],[data-sc-quick],[data-sc-pick],[data-sc-new]";
  document.addEventListener("input", function (e) { if (e.target.matches && e.target.matches(SEL) && !/^(checkbox)$/.test(e.target.type) && e.target.tagName !== "SELECT") field(e.target); });
  document.addEventListener("change", function (e) {
    var el = e.target;
    if (!el.matches || !el.matches(SEL)) return;
    if (el.type === "checkbox" || el.tagName === "SELECT") field(el);
    // A pasted transcript or a booked date changes what the page shows.
    else if (el.dataset.scF === "transcript") flush().then(function () { ctx.render(); });
  });

  function removeSheet(id, isOpen) {
    var s = sheets[id] || (data ? data.items.filter(function (x) { return x.id === id; })[0] : null);
    if (!s) return;
    var noted = s.status === "done" || s.status === "reviewed" || s.asked || s.hasTranscript || Object.keys(s.outcome).some(function (k) { return s.outcome[k]; });
    if (!window.confirm("Delete the call sheet for " + s.talentName + " (" + s.roleTitle + ")? You can't get it back." +
      (noted ? " Its notes" + (s.hasTranscript ? " and transcript" : "") + " go too." : "") + (s.status === "reviewed" ? " What was saved to their profile stays." : "") +
      (s.inCalendar ? " The call stays in Google Calendar: cancel it there if it's off." : ""))) return;
    delete queue[id];
    api("DELETE", "/api/screenings/" + id).then(function (r) {
      delete sheets[id]; data = null;
      if (r.movedBack) ctx.reloadTalent();
      ctx.toast("Call sheet deleted." + (r.movedBack ? " " + s.talentName + " is back to \"" + r.movedBack.stage + "\"" + (r.movedBack.job ? " for " + r.movedBack.job : "") + "." : ""));
      if (isOpen) go("#talent/screenings"); else ctx.render();
    }).catch(say);
  }
  function delBtn(s) { return '<button type="button" class="btn-link jd-del scr-del" data-sc="remove" data-id="' + esc(s.id) + '" aria-label="Delete the call sheet for ' + esc(s.talentName + ", " + s.roleTitle) + '">Delete</button>'; }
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
    else if (a === "remove") removeSheet((s && s.id) || b.dataset.id, !!s);
    else if (!s) return;
    else if (a === "tab") { tab[s.id] = b.dataset.v; try { window.sessionStorage.setItem("scr-tab-" + s.id, b.dataset.v); } catch (err) { /* ignore */ } ctx.render(); window.scrollTo(0, 0); }
    else if (a === "depth") { s.depth = b.dataset.v; save(s.id, { depth: s.depth }, true); ctx.render(); }
    else if (a === "share") { sharing[s.id] = !sharing[s.id]; ctx.render(); if (sharing[s.id]) setLink(s, "GET"); }
    else if (a === "link-new") {
      if (links[s.id] && links[s.id].path && !window.confirm("Make a new link? The one you've already sent will stop working.")) return;
      flush().then(function () { return setLink(s, "POST"); });
    }
    else if (a === "link-off") setLink(s, "DELETE").then(function (l) { if (l) ctx.toast("The link is off."); });
    else if (a === "link-copy") { var li = document.getElementById("ck-link"); li.select(); navigator.clipboard.writeText(li.value).then(function () { ctx.toast("Link copied."); }, function () { ctx.toast("Couldn't copy. The link is selected, so copy it by hand."); }); }
    else if (a === "edit") { var k = s.id + b.dataset.part; editing[k] = !editing[k]; ctx.render(); }
    else if (a === "choose") { var f = b.dataset.f.split(".")[1], v = s.outcome[f] === b.dataset.v ? "" : b.dataset.v, p = {}; s.outcome[f] = v; p[f] = v; save(s.id, { outcome: p }, true); ctx.render(); }
    else if (a === "copy") { navigator.clipboard.writeText(recap(s)).then(function () { ctx.toast("Copied."); }, function () { ctx.toast("Couldn't copy. Select the text and copy it by hand."); }); }
    else if (a === "q-add") { s.questions.push({ id: "q" + Date.now().toString(36), section: "Role", q: "", hint: "", must: false, quick: s.depth === "quick" }); ctx.render(); var all = document.querySelectorAll("[data-sc-q]"); all[all.length - 1].focus(); }
    else if (a === "q-del") { s.questions = s.questions.filter(function (q) { return q.id !== b.dataset.q; }); save(s.id, { questions: s.questions }, true); ctx.render(); }
    else if (a === "apply") { var off = picks[s.id] || {}; act(s, "/apply", { keys: Object.keys(s.suggestions).filter(function (k) { return off[k] !== false; }) }).then(function () { delete picks[s.id]; }); }
    else if (a === "review") { act(s, "/review").then(function (n) { if (n) { Promise.resolve(ctx.reloadTalent()).then(function () { if (n.rejectId) ctx.reject(n.rejectId); }); ctx.toast("Reviewed. Added to " + n.talentName + "'s profile."); } }); }
    else if (a === "reopen") act(s, "/reopen");
    else if (a === "pull") { b.disabled = true; flush().then(function () { return api("POST", "/api/screenings/" + s.id + "/transcript"); }).then(function (r) { sheets[s.id] = r.sheet; data = null; ctx.render(); if (r.said) ctx.toast(r.said); }).catch(function (e) { b.disabled = false; say(e); }); }
    else if (a === "forget") {
      if (s.transcript && !window.confirm("Delete the transcript and anything suggested from it? Answers already saved in this sheet or on their profile stay, so clear those yourself. Google keeps its own copy in Drive: delete that too.")) return;
      if (queue[s.id]) delete queue[s.id].transcript;
      flush().then(function () { return api("DELETE", "/api/screenings/" + s.id + "/transcript"); }).then(function (n) { sheets[s.id] = n; data = null; ctx.render(); }).catch(say);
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
