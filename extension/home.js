// Nimbl Radar extension: the Home screen, shared by the LinkedIn panel (content.js) and the toolbar
// popup (popup.js). Pure rendering: takes the /api/ext/home data and returns HTML. Laid out like Home in
// Radar on a phone, with one version for finding clients and one for finding talent. Styles: home.css.
(() => {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const first = (n) => String(n || "").split(" ")[0];
  const fmtDay = (iso) => {
    if (!iso) return "";
    const d = new Date(iso + "T12:00:00");
    return d.toLocaleDateString("en-GB", Object.assign({ day: "numeric", month: "short" }, d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }));
  };

  // ---------- the two sides of the job: finding clients and finding people ----------
  const MODES = [["clients", "Clients"], ["talent", "Talent"]];
  function modeSwitch(mode) {
    return '<div class="mode" role="group" aria-label="What are you working on?">' + MODES.map((m) =>
      '<button type="button" data-act="mode" data-mode="' + m[0] + '" aria-pressed="' + (mode === m[0]) + '">' + m[1] + "</button>").join("") + "</div>";
  }

  // ctx: { radarUrl, popup, wide, mode, me }. popup = true opens every link in a new tab.
  const NEW_TAB = ' target="_blank" rel="noopener"';
  const radar = (ctx, hash) => esc((ctx.radarUrl || "") + "/" + (hash || ""));
  const leadHash = (p) => "#lead/" + encodeURIComponent(p.leadId) + (p.contactId ? "/" + encodeURIComponent(p.contactId) : "");
  // On LinkedIn a person's profile opens right here; otherwise in a new tab.
  const profileAttrs = (ctx, linkedin, hash) => (linkedin ? 'href="' + esc(linkedin) + '"' + (ctx.popup ? NEW_TAB : "") : 'href="' + radar(ctx, hash) + '"' + NEW_TAB);
  const talentHash = (p) => "#talent/" + encodeURIComponent(p.id);
  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
  const ago = (d) => (d <= 0 ? "today" : d === 1 ? "yesterday" : d + " days ago");

  const panel = (title, link, body) => '<section class="box"><div class="box-h"><h2>' + title + "</h2>" + (link || "") + "</div>" + body + "</section>";
  const more = (label, ctx, hash) => '<a class="box-link" href="' + radar(ctx, hash) + '"' + NEW_TAB + ">" + label + "</a>";
  const row = (kind, title, badge, sub, btn) => '<li class="todo"><span class="kind kind-' + kind.toLowerCase() + '">' + kind + '</span><div class="todo-act">' + btn + "</div>" +
    '<div class="todo-main"><div class="todo-t">' + title + '</div><div class="todo-s">' + (badge ? '<span class="late">' + badge + "</span>" : "") + "<span>" + sub + "</span></div></div></li>";
  const go = (label, attrs, primary) => '<a class="btn' + (primary ? " btn-primary" : "") + '" ' + attrs + ">" + label + "</a>";
  const tile = (n, label, ctx, hash, hot) => '<a class="glance' + (hot && n ? " glance-hot" : "") + '" href="' + radar(ctx, hash) + '"' + NEW_TAB + '><span class="glance-n">' + n + '</span><span class="glance-l">' + label + "</span></a>";
  const list = (items) => '<ul class="plain-list">' + items.join("") + "</ul>";

  function todoPanel(rows, extra) {
    return panel("To do", "", (rows.length ? '<ul class="todos">' + rows.join("") + "</ul>" : '<p class="note">Nothing needs you right now.</p>') +
      (extra.length ? '<ul class="todo-more">' + extra.map((x) => "<li>" + x + "</li>").join("") + "</ul>" : ""));
  }

  const MAX = 6, MAX_WIDE = 12, STALE_DAYS = 14; // the same two-week line as Home in Radar
  function clientsHome(d, ctx) {
    const max = ctx.wide ? MAX_WIDE : MAX;
    const c = d.clients || { newLeads: 0, outreach: 0, talking: 0, won: 0, replies: [] };
    const due = d.todo.followUps.filter((f) => f.daysOver <= STALE_DAYS).sort((a, b) => b.daysOver - a.daysOver), stale = d.todo.followUps.length - due.length;
    const rows = c.replies.map((r) => row("Reply", "Did " + esc(r.name) + " reply?", "", esc(r.company) + " · found in Gmail" + (r.date ? " · " + esc(fmtDay(r.date)) : ""), go("Check", 'href="' + radar(ctx, leadHash(r)) + '"' + NEW_TAB, true)))
      .concat(due.map((f) => row("Client", (f.stage === "Replied" ? "Answer " : "Follow up with ") + esc(f.name), f.daysOver > 0 ? "Overdue " + f.daysOver + "d" : "Today", esc(f.company), go("Open", profileAttrs(ctx, f.linkedin, leadHash(f))))));
    const extra = [];
    if (rows.length > max) extra.push((rows.length - max) + " more after these. " + more("See client follow-ups", ctx, "#pipeline"));
    if (d.todo.drafts.count) extra.push(plural(d.todo.drafts.count, "draft is", "drafts are") + " ready to send. " + more("See them", ctx, "#pipeline"));
    if (d.todo.titleChecks.length) extra.push(plural(d.todo.titleChecks.length, "contact found by the scan needs", "contacts found by the scan need") + " a title check.");
    if (stale) extra.push(plural(stale, "client follow-up is", "client follow-ups are") + " more than two weeks late. " + more("Go through them", ctx, "#pipeline"));
    const fresh = d.fresh.newLeads.filter((l) => !l.inCrm).slice(0, ctx.wide ? 8 : 4).map((l) => '<li><a href="' + radar(ctx, leadHash({ leadId: l.id })) + '"' + NEW_TAB + ">" + esc(l.company) + "</a><span>" + esc(l.jobTitle) + "</span></li>");
    return [todoPanel(rows.slice(0, max), extra),
      panel("Clients", more("All companies", ctx, "#crm"), '<div class="glances">' + tile(c.newLeads, "New leads", ctx, "#leads", true) + tile(c.outreach, "In outreach", ctx, "#pipeline") +
        tile(c.talking, "Talking to us", ctx, "#pipeline") + tile(c.won, "Clients won", ctx, "#crm") + "</div>") +
      (fresh.length ? panel("New from the scan", more("See all", ctx, "#leads"), list(fresh)) : "") +
      '<details class="box"><summary>Outreach numbers</summary><div class="hm">' + outreach(d) + pipeline(d) + "</div></details>"];
  }

  function talentHome(d, ctx) {
    const max = ctx.wide ? MAX_WIDE : MAX;
    const t = d.talent;
    if (!t) return ['<p class="note">Radar needs a refresh to show this. Try again in a minute.</p>', ""];
    const today = d.today, open = (p) => go("Open", profileAttrs(ctx, p.linkedin, talentHash(p)));
    const sheet = (s) => go("Open sheet", 'href="' + radar(ctx, "#talent/screen/" + encodeURIComponent(s.id)) + '"' + NEW_TAB, true);
    const who = (s) => esc([s.role, s.interviewer].filter(Boolean).join(" · "));
    const due = (s) => s.status === "booked" && s.date && s.date <= today;
    const rows = t.toAnswer.map((p) => row("Reply", "Answer " + esc(p.name), "", "They wrote " + ago(p.days), open(p)))
      .concat(t.calls.filter(due).map((s) => row("Call", esc(s.name), "", (s.date === today ? "Today" : esc(fmtDay(s.date))) + (s.time ? ", " + esc(s.time) : "") + " · " + who(s), sheet(s))))
      .concat(t.calls.filter((s) => s.status === "done").map((s) => row("Call", "Review " + esc(s.name) + "'s call", "", who(s), sheet(s))))
      .concat(t.checkIns.filter((p) => !t.toAnswer.some((x) => x.id === p.id)).map((p) => row("Talent", "Check in with " + esc(p.name), p.days > 0 ? "Overdue " + p.days + "d" : "", (p.never ? "No contact logged · " : "") + esc(p.stage), open(p))))
      .concat(t.noAnswer.map((p) => row("Talent", "Nudge " + esc(p.name), "", "No answer since you wrote " + ago(p.days), open(p))));
    const extra = [];
    if (rows.length > max) extra.push((rows.length - max) + " more after these. " + more("Open the board", ctx, "#talent/board"));
    if (t.untouched) extra.push(plural(t.untouched, "new candidate has", "new candidates have") + " no contact logged. " + more("Open the board", ctx, "#talent/board"));
    const calls = t.calls.filter((s) => s.status === "prep" || (s.status === "booked" && !due(s))).slice(0, 4)
      .map((s) => '<li><a href="' + radar(ctx, "#talent/screen/" + encodeURIComponent(s.id)) + '"' + NEW_TAB + ">" + esc(s.name) + "</a><span>" + (s.status === "booked" && s.date ? esc(fmtDay(s.date)) + (s.time ? ", " + esc(s.time) : "") : "Not booked yet") + (s.interviewer ? " · " + esc(s.interviewer) : "") + "</span></li>");
    return [todoPanel(rows.slice(0, max), extra),
      panel("Talent", more("Open board", ctx, "#talent/board"), '<div class="glances">' + tile(t.sourced, "New", ctx, "#talent/board") + tile(t.vetted, "Vetted", ctx, "#talent/board") +
        tile(t.withClient, "In process", ctx, "#hiring") + tile(t.placed, "Placed", ctx, "#hiring") + "</div>" +
        (t.recent.length ? "<h3>Latest added</h3>" + list(t.recent.map((p) => "<li><a " + profileAttrs(ctx, p.linkedin, talentHash(p)) + ">" + esc(p.name) + "</a><span>" + esc(p.sub) + "</span></li>")) : "")) +
      panel("Calls coming up", more("All calls", ctx, "#talent/screenings"), calls.length ? list(calls) : '<p class="note">No calls planned.</p>')];
  }

  function searchBox(value) {
    return '<div class="gs"><input type="search" id="gs" placeholder="Search people and companies" aria-label="Search people and companies" autocomplete="off" value="' + esc(value) + '"><div class="gs-list" id="gs-list" hidden></div></div>';
  }
  // Results under the search box. People open on LinkedIn when Radar has their profile.
  // r: { items, total, understood, unsure } from Radar. A question shows how it was understood and links to the full search.
  function hits(r, ctx) {
    const items = r.items || [], asked = r.understood || [], unsure = r.unsure || [], total = r.total || items.length;
    const all = asked.length ? '<a class="gs-all" target="_blank" rel="noopener" href="' + esc(ctx.radarUrl + "/#talent/search/" + encodeURIComponent(ctx.q)) + '">' + (items.length ? "See them all in Radar" : "Open this search in Radar") + " ↗</a>" : "";
    return (asked.length ? '<p class="gs-asked">' + asked.map((x) => "<span>" + esc(x) + "</span>").join("") + "</p>" : "") +
      (items.length ? "" : "<p>Nobody in Radar matches " + (asked.length > 1 ? "all of that" : "that") + ".</p>") +
      items.map((h) => '<a class="gs-hit" ' + profileAttrs(ctx, h.linkedin, h.kind === "Talent" ? talentHash(h) : leadHash({ leadId: h.leadId, contactId: h.kind === "Client" ? h.id : "" })) + '><span class="gs-kind">' + h.kind +
        '</span><span class="gs-text"><strong>' + esc(h.name) + "</strong><span>" + esc(h.sub) + "</span>" + (h.why ? '<span class="gs-why">' + esc(h.why) + "</span>" : "") + "</span></a>").join("") +
      (total > items.length ? "<p>And " + (total - items.length) + " more.</p>" : "") +
      (unsure.length ? "<p>Could also fit, but Radar doesn't know their country: " + esc(unsure.slice(0, 5).join(", ")) + (unsure.length > 5 ? " and " + (unsure.length - 5) + " more" : "") + ".</p>" : "") + all;
  }

  function delta(now, before, period) {
    const diff = now - before;
    period = period || "week";
    if (!diff) return '<span class="hm-delta">same as last ' + period + "</span>";
    return '<span class="hm-delta ' + (diff > 0 ? "up" : "down") + '">' + (diff > 0 ? "▲ " : "▼ ") + Math.abs(diff) + " vs last " + period + "</span>";
  }

  function gauge(pct, label) {
    const len = Math.PI * 40;
    const fill = Math.max(0, Math.min(1, pct)) * len;
    return '<svg class="hm-gauge" viewBox="0 0 100 58" role="img" aria-label="' + esc(label) + '">' +
      '<path d="M10 50 A40 40 0 0 1 90 50" class="trk"/>' +
      (fill > 0 ? '<path d="M10 50 A40 40 0 0 1 90 50" class="val" stroke-dasharray="' + fill.toFixed(1) + " " + len.toFixed(1) + '"/>' : "") +
      '<text x="50" y="48" text-anchor="middle">' + Math.round(pct * 100) + "%</text></svg>";
  }

  function outreach(d) {
    const a = d.dials.thisWeek, b = d.dials.lastWeek, r = d.dials.replyRate;
    const pct = r.contacted ? r.replied / r.contacted : 0;
    const dial = (k, label) => '<div class="hm-dial"><div class="hm-num">' + a[k] + '</div><div class="hm-lbl">' + label + "</div>" + delta(a[k], b[k]) + "</div>";
    const mine = d.scope === "me";
    return '<section class="hm-sec" aria-label="Outreach"><h3>Outreach · last 7 days <span class="hm-team">' + (mine ? "you" : "whole team") + "</span></h3>" +
      '<div class="hm-dials">' + dial("connections", "Connection requests") + dial("messages", "Messages and emails") +
        dial("replies", "Replies") + dial("meetings", "Meetings") + "</div>" +
      '<div class="hm-rate">' + gauge(pct, "Reply rate " + Math.round(pct * 100) + "%") +
        '<div><div class="hm-lbl">Reply rate, last 30 days</div><div class="hm-sub">' + r.replied + " of " + r.contacted +
        (r.contacted === 1 ? " person" : " people") + (mine ? " you" : " the team") + " reached out to replied</div></div></div></section>";
  }

  function pipeline(d) {
    const p = d.pipeline;
    const max = Math.max(1, ...p.stages.map((s) => s.count));
    const bars = p.stages.map((s) =>
      '<li><span class="hm-blbl">' + esc(s.status) + '</span><span class="hm-bar"><span style="width:' + (s.count ? Math.max(4, (s.count / max) * 100) : 0) + '%"></span></span>' +
      '<span class="hm-bnum">' + s.count + "</span></li>").join("");
    return '<section class="hm-sec" aria-label="Pipeline"><h3>CRM companies by status</h3><ul class="hm-bars">' + bars + "</ul>" +
      '<div class="hm-facts">' +
        "<span><b>" + p.jds.ready + "</b> job description" + (p.jds.ready === 1 ? "" : "s") + " ready" + (p.jds.waiting ? " · " + p.jds.waiting + " waiting" : "") + "</span>" +
        "<span><b>" + p.candidates.inProgress + "</b> candidate" + (p.candidates.inProgress === 1 ? "" : "s") + " in progress · " + p.candidates.placed + " placed</span>" +
        "<span><b>" + p.totals.crm + "</b> compan" + (p.totals.crm === 1 ? "y" : "ies") + " in the CRM · " + p.totals.leads + " leads in Radar" + (p.closed ? " · " + p.closed + " closed" : "") + "</span>" +
      "</div></section>";
  }

  function render(d, ctx) {
    ctx = ctx || {};
    const h = new Date().getHours(), fn = ctx.me && ctx.me.name ? first(ctx.me.name) : "";
    const cols = ctx.mode === "talent" ? talentHome(d, ctx) : clientsHome(d, ctx);
    return '<div class="hello"><h1>Good ' + (h < 12 ? "morning" : h < 19 ? "afternoon" : "evening") + (fn ? ", " + esc(fn.charAt(0).toUpperCase() + fn.slice(1)) : "") + "</h1><p>" +
      new Date().toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" }) + "</p></div>" + (ctx.wide ? "" : searchBox(ctx.search || "")) + // expanded: search is in the header

      '<div class="' + (ctx.wide ? "cols" : "stack") + '"><div class="stack">' + cols[0] + '</div><div class="stack">' + cols[1] + "</div></div>";
  }

  const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  // ctx.photos: extension pages can show the Google photo; on LinkedIn we use initials.
  // ctx.photoUrl: the person's Google photo as a data: URL (from the extension's background).
  // If it's missing or fails to load, initials show instead (see fixAvatars).
  function avatar(u, ctx, size) {
    const st = size ? ' style="width:' + size + "px;height:" + size + 'px"' : "";
    const ini = esc(initials(u.name || u.email));
    const src = (ctx && ctx.photoUrl) || u.photo || "";
    return /^(https:|data:image\/)/.test(src)
      ? '<img class="me-av" src="' + esc(src) + '" alt="" data-ini="' + ini + '"' + st + ' referrerpolicy="no-referrer">'
      : '<span class="me-av me-ini"' + st + ">" + ini + "</span>";
  }
  // Swap any photo that fails to load (e.g. blocked by the page) for initials.
  function fixAvatars(root) {
    root.querySelectorAll("img.me-av").forEach((img) => {
      const swap = () => {
        const s = document.createElement("span");
        s.className = "me-av me-ini"; s.textContent = img.getAttribute("data-ini") || "?";
        if (img.style.width) { s.style.width = img.style.width; s.style.height = img.style.height; }
        img.replaceWith(s);
      };
      if (img.complete && img.naturalWidth === 0) swap(); else img.addEventListener("error", swap, { once: true });
    });
  }
  // The small "who's signed in" button for headers.
  function chip(u, ctx, active) {
    if (!u) return "";
    return '<button type="button" class="me-chip" data-act="profile" aria-pressed="' + !!active + '" title="Signed in as ' + esc(u.name) + " (" + esc(u.email) + ')" aria-label="Your profile: ' + esc(u.name) + '">' +
      avatar(u, ctx) + "</button>";
  }

  function renderProfile(p, ctx) {
    ctx = ctx || {};
    const u = p.user, a = p.thisMonth, b = p.lastMonth, r = p.replyRate;
    const pct = r.contacted ? r.replied / r.contacted : 0;
    const dial = (k, label) => '<div class="hm-dial"><div class="hm-num">' + a[k] + '</div><div class="hm-lbl">' + label + "</div>" + delta(a[k], b[k], "month") + "</div>";
    const keys = p.keys.map((k) => '<li><span class="hm-main"><span>' + esc(k.label || "Chrome extension") + ' <span class="hm-sub mono">' + esc(k.prefix) + "…</span></span>" +
      '<span class="hm-why">Connected ' + esc(fmtDay(k.createdAt)) + (k.lastUsedAt ? " · last used " + esc(fmtDay(k.lastUsedAt)) : "") + "</span></span>" +
      (k.current ? '<span class="hm-due">This browser</span>' : '<button type="button" class="pf-link" data-act="key-revoke" data-id="' + esc(k.id) + '">Disconnect</button>') + "</li>").join("");
    return '<div class="hm pf">' +
      '<div class="pf-head">' + avatar(u, ctx, 32) + '<div class="pf-id"><strong>' + esc(u.name) + '</strong> <span class="hm-sub">' + esc(u.email) + "</span></div></div>" +
      '<section class="hm-sec" aria-label="Your numbers"><h3>Your month <span class="hm-team">vs last month</span></h3>' +
        '<div class="hm-dials three">' + dial("connections", "Connection requests") + dial("messages", "Messages and emails") + dial("replies", "Replies") +
          dial("meetings", "Meetings") + dial("contactsAdded", "Contacts added") + dial("savedToCrm", "Saved to the CRM") + "</div>" +
        '<div class="hm-rate">' + gauge(pct, "Your reply rate " + Math.round(pct * 100) + "%") +
          '<div><div class="hm-lbl">Your reply rate, last 30 days</div><div class="hm-sub">' + r.replied + " of " + r.contacted + (r.contacted === 1 ? " person" : " people") + " you reached out to replied</div></div></div>" +
        '<div class="hm-facts"><span><b>' + p.placements + "</b> placement" + (p.placements === 1 ? "" : "s") + " recorded by you</span></div>" +
        (p.trackedSince ? '<p class="hm-foot">Counts what you have logged since ' + esc(fmtDay(p.trackedSince)) + ", when Radar started recording who did what.</p>" : "") +
      "</section>" +
      '<section class="hm-sec" aria-label="Browsers"><h3>Browsers connected to your account</h3>' +
        (keys ? '<ul class="hm-list">' + keys + "</ul>" : '<p class="hm-empty">None.</p>') + "</section>" +
      '<div class="pf-actions"><a class="pf-btn" href="' + esc((ctx.radarUrl || "") + "/") + '" target="_blank" rel="noopener">Open Radar ↗</a>' +
        '<button type="button" class="pf-btn" data-act="signout">Sign out of this browser</button></div>' +
    "</div>";
  }

  const api = { render, modeSwitch, searchBox, hits, fmtDay, renderProfile, chip, avatar, fixAvatars, first };
  if (typeof window !== "undefined") window.RadarHome = api;
})();
