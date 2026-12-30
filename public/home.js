// The header, the main menu, search and the Home page. app.js hands over what it needs and keeps
// all the data; this file only turns it into HTML and runs the search box.
window.RadarHome = function (ctx) {
  "use strict";
  var esc = ctx.escapeHtml;
  var STALE_DAYS = 14;   // follow-ups later than this are counted on one line, not listed
  var MAX_TODO = 8;

  // Six areas. Each holds the pages people already know, so every old link keeps working.
  var AREAS = [
    { id: "home", label: "Home", views: ["home"] },
    { id: "clients", label: "Clients", views: ["crm", "pipeline", "leads", "targets"] },
    { id: "talent", label: "Talent", views: ["talent"] },
    { id: "hiring", label: "Hiring", views: ["hiring"] },
    { id: "calls", label: "Calls", views: [] },
    { id: "toolkit", label: "Toolkit", views: ["results", "posts"] }
  ];
  var PAGES = { crm: "Companies", pipeline: "Follow-ups", leads: "New leads", targets: "This week's targets", results: "Results", posts: "LinkedIn posts" };

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function count(n, what) { return n > 0 ? ' <span class="tab-count" title="' + esc(what) + '">' + n + '</span>' : ""; }
  function areaOf(view) {
    if (view === "talent" && (ctx.screenings().active() || ctx.calendar().active())) return "calls";
    if (view === "playbook") return ""; // opened from Settings, so no menu item is lit
    return (AREAS.filter(function (a) { return a.views.indexOf(view) !== -1; })[0] || AREAS[0]).id;
  }

  /* ---------------- header ---------------- */
  function renderHeader() {
    var u = ctx.user(), ok = ctx.backupHealthy();
    var name = u ? (u.name || u.email) : "Menu";
    return '<header class="topbar">' +
      '<button type="button" class="brand" data-action="set-view" data-view="home" aria-label="Radar home">' +
        '<img class="brand-logo brand-logo-light" src="/img/nimbl-logo.png" alt="nimbl.ai" width="901" height="214">' +
        '<img class="brand-logo brand-logo-dark" src="/img/nimbl-logo-dark.png" alt="nimbl.ai" width="901" height="214">' +
        '<span class="brand-name">Radar</span>' +
      '</button>' +
      '<div class="gs"><input type="search" id="gs-input" placeholder="Search people and companies" aria-label="Search people and companies" autocomplete="off" aria-controls="gs-list">' +
        '<div id="gs-list" class="gs-list" hidden></div></div>' +
      '<div class="topbar-right">' +
        (ctx.readOnly() ? "" : '<details class="menu"><summary class="btn btn-primary">+ Add</summary><div class="menu-list">' +
          '<button type="button" data-action="add-candidate-new"><strong>Candidate</strong><span>From a CV, a LinkedIn PDF or by hand</span></button>' +
          '<button type="button" data-action="open-add"><strong>Company</strong><span>A new lead to work on</span></button></div></details>') +
        '<details class="menu"><summary class="user-chip" aria-label="Your menu">' + (u && u.photo ? '<img src="' + esc(u.photo) + '" alt="">' : "") +
          '<span>' + esc(name) + '</span>' + (ok ? "" : '<i class="bk-dot warn" title="Backups need attention"></i>') + '</summary><div class="menu-list">' +
          '<button type="button" data-action="backup-toggle"><strong>Settings</strong><span>' + (ok ? "Backups, the Chrome extension and how Claude writes" : "Backups need attention") + '</span></button>' +
          '<button type="button" data-action="refresh-scan"><strong>Refresh</strong><span>Last scan for roles: ' + esc(ctx.fmtDate(ctx.lastScanned())) + '</span></button>' +
          '<button type="button" class="theme-switch" role="switch" aria-checked="' + window.RadarTheme.isDark() + '" data-action="theme-toggle"><strong>Dark mode</strong><span class="theme-track" aria-hidden="true"><span class="theme-knob"></span></span></button>' +
          (u ? '<button type="button" data-action="logout"><strong>Log out</strong><span>' + esc(u.email) + '</span></button>' : "") +
        '</div></details>' +
      '</div></header>';
  }

  /* ---------------- main menu ---------------- */
  function renderNav(view) {
    var area = areaOf(view), c = ctx.counts();
    var badge = { clients: count(c.overdue, plural(c.overdue, "overdue follow-up", "overdue follow-ups")), talent: count(c.talent, plural(c.talent, "candidate to check in with", "candidates to check in with")), hiring: count(c.hiring, plural(c.hiring, "person has", "people have") + " waited too long"),
      toolkit: count(c.replies + c.posts, "Replies to confirm and posts to publish") };
    var html = '<nav class="viewtabs" aria-label="Main menu">' + AREAS.map(function (a) {
      var act = a.id === "calls" ? 'data-cal="open"' : 'data-action="set-view" data-view="' + a.views[0] + '"';
      return '<button type="button" class="viewtab" ' + (area === a.id ? 'aria-current="page" ' : "") + act + '>' + a.label + (badge[a.id] || "") + '</button>';
    }).join("") + '</nav>';
    var cur = AREAS.filter(function (a) { return a.id === area; })[0];
    if (!cur) return html;
    if (area === "calls") {
      var onCal = ctx.calendar().active();
      return html + '<nav class="subtabs" aria-label="Calls"><button type="button" class="subtab" ' + (onCal ? 'aria-current="page" ' : "") + 'data-cal="page">Calendar</button>' +
        '<button type="button" class="subtab" ' + (onCal ? "" : 'aria-current="page" ') + 'data-sc="list">Call sheets</button></nav>';
    }
    if (cur.views.length < 2) return html;
    var sub = { pipeline: count(c.overdue, plural(c.overdue, "overdue follow-up", "overdue follow-ups")), leads: count(c.newRoles, plural(c.newRoles, "new lead", "new leads")),
      crm: count(c.crmAlerts, plural(c.crmAlerts, "new role at your companies", "new roles at your companies")), results: count(c.replies, "Replies found in Gmail to confirm"), posts: count(c.posts, "Posts to publish") };
    return html + '<nav class="subtabs" aria-label="' + cur.label + '">' + cur.views.map(function (v) {
      return '<button type="button" class="subtab" ' + (view === v ? 'aria-current="page" ' : "") + 'data-action="set-view" data-view="' + v + '">' + PAGES[v] + (sub[v] || "") + '</button>';
    }).join("") + '</nav>';
  }

  /* ---------------- Home ---------------- */
  function row(kind, badge, title, sub, btn) {
    return '<li class="todo"><span class="todo-kind todo-' + kind.toLowerCase() + '">' + kind + '</span><div class="todo-main"><div class="nm">' + title + '</div><div class="todo-sub">' + (badge || "") + '<span>' + sub + '</span></div></div>' +
      '<div class="todo-act">' + (btn || "") + '</div></li>';
  }
  function btn(label, attrs, primary) { return '<button type="button" class="btn btn-sm' + (primary ? " btn-primary" : "") + '" ' + attrs + '>' + label + '</button>'; }

  function todo() {
    var ro = ctx.readOnly(), today = ctx.today(), out = [], stale = 0;
    ctx.replies().forEach(function (x) {
      out.push({ s: 400, h: row("Reply", "", "Did " + esc((x.contact && x.contact.name) || x.r.from) + " reply?", esc(x.lead.company) + " · found in Gmail" + (x.r.date ? " · " + ctx.fmtDate(x.r.date) : ""),
        ro ? "" : btn("Log reply", 'data-action="reply-from-gmail" data-id="' + esc(x.lead.id) + '" data-sid="' + esc(x.r.id) + '"', true)) });
    });
    ctx.screenings().items().forEach(function (s) {
      var open = btn("Open sheet", 'data-sc="open" data-id="' + esc(s.id) + '"', true), who = s.interviewer ? " · " + esc(s.interviewer) : "";
      if (s.status === "booked" && s.callDate && s.callDate <= today)
        out.push({ s: 350, h: row("Call", "", esc(s.talentName), (s.callDate === today ? "Today" : ctx.fmtDate(s.callDate)) + (s.callTime ? ", " + esc(s.callTime) : "") + " · " + esc(s.roleTitle) + who, open) });
      else if (s.status === "done")
        out.push({ s: 300, h: row("Call", "", "Review " + esc(s.talentName) + "'s call", esc(s.roleTitle) + who, open) });
    });
    ctx.moves().forEach(function (m) {
      if (["reply", "accept", "due", "checkin", "contract", "alert"].indexOf(m.kind) === -1) return;
      var due = m.contact && (m.kind === "due" || m.kind === "accept") ? ctx.daysLate(m.contact.nextFollowUp) : 0;
      if (due > STALE_DAYS) { stale++; return; }
      var log = m.contact && !ro && m.kind !== "alert" ? btn(m.kind === "reply" ? "Log answer" : "Log it", 'data-action="crm-log" data-id="' + esc(m.lead.id) + '" data-cid="' + esc(m.contact.id) + '"') : "";
      out.push({ s: (m.kind === "reply" ? 250 : 0) + m.score, h: row(m.kind === "reply" ? "Reply" : "Client", m.badge, esc(m.action), esc(m.lead.company),
        log + btn("Open", 'data-action="goto-lead" data-id="' + esc(m.lead.id) + '"')) });
    });
    ctx.hiring().waiting().forEach(function (x) {
      out.push({ s: 180, h: row("Hiring", '<span class="hi-late">' + esc(ctx.hiring().standing(x).text) + '</span>', esc(x.t.name || "(no name)") + ' at ' + esc(x.m.company), esc(x.m.stage),
        btn("Open", 'data-action="set-view" data-view="hiring"')) });
    });
    ctx.checkIns().forEach(function (x) {
      out.push({ s: 95 - x.c.sort, h: row("Talent", "", "Check in with " + esc(x.t.name || "(no name)"), esc(x.c.label) + " · " + esc(x.t.stage),
        ro ? "" : btn("Log contact", 'data-action="talent-log" data-tid="' + esc(x.t.id) + '"')) });
    });
    out.sort(function (a, b) { return b.s - a.s; });
    return { list: out, stale: stale };
  }

  function tile(n, label, attrs, hot) {
    return '<button type="button" class="glance' + (hot && n ? " glance-hot" : "") + '" ' + attrs + '><span class="glance-n">' + n + '</span><span class="glance-l">' + label + '</span></button>';
  }
  function panel(title, link, body) { return '<section class="home-panel"><div class="home-ph"><h2>' + title + '</h2>' + (link || "") + '</div>' + body + '</section>'; }
  function link(label, attrs) { return '<button type="button" class="btn-link" ' + attrs + '>' + label + '</button>'; }

  function render() {
    var c = ctx.counts(), t = todo(), u = ctx.user(), people = ctx.talent(), hour = new Date().getHours();
    var fn = u && u.name ? String(u.name).trim().split(/\s+/)[0] : "", first = fn ? ", " + esc(fn.charAt(0).toUpperCase() + fn.slice(1)) : "";
    var stage = function (list) { return people.filter(function (p) { return list.indexOf(p.stage) !== -1; }).length; };
    var untouched = people.filter(function (p) { return p.stage === "New" && !p.lastContacted; }).length;
    var shown = t.list.slice(0, MAX_TODO);
    var extra = [];
    if (t.list.length > shown.length) extra.push('<li>' + (t.list.length - shown.length) + ' more after these. ' + link("See client follow-ups", 'data-action="set-view" data-view="pipeline"') + '</li>');
    if (untouched) extra.push('<li>' + plural(untouched, "new candidate has", "new candidates have") + ' no contact logged. ' + link("Open the board", 'data-action="talent-page" data-page="board"') + '</li>');
    if (t.stale) extra.push('<li>' + plural(t.stale, "client follow-up is", "client follow-ups are") + ' more than two weeks late. ' + link("Go through them", 'data-action="set-view" data-view="pipeline"') + '</li>');

    var calls = ctx.screenings().items().filter(function (s) { return s.status === "prep" || (s.status === "booked" && (!s.callDate || s.callDate > ctx.today())); })
      .sort(function (a, b) { return String(a.callDate || "9999").localeCompare(String(b.callDate || "9999")); });
    var recent = people.slice().sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); }).slice(0, 5);
    var fresh = ctx.freshLeads();

    return '<div class="home"><div class="home-hello"><h1>Good ' + (hour < 12 ? "morning" : hour < 19 ? "afternoon" : "evening") + first + '</h1><p>' +
        new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) + '</p></div>' +
      '<div class="home-grid"><div class="home-main">' +
        panel("To do", "", (shown.length ? '<ul class="todo-list">' + shown.map(function (x) { return x.h; }).join("") + '</ul>' : '<p class="home-empty">Nothing needs you right now.</p>') +
          (extra.length ? '<ul class="todo-more">' + extra.join("") + '</ul>' : "")) +
      '</div><div class="home-side">' +
        panel("Clients", link("All companies", 'data-action="set-view" data-view="crm"'), '<div class="glances">' +
          tile(c.newRoles, "New leads", 'data-action="set-view" data-view="leads"', true) + tile(c.outreach, "In outreach", 'data-action="set-view" data-view="pipeline"') +
          tile(c.talking, "Talking to us", 'data-action="set-view" data-view="pipeline"') + tile(c.won, "Clients won", 'data-action="set-view" data-view="crm"') + '</div>') +
        panel("Talent", link("Open board", 'data-action="talent-page" data-page="board"'), '<div class="glances">' +
          tile(stage(["New"]), "New", 'data-action="talent-page" data-page="board"') + tile(stage(["Vetted", "Hotlist"]), "Vetted", 'data-action="talent-page" data-page="board"') +
          tile(stage(["In process"]), "In process", 'data-action="set-view" data-view="hiring"') + tile(stage(["Placed"]), "Placed", 'data-action="set-view" data-view="hiring"') + '</div>' +
          (recent.length ? '<h3>Latest added</h3><ul class="home-list">' + recent.map(function (p) {
            return '<li>' + link(esc(p.name || "(no name)"), 'data-action="talent-open" data-tid="' + esc(p.id) + '"') + '<span>' + esc([p.seniority, p.location].filter(Boolean).join(" · ")) + '</span></li>'; }).join("") + '</ul>' : "")) +
        panel("Calls coming up", link("All calls", 'data-sc="list"'), calls.length ? '<ul class="home-list">' + calls.slice(0, 4).map(function (s) {
          return '<li>' + link(esc(s.talentName), 'data-sc="open" data-id="' + esc(s.id) + '"') + '<span>' + (s.callDate ? ctx.fmtDate(s.callDate) + (s.callTime ? ", " + esc(s.callTime) : "") : "Not booked yet") + (s.interviewer ? " · " + esc(s.interviewer) : "") + '</span></li>'; }).join("") + '</ul>'
          : '<p class="home-empty">No calls planned. Book one from the calendar or a candidate\'s profile.</p>') +
        (fresh.length ? panel("New from the scan", link("See all", 'data-action="set-view" data-view="leads"'), '<ul class="home-list">' + fresh.slice(0, 4).map(function (l) {
          return '<li>' + link(esc(l.company), 'data-action="goto-lead" data-id="' + esc(l.id) + '"') + '<span>' + esc(l.jobTitle || l.roleType || "") + '</span></li>'; }).join("") + '</ul>') : "") +
      '</div></div></div>';
  }

  /* ---------------- search ---------------- */
  function fold(s) { return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/Ł/g, "L").toLowerCase(); }
  function find(q) {
    var words = fold(q).split(/\s+/).filter(Boolean), hits = [];
    if (!words.length || fold(q).trim().length < 2) return null;
    function test(name, more, h) {
      var n = fold(name), all = n + " " + fold(more);
      if (words.every(function (w) { return all.indexOf(w) !== -1; })) { h.s = n.indexOf(words[0]) === 0 ? 0 : words.every(function (w) { return n.indexOf(w) !== -1; }) ? 1 : 2; h.name = name; hits.push(h); }
    }
    ctx.talent().forEach(function (t) { test(t.name, [t.headline, t.location].concat(t.skills || [], t.tags || []).join(" "), { kind: "Talent", sub: window.RadarTags.shortHeadline(t.headline) || t.location, attrs: 'data-action="talent-open" data-tid="' + esc(t.id) + '"' }); });
    ctx.leads().forEach(function (l) {
      test(l.company, "", { kind: "Company", sub: l.status, attrs: 'data-action="goto-lead" data-id="' + esc(l.id) + '"' });
      (l.contacts || []).forEach(function (c) { if (c.name) test(c.name, c.title + " " + l.company, { kind: "Client", sub: [c.title, l.company].filter(Boolean).join(" · "), attrs: 'data-action="goto-lead" data-id="' + esc(l.id) + '"' }); });
    });
    return hits.sort(function (a, b) { return a.s - b.s || a.name.localeCompare(b.name); });
  }
  function closeSearch(clear) {
    var i = document.getElementById("gs-input"), l = document.getElementById("gs-list");
    if (l) { l.hidden = true; l.innerHTML = ""; }
    if (i && clear) i.value = "";
  }
  document.addEventListener("input", function (e) {
    if (e.target.id !== "gs-input") return;
    var hits = find(e.target.value), l = document.getElementById("gs-list");
    if (!hits) { closeSearch(); return; }
    l.hidden = false;
    var ask = '<button type="button" data-find="ask" data-q="' + esc(e.target.value.trim()) + '"><span class="gs-kind">Search</span><span class="gs-text"><strong>Ask Talent: ' + esc(e.target.value.trim()) + '</strong><span>By tag, certificate, country or who you contacted</span></span></button>';
    l.innerHTML = (hits.length ? hits.slice(0, 8).map(function (h) {
      return '<button type="button" ' + h.attrs + '><span class="gs-kind">' + h.kind + '</span><span class="gs-text"><strong>' + esc(h.name) + '</strong><span>' + esc(h.sub || "") + '</span></span></button>'; }).join("") +
      (hits.length > 8 ? '<p>' + (hits.length - 8) + ' more. Keep typing to narrow it down.</p>' : "") : '<p>No names or companies match that.</p>') + ask;
  });
  document.addEventListener("keydown", function (e) {
    var inSearch = e.target.closest && e.target.closest(".gs");
    if (e.key === "Escape") {
      var m = document.querySelector("details.menu[open]");
      if (m) { m.open = false; m.querySelector("summary").focus(); }
      if (inSearch) { closeSearch(true); }
      return;
    }
    if (!inSearch) return;
    var opts = [].slice.call(document.querySelectorAll("#gs-list button")), at = opts.indexOf(document.activeElement);
    if (e.key === "ArrowDown" && opts.length) { e.preventDefault(); opts[Math.min(at + 1, opts.length - 1)].focus(); }
    else if (e.key === "ArrowUp" && at !== -1) { e.preventDefault(); (at ? opts[at - 1] : document.getElementById("gs-input")).focus(); }
    else if (e.key === "Enter" && e.target.id === "gs-input" && opts.length) { e.preventDefault(); opts[0].click(); }
  });
  document.addEventListener("click", function (e) {
    [].forEach.call(document.querySelectorAll("details.menu[open]"), function (m) {
      if (!m.contains(e.target) || (e.target.closest(".menu-list button, .menu-list a") && !e.target.closest(".theme-switch"))) m.open = false;
    });
    if (!e.target.closest(".gs") || e.target.closest("#gs-list button")) closeSearch(!!e.target.closest("#gs-list button"));
  });

  return { header: renderHeader, nav: renderNav, render: render };
};
