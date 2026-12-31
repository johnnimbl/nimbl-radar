// Nimbl Radar extension: a candidate on LinkedIn. Where they are in the process, what has been said,
// and the open jobs in Radar that could suit them. Pure rendering; content.js does the work.
(() => {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const day = (d) => window.RadarHome.fmtDay(d);
  const nice = (e) => { e = String(e || ""); return e.includes("@") ? e.split("@")[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") : e; };
  const first = (n) => String(n || "").trim().split(/\s+/)[0] || "them";
  const box = (title, right, body) => '<section class="box"><div class="box-h"><h2>' + title + "</h2>" + (right || "") + "</div>" + body + "</section>";

  // The jobs they're on. Moving them here moves them in Radar too; the last two need a date or a reason, so those open Radar.
  function jobs(t, ctx) {
    if (!t.jobStages) return t.applications.length ? '<ul class="plain-list">' + t.applications.map((a) => '<li><span class="lead"><strong>' + esc(a.company) + "</strong>" + (a.role ? ", " + esc(a.role) : "") + "</span><span>" + esc(a.stage) + "</span></li>").join("") + "</ul>" : "";
    if (!t.applications.length) return '<p class="note">Not on any job yet.</p>';
    return '<ul class="on-jobs">' + t.applications.map((a) => {
      const end = a.stage === "Placed" || !t.jobStages.includes(a.stage);
      return '<li><div><strong>' + esc(a.role || "Job") + '</strong><span><a class="quiet" href="' + esc(ctx.radarUrl + "/#crm/" + encodeURIComponent(a.leadId)) + '" target="_blank" rel="noopener">' + esc(a.company) + "</a>" + (a.since ? " · since " + esc(day(a.since)) : "") + "</span></div>" +
        (end ? '<span class="chip' + (a.stage === "Placed" ? " good" : "") + '">' + esc(a.stage) + "</span>" : '<select id="rp-j-' + esc(a.id) + '" data-jobstage="' + esc(a.id) + '" aria-label="Where they are with ' + esc(a.company) + '">' + t.jobStages.filter((s) => s !== "Placed").map((s) => "<option" + (s === a.stage ? " selected" : "") + ">" + esc(s) + "</option>").join("") + '<option value="end">Placed or not going ahead…</option></select>') + "</li>";
    }).join("") + "</ul>";
  }

  function journey(t, ctx) {
    const at = t.stages.indexOf(t.stage), parked = at === -1;
    const bar = '<div class="steps" role="img" aria-label="' + esc(parked ? t.stage : "Step " + (at + 1) + " of " + t.stages.length + ": " + t.stage) + '">' +
      t.stages.map((s, i) => "<i" + (i <= at ? ' class="on"' : "") + "></i>").join("") + "</div>";
    const items = [];
    t.calls.forEach((c) => {
      const what = { prep: "Call being prepared", booked: "Call booked" + (c.date ? " for " + day(c.date) + (c.time ? ", " + esc(c.time) : "") : ""), done: "Call done, waiting for review", reviewed: "Call reviewed" + (c.recommendation ? ": " + esc(c.recommendation) : "") }[c.status] || "Call";
      items.push(['<a href="' + esc(ctx.radarUrl + "/#talent/screen/" + encodeURIComponent(c.id)) + '" target="_blank" rel="noopener">' + what + "</a>", [c.role, c.interviewer].filter(Boolean).join(" · ")]);
    });
    if (t.nextCheckIn) items.push(["Next check-in", day(t.nextCheckIn)]);
    items.push(["Last contact", t.lastContacted ? day(t.lastContacted) : "None logged"]);
    items.push(["Added to Talent", day(t.addedOn) + (t.addedBy ? " by " + nice(t.addedBy) : "")]);
    return box("Journey", "",
      '<div class="step-t"><strong>' + esc(t.stage) + "</strong><span>" + (parked ? "Not being put forward" : at + 1 < t.stages.length ? "Next: " + esc(t.stages[at + 1]) : "") + "</span></div>" + bar + jobs(t, ctx) +
      '<ul class="plain-list">' + items.map((x) => "<li><span class=\"lead\">" + x[0] + "</span><span>" + (x[1] ? esc(x[1]) : "") + "</span></li>").join("") + "</ul>" +
      '<div class="row"><a class="btn" href="' + esc(ctx.radarUrl + "/#talent/calendar/" + encodeURIComponent(t.id)) + '" target="_blank" rel="noopener">Book a call</a></div>');
  }

  // English and price on one line in the summary. A guess or a figure from a message says so; hover for their words.
  const PRICE = /(?:(?:us|r|mx)?[$€£]|\b(?:usd|eur|gbp)\b)?\s?\d[\d.,]*(?:\s?[-/]\s?\d[\d.,]*)?\s?k?\s?(?:[$€£]|usd\b|eur\b|euros?\b|dollars?\b|gbp\b)?(?:\s?(?:net|gross))?(?:\s?(?:\/|per|an)\s?(?:h\b|hr\b|hour|month|year|hora|mes))?/gi;
  function keyLine(g) {
    const get = (label) => g.facts.find((f) => f.label === label), e = get("English"), r = get("Rate"), ge = (g.guesses || {}).English, m = g.rateHint;
    const item = (label, value, note, tip) => "<span" + (tip ? ' title="' + esc(tip) + '"' : "") + "><b>" + label + ":</b> " + (value ? esc(value) : '<span class="muted">not known</span>') + (note ? ' <span class="muted">(' + esc(note) + ")</span>" : "") + "</span>";
    const short = (v) => { const x = /^([^;.(]{2,40}?)\s*[;.(]/.exec(v); return x ? x[1] : v; };
    const price = m ? (m.text.match(PRICE) || []).map((x) => x.trim()).filter((x) => /[$€£]|usd|eur|gbp|dollar|hour|\bh\b|hr/i.test(x)).sort((a, b) => b.length - a.length)[0] || "" : "";
    return '<p class="key-line">' + (e ? item("English", short(e.value), e.profile ? "on LinkedIn" : "", e.value) : ge ? item("English", ge.value.toLowerCase().replace(/english/, "English").replace(/^([abc]\d)$/, (x) => x.toUpperCase()), "guess", ge.quote || ge.why) : item("English", "")) +
      (r ? item("Price", r.value, r.call ? "from the call" : "") : price ? item("Price", price, "said " + day(m.date), m.text) : item("Price", "")) + "</p>";
  }

  // What to know at a glance, and the tags to search by later.
  function summary(t, ctx) {
    const g = t.glance; if (!g) return "";
    const c = g.call, facts = g.facts.filter((f) => f.label === "Available").map((f) => "<li><span class=\"lead\">" + esc(f.label) + (f.call ? " (from the call)" : "") + "</span><span>" + esc(f.value) + "</span></li>").join("");
    const p = g.parts || { lead: g.text, about: "", good: [], check: [] }, max = ctx.sumAll ? 99 : 3;
    const list = (title, cls, a) => (a.length ? '<div class="sum-' + cls + '"><b>' + title + "</b><ul>" + a.slice(0, max).map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul></div>" : "");
    return box("Summary", "", (p.lead ? '<p class="sum-t">' + esc(p.lead) + "</p>" : p.about || p.good.length || p.check.length ? "" : '<p class="note">Nothing to go on yet. Add their CV or LinkedIn PDF.</p>') + (p.about ? '<p class="note">' + esc(p.about) + "</p>" : "") + keyLine(g) +
      list("Strengths", "good", p.good) + list("To check", "check", p.check) + (p.good.length > max || p.check.length > max ? '<button type="button" class="link" data-act="sum-all">Show all</button>' : "") +
      (c ? '<div class="sum-c"><b>From the call</b> <span class="note">' + esc([c.who, day(c.date), c.checked ? "" : "not reviewed yet"].filter(Boolean).join(" · ")) + "</span>" + (c.recommendation ? "<p><b>" + esc(c.recommendation) + "</b></p>" : "") + (c.text ? "<p>" + esc(c.text) + "</p>" : "") + "</div>" : "") +
      (facts ? '<ul class="plain-list">' + facts + "</ul>" : "") +
      '<div class="tags">' + t.tags.map((x) => '<span class="tag">' + esc(x) + '<button type="button" data-act="untag" data-tag="' + esc(x) + '" aria-label="Take off ' + esc(x) + '">×</button></span>').join("") +
      '<select class="tag-new" id="rp-tag" data-tagadd aria-label="Add a tag"><option value="">+ Tag</option>' + t.allTags.filter((x) => !t.tags.includes(x)).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).map((x) => "<option>" + esc(x) + "</option>").join("") + "</select></div>");
  }

  // ctx.unsaved: messages in the open LinkedIn chat that Radar doesn't have yet (null = no chat open)
  function messages(t, ctx) {
    const them = first(t.name), all = t.messages, shown = ctx.allMessages ? all : all.slice(0, 3);
    let h = "";
    const save = !(ctx.unsaved && ctx.unsaved.length) ? "" : '<button type="button" class="btn btn-primary btn-full" data-act="chat-save"' + (ctx.busy ? " disabled" : "") + ">" + (ctx.busy ? "Saving…" : "Save " + ctx.unsaved.length + (all.length ? " new" : "") + (ctx.unsaved.length === 1 ? " message" : " messages") + " from this chat") + "</button>";
    if (shown.length) {
      if (!ctx.allMessages && (all.length > 3 || shown.some((m) => m.text.length > 260))) h += '<button type="button" class="link" data-act="msgs-all">Show ' + (all.length > 3 ? (t.messageCount > all.length ? "the last " : "all ") + all.length : "in full") + "</button>";
      h += '<ul class="msgs">' + shown.slice().reverse().map((m) => {
        const inbound = m.direction === "Inbound", note = m.type === "Note" || m.type === "Client feedback";
        const who = note ? m.type : inbound ? them : m.author && ctx.me && m.author.toLowerCase() === String(ctx.me.email).toLowerCase() ? "You" : String(m.author).includes("@") ? nice(m.author) : "Nimbl";
        const long = m.text.length > 260 && !ctx.allMessages;
        return '<li class="' + (note ? "m-note" : inbound ? "m-in" : who === "You" || who === "Nimbl" ? "m-out" : "m-out m-team") + '"><div class="m-meta"><strong>' + esc(who) + "</strong> " + esc(day(m.date)) + (m.type !== "LinkedIn message" && !note ? " · " + esc(m.type) : "") + '</div><div class="m-text">' + esc(long ? m.text.slice(0, 250).trim() + "…" : m.text) + "</div></li>";
      }).join("") + "</ul>";
    } else if (!(ctx.unsaved && ctx.unsaved.length)) {
      h += '<p class="note">Nothing saved yet. ' + (ctx.onProfile ? "Click Message on their profile to open your chat" : "Open your chat with " + esc(them)) + ", then save it here in one click.</p>";
    }
    h += save;
    if (ctx.unsaved && !ctx.unsaved.length) h += '<p class="note">This chat is up to date in Radar.</p>';
    if (ctx.logOpen) {
      h += '<div class="stack"><div class="mode mode-sm" role="group" aria-label="Who wrote it?"><button type="button" data-act="log-dir" data-dir="Outbound" aria-pressed="' + (ctx.logDir !== "Inbound") + '">I wrote</button><button type="button" data-act="log-dir" data-dir="Inbound" aria-pressed="' + (ctx.logDir === "Inbound") + '">' + esc(them) + " wrote</button></div>" +
        '<textarea id="rp-log" data-log rows="4" aria-label="Message">' + esc(ctx.logText) + '</textarea><div class="row"><button type="button" class="btn btn-primary" data-act="log-save">Save</button><button type="button" class="btn" data-act="log-cancel">Cancel</button></div></div>';
    }
    return box("Messages", ctx.logOpen ? "" : '<button type="button" class="link" data-act="log-open">Add by hand</button>', h);
  }

  // The quick Nimbl PDF, at the top of the profile.
  function pdfButtons(t, ctx) {
    if (t.pdfReady === undefined) return "";
    const opt = (named, title, sub) => '<button type="button" role="menuitem" id="rp-m' + (named ? 1 : 0) + '" data-act="pdf"' + (named ? ' data-named="1"' : "") + "><strong>" + title + "</strong><span>" + sub + "</span></button>";
    return '<div class="pdf-row"><button type="button" class="btn btn-primary" id="rp-pdfbtn" data-act="pdf-menu" aria-haspopup="menu" aria-expanded="' + !!ctx.pdfMenu + '"' + (ctx.pdfBusy ? " disabled" : "") + ">" + (ctx.pdfBusy ? "Making the PDF…" : 'Nimbl PDF <span aria-hidden="true">▾</span>') + "</button>" +
      (ctx.pdfMenu ? '<div class="pdf-menu" role="menu">' + opt(false, "Without their name", "Leaves out their name, employers and university") + opt(true, "With their name", "Shows their name, employers and university") + "<p>Neither shows their email or phone.</p></div>" : "") + "</div>";
  }
  function pdfBox(t, ctx) {
    // Nothing to go on yet: suggest it, without getting in the way.
    if (!ctx.pdfOpen) return !t.needsCv || ctx.askHidden ? "" : '<section class="box ask" data-drop="ask"><div class="box-h"><h2>Add ' + esc(first(t.name)) + '\'s CV or LinkedIn PDF</h2><button type="button" class="link" data-act="ask-hide">Not now</button></div>' +
      '<p class="note">Radar only has their LinkedIn page. With one of these it can match them to jobs properly. A LinkedIn PDF also gives you the Nimbl PDF: on their profile press <b>More</b>, then <b>Save to PDF</b>.</p>' +
      '<div class="row"><button type="button" class="btn btn-primary" data-act="ask-pick"' + (ctx.uploading ? " disabled" : "") + ">" + (ctx.uploading ? "Uploading…" : "Choose a file") + '</button><span class="note">or drop it here</span></div></section>';
    return '<section class="box" data-drop="pdf"><div class="box-h"><h2>Add their LinkedIn PDF</h2><button type="button" class="link" data-act="pdf-cancel">Cancel</button></div>' +
      (ctx.pdfNote ? '<p class="note">' + esc(ctx.pdfNote) + "</p>" : "") +
      '<p class="note">On their LinkedIn profile press <b>More</b>, then <b>Save to PDF</b>. Then drop the file here and Radar turns it into the Nimbl PDF.</p>' +
      '<div class="row"><button type="button" class="btn btn-primary" data-act="pdf-pick"' + (ctx.uploading || ctx.pdfBusy ? " disabled" : "") + ">" + (ctx.uploading ? "Uploading…" : "Choose the file") + '</button><span class="note">or drop it here</span></div></section>';
  }

  // The general note kept on their profile, then dated notes from the timeline.
  function notes(t, ctx) {
    if (!t.notes) return "";
    let h = "";
    if (ctx.noteOpen) h += '<div class="stack"><textarea id="rp-note" data-note rows="3" aria-label="New note" placeholder="Write a note…">' + esc(ctx.noteText) + '</textarea><div class="row"><button type="button" class="btn btn-primary" data-act="note-save"' + (ctx.busy ? " disabled" : "") + '>Save note</button><button type="button" class="btn" data-act="note-cancel">Cancel</button></div></div>';
    if (ctx.aboutOpen) h += '<div class="stack"><textarea id="rp-about" data-about rows="5" aria-label="General note">' + esc(ctx.aboutText) + '</textarea><div class="row"><button type="button" class="btn btn-primary" data-act="about-save"' + (ctx.busy ? " disabled" : "") + '>Save</button><button type="button" class="btn" data-act="about-cancel">Cancel</button></div></div>';
    const shown = ctx.allNotes ? t.notes : t.notes.slice(0, 3), items = [];
    if (t.about && !ctx.aboutOpen) items.push('<li class="m-note"><div class="m-meta"><strong>General note</strong> <button type="button" class="link" data-act="about-open">Edit</button></div><div class="m-text">' + esc(t.about) + "</div></li>");
    shown.forEach((n) => items.push('<li class="m-note"><div class="m-meta"><strong>' + esc(nice(n.author) || "Nimbl") + "</strong> " + esc(day(n.date)) + (n.type === "Note" ? "" : " · " + esc(n.type)) + (n.pinned ? " · Urgent" : "") + (ctx.noteAsk === n.id ? "" : ' <button type="button" class="link" data-act="note-ask" data-nid="' + esc(n.id) + '" aria-label="Delete this note: ' + esc(n.text.slice(0, 60)) + '">Delete</button>') + '</div><div class="m-text">' + esc(n.text) + "</div>" +
      (ctx.noteAsk === n.id ? '<div class="note-ask">Delete this for good? <button type="button" class="link doc-yes" id="rp-note-yes" data-act="note-del" data-nid="' + esc(n.id) + '">Delete</button> <button type="button" class="link" data-act="note-keep">Keep</button></div>' : "") + "</li>"));
    if (items.length) h += '<ul class="msgs notes">' + items.join("") + "</ul>";
    else if (!ctx.noteOpen && !ctx.aboutOpen) h += '<p class="note">No notes yet.</p>';
    if (t.notes.length > shown.length) h += '<button type="button" class="link" data-act="notes-all">Show ' + (t.notes.length - shown.length) + " more</button>";
    return box("Notes", ctx.noteOpen ? "" : '<button type="button" class="link" data-act="note-open">Add a note</button>', h);
  }

  // What Radar took the file for, changeable in case it guessed wrong.
  const kindPicker = (t, f) => '<select class="kind-pick" data-fid="' + esc(f.id) + '" id="rp-k-' + esc(f.id) + '" aria-label="Type of ' + esc(f.name) + '">' + t.fileKinds.map((k) => "<option" + (k === f.kind ? " selected" : "") + ">" + esc(k) + "</option>").join("") + "</select>";
  function documents(t, ctx) {
    if (!t.files) return "";
    const open = (path) => esc(ctx.radarUrl + path);
    const line = (f, name, sub) => '<li><span class="doc-ext">' + esc(f.ext || "file") + '</span><span class="doc-n">' + name + "<span>" + sub + "</span>" +
      (ctx.fileAsk === f.id ? '<span class="doc-ask">Delete this file for good? <button type="button" class="link doc-yes" id="rp-del-yes" data-act="file-del" data-fid="' + esc(f.id) + '">Delete</button> <button type="button" class="link" data-act="file-keep">Keep</button></span>' : "") + "</span>" +
      (ctx.fileAsk === f.id ? "" : '<button type="button" class="doc-x" data-act="file-ask" data-fid="' + esc(f.id) + '" aria-label="Delete ' + esc(f.name) + '" title="Delete">✕</button>') + "</li>";
    const rows = t.files.map((f) => line(f, '<a href="' + open("/api/talent-files/" + encodeURIComponent(f.id)) + '" target="_blank" rel="noopener">' + esc(f.name) + "</a>", kindPicker(t, f) + esc([day(f.date), nice(f.author)].filter(Boolean).map((x) => " · " + x).join(""))));
    return '<section class="box" data-drop><div class="box-h"><h2>Documents</h2></div>' + (rows.length ? '<ul class="docs">' + rows.join("") + "</ul>" : '<p class="note">No documents yet.</p>') +
      '<div class="row"><button type="button" class="btn" data-act="file-pick"' + (ctx.uploading ? " disabled" : "") + ">" + (ctx.uploading ? "Uploading…" : "+ Upload") + '</button><span class="note">or drop a file here. Radar works out what it is.</span></div></section>';
  }

  const fit = (n) => (n >= 75 ? ["Strong", "fit-3"] : n >= 62 ? ["Good", "fit-2"] : ["Maybe", "fit-1"]);
  // ctx.roles: { loading, error, items, known, checked }
  function roles(ctx) {
    const r = ctx.roles;
    if (!r) return "";
    let h = "";
    if (r.loading) h = '<p class="note">Looking through the open jobs in Radar…</p>';
    else if (r.error) h = '<p class="note">' + esc(r.error) + '</p><div class="row"><button type="button" class="btn" data-act="roles-retry">Try again</button></div>';
    else if (r.placed) return "";
    else if (!r.items.length) h = '<p class="note">' + (r.known ? "None of the " + r.checked + " open jobs in Radar looks like a fit right now." : "There isn't enough on this profile to compare with your open jobs.") + "</p>";
    else {
      const shown = ctx.allRoles ? r.items : r.items.slice(0, 3);
      h = '<ul class="jobs">' + shown.map((x, i) => {
        const f = fit(x.score), check = x.gap || x.check.slice(0, 2).join(". ");
        return '<li><div class="job-h"><span class="kind ' + f[1] + '">' + f[0] + '</span><div class="job-t">' + (x.url ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + "</a>" : "<strong>" + esc(x.title) + "</strong>") +
          '<span><a class="quiet" href="' + esc(ctx.radarUrl + "/#lead/" + encodeURIComponent(x.leadId)) + '" target="_blank" rel="noopener">' + esc(x.company) + "</a>" + (x.posted ? " · posted " + esc(day(x.posted)) : "") + "</span></div></div>" +
          (x.why || x.good.length ? '<p class="job-n"><b>Fits:</b> ' + esc(x.why || x.good.join(", ")) + "</p>" : "") + (check ? '<p class="job-n"><b>Check:</b> ' + esc(check) + "</p>" : "") +
          (ctx.canMark ? '<div class="row">' + '<button type="button" class="btn" data-act="role-assign" data-i="' + i + '">Assign to this job</button>' + (x.saved ? '<span class="note">✓ Saved for later</span>' : '<button type="button" class="link" data-act="role-keep" data-i="' + i + '">Save for later</button>') + '<button type="button" class="link" data-act="role-drop" data-i="' + i + '">Not a match</button></div>' : "") + "</li>";
      }).join("") + "</ul>";
      if (r.items.length > shown.length) h += '<button type="button" class="link" data-act="roles-all">Show ' + (r.items.length - shown.length) + " more</button>";
    }
    return box("Jobs that could suit " + esc(first(ctx.name)), "", h);
  }

  window.RadarTalent = { summary, journey, messages, notes, documents, pdfButtons, pdfBox, roles, first };
})();
