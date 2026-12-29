// Tags on candidates and roles, the summary at the top of a profile, and searching Talent in plain words
// (public/tags.js, server/tags.js, server/talentsearch.js). app.js hands over what it needs.
window.RadarFind = function (ctx) {
  "use strict";
  var T = window.RadarTags, esc = ctx.escapeHtml;
  var leadEdits = {}, roleTags = {}, open = "";          // open: "talent|id" or "lead|id" whose tag list is being added to
  var q = "", asked = null, res = null, busy = false, error = "", seq = 0, editing = null;
  var EXAMPLES = ["Contacted about CPQ", "Certified in Data Cloud", "Salesforce developers in Mexico", "Marketing Cloud or CDP in Latin America", "Contacted about Marketing Cloud, never replied", "Snowflake data engineers with a rate"];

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
  function summary(t) {
    var g = t.glance; if (!g) return "";
    var ro = ctx.readOnly(), c = g.call, h = "";
    if (editing && editing.id === t.id) h = '<textarea id="sum-text" rows="5" aria-label="Summary">' + esc(editing.text) + '</textarea><div class="panel-actions"><button type="button" class="btn btn-sm" data-find="sum-cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-find="sum-save">Save</button></div>';
    else h = '<p>' + (g.text ? esc(g.text) : '<span class="tal-muted">Nothing to go on yet. Add their CV or LinkedIn PDF, or write a line yourself.</span>') + '</p>' + (g.text && !g.written ? '<p class="sum-auto">Put together from their profile.</p>' : "");
    if (c) h += '<div class="sum-call"><strong>From the call</strong> <span class="tal-muted">' + esc([c.who, c.date ? ctx.fmtDate(c.date) : "", c.role].filter(Boolean).join(" · ")) + (c.checked ? "" : " · not reviewed yet") + '</span>' +
      (c.recommendation ? '<p><b>' + esc(c.recommendation) + '</b></p>' : "") + (c.text ? '<p>' + esc(c.text) + '</p>' : "") + (c.gaps ? '<p><b>Gaps:</b> ' + esc(c.gaps) + '</p>' : "") + '<button type="button" class="btn-link" data-sc="open" data-id="' + esc(c.id) + '">Open the call sheet</button></div>';
    var facts = g.facts.filter(function (f) { return f.call || (f.label !== "Rate" && f.label !== "Available"); }).map(function (f) { return '<span><em>' + esc(f.label) + '</em> ' + esc(f.value) + (f.call ? ' <small>from the call</small>' : "") + '</span>'; }).join("");
    if (g.rateHint) facts += '<span class="sum-hint"><em>Money mentioned</em> “' + esc(g.rateHint.text) + '” <small>their message, ' + ctx.fmtDate(g.rateHint.date) + '</small></span>';
    return '<div class="sum"><div class="sum-h"><h3>Summary</h3>' + (ro || editing ? "" : '<button type="button" class="btn-link" data-find="sum-edit" data-id="' + esc(t.id) + '">' + (g.written ? "Edit" : "Write one") + '</button>') + '</div>' + h + (facts ? '<div class="sum-facts">' + facts + '</div>' : "") + chips("talent", t.id, t.tags || [], !ro) + '</div>';
  }

  /* ---------------- searching ---------------- */
  function run(body) {
    var n = ++seq; busy = true; error = "";
    api("POST", "/api/talent/search", body).then(function (r) { if (n === seq) res = r; }).catch(function (e) { if (n === seq) { error = e.message; res = null; } }).finally(function () { if (n === seq) { busy = false; draw(); } });
  }
  function go(text) {
    q = asked = text; res = null; error = "";
    var h = "#talent/search" + (text ? "/" + encodeURIComponent(text) : "");
    if (window.location.hash !== h) window.history.pushState(null, "", h);
    if (text) run({ q: text });
    ctx.render(); window.scrollTo(0, 0);
  }
  function results() {
    if (busy && !res) return '<div class="empty">Looking…</div>';
    if (error) return '<div class="empty">' + esc(error) + '</div>';
    if (!res) return '<div class="find-ex"><h3>Try asking for</h3>' + EXAMPLES.map(function (x) { return '<button type="button" class="chip" data-find="example" data-q="' + esc(x) + '">' + esc(x) + '</button>'; }).join("") +
      '<h3>Or pick a tag</h3><div class="tags">' + T.TAGS.map(function (t) { return { t: t, n: ctx.talent().filter(function (p) { return (p.tags || []).indexOf(t) !== -1; }).length }; }).filter(function (x) { return x.n; }).sort(function (a, b) { return b.n - a.n; })
        .map(function (x) { return '<span class="tag"><button type="button" data-find="tag" data-tag="' + esc(x.t) + '">' + esc(x.t) + ' <b>' + x.n + '</b></button></span>'; }).join("") + '</div></div>';
    var f = res.filters.length ? '<div class="find-f"><span>Showing people who match:</span>' + res.filters.map(function (x, i) { return '<span class="tag on">' + esc(x.label) + '<button type="button" class="tag-x" data-find="drop" data-i="' + i + '" aria-label="Take off ' + esc(x.label) + '">×</button></span>'; }).join("") + '</div>' : "";
    if (!res.filters.length) return '<div class="empty">Radar couldn\'t find anything to search for in that. Try a skill, a certificate, a country or who you\'ve contacted.</div>';
    if (!res.items.length) return f + '<div class="empty"><strong>Nobody matches all of that.</strong>' + ((res.alone || []).length ? '<br>By itself: ' + res.alone.map(function (a) { return esc(a.label) + " (" + a.n + ")"; }).join(", ") + '. Take one off to widen the search.' : "") + '</div>';
    return f + '<p class="find-n">' + res.items.length + (res.items.length === 1 ? " candidate" : " candidates") + '</p><div class="find-list">' + res.items.map(function (p) {
      return '<article class="find-row"><div class="find-m"><div><button type="button" class="tal-link" data-action="talent-open" data-tid="' + esc(p.id) + '">' + esc(p.name || "(no name)") + '</button> ' + ctx.stagePill(p.stage) + '</div><div class="th-sub">' + esc([p.headline, p.location].filter(Boolean).join(" · ")) + '</div>' +
        p.why.map(function (w) { return '<div class="find-why">' + esc(w) + '</div>'; }).join("") + chips("talent", p.id, p.tags, false, 6) + '</div><div class="find-s"><span class="th-sub">' + (p.last ? "Last contact " + ctx.fmtDate(p.last) : "No contact logged") + '</span>' +
        (/^https:\/\//.test(p.linkedin || "") ? '<a href="' + esc(p.linkedin) + '" target="_blank" rel="noopener">LinkedIn ↗</a>' : "") + '</div></article>';
    }).join("") + '</div>';
  }
  function inner() {
    return '<form class="find-box" data-find-form><input type="search" id="find-q" value="' + esc(q) + '" placeholder="Ask in your own words, e.g. people I contacted about CPQ" aria-label="Search candidates in your own words" autocomplete="off"><button type="submit" class="btn btn-primary">Search</button></form><div id="find-res" aria-live="polite">' + results() + '</div>';
  }
  function draw() {
    var el = document.getElementById("find"); if (!el) return;
    var r = document.getElementById("find-res"); if (r) r.innerHTML = results();
  }
  function render() {
    var r = route();
    if (r.q !== asked) { q = asked = r.q; res = null; if (r.q) run({ q: r.q }); }
    return '<div id="find">' + inner() + '</div>';
  }

  document.addEventListener("submit", function (e) { if (e.target.matches && e.target.matches("[data-find-form]")) { e.preventDefault(); var v = document.getElementById("find-q").value.trim(); if (v === asked && v) run({ q: v }); else go(v); } });
  document.addEventListener("input", function (e) { if (e.target.id === "find-q") q = e.target.value; else if (e.target.id === "sum-text" && editing) editing.text = e.target.value; });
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
    else if (a === "example") go(b.getAttribute("data-q"));
    else if (a === "ask") go(b.getAttribute("data-q"));
    else if (a === "untag") setTag(key, b.getAttribute("data-tag"), false);
    else if (a === "add") { open = key; ctx.render(); var s = document.getElementById("tag-add"); if (s) s.focus(); }
    else if (a === "drop") { var f = res.filters.filter(function (x, i) { return i !== Number(b.getAttribute("data-i")); }); if (f.length) run({ filters: f }); else go(""); }
    else if (a === "sum-edit") { var t = ctx.talent().filter(function (x) { return x.id === b.getAttribute("data-id"); })[0]; if (t) { editing = { id: t.id, text: t.glance.text }; ctx.render(); document.getElementById("sum-text").focus(); } }
    else if (a === "sum-cancel") { editing = null; ctx.render(); }
    else if (a === "sum-save") { var ed = editing; editing = null; ctx.talentApi("PUT", "/api/talent/" + encodeURIComponent(ed.id), { summary: ed.text }); ctx.render(); }
  }, true);

  api("GET", "/api/tags").then(function (r) { leadEdits = r.leads; if (Object.keys(leadEdits).length) ctx.render(); }).catch(function () { /* tags still work without the hand-made changes */ });
  return { active: function () { return !!route(); }, render: render, chips: chips, summary: summary, forRole: forRole, leadTags: leadTags,
    leadChips: function (l, edit, max) { return chips("lead", l.id, leadTags(l), edit && !ctx.readOnly(), max); } };
};
