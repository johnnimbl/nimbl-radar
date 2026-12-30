// The Calendar page: the team's week from Google Calendar, and booking a candidate's call into it
// (server/calendar.js). app.js hands over what it needs; this file keeps its own state.
window.RadarCalendar = function (ctx) {
  "use strict";
  var CT = window.RadarCalTime, esc = ctx.escapeHtml;
  var HOUR = 48, STEP = 15;            // pixels per hour, minutes per snap
  var DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  var GUEST = { needsAction: "Waiting for their answer", accepted: "Accepted", declined: "Declined", tentative: "Said maybe" };
  var known = null;                    // { configured, connected, account }
  var person = "", start = CT.monday(today()), weeks = {}, problem = "", loading = "";
  var form = null, picked = null, done = null, drag = null, scrolled = false, routeTid = "";
  try { person = window.localStorage.getItem("radar-cal-person") || ""; } catch (e) { /* ignore */ }

  function today() { return CT.wall(Date.now(), CT.ZONE).date; }
  function nowMin() { return CT.mins(CT.wall(Date.now(), CT.ZONE).time); }
  function route() {
    var p = (window.location.hash || "").replace(/^#/, "").split("/");
    return p[0] === "talent" && p[1] === "calendar" ? { tid: p[2] ? decodeURIComponent(p[2]) : "" } : null;
  }
  function api(method, url, body) {
    return fetch(url, { method: method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(function (res) {
      if (res.status === 401) { window.location.href = "/auth/login"; throw new Error("Sign-in required."); }
      return res.json().then(function (j) { if (!res.ok) throw Object.assign(new Error(j.error || "HTTP " + res.status), { code: j.code }); return j; });
    }, function () { throw new Error("Couldn't reach Radar. Check your connection and try again."); });
  }
  function key() { return person + "|" + start; }
  function week() { return weeks[key()]; }
  function load() {
    var k = key(); if (loading === k) return; loading = k;
    api("GET", "/api/calendar?start=" + start + "&person=" + encodeURIComponent(person)).then(function (w) {
      known = { configured: w.configured, connected: w.connected, account: w.account };
      if (!person) person = w.person;
      if (!w.connected) weeks = {};
      weeks[w.person + "|" + w.start] = w;
      if (key() === w.person + "|" + w.start) problem = w.connected ? w.problem || "" : "";
    }).catch(function (e) { if (k === key()) problem = e.message; }).finally(function () { if (loading === k) loading = ""; draw(); });
  }
  function status() {
    if (known) return; known = { configured: false, connected: false };
    api("GET", "/api/calendar/status").then(function (s) { known = s; }).catch(function () { /* the page itself will say */ });
  }

  /* ---------------- the booking being made ---------------- */
  function rid() { var a = new Uint8Array(12); window.crypto.getRandomValues(a); return [].map.call(a, function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""); }
  function blank() { return { date: "", from: null, minutes: 30, tid: "", q: "", c: null, jdId: "", roleTitle: "", email: "", notes: true, step: "edit", title: "", description: "", requestId: rid(), error: "", clash: false, busy: false }; }
  function choose(tid) {
    if (!form) form = blank();
    form.tid = tid; form.c = null; form.q = ""; form.error = ""; draw();
    api("GET", "/api/calendar/candidate/" + encodeURIComponent(tid)).then(function (c) {
      if (!form || form.tid !== tid) return;
      form.c = c; form.email = c.email; form.jdId = c.jdId; form.roleTitle = c.roleTitle; draw();
    }).catch(function (e) { if (form && form.tid === tid) { form.tid = ""; form.error = e.message; draw(); } });
  }
  function who() { var w = week(); return ((w && w.people) || []).filter(function (p) { return p.id === person; })[0] || { short: "", name: "" }; }
  function role() { var r = form.c && form.c.roles.filter(function (x) { return x.jdId === form.jdId; })[0]; return r ? r.title : form.roleTitle.trim(); }
  function overlap() {
    if (!form || form.from == null) return null;
    return ((week() || {}).events || []).filter(function (e) { return e.date === form.date && !e.free && !e.allDay && e.from < form.from + form.minutes && e.to > form.from; })[0] || null;
  }
  function past(date, min) { var t = today(); return date < t || (date === t && min < nowMin()); }
  function span() { return CT.hhmm(form.from) + " to " + CT.hhmm(form.from + form.minutes); }
  function longDay(d) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" }); }

  /* ---------------- drawing ---------------- */
  function range() {
    var lo = 8 * 60, hi = 20 * 60;
    ((week() || {}).events || []).forEach(function (e) { if (!e.allDay) { lo = Math.min(lo, e.from); hi = Math.max(hi, e.to); } });
    if (form && form.from != null) { lo = Math.min(lo, form.from); hi = Math.max(hi, form.from + form.minutes); }
    return { lo: Math.floor(lo / 60) * 60, hi: Math.min(1440, Math.ceil(hi / 60) * 60) };
  }
  // Events that overlap sit side by side.
  function lanes(list) {
    var out = [], group = [], end = -1;
    function close() { var n = Math.max.apply(null, group.map(function (x) { return x.lane + 1; }).concat(1)); group.forEach(function (x) { x.of = n; }); group = []; }
    list.slice().sort(function (a, b) { return a.from - b.from || b.to - a.to; }).forEach(function (e) {
      if (e.from >= end) { close(); end = -1; }
      var used = group.filter(function (x) { return x.e.to > e.from; }).map(function (x) { return x.lane; }), l = 0;
      while (used.indexOf(l) !== -1) l++;
      var x = { e: e, lane: l, of: 1 }; group.push(x); out.push(x); end = Math.max(end, e.to);
    });
    close(); return out;
  }
  function pos(from, to, r) { return "top:" + (from - r.lo) / 60 * HOUR + "px;height:" + Math.max(14, (to - from) / 60 * HOUR - 2) + "px"; }
  function days() {
    var n = ((week() || {}).events || []).some(function (e) { return !e.free && !e.allDay && e.date > CT.addDays(start, 4); }) || (form && form.date > CT.addDays(start, 4)) ? 7 : 5;
    return DAYS.slice(0, n).map(function (d, i) { return { name: d, date: CT.addDays(start, i) }; });
  }
  function grid() {
    var w = week(), r = range(), ds = days(), t = today(), evs = (w && w.events) || [], hours = [];
    for (var h = r.lo; h < r.hi; h += 60) hours.push(h);
    var cols = "grid-template-columns:52px repeat(" + ds.length + ",minmax(0,1fr))";
    var all = evs.filter(function (e) { return e.allDay; });
    return '<div class="cal-scroll"><div class="cal-grid" data-n="' + ds.length + '">' +
      '<div class="cal-days" style="' + cols + '"><div></div>' + ds.map(function (d) { return '<div' + (d.date === t ? ' class="now"' : "") + '>' + d.name + " <b>" + Number(d.date.slice(8)) + '</b></div>'; }).join("") + '</div>' +
      (all.length ? '<div class="cal-all" style="' + cols + '"><div>All day</div>' + ds.map(function (d) { return '<div>' + all.filter(function (e) { return e.date === d.date; }).map(function (e) { return '<span class="' + (e.free ? "free" : "") + '" title="' + esc(e.title) + '">' + esc(e.title) + '</span>'; }).join("") + '</div>'; }).join("") + '</div>' : "") +
      '<div class="cal-body" style="' + cols + ";height:" + (r.hi - r.lo) / 60 * HOUR + 'px"><div class="cal-hours">' + hours.slice(1).map(function (h) { return '<span style="top:' + ((h - r.lo) / 60 * HOUR - 8) + 'px">' + CT.hhmm(h) + '</span>'; }).join("") + '</div>' +
      ds.map(function (d) {
        var gone = d.date < t ? r.hi : d.date === t ? Math.max(r.lo, Math.min(r.hi, nowMin())) : r.lo;
        return '<div class="cal-col" data-cal-day="' + d.date + '">' + (gone > r.lo ? '<div class="cal-past" style="height:' + (gone - r.lo) / 60 * HOUR + 'px"></div>' : "") + (d.date === t && nowMin() >= r.lo && nowMin() < r.hi ? '<div class="cal-now" style="top:' + (nowMin() - r.lo) / 60 * HOUR + 'px"></div>' : "") +
          lanes(evs.filter(function (e) { return e.date === d.date && !e.allDay; })).map(function (x) {
            var e = x.e, cls = "cal-ev " + e.kind + (e.free ? " free" : "") + (picked && picked.id === e.id ? " sel" : ""), st = pos(e.from, e.to, r) + ";left:calc(" + 100 * x.lane / x.of + "% + 2px);width:calc(" + 100 / x.of + "% - 4px)";
            var label = esc(e.title) + (e.to - e.from >= 45 ? "<small>" + CT.hhmm(e.from) + "</small>" : ""), tip = esc(e.title + ", " + CT.hhmm(e.from) + " to " + CT.hhmm(e.to));
            return e.link ? '<button type="button" class="' + cls + '" style="' + st + '" title="' + tip + '" data-cal="event" data-id="' + esc(e.id) + '">' + label + '</button>' : '<div class="' + cls + '" style="' + st + '" title="' + tip + '">' + label + '</div>';
          }).join("") +
          (form && form.date === d.date && form.from != null ? '<div class="cal-ev pick' + (overlap() ? " clash" : "") + '" style="' + pos(form.from, form.from + form.minutes, r) + '" data-cal-pick>' + (form.c || form.tid ? esc(invite().title) : "New call") + '<i data-cal-size title="Drag to change the length"></i></div>' : "") + '</div>';
      }).join("") + '</div></div></div>' +
      '<div class="cal-key"><span><i class="call"></i>Candidate calls</span><span><i class="busy"></i>Busy</span><span><i class="open"></i>Free: click to book</span><span>Madrid time</span></div>';
  }
  function invite() {
    var u = ctx.user(), t = form.c || ctx.talent().filter(function (x) { return x.id === form.tid; })[0] || { name: "" };
    return CT.invite({ name: t.name, person: who().name, booker: u ? u.name || u.email : "", role: role(), linkedin: form.c ? form.c.linkedin : "", notes: form.notes });
  }
  function field(label, html, note) { return '<label class="cal-f"><span>' + label + '</span>' + html + (note ? '<em>' + note + '</em>' : "") + '</label>'; }
  function opt(v, l, cur) { return '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? " selected" : "") + '>' + esc(l) + '</option>'; }
  function theirTime() {
    var z = form.c && form.c.zone; if (!z || form.from == null) return "";
    var there = CT.wall(CT.toUtc(form.date, CT.hhmm(form.from)), z.zone), day = there.date === form.date ? "" : there.date > form.date ? " the next day" : " the day before", h = CT.mins(there.time);
    if (there.time === CT.hhmm(form.from) && !day) return "The same time in " + esc(z.label) + ".";
    return "That's <b>" + there.time + day + "</b> in " + esc(z.label) + "." + (h < 480 || h >= 1260 ? " Early or late for them." : "");
  }
  function hits() {
    var f = ctx.fold(form.q).trim(); if (f.length < 2) return "";
    var list = ctx.talent().filter(function (t) { return ctx.fold(t.name).indexOf(f) !== -1; }).slice(0, 6);
    return '<div class="cal-hits">' + (list.map(function (t) { return '<button type="button" data-cal="choose" data-id="' + esc(t.id) + '"><strong>' + esc(t.name) + '</strong><span>' + esc(window.RadarTags.shortHeadline(t.headline) || t.location || "") + '</span></button>'; }).join("") || '<p>Nobody in Talent matches that. Add them first with <b>+ Add</b>.</p>') + '</div>';
  }
  function err() { return form.error ? '<p class="cal-err" role="alert">' + esc(form.error) + '</p>' : ""; }

  function card() {
    var w = week(), p = who();
    if (done) return '<section class="panel cal-card"><h3>Invitation sent</h3><p>' + esc(done.name) + ' gets it at <b>' + esc(done.sentTo) + '</b>, and it\'s in ' + esc(done.who) + '\'s calendar for ' + esc(done.when) + '.</p>' +
      (done.notes === "on" ? '<p>Notes and the transcript start by themselves once ' + esc(done.who) + ' joins.</p>' : done.notes === "manual" ? '<p class="cal-hint">Google didn\'t let Radar switch on notes for this call. ' + esc(done.who) + ' needs to start them in Google Meet when the call begins.</p>' : "") +
      (done.screeningId ? '<button type="button" class="btn btn-primary" data-sc="open" data-id="' + esc(done.screeningId) + '">Open the call sheet</button>' : '<p class="cal-err">The call sheet didn\'t save. You can start one from their profile.</p>') + '<button type="button" class="btn" data-cal="close">Book another</button></section>';
    if (picked) return '<section class="panel cal-card"><div class="cal-ch"><h3>' + esc(picked.title) + '</h3><button type="button" class="btn-link" data-cal="close">Close</button></div><p>' + longDay(picked.date) + ', ' + CT.hhmm(picked.from) + " to " + CT.hhmm(picked.to) + '</p>' + (picked.guest ? '<p>Invitation: <b>' + GUEST[picked.guest] + '</b></p>' : "") +
      (picked.screeningId ? '<button type="button" class="btn btn-primary" data-sc="open" data-id="' + esc(picked.screeningId) + '">Open the call sheet</button>' : "") + (safe(picked.meet) ? '<a class="btn" href="' + esc(picked.meet) + '" target="_blank" rel="noopener">Join the call</a>' : "") +
      '<a class="btn" href="' + (safe(picked.link) ? esc(picked.link) : "#") + '" target="_blank" rel="noopener">Move or cancel in Google Calendar</a></section>';
    if (!form) return '<section class="panel cal-card"><h3>Book a call</h3><p>' + (w && !w.canBook ? "You can see " + esc(p.short) + "'s calendar but not add to it." : "Click a free space in " + esc(p.short) + "'s calendar.") + '</p></section>';
    if (form.step === "check") return check(p);
    var c = form.c, tid = form.tid, clash = overlap();
    var h = '<section class="panel cal-card"><div class="cal-ch"><h3>New call for ' + esc(p.short) + '</h3><button type="button" class="btn-link" data-cal="close">Cancel</button></div>';
    if (form.from == null) h += '<p class="cal-hint">Click a free space in the calendar to choose the time.</p>';
    else {
      var opts = "", lens = [15, 30, 45, 60, 90]; if (lens.indexOf(form.minutes) === -1) lens.push(form.minutes);
      for (var m = 0; m < 1440; m += STEP) opts += opt(m, CT.hhmm(m), form.from);
      h += '<div class="cal-row">' + field("Day", '<input type="date" id="cal-date" data-cal-f="date" value="' + form.date + '">') + field("Time", '<select id="cal-from" data-cal-f="from">' + opts + '</select>') + field("Length", '<select id="cal-min" data-cal-f="minutes">' + lens.sort(function (a, b) { return a - b; }).map(function (x) { return opt(x, x + " min", form.minutes); }).join("") + '</select>') + '</div>' +
        '<p class="cal-note">' + theirTime() + '</p>' + (clash ? '<p class="cal-err">' + esc(p.short) + ' has ' + (clash.title === "Busy" ? "something" : '"' + esc(clash.title) + '"') + ' at that time.</p>' : "");
    }
    if (!tid) h += field("Candidate", '<input type="search" id="cal-q" data-cal-f="q" value="' + esc(form.q) + '" placeholder="Type their name" autocomplete="off">') + '<div id="cal-hits">' + hits() + '</div>';
    else if (!c) h += '<p class="cal-note">Loading their details…</p>';
    else {
      h += '<div class="cal-f"><span>Candidate</span><div class="cal-who"><strong>' + esc(c.name) + '</strong><button type="button" class="btn-link" data-cal="unchoose">Change</button></div></div>' +
        field("Role", '<select id="cal-jd" data-cal-f="jdId">' + opt("", "Another role (type it below)", form.jdId) + c.roles.map(function (r) { return opt(r.jdId, r.title + " · " + r.company, form.jdId); }).join("") + '</select>') +
        (form.jdId ? "" : field("Role name", '<input type="text" id="cal-role" data-cal-f="roleTitle" value="' + esc(form.roleTitle) + '" placeholder="e.g. Marketing Cloud Architect">')) +
        field("Send the invitation to", '<input type="text" inputmode="email" id="cal-email" data-cal-f="email" value="' + esc(form.email) + '" placeholder="Their email address" autocomplete="off">', c.email && c.emailFrom ? "Found in their " + esc(c.emailFrom) + ". Check it's right." : c.email ? "" : "Radar doesn't have it yet. It will remember it once you send.");
    }
    return h + err() + '<button type="button" class="btn btn-primary" data-cal="check"' + (c && form.from != null ? "" : " disabled") + '>Check the invitation</button></section>';
  }
  function check(p) {
    var clash = form.clash || overlap();
    return '<section class="panel cal-card"><div class="cal-ch"><h3>Check the invitation</h3><button type="button" class="btn-link" data-cal="back">Change</button></div>' +
      '<p><b>' + longDay(form.date) + ', ' + span() + '</b><br>' + (theirTime() || "Madrid time.") + '</p><p>' + esc(p.name) + '\'s calendar, with a Google Meet link<br>To: <b>' + esc(form.email.trim()) + '</b></p>' +
      field("Title", '<input type="text" id="cal-title" data-cal-f="title" value="' + esc(form.title) + '">') + field("Description", '<textarea id="cal-desc" rows="9" data-cal-f="description">' + esc(form.description) + '</textarea>', esc(CT.first(form.c.name)) + " sees all of this. Keep notes, rates and the client's name out of it. They can also change the event, such as moving it.") +
      '<label class="cal-tick"><input type="checkbox" id="cal-notes" data-cal-f="notes"' + (form.notes ? " checked" : "") + '> Google Meet takes notes and a transcript</label>' +
      (clash ? '<p class="cal-err">' + esc(p.short) + ' has something else at that time.</p>' : "") + err() +
      '<button type="button" class="btn btn-primary" data-cal="send"' + (form.busy ? " disabled" : "") + '>' + (form.busy ? "Sending…" : clash ? "Send it anyway" : "Send the invitation") + '</button><p class="cal-note">Nothing is sent until you press this.</p></section>';
  }
  function safe(u) { return /^https:\/\/([a-z0-9-]+\.)*google\.com\//.test(u || ""); }

  function inner() {
    var w = week();
    if (w && !w.connected) return '<section class="panel cal-connect"><h2>Connect your Google Calendar</h2>' + (w.problem ? '<p class="cal-err">' + esc(w.problem) + '</p>' : "") +
      '<p>See the week for ' + esc(w.people.map(function (p) { return p.short; }).join(", ").replace(/, ([^,]*)$/, " and $1")) + ' here, click a free space and send the invitation.</p>' +
      '<ul><li>Google will say Radar can view and edit events on all your calendars. Radar only adds the calls you book here.</li><li>It will also ask to change your Google Meet settings, so notes and transcripts can start by themselves, and to read your Meet calls. Radar only reads transcripts of calls booked here, and saves them with the call sheet.</li><li>Colleagues see your own events as "Busy". Candidate calls show by name.</li><li>Nothing is sent until you press send.</li></ul>' +
      (w.configured ? '<a class="btn btn-primary" href="/auth/calendar' + (routeTid ? "?candidate=" + encodeURIComponent(routeTid) : "") + '">Connect Google Calendar</a>' : '<p class="cal-err">Google sign-in isn\'t set up on this server.</p>') + '</section>';
    if (!w && !loading && problem) return '<div class="empty">' + esc(problem) + '<br><button type="button" class="btn btn-sm" data-cal="retry">Try again</button></div>';
    var people = (w && w.people) || (weeks._people || []), end = CT.addDays(start, days().length - 1);
    if (w) weeks._people = w.people;
    var label = Number(start.slice(8)) + (start.slice(5, 7) === end.slice(5, 7) ? "" : " " + month(start)) + " to " + Number(end.slice(8)) + " " + month(end);
    return '<div class="cal-bar"><div class="chipset" role="group" aria-label="Whose calendar">' + people.map(function (p) { return '<button type="button" class="chip" aria-pressed="' + (p.id === person) + '" data-cal="person" data-id="' + esc(p.id) + '">' + esc(p.short) + '</button>'; }).join("") + '</div>' +
      '<div class="cal-nav"><button type="button" class="btn btn-sm" data-cal="today">Today</button><button type="button" class="btn btn-sm" data-cal="prev" aria-label="Week before">‹</button><strong>' + label + '</strong><button type="button" class="btn btn-sm" data-cal="next" aria-label="Week after">›</button></div></div>' +
      (problem ? '<p class="cal-err">' + esc(problem) + '</p>' : "") +
      '<div class="cal-main"><div class="' + (w ? "" : "cal-wait") + '">' + grid() + '</div>' + card() + '</div>' +
      (w && w.account ? '<p class="cal-foot">Connected as ' + esc(w.account) + '. <button type="button" class="btn-link" data-cal="disconnect">Disconnect</button></p>' : "");
  }
  function month(d) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }); }

  function draw() {
    var el = document.getElementById("rcal"); if (!el || (drag && drag.on)) return;
    var a = document.activeElement, id = a && el.contains(a) ? a.id : "", s = 0, e = 0, sc = el.querySelector(".cal-scroll"), left = sc ? sc.scrollLeft : 0;
    try { s = a.selectionStart; e = a.selectionEnd; } catch (x) { /* not a text box */ }
    el.innerHTML = inner();
    sc = el.querySelector(".cal-scroll"); if (sc) sc.scrollLeft = left;
    var n = id && document.getElementById(id); if (n) { n.focus(); try { if (s != null) n.setSelectionRange(s, e); } catch (x) { /* not a text box */ } }
  }
  function render() {
    var r = route();
    if (r.tid !== routeTid) { routeTid = r.tid; done = null; picked = null; if (r.tid) { form = blank(); setTimeout(function () { choose(r.tid); }, 0); } }
    if (!week()) load();
    return '<div id="rcal">' + inner() + '</div>';
  }

  /* ---------------- events ---------------- */
  function open(tid) { window.history.pushState(null, "", "#talent/calendar" + (tid ? "/" + encodeURIComponent(tid) : "")); if (tid) routeTid = ""; ctx.render(); window.scrollTo(0, 0); }
  function show(d) { start = CT.monday(d); problem = ""; if (!week()) load(); draw(); }
  function touched() { if (form) { form.error = ""; form.clash = false; } }
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest("[data-cal]");
    if (!b) {
      var col = ev.target.closest && ev.target.closest(".cal-col");
      if (col && !ev.target.closest(".cal-ev") && !(drag && drag.used)) place(col, ev.clientY);
      drag = null; return;
    }
    var a = b.getAttribute("data-cal"), id = b.getAttribute("data-id");
    if (a === "open") { if (id || (known && known.connected)) open(id || ""); else ctx.openSheets(); return; }
    if (a === "page") { open(""); return; }
    if (a === "person") { person = id; picked = null; touched(); if (form) form.step = "edit"; try { window.localStorage.setItem("radar-cal-person", id); } catch (e) { /* ignore */ } problem = ""; if (!week()) load(); }
    else if (a === "today") return show(today());
    else if (a === "prev") return show(CT.addDays(start, -7));
    else if (a === "next") return show(CT.addDays(start, 7));
    else if (a === "retry") { problem = ""; load(); }
    else if (a === "event") { picked = ((week() || {}).events || []).filter(function (e) { return e.id === id; })[0] || null; done = null; if (form && !form.tid) form = null; }
    else if (a === "close") { if (picked) picked = null; else { form = null; done = null; if (routeTid) { routeTid = ""; window.history.replaceState(null, "", "#talent/calendar"); } } }
    else if (a === "choose") return choose(id);
    else if (a === "unchoose") { form.tid = ""; form.c = null; touched(); }
    else if (a === "back") { form.step = "edit"; touched(); }
    else if (a === "check") {
      form.error = !role() ? "Choose a role, or type its name." : !/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(form.email.trim()) ? "Check the candidate's email address." : past(form.date, form.from) ? "That time has passed. Pick a later one." : "";
      if (!form.error) { var i = invite(); form.title = i.title; form.description = i.description; form.step = "check"; }
    }
    else if (a === "send") return send();
    else if (a === "disconnect") {
      if (!window.confirm("Disconnect your Google Calendar from Radar? Calls already booked stay in the calendar.")) return;
      api("POST", "/api/calendar/disconnect").then(function () { weeks = {}; known = null; form = null; load(); }).catch(function (e) { ctx.toast(e.message); });
    }
    draw();
  });
  function send() {
    if (form.busy) return;
    var f = form, p = who();
    f.busy = true; f.error = ""; draw();
    api("POST", "/api/calendar/book", { person: person, date: f.date, time: CT.hhmm(f.from), minutes: f.minutes, talentId: f.tid, jdId: f.jdId, roleTitle: role(), email: f.email.trim(), title: f.title, description: f.description, requestId: f.requestId, notes: f.notes, force: !!(f.clash || overlap()) }).then(function (r) {
      done = { name: f.c.name, sentTo: r.sentTo, who: p.short, when: longDay(f.date) + ", " + span(), screeningId: r.screeningId, notes: r.notes };
      form = null; routeTid = ""; window.history.replaceState(null, "", "#talent/calendar"); ctx.booked(); load();
    }).catch(function (e) {
      f.busy = false;
      if (e.code === "busy") { f.clash = true; load(); } else f.error = e.message;
      if (e.code === "connect") load();
    }).finally(draw);
  }
  document.addEventListener("input", change);
  document.addEventListener("change", change);
  function change(ev) {
    var k = ev.target.getAttribute && ev.target.getAttribute("data-cal-f"); if (!k || !form) return;
    if (k === "notes") { form.notes = ev.target.checked; form.description = CT.withNotes(form.description, form.notes); draw(); return; }
    var v = ev.target.value, was = form[k];
    if (k === "date" && !/^20\d\d-\d\d-\d\d$/.test(v)) return;
    form[k] = k === "from" || k === "minutes" ? Number(v) : v;
    if (form[k] === was) return;
    if (k === "q") { var h = document.getElementById("cal-hits"); if (h) h.innerHTML = hits(); return; }
    if (k === "from" || k === "minutes") form.minutes = Math.min(form.minutes, 1440 - form.from);
    if (["date", "from", "minutes", "jdId"].indexOf(k) === -1) return; // typing: nothing else on screen depends on it
    touched();
    if (k === "date" && CT.monday(v) !== start) { show(v); return; }
    draw();
  }

  // Mouse: click a free space, drag down for a longer call, drag the yellow block to move it, its lower edge to resize.
  function minAt(col, y, step) { var r = range(), m = r.lo + (y - col.getBoundingClientRect().top) / HOUR * 60; return Math.max(r.lo, Math.min(r.hi - STEP, Math.floor(m / step) * step)); }
  function place(col, y) {
    var w = week(); if (!w || !w.canBook) return;
    if (form && form.step === "check") return;
    var d = col.getAttribute("data-cal-day"), m = minAt(col, y, 30);
    if (past(d, m)) { if (d === today() && m + 30 > nowMin()) m = Math.ceil(nowMin() / STEP) * STEP; else { ctx.toast("That time has passed."); return; } }
    var hit = w.events.filter(function (e) { return e.date === d && !e.allDay && !e.free && e.from < m + 30 && e.to > m; })[0]; // slide off the edge of whatever is next to it
    if (hit) { var y2 = minAt(col, y, STEP); m = y2 >= hit.to ? hit.to : m; }
    if (!form) form = blank();
    picked = null; done = null; touched(); form.date = d; form.from = Math.ceil(m / 5) * 5; draw();
  }
  document.addEventListener("pointerdown", function (ev) {
    drag = null;
    if (ev.button || ev.pointerType === "touch" || !ev.target.closest) return;
    var col = ev.target.closest(".cal-col"), pick = ev.target.closest("[data-cal-pick]");
    if (!col || !document.getElementById("rcal") || (form && form.step === "check")) return;
    if (pick) drag = { kind: ev.target.closest("[data-cal-size]") ? "size" : "move", grab: minAt(col, ev.clientY, 1) - form.from, y: ev.clientY, x: ev.clientX };
    else if (!ev.target.closest(".cal-ev") && week() && week().canBook) drag = { kind: "new", col: col, y: ev.clientY, x: ev.clientX };
    if (drag) ev.preventDefault();
  });
  document.addEventListener("pointermove", function (ev) {
    if (!drag || (!drag.used && Math.abs(ev.clientY - drag.y) + Math.abs(ev.clientX - drag.x) < 5)) return;
    if (!ev.buttons) { drag = null; return; }
    if (!drag.used) { drag.used = true; if (drag.kind === "new") { place(drag.col, drag.y); if (!form || form.from == null) { drag = null; return; } drag.kind = "size"; } }
    var over = document.elementsFromPoint(ev.clientX, ev.clientY).filter(function (e) { return e.classList && e.classList.contains("cal-col"); })[0];
    var col = over || document.querySelector('[data-cal-day="' + form.date + '"]'); if (!col) return;
    if (drag.kind === "size") form.minutes = Math.max(15, Math.min(240, 1440 - form.from, Math.ceil((minAt(col, ev.clientY, 1) - form.from) / STEP) * STEP));
    else { form.date = col.getAttribute("data-cal-day"); form.from = Math.max(0, Math.min(1440 - form.minutes, Math.round((minAt(col, ev.clientY, 1) - drag.grab) / STEP) * STEP)); }
    touched(); draw();
  });
  document.addEventListener("pointerup", function () { if (drag && drag.used) { var d = drag; setTimeout(function () { if (drag === d) drag = null; }, 0); } });

  setInterval(function () { if (route() && document.visibilityState === "visible" && known && known.connected && !(form && form.busy)) load(); }, 60000);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && route() && known && known.connected) load(); });
  (function back() {
    var m = /[?&]calendar=([^&#]+)/.exec(window.location.search); if (!m) return;
    var v = decodeURIComponent(m[1]);
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    setTimeout(function () { ctx.toast(v === "connected" ? "Google Calendar connected." : v === "cancelled" ? "Google Calendar wasn't connected." : v.replace(/^error:/, "")); }, 600);
  }());
  status();
  return { active: function () { return !!route(); }, render: render };
};
