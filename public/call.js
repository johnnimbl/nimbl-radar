// The page behind a private call-sheet link (server/calllink.js): one sheet, no sign-in, no way into Radar.
// Notes save as they're typed. If the connection drops they stay here and keep trying.
(function () {
  "use strict";
  var key = window.location.hash.slice(1), box = document.getElementById("sheet"), saved = document.getElementById("saved"), paper = document.getElementById("docs");
  var s = null, tab = "prep", depth = "", pending = {}, timer = null, busy = false, closed = false;
  var DEPTH = { quick: ["Quick intro", "about 15 min"], standard: ["Screening", "about 30 min"], deep: ["In depth", "about 45 min"] };
  var CHOICES = {
    presence: [["Great"], ["OK"], ["Weak"]], english: [["Basic"], ["Conversational"], ["Professional"], ["Fluent / C1+"]],
    recommendation: [["Put forward", "Yes"], ["Put forward after checks", "Yes, after checks"], ["Second call"], ["Not a fit", "No"]], usHours: [["Yes, full overlap"], ["Partial overlap"], ["No"]]
  };
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function rich(t) {
    var h = "", on = false;
    String(t || "").split("\n").forEach(function (l) {
      var m = /^\s*[-•*]\s+(.*)$/.exec(l);
      if (m) { if (!on) { h += "<ul>"; on = true; } h += "<li>" + esc(m[1]) + "</li>"; } else { if (on) { h += "</ul>"; on = false; } if (l.trim()) h += "<p>" + esc(l.trim()) + "</p>"; }
    });
    return h + (on ? "</ul>" : "");
  }
  function call(method, body, keepalive) {
    return fetch("/api/call", { method: method, keepalive: !!keepalive, credentials: "omit", cache: "no-store", headers: { "Content-Type": "application/json", "x-call-key": key }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw Object.assign(new Error(j.error || "Something went wrong."), { status: r.status }); return j; }); });
  }
  function mark(t, bad) { saved.textContent = t; saved.className = bad ? "bad" : ""; }
  function end(title, text) { closed = true; paper.hidden = true; box.innerHTML = '<div class="gc-end"><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p></div>'; }

  /* ---- saving ---- */
  function dirty() { return Object.keys(pending).length > 0; }
  function save(kind, k, v) {
    var g = pending[kind] || (pending[kind] = {});
    g[k] = kind === "answers" ? Object.assign({}, g[k], v) : v;
    mark("Saving…"); clearTimeout(timer); timer = setTimeout(flush, 600);
  }
  function putBack(b) { // what didn't save goes back, under anything typed since
    ["answers", "outcome"].forEach(function (kind) {
      Object.keys(b[kind] || {}).forEach(function (k) {
        var g = pending[kind] || (pending[kind] = {});
        g[k] = kind === "answers" ? Object.assign({}, b[kind][k], g[k]) : k in g ? g[k] : b[kind][k];
      });
    });
  }
  function flush() {
    clearTimeout(timer);
    if (closed || busy || !dirty()) return Promise.resolve();
    var b = pending; pending = {}; busy = true;
    return call("PUT", b).then(function () { busy = false; mark(dirty() ? "Saving…" : "Saved"); if (dirty()) return flush(); }, function (e) {
      busy = false; putBack(b);
      if (e.status === 410 || e.status === 404) { mark("Not saved", true); box.insertAdjacentHTML("afterbegin", '<p class="ck-warn">' + esc(e.message) + ' Copy anything you still need from this page.</p>'); closed = true; return; }
      mark("Not saved yet. Trying again…", true); timer = setTimeout(flush, 4000);
    });
  }

  /* ---- drawing ---- */
  function first() { return s.name.trim().split(/\s+/)[0]; }
  function shown() { return s.questions.filter(function (q) { var a = s.answers[q.id] || {}; return depth === "deep" || q.quick || (depth === "standard" && q.must) || a.done || (a.note || "").trim(); }); }
  function seg(f) { return '<div class="ck-seg" role="group">' + CHOICES[f].map(function (o) { return '<button type="button" aria-pressed="' + (s.outcome[f] === o[0]) + '" data-pick="' + f + '" data-v="' + esc(o[0]) + '">' + esc(o[1] || o[0]) + '</button>'; }).join("") + '</div>'; }
  function line(label, f, ph) { return '<label class="ck-f"><span>' + label + '</span><input type="text" data-out="' + f + '" value="' + esc(s.outcome[f]) + '" placeholder="' + esc(ph) + '"></label>'; }
  function area(label, f, rows, ph) { return '<label class="ck-f"><span>' + label + '</span><textarea rows="' + rows + '" data-out="' + f + '" placeholder="' + esc(ph || "") + '">' + esc(s.outcome[f]) + '</textarea></label>'; }
  function kind() {
    return '<div class="ck-card ck-kind"><h3>How long have you got?</h3><div class="ck-seg" role="group">' + Object.keys(DEPTH).map(function (k) { return '<button type="button" aria-pressed="' + (depth === k) + '" data-depth="' + k + '"><strong>' + DEPTH[k][0] + '</strong><small>' + DEPTH[k][1] + '</small></button>'; }).join("") + '</div><p class="ck-sub">' + shown().length + ' questions.</p></div>';
  }
  function asks() { return String(s.prepNotes || "").replace(/^\s*ask .{1,40} in particular:?\s*/i, "").trim(); }
  function clientCard(s) {
    var c = s.client || {}, links = (c.site ? '<a href="' + esc(c.site) + '" target="_blank" rel="noopener noreferrer">' + (c.careers ? "Careers page" : "Website") + ' ↗</a>' : "") + (c.linkedin ? '<a href="' + esc(c.linkedin) + '" target="_blank" rel="noopener noreferrer">LinkedIn page ↗</a>' : "");
    return s.company && (c.about || links) ? '<div class="ck-card"><h3>The client: ' + esc(s.company) + '</h3>' + (c.about ? '<p>' + esc(c.about) + '</p>' : "") + (links ? '<p class="ck-links">' + links + '</p>' : "") + '</div>' : "";
  }
  function prep() {
    var b = s.brief, n = asks();
    return kind() + '<div class="ck-card"><h3>The role in 30 seconds</h3>' + rich(b.summary) + (b.check ? '<h4>What they must have</h4>' + rich(b.check) : "") + '<p class="ck-warn">The client is ' + (s.company ? "<strong>" + esc(s.company) + "</strong>, but don\'t" : "confidential: don\'t") + ' name them or quote a rate on the call.</p></div>' + clientCard(s) +
      (n ? '<div class="ck-card"><h3>Worth asking ' + esc(first()) + '</h3>' + rich(n) + '</div>' : "") +
      (b.terms.length ? '<div class="ck-card"><h3>Words explained</h3>' + b.terms.map(function (t) { return '<details><summary>' + esc(t.term) + '</summary><p>' + esc(t.meaning) + '</p></details>'; }).join("") + '</div>' : "") +
      '<div class="ck-card"><h3>The questions</h3><ol class="ck-ol">' + shown().map(function (q) { return '<li>' + esc(q.q) + '</li>'; }).join("") + '</ol></div><button type="button" class="btn btn-primary ck-next" data-tab="call">Start the call</button>';
  }
  function callTab() {
    var n = asks(), last = "", html = "", put = false, about = n ? '<details class="ck-card ck-about"' + (depth === "quick" ? "" : " open") + '><summary>Worth asking ' + esc(first()) + '</summary>' + rich(n) + '</details>' : "";
    shown().forEach(function (q) {
      var a = s.answers[q.id] || {};
      if (q.section !== last) { if (!put && /^(practicalities|close)$/i.test(q.section)) { html += about; put = true; } html += '<h4 class="ck-sec">' + esc(q.section) + '</h4>'; last = q.section; }
      html += '<div class="ck-card scr-q' + (a.done ? " done" : "") + '"><label class="scr-ask"><input type="checkbox" data-done="' + esc(q.id) + '"' + (a.done ? " checked" : "") + '><span>' + esc(q.q) + (q.must && depth !== "quick" ? ' <em class="scr-must">must ask</em>' : "") + '</span></label>' + (q.hint ? '<p class="ck-hint">' + esc(q.hint) + '</p>' : "") +
        '<textarea rows="2" data-note="' + esc(q.id) + '" placeholder="Their answer" aria-label="Answer: ' + esc(q.q) + '">' + esc(a.note) + '</textarea></div>';
    });
    return kind() + html + (put ? "" : about) + '<button type="button" class="btn btn-primary ck-next" data-tab="after">Finish and add your notes</button>';
  }
  function after() {
    return '<div class="ck-card"><div class="ck-two ck-money">' + line("Rate they\'re asking for", "salary", "e.g. $45 an hour") + line("Notice period", "notice", "e.g. 2 weeks") + '</div><h3>How did they come across?</h3>' + seg("presence") + '<h3>Their English</h3>' + seg("english") + '<h3>Put them forward?</h3>' + seg("recommendation") + area("Overall impression", "summary", 4, "A line or two is enough") + '</div>' +
      '<div class="ck-card"><h3>US hours</h3>' + seg("usHours") + area("Gaps", "gaps", 2) + area("Samples asked for", "samples", 2) + area("Next step", "nextStep", 2) + '</div>' +
      (s.finished ? '<div class="ck-done"><span>✓ Sent. You can still change your notes until they\'re signed off.</span></div>' : '<button type="button" class="btn btn-primary ck-next" data-finish>I\'ve finished: send my notes</button>');
  }
  // The documents stay loaded behind the other steps, so going back to one finds the same page of it.
  function docs() {
    if (!paper.innerHTML) paper.innerHTML = s.files.length ? window.RadarDocs.render(s.files.map(function (f) { return { name: f.name, sub: f.kind, url: f.url }; })) + '<p class="ck-sub">Please don\'t pass these on.</p>' : '<div class="ck-card"><p class="ck-sub">No documents from ' + esc(first()) + ' yet.</p></div>';
    return "";
  }
  function when() {
    if (!s.callDate) return "";
    var d = s.callDate.split("-");
    return new Date(+d[0], d[1] - 1, +d[2]).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) + (s.callTime ? ", " + s.callTime + (/[a-z]/i.test(s.callTime) ? "" : " Spain time") : "");
  }
  function draw() {
    paper.hidden = tab !== "docs";
    box.innerHTML = '<header class="ck-head"><div><h2>' + esc(s.name) + '</h2><p>' + esc(s.roleTitle) + (s.company ? " · " + esc(s.company) : "") + (when() ? "<br>" + esc(when()) : "") + (s.headline ? "<br>" + esc(s.headline) + (s.location ? ", " + esc(s.location) : "") : "") + '</p></div><div class="ck-btns">' +
      (s.meetLink ? '<a class="btn btn-primary" href="' + esc(s.meetLink) + '" target="_blank" rel="noopener noreferrer">Join the call</a>' : "") + (s.jd ? '<a class="btn" href="' + esc(s.jd) + '" target="_blank" rel="noopener noreferrer">Job description</a>' : "") + (s.linkedin ? '<a class="btn" href="' + esc(s.linkedin) + '" target="_blank" rel="noopener noreferrer">LinkedIn</a>' : "") + '</div></header>' +
      '<div class="ck-tabs" role="tablist">' + [["prep", "1. Prepare"], ["call", "2. Call"], ["after", "3. Notes"], ["docs", "Documents"]].map(function (x) { return '<button type="button" role="tab" aria-selected="' + (tab === x[0]) + '" data-tab="' + x[0] + '">' + x[1] + '</button>'; }).join("") + '</div>' + (tab === "prep" ? prep() : tab === "call" ? callTab() : tab === "docs" ? docs() : after());
  }

  /* ---- events ---- */
  box.addEventListener("input", function (e) {
    var d = e.target.dataset;
    if (d.note) { s.answers[d.note] = Object.assign({}, s.answers[d.note], { note: e.target.value }); save("answers", d.note, { note: e.target.value }); }
    else if (d.out) { s.outcome[d.out] = e.target.value; save("outcome", d.out, e.target.value); }
  });
  box.addEventListener("change", function (e) {
    var id = e.target.dataset.done; if (!id) return;
    s.answers[id] = Object.assign({}, s.answers[id], { done: e.target.checked }); e.target.closest(".scr-q").classList.toggle("done", e.target.checked); save("answers", id, { done: e.target.checked });
  });
  box.addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    if (b.dataset.tab) { tab = b.dataset.tab; try { window.sessionStorage.setItem("call-tab", tab); } catch (x) { /* fine */ } draw(); window.scrollTo(0, 0); }
    else if (b.dataset.depth) { depth = b.dataset.depth; draw(); }
    else if (b.dataset.pick) { var f = b.dataset.pick, v = s.outcome[f] === b.dataset.v ? "" : b.dataset.v; s.outcome[f] = v; save("outcome", f, v); b.parentNode.querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", String(x.dataset.v === v)); }); }
    else if ("finish" in b.dataset) {
      b.disabled = true;
      flush().then(function () { if (dirty() || busy) throw new Error("Your last note hasn't saved yet. Check your connection and try again."); return call("PUT", { finished: true }); })
        .then(function () { s.finished = true; mark("Saved"); draw(); }).catch(function (x) { b.disabled = false; mark(x.message, true); });
    }
  });
  window.addEventListener("pagehide", function () { if (dirty() && !closed) { call("PUT", pending, true).catch(function () {}); } });
  window.addEventListener("beforeunload", function (e) { if (dirty() && !closed) e.preventDefault(); });
  window.addEventListener("hashchange", function () { window.location.reload(); });

  key = key.trim();
  if (!key) return end("This link isn't complete", "Copy the whole link from the message and open it again.");
  call("GET").then(function (r) {
    s = r; depth = r.depth; document.title = "Call sheet: " + r.name;
    try { tab = /^(prep|call|after|docs)$/.test(window.sessionStorage.getItem("call-tab") || "") ? window.sessionStorage.getItem("call-tab") : r.finished ? "after" : "prep"; } catch (x) { /* fine */ }
    draw();
  }).catch(function (e) { end(e.status === 410 ? "This call is signed off" : e.status ? "This link isn't working" : "Can't reach Radar", e.status ? e.message : "Check your connection, then refresh the page."); });
})();
