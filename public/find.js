// Tags on candidates and roles, the summary at the top of a profile, and searching Talent in plain words
// (public/tags.js, server/tags.js, server/talentsearch.js). app.js hands over what it needs.
window.RadarFind = function (ctx) {
  "use strict";
  var T = window.RadarTags, esc = ctx.escapeHtml;
  var leadEdits = {}, roleTags = {}, open = "";          // open: "talent|id" or "lead|id" whose tag list is being added to
  var q = "", asked = null, res = null, busy = false, error = "", seq = 0, editing = null;
  var EXAMPLES = ["Contacted about CPQ", "Certified in Data Cloud", "Salesforce developers in Mexico", "Marketing Cloud or CDP in Latin America", "Contacted about Marketing Cloud, never replied", "Snowflake data engineers with a rate"];

  // Until somebody chooses their own: the kinds of people Nimbl looks for most.
  var ROLES = ["Salesforce Developer", "Salesforce Consultant / BA", "Salesforce SA", "Salesforce TA", "Salesforce Admin", "Salesforce Marketing Cloud", "CPQ", "Data Engineer"];
  var kept = null, keptBusy = false, changing = false, adding = "", altered = false, allTags = false;

  function api(method, url, body) {
    return fetch(url, { method: method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(function (r) {
      if (r.status === 401) { window.location.href = "/auth/login"; throw new Error("Sign-in required."); }
      return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || "HTTP " + r.status); return j; });
    }, function () { throw new Error("Couldn't reach Radar. Check your connection and try again."); });
  }
  function route() {
    var p = (window.location.hash || "").replace(/^#/, "").split("/");
    return p[0] === "talent" && p[1] === "search" ? { q: p[2] ? decodeURIComponent(p.slice(2).join("/")) : "" } : null;
  }

  /* ---------------- tags ---------------- */
  function forRole(title, roleType, skills) {
    var k = title + "|" + roleType + "|" + skills;
    return roleTags[k] || (roleTags[k] = T.forRole({ title: title, roleType: roleType, skills: skills }));
  }
  function leadTags(l) { return T.withEdits(forRole(l.jobTitle || "", l.roleType || "", l.requiredSkills || ""), leadEdits[l.id]); }
  // Clicking a tag finds the candidates who have it.
  function chips(kind, id, tags, edit, max) {
    var key = kind + "|" + id, shown = max && tags.length > max ? tags.slice(0, max) : tags;
    if (!tags.length && !edit) return "";
    return '<div class="tags">' + shown.map(function (t) {
      return '<span class="tag"><button type="button" data-find="tag" data-tag="' + esc(t) + '" title="Find candidates tagged ' + esc(t) + '">' + esc(t) + '</button>' +
        (edit ? '<button type="button" class="tag-x" data-find="untag" data-key="' + esc(key) + '" data-tag="' + esc(t) + '" aria-label="Take off ' + esc(t) + '">×</button>' : "") + '</span>';
    }).join("") + (shown.length < tags.length ? '<span class="tag-more" title="' + esc(tags.slice(max).join(", ")) + '">+' + (tags.length - max) + '</span>' : "") +
      (!edit ? "" : open === key ? '<select class="mini" id="tag-add" data-find-add="' + esc(key) + '" aria-label="Add a tag"><option value="">Choose a tag…</option>' + T.TAGS.filter(function (t) { return tags.indexOf(t) === -1; }).sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); }).map(function (t) { return '<option>' + esc(t) + '</option>'; }).join("") + '</select>'
        : '<button type="button" class="tag-add" data-find="add" data-key="' + esc(key) + '">+ Tag</button>') + '</div>';
  }
  function setTag(key, tag, on) {
    var p = key.split("|"), id = p.slice(1).join("|");
    if (p[0] === "talent") ctx.talentApi("PUT", "/api/tags/talent/" + encodeURIComponent(id), { tag: tag, on: on });
    else api("PUT", "/api/tags/lead/" + encodeURIComponent(id), { tag: tag, on: on }).then(function (r) { leadEdits = r.leads; ctx.render(); }).catch(function (e) { ctx.toast(e.message); });
  }

  /* ---------------- the summary ---------------- */
  function points(title, cls, list) { return list.length ? '<div class="sum-col sum-' + cls + '"><h4>' + title + '</h4><ul>' + list.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join("") + '</ul></div>' : ""; }
  // The rate and start date have their own fields just below, so only what a call added is repeated here.
  // Notice and English always have a box: the answer, a guess with its reason, or "Not known". US hours
  // only matters for some jobs, so it shows once it's been talked about.
  // Clicking one goes to where it's filled in (Screening).
  var BOXES = [["Notice", "notice"], ["English", "english"], ["US hours", "usHours"]];
  function factBox(label, value, note, cls, key) {
    var inner = '<em>' + esc(label) + (cls === "guess" ? ' <i class="sum-g">Guess</i>' : "") + '</em><strong>' + esc(value) + '</strong>' + (note ? '<small>' + note + '</small>' : "");
    return key && !ctx.readOnly() ? '<button type="button" class="sum-fact ' + cls + '" data-find="fact" data-key="' + key + '" title="Fill this in">' + inner + '</button>' : '<div class="sum-fact ' + cls + '">' + inner + '</div>';
  }
  function factsRow(g) {
    var known = {}; g.facts.forEach(function (f) { known[f.label] = f; });
    function answer(f, key) {
      var m = /^([^;.(]{2,40}?)\s*[;.(]\s*(.+)$/.exec(f.value), split = m && f.label !== "Rate";
      var more = [split ? m[2].replace(/^([^(]*)\)/, "$1") : "", f.call ? "from the call" : f.profile ? "on their profile" : ""].filter(Boolean).join(" · ");
      return factBox(f.label, split ? m[1] : f.value, esc(more), "", key);
    }
    var h = BOXES.map(function (a) {
      if (known[a[0]]) return answer(known[a[0]], a[1]);
      var x = (g.guesses || {})[a[0]];
      return x ? factBox(a[0], x.value, x.quote ? '“' + esc(x.quote) + '” · their message, ' + ctx.fmtDate(x.date) : esc(x.why), "guess", a[1]) : a[0] === "US hours" ? "" : factBox(a[0], "Not known", "", "none", a[1]);
    }).join("") + g.facts.filter(function (f) { return f.call && (f.label === "Rate" || f.label === "Available"); }).map(function (f) { return answer(f); }).join("");
    if (g.rateHint) h += '<div class="sum-fact"><em>Money mentioned</em><small>“' + esc(g.rateHint.text) + '” · their message, ' + ctx.fmtDate(g.rateHint.date) + '</small></div>';
    return '<div class="sum-facts">' + h + '</div>';
  }
  function sumField(key, label, rows, ph) { return '<label class="sum-f"><span>' + label + '</span><textarea rows="' + rows + '" data-sum="' + key + '" placeholder="' + ph + '">' + esc(editing[key]) + '</textarea></label>'; }
  // The way server/summary.js reads it back.
  function sumText(e) {
    var list = function (s) { return s.split("\n").map(function (x) { return x.trim().replace(/^[-•*]\s*/, ""); }).filter(Boolean).map(function (x) { return "\n- " + x; }).join(""); };
    var good = list(e.good), check = list(e.check), lead = e.lead.trim().replace(/\s*\n\s*/g, " ");
    return (lead + (good ? "\nStrengths:" + good : "") + (check ? "\nTo check:" + check : "")).trim();
  }
  function summary(t) {
    var g = t.glance; if (!g) return "";
    var ro = ctx.readOnly(), c = g.call, h = "";
    if (editing && editing.id === t.id) h = sumField("lead", "Who they are, in one line", 2, "e.g. Marketing Cloud architect with 9 years on the platform") + '<div class="sum-two">' +
        sumField("good", "Strengths, one per line", 6, "e.g. Led two Marketing Cloud Next projects") + sumField("check", "To check, one per line", 6, "e.g. How hands-on he still is") + '</div>' +
      '<div class="panel-actions"><button type="button" class="btn btn-sm" data-find="sum-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-find="sum-save">Save</button></div>';
    else {
      var p = g.parts, any = p.lead || p.about || p.good.length || p.check.length;
      h = any ? (p.lead ? '<p class="sum-lead">' + esc(p.lead) + '</p>' : "") + (p.about ? '<p class="sum-auto">' + esc(p.about) + '</p>' : "") : '<p class="tal-muted">' + ((t.files || []).some(function (f) { return f.kind === "CV" || f.kind === "LinkedIn PDF"; }) ? "Radar has their file, but couldn\'t put a summary together from it. Write a line yourself, or ask Claude to." : "Nothing to go on yet. Add their CV or LinkedIn PDF, or write a line yourself.") + '</p>';
      if (g.text && !g.written) h += '<p class="sum-auto">Put together from their profile.</p>';
      h += (p.good.length || p.check.length ? '<div class="sum-two">' + points("Strengths", "good", p.good) + points("To check", "check", p.check) + '</div>' : "");
    }
    if (c) h += '<div class="sum-call"><strong>From the call</strong> <span class="tal-muted">' + esc([c.who, c.date ? ctx.fmtDate(c.date) : "", c.role].filter(Boolean).join(" · ")) + (c.checked ? "" : " · not reviewed yet") + '</span>' +
      (c.recommendation ? '<p><b>' + esc(c.recommendation) + '</b></p>' : "") + (c.text ? '<p>' + esc(c.text) + '</p>' : "") + (c.gaps ? '<p><b>Gaps:</b> ' + esc(c.gaps) + '</p>' : "") + '<button type="button" class="btn-link" data-sc="open" data-id="' + esc(c.id) + '">Open the call sheet</button></div>';
    return '<div class="sum"><div class="sum-h"><h3>Summary</h3>' + (ro || editing ? "" : '<button type="button" class="btn-link" data-find="sum-edit" data-id="' + esc(t.id) + '">' + (g.written ? "Edit" : "Write one") + '</button>') + '</div>' + h + chips("talent", t.id, t.tags || [], !ro) + '</div>';
  }

  /* ---------------- searching ---------------- */
  function run(body) {
    var n = ++seq; busy = true; error = ""; if (!kept) loadKept();
    api("POST", "/api/talent/search", body).then(function (r) { if (n === seq) res = r; }).catch(function (e) { if (n === seq) { error = e.message; res = null; } }).finally(function () { if (n === seq) { busy = false; draw(); } });
  }
  function go(text) {
    q = asked = text; res = null; error = ""; altered = false; changing = false; if (!text) loadKept();
    var h = "#talent/search" + (text ? "/" + encodeURIComponent(text) : "");
    if (window.location.hash !== h) window.history.pushState(null, "", h);
    if (text) run({ q: text });
    ctx.render(); window.scrollTo(0, 0);
  }
  /* ---------------- before searching: your roles, recent searches, what's trending ---------------- */
  function loadKept() {
    if (keptBusy) return; keptBusy = true;
    api("GET", "/api/talent-searches").then(function (r) { kept = r; }).catch(function () { kept = kept || { recent: [], saved: null, team: [] }; }).finally(function () { keptBusy = false; draw(); });
  }
  function mine() { return kept && kept.saved ? kept.saved : ROLES.map(function (q) { return { q: q, found: null }; }); }
  function same(a, b) { return T.flat(a) === T.flat(b); }
  function isKept(text) { return mine().some(function (x) { return same(x.q, text); }); }
  function keep(items) {
    return api("PUT", "/api/talent-searches/saved", { items: items }).then(function (r) { kept = r; draw(); }).catch(function (e) { ctx.toast(e.message); });
  }
  function tagged(tag) { return ctx.talent().filter(function (p) { return (p.tags || []).indexOf(tag) !== -1; }).length; }
  function tagOf(text) { return T.TAGS.filter(function (t) { return same(t, text); })[0] || ""; }
  function plural(n, one) { return n + " " + one + (n === 1 ? "" : "s"); }
  function when(iso) {
    var d = new Date(iso), a = new Date(d.getFullYear(), d.getMonth(), d.getDate()), n = new Date(), b = new Date(n.getFullYear(), n.getMonth(), n.getDate()), days = Math.round((b - a) / 86400000);
    return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? days + " days ago" : ctx.fmtDate(d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2));
  }
  // The skills most asked for in jobs posted in the last 30 days, next to how many candidates have them.
  function wanted() {
    var from = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), n = {};
    function count(tags) { tags.forEach(function (t) { n[t] = (n[t] || 0) + 1; }); }
    ctx.leads().forEach(function (l) {
      if (l.status === "Not a Fit") return;
      if (l.jobTitle && !l.jobClosedAt && (l.datePosted || "") >= from) count(leadTags(l));
      (l.roleAlerts || []).forEach(function (a) { if (a.jobTitle && !a.closedAt && (a.datePosted || "") >= from) count(forRole(a.jobTitle, "", "")); });
    });
    return Object.keys(n).map(function (t) { return { t: t, jobs: n[t], people: tagged(t) }; }).filter(function (x) { return x.jobs > 1; }).sort(function (a, b) { return b.jobs - a.jobs || a.t.localeCompare(b.t); }).slice(0, 6);
  }
  function askBtn(text, cls, inside) { return '<button type="button" class="' + cls + '" data-find="ask" data-q="' + esc(text) + '">' + inside + '</button>'; }
  function landing() {
    if (!kept) { loadKept(); return '<div class="empty">Loading your searches…</div>'; }
    var roles = '<section><div class="fh-h"><h3>Your roles</h3><button type="button" class="btn-link" data-find="roles-edit">' + (changing ? "Done" : "Change") + '</button></div><div class="fh-roles">' + mine().map(function (x) {
      var tag = tagOf(x.q), n = tag ? tagged(tag) : x.found;
      return '<div class="fh-role">' + askBtn(x.q, "fh-go", '<strong>' + esc(x.q) + '</strong><span>' + (n === null ? "Search" : plural(n, "candidate")) + '</span>') +
        (changing ? '<button type="button" class="fh-x" data-find="role-off" data-q="' + esc(x.q) + '" aria-label="Take ' + esc(x.q) + ' off your roles">×</button>' : "") + '</div>';
    }).join("") + '</div>' + (changing ? '<form class="fh-add" data-find-role><input type="text" id="role-new" list="role-tags" value="' + esc(adding) + '" placeholder="Add a role or a search, e.g. Marketing Cloud architects in Poland" aria-label="Add a role or a search" autocomplete="off"><datalist id="role-tags">' + T.TAGS.map(function (t) { return '<option value="' + esc(t) + '">'; }).join("") + '</datalist><button type="submit" class="btn btn-sm">Add</button></form>' : "") + '</section>';
    var recent = '<section class="fh-box"><div class="fh-h"><h3>Recent searches</h3>' + (kept.recent.length ? '<button type="button" class="btn-link" data-find="forget" data-q="">Clear all</button>' : "") + '</div>' + (kept.recent.length ? '<ul>' + kept.recent.map(function (x) {
      return '<li>' + askBtn(x.q, "fh-row", '<strong>' + esc(x.q) + '</strong><span>' + plural(x.found, "candidate") + " · " + when(x.at) + '</span>') + '<button type="button" class="fh-x" data-find="forget" data-q="' + esc(x.q) + '" aria-label="Forget ' + esc(x.q) + '">×</button></li>';
    }).join("") + '</ul>' : '<p class="th-sub">Your searches will show here, so you can run them again. You could start with:</p>' + EXAMPLES.slice(0, 4).map(function (x) { return askBtn(x, "chip", esc(x)); }).join("")) + '</section>';
    var w = wanted();
    var trend = '<section class="fh-box"><div class="fh-h"><h3>Trending</h3></div><h4>In new jobs, last 30 days</h4>' + (w.length ? '<ul>' + w.map(function (x) {
      return '<li>' + askBtn(x.t, "fh-row", '<strong>' + esc(x.t) + '</strong><span>' + plural(x.jobs, "job") + ' · ' + (x.people ? plural(x.people, "candidate") : '<b class="fh-none">no candidates yet</b>') + '</span>') + '</li>';
    }).join("") + '</ul>' : '<p class="th-sub">No new jobs in the last 30 days.</p>') +
      (kept.team.length ? '<h4>Searched most by the team this month</h4><div class="fh-chips">' + kept.team.map(function (x) { return askBtn(x.q, "chip", esc(x.q) + ' <span class="fh-n">' + x.n + '×</span>'); }).join("") + '</div>' : "") + '</section>';
    var tags = T.TAGS.map(function (t) { return { t: t, n: tagged(t) }; }).filter(function (x) { return x.n; }).sort(function (a, b) { return b.n - a.n; });
    return '<div class="find-ex">' + roles + '<div class="fh-two">' + recent + trend + '</div>' + (tags.length ? '<details class="fh-all"' + (allTags ? " open" : "") + '><summary>All skills (' + tags.length + ')</summary><div class="tags">' +
      tags.map(function (x) { return '<span class="tag"><button type="button" data-find="tag" data-tag="' + esc(x.t) + '">' + esc(x.t) + ' <b>' + x.n + '</b></button></span>'; }).join("") + '</div></details>' : "") + '</div>';
  }

  function results() {
    if (busy && !res) return '<div class="empty">Looking…</div>';
    if (error) return '<div class="empty">' + esc(error) + '</div>';
    if (!res) return landing();
    var f = res.filters.length ? '<div class="find-f"><span>Showing people who match:</span>' + res.filters.map(function (x, i) { return '<span class="tag on">' + esc(x.label) + '<button type="button" class="tag-x" data-find="drop" data-i="' + i + '" aria-label="Take off ' + esc(x.label) + '">×</button></span>'; }).join("") + '</div>' : "";
    if (!res.filters.length) return '<div class="empty">Radar couldn\'t find anything to search for in that. Try a skill, a certificate, a country or who you\'ve contacted.</div>';
    var un = res.unsure || [], unsure = un.length ? '<div class="find-un"><strong>' + (un.length === 1 ? "1 more could fit" : un.length + " more could fit") + ', but Radar can\'t tell which country they\'re in.</strong> Add it to their location and they\'ll come up next time: ' + un.slice(0, 12).map(function (p) { return '<button type="button" class="tal-link" data-action="talent-open" data-tid="' + esc(p.id) + '">' + esc(p.name || "(no name)") + '</button> (' + esc(p.location || "no location") + ')'; }).join(", ") + (un.length > 12 ? " and " + (un.length - 12) + " more" : "") + '.</div>' : "";
    if (!res.items.length) return f + '<div class="empty"><strong>Nobody matches all of that.</strong>' + ((res.alone || []).length ? '<br>By itself: ' + res.alone.map(function (a) { return esc(a.label) + " (" + a.n + ")"; }).join(", ") + '. Take one off to widen the search.' : "") + '</div>' + unsure;
    var star = asked && !altered && kept ? '<button type="button" class="btn btn-sm" data-find="' + (isKept(asked) ? "role-off" : "role-on") + '" data-q="' + esc(asked) + '" aria-pressed="' + isKept(asked) + '">' + (isKept(asked) ? "★ In your roles" : "☆ Add to your roles") + '</button>' : "";
    return f + '<div class="fh-count"><p class="find-n">' + res.items.length + (res.items.length === 1 ? " candidate" : " candidates") + '</p>' + star + '</div><div class="find-list">' + res.items.map(function (p) {
      return '<article class="find-row"><div class="find-m"><div><button type="button" class="tal-link" data-action="talent-open" data-tid="' + esc(p.id) + '">' + esc(p.name || "(no name)") + '</button> ' + ctx.stagePill(p.stage) + '</div><div class="th-sub">' + esc([T.shortHeadline(p.headline), p.location].filter(Boolean).join(" · ")) + '</div>' +
        p.why.map(function (w) { return '<div class="find-why">' + esc(w) + '</div>'; }).join("") + chips("talent", p.id, p.tags, false, 6) + '</div><div class="find-s"><span class="th-sub">' + (p.last ? "Last contact " + ctx.fmtDate(p.last) : "No contact logged") + '</span>' +
        (/^https:\/\//.test(p.linkedin || "") ? '<a href="' + esc(p.linkedin) + '" target="_blank" rel="noopener">LinkedIn ↗</a>' : "") + '</div></article>';
    }).join("") + '</div>' + unsure;
  }
  function inner() {
    return '<form class="find-box" data-find-form><input type="search" id="find-q" value="' + esc(q) + '" placeholder="Ask in your own words, e.g. people I contacted about CPQ" aria-label="Search candidates in your own words" autocomplete="off"><button type="submit" class="btn btn-primary">Search</button></form>' + (asked ? '<div class="fh-back"><button type="button" class="btn-link" data-find="page">← All searches</button></div>' : "") + '<div id="find-res" aria-live="polite">' + results() + '</div>';
  }
  function draw() {
    var el = document.getElementById("find"); if (!el) return;
    var r = document.getElementById("find-res"); if (r) r.innerHTML = results();
  }
  function render() {
    var r = route();
    if (r.q !== asked) { q = asked = r.q; res = null; altered = false; if (r.q) run({ q: r.q }); else loadKept(); }
    return '<div id="find">' + inner() + '</div>';
  }

  document.addEventListener("submit", function (e) {
    if (e.target.matches && e.target.matches("[data-find-role]")) {
      e.preventDefault(); var v = document.getElementById("role-new").value.trim(); if (!v) return;
      if (isKept(v)) { ctx.toast("That's already one of your roles."); return; }
      adding = ""; keep(mine().map(function (x) { return x.q; }).concat(v)).then(function () { var i = document.getElementById("role-new"); if (i) i.focus(); });
    }
  });
  document.addEventListener("toggle", function (e) { if (e.target.matches && e.target.matches(".fh-all")) allTags = e.target.open; }, true);
  document.addEventListener("submit", function (e) { if (e.target.matches && e.target.matches("[data-find-form]")) { e.preventDefault(); var v = document.getElementById("find-q").value.trim(); if (v === asked && v) run({ q: v }); else go(v); } });
  document.addEventListener("input", function (e) { if (e.target.id === "find-q") q = e.target.value; else if (e.target.id === "role-new") adding = e.target.value; else if (editing && e.target.getAttribute && e.target.getAttribute("data-sum")) editing[e.target.getAttribute("data-sum")] = e.target.value; });
  document.addEventListener("change", function (e) {
    var k = e.target.getAttribute && e.target.getAttribute("data-find-add");
    if (k && e.target.value) { var v = e.target.value; open = ""; e.target.blur(); setTag(k, v, true); }
  });
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-find]"); if (!b) return;
    var a = b.getAttribute("data-find"), key = b.getAttribute("data-key");
    e.stopPropagation();
    if (a === "tag") go(b.getAttribute("data-tag"));
    else if (a === "page") go("");
    else if (a === "fact") { var fld = document.querySelector('[data-action="talent-screen"][data-key="' + key + '"]'); if (fld) { fld.scrollIntoView({ block: "center" }); fld.focus({ preventScroll: true }); } }
    else if (a === "roles-edit") { changing = !changing; adding = ""; draw(); var again = document.querySelector('[data-find="roles-edit"]'); if (again) again.focus(); }
    else if (a === "role-off") keep(mine().map(function (x) { return x.q; }).filter(function (x) { return !same(x, b.getAttribute("data-q")); }));
    else if (a === "role-on") keep(mine().map(function (x) { return x.q; }).concat(b.getAttribute("data-q")));
    else if (a === "forget") {
      if (!b.getAttribute("data-q") && !window.confirm("Clear all your recent searches?")) return;
      api("DELETE", "/api/talent-searches", { q: b.getAttribute("data-q") }).then(function (r) { kept = r; draw(); }).catch(function (e2) { ctx.toast(e2.message); });
    }
    else if (a === "ask") go(b.getAttribute("data-q"));
    else if (a === "untag") setTag(key, b.getAttribute("data-tag"), false);
    else if (a === "add") { open = key; ctx.render(); var s = document.getElementById("tag-add"); if (s) s.focus(); }
    else if (a === "drop") { var f = res.filters.filter(function (x, i) { return i !== Number(b.getAttribute("data-i")); }); altered = true; if (f.length) run({ filters: f }); else go(""); }
    else if (a === "sum-edit") { var t = ctx.talent().filter(function (x) { return x.id === b.getAttribute("data-id"); })[0]; if (t) { var P = t.glance.parts; editing = { id: t.id, lead: [P.about, P.lead].filter(Boolean).join(" "), good: P.good.concat(P.english ? "Lists " + P.english.toLowerCase() + " English" : []).join("\n"), check: P.check.join("\n") }; ctx.render(); document.querySelector('[data-sum="lead"]').focus(); } }
    else if (a === "sum-cancel") { editing = null; ctx.render(); }
    else if (a === "sum-save") { var ed = editing; editing = null; ctx.talentApi("PUT", "/api/talent/" + encodeURIComponent(ed.id), { summary: sumText(ed) }); ctx.render(); }
  }, true);

  api("GET", "/api/tags").then(function (r) { leadEdits = r.leads; if (Object.keys(leadEdits).length) ctx.render(); }).catch(function () { /* tags still work without the hand-made changes */ });
  return { active: function () { return !!route(); }, render: render, chips: chips, summary: summary, facts: function (t) { return t.glance ? factsRow(t.glance) : ""; }, forRole: forRole, leadTags: leadTags,
    leadChips: function (l, edit, max) { return chips("lead", l.id, leadTags(l), edit && !ctx.readOnly(), max); } };
};
