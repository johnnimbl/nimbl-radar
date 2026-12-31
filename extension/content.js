// Nimbl Radar panel on LinkedIn.
// Reads only the page that is open (a profile or a conversation), shows that person's Radar record,
// fills drafts into LinkedIn's own message boxes and logs touches. It never clicks Send, Connect or
// anything else on LinkedIn, and never visits pages by itself.
(() => {
  if (window.__nimblRadar) return;
  window.__nimblRadar = true;

  const CONN_LIMIT = 300; // LinkedIn Premium connection notes
  const TOUCH_LABEL = { 1: "Connection note", 2: "First message", 3: "Follow-up", 4: "Value add", 5: "Last note" };

  // ---------- shadow-root panel ----------
  const host = document.createElement("div");
  host.id = "nimbl-radar-host";
  const root = host.attachShadow({ mode: "open" });
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = chrome.runtime.getURL("panel.css");
  const css2 = document.createElement("link");
  css2.rel = "stylesheet";
  css2.href = chrome.runtime.getURL("home.css");
  const wrap = document.createElement("div");
  wrap.className = "rp";
  // One file picker, kept outside the part that is redrawn: a redraw while someone is choosing a file
  // would otherwise lose it.
  const picker = document.createElement("input");
  picker.type = "file"; picker.id = "rp-picker"; picker.hidden = true;
  let pickFor = { how: "", id: "" };
  root.append(css, css2, wrap, picker);
  (document.body || document.documentElement).appendChild(host);

  const S = {
    open: true, page: null, key: "", loading: false, error: "", needsKey: false, radarUrl: "",
    person: null,          // what we read from the page: {slug, linkedin, name, title, location, company}
    contact: null,         // Radar contact (with lead, drafts, activities)
    companies: [],         // Radar companies matching the page's company
    chosenLead: null, search: "", searchResults: null,
    talent: null,          // their record in Radar's Talent tab, if they are a candidate
    edits: {},             // draft id -> edited text
    lastInserted: null,    // {contactId, text, touch}
    replyOpen: false, replyText: "", answers: [], flash: null, busy: false, savingTalent: false,
    view: "person",        // "person" (the profile or conversation) or "home" (the dashboard)
    otherOpen: false,      // panel open on other LinkedIn pages (feed, search…): closed until you open it
    home: null, homeLoading: false, homeError: "", homeAt: 0,
    scope: "team",         // Home numbers: "team" or "me"
    me: null,              // who the extension is signed in as {email, name, photo, isOwner}
    prof: null, profLoading: false, profError: "",
    mode: "clients",       // which job you're doing: "clients" or "talent" (the switch at the top)
    lastMode: "clients",   // your last choice; someone known only on one side opens on that side
    roles: null, allRoles: false, allMessages: false, // candidate: jobs that could suit them, and their messages
    thread: null,          // messages in the open LinkedIn chat with this person, or null
    logOpen: false, logDir: "Outbound", logText: "",
    query: "",             // Home search
    noteOpen: false, noteText: "", aboutOpen: false, aboutText: "", allNotes: false, uploading: false,
    pdfOpen: false, pdfNamed: false, pdfBusy: false, pdfNote: "", pdfMenu: false, askHidden: {},
  };

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // "kai@nimbl.ai" -> " · by Kai" (who logged it in Radar; older entries have no author)
  // One entry as a message bubble: theirs on the left, ours on the right, notes full width (as on the Talent side).
  const bubble = (cls, who, date, extra, text) => '<li class="' + cls + '"><div class="m-meta">' + (who ? "<strong>" + esc(who) + "</strong> " : "") + esc(window.RadarHome.fmtDay(date)) + (extra ? " · " + esc(extra) : "") + '</div><div class="m-text">' + esc(text) + "</div></li>";
  const nice = (e) => { e = String(e || ""); return e.includes("@") ? e.split("@")[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") : e; };
  const whoWrote = (e) => S.me && e && String(e).toLowerCase() === String(S.me.email).toLowerCase() ? "You" : nice(e) || "Nimbl";
  // Reloading or updating the extension cuts off the copy already running in open tabs: Chrome then
  // refuses every call it makes. Stop quietly and ask for a page refresh instead of throwing errors.
  let timer = null;
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  function cutOff() {
    if (alive()) return false;
    clearInterval(timer);
    if (!wrap.querySelector('[data-act="reload-page"]')) wrap.innerHTML = '<button type="button" class="tab" data-act="reload-page" title="Radar was updated. Click to refresh this page.">Refresh for Radar</button>';
    return true;
  }
  const api = async (method, path, body) => {
    if (cutOff()) return { ok: false, error: "Radar was updated. Refresh this page." };
    try { return await chrome.runtime.sendMessage({ type: "api", method, path, body }); }
    catch (e) { cutOff(); return { ok: false, error: "Couldn't reach Radar. Refresh this page and try again." }; }
  };
  const text = (el) => (el ? (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim() : "");
  const visible = (el) => !!(el && el.isConnected && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  const slugOf = (href) => { const m = /\/in\/([^/?#]+)/.exec(href || ""); return m ? decodeURIComponent(m[1]).toLowerCase() : ""; };

  // ---------- reading LinkedIn ----------
  function pageType() {
    const p = location.pathname;
    if (/^\/in\/[^/]+/.test(p)) return { type: "profile", slug: slugOf(p) };
    if (/^\/messaging\/thread\//.test(p)) return { type: "messaging", key: p };
    return { type: "other", key: "other" };
  }

  // LinkedIn's profile markup changes often (2026: obfuscated class names, the name in an <h2>), so
  // this leans on things that rarely change: the page title, the heading text, the order of the
  // lines under the name, "View company:" / "Current company:" labels and the "Contact info" link.
  function readProfile(slug) {
    const main = document.querySelector("main") || document.body;
    let name = (document.title || "").replace(/^\(\d+\)\s*/, "").split(" | ")[0].trim();
    if (/^linkedin$/i.test(name)) name = "";
    const heads = [...main.querySelectorAll("h1, h2")];
    // The heading can differ from the page title: "Jenny (Solomon) Chiczewski", "Ana Souza, PMP", emoji.
    const words = (s) => s.replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{M}\s'-]/gu, " ").toLowerCase().split(/\s+/).filter(Boolean);
    const nameWords = words(name);
    let head = heads.find((h) => name && text(h) === name) ||
      heads.find((h) => { const hw = words(text(h)); return nameWords.length > 0 && hw.length <= nameWords.length + 4 && nameWords.every((w) => hw.includes(w)); }) ||
      main.querySelector("h1");
    if (!name && head) name = text(head);
    if (!name || !head) return null;
    // the top card: the nearest ancestor that also holds the "Contact info" link (or a few lines of text)
    let card = head;
    for (let i = 0; i < 10 && card.parentElement; i++) {
      card = card.parentElement;
      if (card.querySelector('a[href*="contact-info"]') || card.querySelectorAll("p, .text-body-medium").length >= 4) break;
    }
    const lines = [...card.querySelectorAll("p, div.text-body-medium, span.text-body-small")]
      .filter((e) => !e.querySelector("p"))
      .map((e) => text(e))
      .filter((t, i, a) => t && a.indexOf(t) === i)
      .filter((t) => t !== name && t !== text(head) && !/^·?\s*(1st|2nd|3rd\+?|3rd)$/i.test(t) && t !== "·" && !/^contact info$/i.test(t) &&
        !/connections?$/i.test(t) && !/mutual connection/i.test(t) && !/^\(?(he|she|they|ze|xe)\/\w+\)?$/i.test(t));
    const title = lines[0] || "";
    const location = lines.slice(1).find((t) => /,/.test(t) && t.length < 80) || "";
    // Under the headline LinkedIn shows "Current company · School"; otherwise use the labels.
    let company = "";
    const second = lines[1] || "";
    if (second && second !== location && !/,/.test(second)) company = second.split(" · ")[0].trim();
    if (!company) {
      const coEl = card.querySelector('[aria-label^="Current company"], a[aria-label^="View company:"]');
      if (coEl) company = (coEl.getAttribute("aria-label") || "").replace(/^(Current company|View company):?\s*/i, "").replace(/\.\s*Click.*$/i, "").trim();
    }
    if (!company) { const m = /(?:\bat\b|@)\s+([^|,·•]+)/i.exec(title); if (m) company = m[1].trim(); }
    // The current company's LinkedIn page (Radar saves it on the company when it has none).
    const coLink = card.querySelector('a[aria-label^="Current company"][href*="/company/"], a[aria-label^="View company:"][href*="/company/"]') ||
      (card.querySelector('[aria-label^="Current company"], [aria-label^="View company:"]') || { closest: () => null }).closest('a[href*="/company/"]');
    const companyUrl = coLink ? coLink.href.split("?")[0] : "";
    return { slug, linkedin: "https://www.linkedin.com/in/" + slug + "/", name, title, location, company, companyUrl };
  }

  // The profile as it reads on screen, kept with the candidate so Claude can match them to roles.
  function profileText() {
    const main = document.querySelector("main");
    const t = main ? String(main.innerText || main.textContent || "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim() : "";
    // Below the profile LinkedIn lists other people. They aren't this candidate, so leave them out.
    const others = /^(more profiles for you|explore premium profiles|people (you may know|also viewed)|you might like|m[aá]s perfiles para ti)$/im.exec(t);
    return (others ? t.slice(0, others.index).trim() : t).slice(0, 60000);
  }

  // LinkedIn draws its message windows inside a shadow root (2026), so look there as well.
  function roots() {
    const out = [document];
    document.querySelectorAll("body > *, body > * > *").forEach((e) => { if (e !== host && e.shadowRoot) out.push(e.shadowRoot); });
    return out;
  }
  const deepAll = (sel) => roots().flatMap((r) => [...r.querySelectorAll(sel)]);
  const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[łŁ]/g, "l").replace(/[^\p{L}\s'-]/gu, " ").toLowerCase().split(/\s+/).filter(Boolean);
  const sameName = (a, b) => { a = fold(a); b = fold(b); const [x, y] = a.length < b.length ? [a, b] : [b, a]; return x.length > 1 || a.length === b.length ? x.length > 0 && x.every((w) => y.includes(w)) : false; };

  // "Today", "Monday", "Dec 5", "Dec 5, 2025" -> 2026-12-05 ("" when it can't be read)
  function headingDate(t) {
    t = String(t || "").trim();
    const d = new Date(); d.setHours(12, 0, 0, 0);
    const iso = (x) => x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
    if (/^today$/i.test(t)) return iso(d);
    if (/^yesterday$/i.test(t)) { d.setDate(d.getDate() - 1); return iso(d); }
    const wd = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(t.toLowerCase());
    if (wd !== -1) { d.setDate(d.getDate() - ((d.getDay() - wd + 7) % 7 || 7)); return iso(d); }
    if (!/[a-z]{3}/i.test(t) || !/\d/.test(t)) return "";
    const hasYear = /\b(19|20)\d\d\b/.test(t), x = new Date(hasYear ? t : t + " " + d.getFullYear());
    if (isNaN(x)) return "";
    x.setHours(12);
    if (!hasYear && x > d) x.setFullYear(x.getFullYear() - 1);
    return iso(x);
  }

  // The messages on screen in one chat window, oldest first.
  function readMessages(win) {
    const out = [];
    let sender = "", date = "";
    win.querySelectorAll(".msg-s-message-list__event").forEach((li) => {
      const h = li.querySelector(".msg-s-message-list__time-heading");
      if (h) date = headingDate(h.textContent) || date;
      const n = li.querySelector(".msg-s-message-group__name");
      if (n) sender = text(n);
      li.querySelectorAll(".msg-s-event-listitem__body").forEach((b) => {
        const t = (b.innerText || b.textContent || "").trim();
        if (t) out.push({ sender, text: t, date, direction: b.closest(".msg-s-event-listitem--other") ? "Inbound" : "Outbound" });
      });
    });
    return out;
  }

  // The open chat with this person. Never a group chat, and never a chat with somebody else.
  function chatWith(name) {
    if (!name) return null;
    return deepAll(".msg-overlay-conversation-bubble, .msg-thread").find((w) => {
      if (/is-minimized/.test(w.className) || !visible(w)) return false;
      const others = [...new Set(readMessages(w).filter((m) => m.direction === "Inbound").map((m) => m.sender))];
      if (others.length > 1) return false;
      const title = w.querySelector('.msg-overlay-bubble-header__title, header a[href*="/in/"], .msg-entity-lockup__entity-title, .msg-overlay-bubble-header a[href*="/in/"]') || w.querySelector('a[href*="/in/"]:not(.msg-s-event-listitem__link)');
      return others.length ? sameName(others[0], name) : sameName(text(title), name);
    }) || null;
  }
  const personName = () => (S.talent && S.mode === "talent" && S.talent.name) || (S.person && S.person.name) || (S.contact && S.contact.name) || "";
  function openThread() { const w = chatWith((S.person && S.person.name) || personName()); return w ? readMessages(w) : null; }
  // What's in the open chat that Radar doesn't have yet.
  function unsaved() {
    if (!S.thread || !S.talent) return null;
    const key = (d, t) => d + "|" + String(t).replace(/\s+/g, " ").trim().toLowerCase(), have = {};
    S.talent.messages.filter((m) => m.type === "LinkedIn message").forEach((m) => { const k = key(m.direction, m.text); have[k] = (have[k] || 0) + 1; });
    // Radar may only have sent its latest messages. Then anything in the chat before the first one we
    // recognise is older than those, and most likely saved already: don't offer it as new.
    const cut = S.talent.messageCount > S.talent.messages.length ? S.thread.findIndex((m) => have[key(m.direction, m.text)]) : 0;
    return S.thread.slice(Math.max(0, cut)).filter((m) => { const k = key(m.direction, m.text); if (have[k]) { have[k]--; return false; } return true; });
  }

  function ownSlug() {
    const me = document.querySelector('.global-nav__me a[href*="/in/"], a.global-nav__me-link[href*="/in/"], .feed-identity-module a[href*="/in/"]');
    return me ? slugOf(me.getAttribute("href")) : "";
  }

  function readConversation() {
    const scope = deepAll(".msg-thread, .msg-convo-wrapper:not(.msg-overlay-conversation-bubble)")[0] || document.querySelector("main") || document;
    const mine = ownSlug();
    const counts = {};
    // Inside messages LinkedIn links to internal ids (ACoAA…), which aren't profile addresses.
    const real = (href) => { const x = slugOf(href); return x && x !== mine && !/^acoaa/.test(x) ? x : ""; };
    scope.querySelectorAll('a[href*="/in/"]').forEach((a) => {
      const x = real(a.getAttribute("href"));
      if (x) counts[x] = (counts[x] || 0) + (a.closest(".msg-entity-lockup, .msg-thread__link-to-profile, header") ? 5 : 1);
    });
    const headerLink = scope.querySelector('.msg-thread__link-to-profile[href*="/in/"], .msg-entity-lockup a[href*="/in/"]');
    const slug = (headerLink && real(headerLink.getAttribute("href"))) || Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || "";
    const inbound = [...new Set(readMessages(scope).filter((m) => m.direction === "Inbound").map((m) => m.sender))];
    const name = text(scope.querySelector(".msg-entity-lockup__entity-title, .msg-thread__link-to-profile")) || (inbound.length === 1 ? inbound[0] : "");
    if (!slug && !name) return null;
    return { slug, linkedin: slug ? "https://www.linkedin.com/in/" + slug + "/" : "", name, title: "", location: "", company: "" };
  }

  function lastReplyFromThem(name) {
    const sel = String(window.getSelection() || "").trim();
    if (sel && !host.contains(document.activeElement)) return sel;
    const w = chatWith(name), msgs = w ? readMessages(w).filter((m) => m.direction === "Inbound") : [];
    return msgs.length ? msgs[msgs.length - 1].text : "";
  }

  // John's saved answers (How Claude writes for me, in Radar) to what this client wrote. Radar picks them.
  function answersHtml() {
    return (S.answers || []).map((o) => '<div class="answer"><strong>Your answer to “' + esc(o.title) + '”</strong><p>' + esc(o.answer) + "</p></div>").join("");
  }
  async function findAnswers() {
    const text = S.replyText, r = text.trim() ? await api("POST", "/answers", { text }) : null;
    if (!S.replyOpen || S.replyText !== text) return; // edited or closed meanwhile
    S.answers = (r && r.ok && r.data.items) || [];
    const el = root.getElementById("rp-answers");
    if (el) el.innerHTML = answersHtml();
  }

  // ---------- writing into LinkedIn's boxes (never sends) ----------
  let lastEditable = null;
  document.addEventListener("focusin", (e) => {
    const t = e.composedPath()[0]; // the real box, also inside a shadow root
    if (t && t !== host && !root.contains(t) && (t.isContentEditable || t.tagName === "TEXTAREA")) lastEditable = t;
  }, true);

  function findBox() {
    const modal = deepAll('.artdeco-modal textarea[name="message"], .artdeco-modal #custom-message, .artdeco-modal textarea, [role="dialog"] textarea')[0];
    const BOX = '.msg-form__contenteditable[contenteditable="true"], div[role="textbox"][contenteditable="true"]';
    const chat = chatWith(personName());
    // Someone else's chat may be open too: with this person's chat on screen, only ever fill that one.
    if (chat && !(modal && visible(modal))) return chat.querySelector(BOX);
    const inOtherChat = (el) => !!el.closest(".msg-overlay-conversation-bubble");
    const editors = deepAll(BOX).filter((el) => !inOtherChat(el) || S.page.type === "messaging").reverse();
    return [modal, lastEditable && !inOtherChat(lastEditable) ? lastEditable : null, ...editors].find((el) => el && visible(el)) || null;
  }

  function fillBox(el, value) {
    el.focus();
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    // selectAll + insertText act on the focused box, which also works inside a shadow root.
    let ok = false;
    try { document.execCommand("selectAll"); ok = document.execCommand("insertText", false, value); } catch (e) { ok = false; }
    if (!ok || !(el.innerText || "").trim()) {
      el.textContent = "";
      value.split("\n").forEach((line) => {
        const p = document.createElement("p");
        if (line) p.textContent = line; else p.appendChild(document.createElement("br"));
        el.appendChild(p);
      });
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    }
  }

  async function copy(value) {
    try { await navigator.clipboard.writeText(value); return true; } catch (e) { return false; }
  }

  // ---------- data ----------
  let loadSeq = 0, viewKey = "";
  async function refresh() {
    const seq = ++loadSeq;
    const pg = S.page;
    S.contact = null; S.talent = null; S.companies = []; S.chosenLead = null; S.searchResults = null; S.search = ""; S.replyOpen = false;
    S.roles = null; S.allRoles = false; S.allMessages = false; S.thread = null; S.logOpen = false; S.logText = ""; S.mode = S.lastMode;
    S.noteOpen = false; S.noteText = ""; S.aboutOpen = false; S.aboutText = ""; S.allNotes = false; S.sumAll = false; S.pdfOpen = false; S.pdfNote = ""; S.pdfMenu = false;
    S.error = ""; S.needsKey = false; S.flash = null; S.person = null; S.query = "";
    if (!pg) { render(); return; }
    if (pg.type === "other") { S.view = "home"; render(); if (S.otherOpen) loadHome(); return; }
    S.view = "person";
    S.loading = true; render();
    // LinkedIn renders profiles after load; give it a few seconds.
    let person = null;
    for (let i = 0; i < 20 && !person; i++) {
      person = pg.type === "profile" ? readProfile(pg.slug) : readConversation();
      if (!person) await new Promise((r) => setTimeout(r, 300));
      if (seq !== loadSeq) return;
    }
    S.person = person;
    if (!person) { S.loading = false; render(); return; }
    const q = new URLSearchParams({ linkedin: person.linkedin || "", name: person.name || "", company: person.company || "", location: person.location || "", companyUrl: person.companyUrl || "" });
    const r = await api("GET", "/lookup?" + q.toString());
    if (seq !== loadSeq) return;
    S.loading = false;
    if (!r || !r.ok) { S.error = (r && r.error) || "Couldn't reach Radar."; S.needsKey = !!(r && r.needsKey); render(); return; }
    S.radarUrl = r.radarUrl;
    S.contact = r.data.contact;
    S.companies = r.data.companies || [];
    S.talent = r.data.talent || null;
    if (!S.contact && S.companies.length === 1) S.chosenLead = S.companies[0];
    // Someone Radar only knows as a client or only as a candidate opens on that side.
    if (!!S.contact !== !!S.talent) S.mode = S.talent ? "talent" : "clients";
    S.thread = openThread();
    render();
    if (S.mode === "talent") loadRoles();
    loadHome(); // keeps the Home count in the switch current (cached for a minute)
    loadMe();
  }

  // Open jobs in Radar that could suit this candidate. The profile text is only used to compare.
  async function loadRoles(force) {
    if (!S.person || (!S.talent && S.page.type !== "profile") || (S.roles && !force)) return;
    const seq = loadSeq;
    S.roles = { loading: true, items: [] }; render();
    if (S.page.type === "profile") await new Promise((ok) => setTimeout(ok, 1200)); // let LinkedIn finish drawing the profile
    if (seq !== loadSeq) return;
    const r = await api("POST", "/role-suggestions", { talentId: S.talent ? S.talent.id : "", headline: S.person.title, location: S.person.location, profileText: S.page.type === "profile" ? profileText() : "" });
    if (seq !== loadSeq) return;
    S.roles = r && r.ok ? r.data : { error: (r && r.error) || "Couldn't reach Radar.", items: [] };
    render();
  }

  // Home dashboard data (cached for a minute; ↻ reloads it).
  async function loadHome(force) {
    if (S.homeLoading || (!force && S.home && S.home.scope === S.scope && Date.now() - S.homeAt < 60000)) { render(); return; }
    S.homeLoading = true; S.homeError = ""; render();
    loadMe();
    const r = await api("GET", "/home?scope=" + S.scope);
    S.homeLoading = false;
    if (r && r.ok) { S.home = r.data; S.homeAt = Date.now(); S.radarUrl = r.radarUrl; }
    else { S.homeError = (r && r.error) || "Couldn't reach Radar."; S.needsKey = !!(r && r.needsKey); }
    render();
  }
  // Who the extension is signed in as (cached for 10 minutes).
  async function loadMe(force) {
    if ((!force && S.me) || cutOff()) return;
    const c = (await chrome.storage.local.get({ me: null })).me;
    if (!force && c && Date.now() - c.at < 600000) { S.me = c.user; render(); return; }
    const r = await api("GET", "/me");
    if (r && r.ok) { S.me = r.data; chrome.storage.local.set({ me: { user: r.data, at: Date.now() } }); render(); }
  }
  async function loadProfile() {
    S.profLoading = true; S.profError = ""; render();
    const r = await api("GET", "/profile");
    S.profLoading = false;
    if (r && r.ok) { S.prof = r.data; S.me = r.data.user; S.radarUrl = r.radarUrl; }
    else { S.profError = (r && r.error) || "Couldn't reach Radar."; S.needsKey = !!(r && r.needsKey); }
    render();
  }
  function setMode(m) {
    S.mode = S.lastMode = m === "talent" ? "talent" : "clients";
    chrome.storage.local.set({ mode: S.mode });
    render();
    if (S.view === "person" && S.mode === "talent") loadRoles();
  }
  async function saveMessages(list) {
    const seq = loadSeq;
    S.busy = true; render();
    const r = await api("POST", "/talent/" + encodeURIComponent(S.talent.id) + "/messages", { messages: list });
    S.busy = false;
    if (seq !== loadSeq) { render(); return; }
    if (r && r.ok) {
      S.talent = r.data.talent; S.logOpen = false; S.logText = ""; S.homeAt = 0;
      flash(r.data.saved ? (r.data.saved === 1 ? "Message saved" : r.data.saved + " messages saved") + " in Radar." : "Radar already had " + (list.length === 1 ? "that one." : "those."), true);
    } else flash((r && r.error) || "Couldn't save. Try again.", false);
  }
  // Saves something about the open candidate and shows the result. done() runs only if it worked.
  async function saveTalent(method, what, body, message, done) {
    if (S.busy || !S.talent) return;
    const seq = loadSeq;
    S.busy = true; render();
    const r = await api(method, "/talent/" + encodeURIComponent(S.talent.id) + what, body);
    S.busy = false;
    if (seq !== loadSeq) { render(); return; }
    if (r && r.ok) { S.talent = r.data; done(); flash(message, true); } else flash((r && r.error) || "Couldn't save. Try again.", false);
  }
  // Makes the Nimbl PDF and downloads it. Without a LinkedIn PDF to work from, asks for one.
  async function makePdf(named) {
    if (S.pdfBusy || !S.talent) return;
    const seq = loadSeq, t = S.talent;
    S.pdfNamed = named;
    if (!t.pdfReady) { S.pdfOpen = true; S.pdfNote = ""; render(); return; }
    S.pdfBusy = true; render();
    const r = await chrome.runtime.sendMessage({ type: "nimblPdf", id: t.id, named }).catch(() => null);
    S.pdfBusy = false;
    if (seq !== loadSeq) { render(); return; }
    if (r && r.ok) { S.pdfOpen = false; flash("PDF downloaded. Read it through before you send it" + (t.okToShare ? "." : ": they're not cleared to share yet."), true); }
    else if (r && r.status === 422) { S.pdfOpen = true; S.pdfNote = r.error || ""; render(); }
    else flash((r && r.error) || "Couldn't make the PDF. Try again.", false);
  }
  // how: "pdf" = asked for by the Nimbl PDF button, "ask" = from the suggestion, "" = the Documents box
  async function upload(file, how) {
    const forPdf = how === "pdf";
    if (!file || !S.talent || S.uploading) return;
    if (forPdf && !/\.pdf$/i.test(file.name)) { flash("That needs to be a PDF.", false); return; }
    if (file.size > 10 * 1024 * 1024) { flash("That file is over the 10 MB limit.", false); return; }
    const seq = loadSeq, id = S.talent.id, kind = how ? "auto" : "detect";
    S.uploading = true; render();
    let r = null;
    try {
      const url = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(file); });
      r = await chrome.runtime.sendMessage({ type: "uploadFile", id, kind, name: file.name, base64: String(url).split(",")[1] || "" });
    } catch (e) { r = null; }
    S.uploading = false;
    if (seq !== loadSeq) { render(); return; }
    if (r && r.ok) { S.talent = r.data; if (forPdf) makePdf(S.pdfNamed); else if (r.data.already) flash("That file is already here, so it wasn't added again.", true); else flash(/^(CV|LinkedIn PDF)$/.test(r.data.savedAs) ? "Saved as their " + r.data.savedAs + "." : "Saved in Documents as " + (r.data.savedAs === "Other" ? "“Other”" : r.data.savedAs.toLowerCase()) + ".", true); if (/^(CV|LinkedIn PDF)$/.test(r.data.savedAs)) loadRoles(true); } else flash((r && r.error) || "Couldn't upload that file. Try again.", false);
  }
  function onPersonPage() { return !!(S.page && S.page.type !== "other"); }
  // Signed in or out from the settings page or Radar: start fresh.
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "sync" || !ch.key) return;
    S.me = null; S.prof = null; S.home = null; S.needsKey = !ch.key.newValue;
    if (ch.key.newValue) { loadMe(true); if (S.view === "home") loadHome(true); else if (S.view === "profile") loadProfile(); else refresh(); }
    else render();
  });
  function isOpen() { return S.page && S.page.type === "other" ? S.otherOpen : S.open; }

  async function doSearch() {
    const r = await api("GET", "/leads?q=" + encodeURIComponent(S.search));
    if (r && r.ok) { S.searchResults = r.data.items; S.radarUrl = r.radarUrl; render(); }
  }

  const localDay = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  function draftText(d) { return S.edits[d.id] != null ? S.edits[d.id] : d.body; }
  function nextTouch(c) { return Math.min(5, (c.step || 0) + 1); }
  function followLabel(iso) {
    if (!iso) return "";
    const days = Math.round((Date.parse(iso + "T00:00:00") - Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00")) / 86400000);
    if (days < 0) return "follow-up overdue " + -days + "d";
    if (days === 0) return "follow-up due today";
    return "next follow-up in " + days + "d";
  }

  // ---------- urgent notes ----------
  // Written in Radar. A square note covers the panel until OK is clicked, each time someone is opened.
  // LinkedIn itself is never blocked, and the note never takes the cursor: a key press there can't dismiss it.
  let urgentWho = "", urgentRead = {};
  function urgentNotes() {
    const them = S.person && S.view === "person" ? (S.talent && S.talent.id) || (S.contact && S.contact.id) || "" : "";
    if (!them || S.page.type === "other") return [];
    const lead = (S.contact && S.contact.lead) || {};
    return ((S.talent && S.talent.urgent) || []).map((n) => ({ ...n, on: "" }))
      .concat(((S.contact && S.contact.urgent) || []).map((n) => ({ ...n, on: lead.company || "" })));
  }
  function urgentUnread(list) {
    const who = (S.person && (S.person.slug || S.person.linkedin || S.person.name)) || "";
    if (S.page.type === "other") { urgentWho = ""; urgentRead = {}; }
    else if (who && who !== urgentWho) { urgentWho = who; urgentRead = {}; }
    return list.filter((n) => !urgentRead[n.on + "|" + n.text]);
  }
  const urgentLines = (list) => list.map((n) => '<div class="ug-line"><strong>Urgent</strong><span>' + esc((n.on ? n.on + ": " : "") + n.text) + "</span></div>").join("");
  function urgentNote(left) {
    const n = left[0];
    return '<div class="ug-back' + (S.wide ? " wide" : "") + '"><div class="ug-note" role="alertdialog" aria-labelledby="rp-ug-h" aria-describedby="rp-ug-t"><h2 id="rp-ug-h">Read this first</h2>' +
      '<div class="ug-text' + (n.text.length > 110 ? " ug-long" : "") + '" id="rp-ug-t" tabindex="0">' + esc(n.text) + "</div>" +
      '<div class="ug-foot"><span>' + (n.on ? "About " + esc(n.on) + "<br>" : "") + esc(whoWrote(n.author)) + (n.date ? " · " + esc(window.RadarHome.fmtDay(n.date)) : "") + (left.length > 1 ? "<br>" + (left.length - 1) + " more after this" : "") + "</span>" +
      '<button type="button" class="ug-ok" id="rp-ug-ok" data-act="urgent-ok">OK</button></div></div></div>';
  }

  // ---------- render ----------
  function render() {
    if (cutOff()) return;
    const pg = S.page;
    host.style.display = pg ? "" : "none";
    if (!pg) { wrap.innerHTML = ""; return; }
    const urgent = urgentNotes(), unread = urgentUnread(urgent);
    if (!isOpen()) {
      wrap.innerHTML = '<button type="button" class="tab" data-act="open" aria-label="Open the Nimbl Radar panel">' +
        (S.contact || S.talent ? '<span class="dot" title="Already in Radar" aria-hidden="true"></span>' : "") + "Radar" + (urgent.length ? '<span class="tab-ug">Urgent</span>' : "") + "</button>";
      return;
    }
    const onPerson = pg.type !== "other";
    const homeView = S.view === "home";
    const profView = S.view === "profile";
    let body = "";
    if (profView) {
      if (S.needsKey) body = '<p>You are signed out.</p><div class="row"><button type="button" class="btn btn-primary" data-act="signin">Sign in with Google</button></div>';
      else if (S.profError) body = '<div class="msg err">' + esc(S.profError) + '</div><div class="row"><button type="button" class="btn" data-act="retry">Try again</button></div>';
      else if (!S.prof) body = '<p class="muted">Loading your profile…</p>';
      else body = window.RadarHome.renderProfile(S.prof, { radarUrl: S.radarUrl });
    } else if (homeView) {
      if (S.needsKey) body = '<p>Sign in to connect the extension to your Radar account.</p><div class="row"><button type="button" class="btn btn-primary" data-act="signin">Sign in with Google</button></div>';
      else if (S.homeError) body = '<div class="msg err">' + esc(S.homeError) + '</div><div class="row"><button type="button" class="btn" data-act="retry">Try again</button></div>';
      else if (!S.home) body = '<p class="muted">Loading your Radar numbers…</p>';
      else body = window.RadarHome.render(S.home, { radarUrl: S.radarUrl, wide: S.wide, mode: S.mode, me: S.me, search: S.query });
    } else if (S.loading) body = '<p class="muted">Looking this person up in Radar…</p>';
    else if (S.needsKey) body = '<p>Sign in to connect the extension to your Radar account.</p><div class="row"><button type="button" class="btn btn-primary" data-act="signin">Sign in with Google</button></div>';
    else if (S.error) body = '<div class="msg err">' + esc(S.error) + '</div><div class="row"><button type="button" class="btn" data-act="retry">Try again</button></div>';
    else if (!S.person) body = pg.type === "messaging" ? '<p class="muted">Open a conversation to see that person in Radar.</p>' : '<p class="muted">Couldn\'t read this profile.</p><div class="row"><button type="button" class="btn" data-act="retry">Try again</button></div>';
    else if (S.mode === "talent") body = renderCandidate();
    else if (S.contact) body = renderContact(S.contact);
    else body = renderAdd(S.person);
    body = urgentLines(urgent) + body;
    if (S.flash) body = '<div class="msg ' + (S.flash.ok ? "ok" : "err") + '" role="status">' + esc(S.flash.text) + "</div>" + body;
    const keep = holdFocus();
    wrap.innerHTML =
      '<section class="panel' + (S.wide ? " wide" : "") + '" aria-label="Nimbl Radar"' + (unread.length ? " inert" : "") + ">" +
        '<div class="top"><div class="head"><img class="logo" src="' + chrome.runtime.getURL("icons/logo.png") + '" alt="nimbl.ai"><strong>Radar</strong>' +
          // Expanded: the switch and search share the first row with the logo and buttons.
          (S.wide ? window.RadarHome.modeSwitch(S.mode) + window.RadarHome.searchBox(S.query) : "") +
          (S.me ? window.RadarHome.chip(S.me, {}, profView) : "") +
          '<button type="button" class="btn wide-btn" data-act="wide" title="' + (S.wide ? "Back to the narrow panel" : "Show more on the screen") + '" aria-pressed="' + !!S.wide + '">' + (S.wide ? "Shrink" : "Expand") + "</button>" +
          '<button type="button" class="icon-btn" data-act="retry" title="Refresh" aria-label="Refresh">↻</button>' +
          '<button type="button" class="icon-btn" data-act="close" title="Hide panel" aria-label="Hide panel">–</button></div>' +
          (S.wide ? "" : window.RadarHome.modeSwitch(S.mode)) + renderSwitch(onPerson, homeView) + "</div>" +
        '<div class="body">' + body + "</div>" +
      "</section>" + (unread.length ? urgentNote(unread) : "");
    window.RadarHome.fixAvatars(wrap);
    keep();
  }
  // Redrawing replaces the whole panel: put the scroll position and the box being typed in back.
  function holdFocus() {
    const p = wrap.querySelector(".panel"), top = p ? p.scrollTop : 0, key = viewKey, a = root.activeElement;
    viewKey = [S.key, S.view, S.mode, S.person && S.person.linkedin].join("|");
    const id = a && a.id, at = a && a.selectionStart, end = a && a.selectionEnd;
    return () => {
      const n = wrap.querySelector(".panel");
      if (n && key === viewKey) n.scrollTop = top;
      const el = id && root.getElementById(id);
      if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(at, end); } catch (e) { /* not a text box */ } }
    };
  }

  // Tabs under the switch: [ person ] [ Home ].
  function renderSwitch(onPerson, homeView) {
    const t = S.home && S.home.talent;
    const due = !S.home ? 0 : S.mode === "talent" ? (t ? t.toAnswer.length + t.checkIns.length : 0) : S.home.todo.followUps.filter((f) => f.daysOver <= 14).length + ((S.home.clients || {}).replies || []).length;
    const name = personName();
    const who = name ? String(name).split(" ")[0] : (S.page && S.page.type === "messaging" ? "Conversation" : "Profile");
    const tab = (view, label, sel) => '<button type="button" role="tab" data-act="view" data-view="' + view + '" aria-selected="' + sel + '">' + label + "</button>";
    return '<div class="tabs" role="tablist" aria-label="Panel view">' +
      (onPerson ? tab("person", '<span class="who">' + esc(who) + "</span>", S.view === "person") : "") + tab("home", "Home" + (due ? '<span class="sw-count" title="To do">' + due + "</span>" : ""), homeView) + "</div>";
  }

  // One line on each side of the switch, saying how this person stands on the other side.
  function otherSide() {
    const f = esc(personName().split(" ")[0] || "They");
    if (S.mode === "talent") return S.contact ? '<div class="other">' + f + " is also a client contact at " + esc((S.contact.lead || {}).company || "a company") + '. <button type="button" class="link" data-act="mode" data-mode="clients">See client side</button></div>' : "";
    if (S.talent) return '<div class="other">' + f + " is also a candidate: " + esc(S.talent.stage) + '. <button type="button" class="link" data-act="mode" data-mode="talent">See their journey</button></div>';
    return S.page.type === "profile" ? '<div class="other">A candidate instead? <button type="button" class="link" data-act="mode" data-mode="talent">Switch to Talent</button></div>' : "";
  }
  const field = (id, label, value) => '<label for="rp-' + id + '">' + label + '<input type="text" id="rp-' + id + '" value="' + esc(value) + '"></label>';

  const openIn = (url) => '<a class="box-link" href="' + esc(url) + '" target="_blank" rel="noopener">Open in Radar</a>'; // beside their name
  // The Talent side of a person: their journey, messages and jobs that could suit them.
  function renderCandidate() {
    const T = window.RadarTalent, t = S.talent, p = S.person, onProfile = S.page.type === "profile";
    const ctx = { radarUrl: S.radarUrl, me: S.me, busy: S.busy, onProfile, unsaved: unsaved(), sumAll: S.sumAll || S.wide, allMessages: S.allMessages || S.wide, allRoles: S.allRoles || S.wide, roles: S.roles, canMark: !!t,
      name: (t && t.name) || p.name, logOpen: S.logOpen, logDir: S.logDir, logText: S.logText,
      noteOpen: S.noteOpen, noteText: S.noteText, aboutOpen: S.aboutOpen, aboutText: S.aboutText, allNotes: S.allNotes || S.wide, uploading: S.uploading, fileAsk: S.fileAsk, noteAsk: S.noteAsk, pdfOpen: S.pdfOpen, pdfBusy: S.pdfBusy, pdfNote: S.pdfNote, pdfMenu: S.pdfMenu, askHidden: !!(t && S.askHidden[t.id]) };
    const who = '<div class="who-h"><div class="row"><span class="name">' + esc(ctx.name || "This person") + '</span><span class="chip ' + (t ? "teal" : "warn") + '">' + (t ? esc(t.stage) : "Not in Talent") + "</span>" + (t ? openIn(S.radarUrl + "/#talent/" + encodeURIComponent(t.id)) : "") + "</div>" +
      ((t ? t.headline : "") || p.title ? '<div class="sub">' + esc((t && t.headline) || p.title) + "</div>" : "") + (t ? T.pdfButtons(t, ctx) : "") + "</div>" + (t ? T.pdfBox(t, ctx) : "");
    if (!t) {
      if (!onProfile) return who + otherSide() + '<p class="note">Open their profile to add them to Talent.</p>';
      return who + otherSide() + '<button type="button" class="btn btn-primary btn-full" data-act="add-talent"' + (S.busy ? " disabled" : "") + ">" + (S.savingTalent ? "Adding…" : "+ Add to Talent") + "</button>" +
        '<details class="box"><summary>Check their details first</summary><div class="stack">' + field("name", "Name", p.name) + field("title", "Title", p.title) + field("loc", "Location", p.location) + "</div></details>" + T.roles(ctx);
    }
    const G = T.summary(t, ctx), J = T.journey(t, ctx), M = T.messages(t, ctx), N = T.notes(t, ctx), D = T.documents(t, ctx), R = T.roles(ctx);
    return who + otherSide() + (S.wide ? '<div class="cols"><div class="stack">' + G + J + M + '</div><div class="stack">' + N + D + R + "</div></div>" : G + J + N + M + D + R);
  }

  function renderContact(c) {
    const lead = c.lead || {};
    // Radar opens the company wherever it lives (CRM card or Leads row) and scrolls to this person.
    const radarLink = S.radarUrl ? S.radarUrl + "/#lead/" + encodeURIComponent(lead.id) + (c.id ? "/" + encodeURIComponent(c.id) : "") : "";
    const stageCls = c.stage === "Replied" || c.stage === "Meeting booked" ? "good" : c.stage === "Not contacted" ? "warn" : "teal";
    let h = '<div class="sec"><div class="row"><span class="name">' + esc(c.name) + '</span><span class="chip ' + stageCls + '">' + esc(c.stage) + "</span>" + (radarLink ? openIn(radarLink) : "") + "</div>" +
      (c.title || c.location ? '<div class="sub">' + esc([c.title, c.location].filter(Boolean).join(" · ")) + "</div>" : "") +
      '<div class="sub">' + esc(lead.company || "") + "</div>" +
      '<div class="sub">Touch ' + (c.step || 0) + " of 5" + (c.nextFollowUp ? " · " + esc(followLabel(c.nextFollowUp)) : "") + "</div></div>" + otherSide();
    if (c.agentFound) {
      h += '<div class="warnbox"><strong>Found by the agent.</strong><span>Check that the title on this profile still matches before you reach out.</span>' +
        '<div class="row"><button type="button" class="btn" data-act="checked">Title looks right</button></div></div>';
    }
    if (c.owner) {
      h += '<div class="warnbox"><strong>' + esc(c.owner) + "'s contact.</strong><span>" + esc(c.owner) + " looks after " + esc(c.name.split(" ")[0]) +
        ", so Radar doesn't draft messages for them. Check with " + esc(c.owner) + " before reaching out.</span></div>";
    }
    const drafts = c.owner ? [] : c.drafts || [];
    h += c.owner ? '<div class="sec" hidden>' : '<div class="sec"><h3>Drafts</h3>';
    if (!drafts.length) h += '<p class="note">No draft waiting. Ask Claude in chat to draft touch ' + nextTouch(c) + " for " + esc(c.name.split(" ")[0]) + ".</p>";
    drafts.forEach((d) => {
      const t = draftText(d);
      const isConn = d.kind === "message" && d.touch === 1;
      const label = d.kind === "reengage" ? "New role" : "Touch " + d.touch + " · " + (TOUCH_LABEL[d.touch] || "Message");
      h += '<div class="card"><div class="row"><strong>' + esc(label) + "</strong></div>" +
        '<textarea data-draft="' + esc(d.id) + '" aria-label="' + esc(label) + '" rows="' + (isConn ? 4 : 7) + '">' + esc(t) + "</textarea>" +
        (isConn ? '<div class="count' + (t.length > CONN_LIMIT ? " over" : "") + '" data-count="' + esc(d.id) + '">' + t.length + " / " + CONN_LIMIT + "</div>" : "") +
        (d.why ? '<div class="why">' + esc(d.why) + "</div>" : "") +
        '<div class="row"><button type="button" class="btn btn-primary" data-act="insert" data-id="' + esc(d.id) + '">Insert into LinkedIn</button>' +
        '<button type="button" class="btn" data-act="copy" data-id="' + esc(d.id) + '">Copy</button></div></div>';
    });
    h += "</div>";
    h += '<div class="sec"><h3>Log what you did</h3><div class="row">';
    if ((c.step || 0) < 1) h += '<button type="button" class="btn" data-act="log-connection">I sent the connection request</button>';
    h += '<button type="button" class="btn" data-act="log-message">I sent a message' + ((c.step || 0) >= 1 ? " (touch " + Math.max(2, nextTouch(c)) + ")" : "") + "</button>";
    h += '<button type="button" class="btn" data-act="reply-open">They replied…</button></div>';
    if (S.replyOpen) {
      h += '<div class="card"><label for="rp-reply">Their reply (edit if needed)<textarea id="rp-reply" data-reply rows="5">' + esc(S.replyText) + "</textarea></label>" +
        '<div id="rp-answers" aria-live="polite">' + answersHtml() + "</div>" +
        '<div class="row"><button type="button" class="btn btn-primary" data-act="log-reply">Save reply to Radar</button><button type="button" class="btn" data-act="reply-cancel">Cancel</button></div></div>';
    }
    h += '<p class="note">Logging a touch updates the stage and next follow-up in Radar. You always press Send on LinkedIn yourself.</p></div>';
    const acts = c.activities || [];
    const timeline = acts.length
      ? '<div class="sec"><h3>' + (S.wide ? "Timeline with " + esc(c.name.split(" ")[0]) : "Recent") + '</h3><ul class="msgs">' + acts.slice(0, S.wide ? 25 : 3).map((a) => {
          const full = S.wide ? (a.summary || "") : (a.summary || "").slice(0, 160) + (a.summary && a.summary.length > 160 ? "…" : "");
          const note = a.type === "Note", inbound = a.direction === "Inbound";
          return bubble(note ? "m-note" : inbound ? "m-in" : String(a.author).includes("@") && whoWrote(a.author) !== "You" ? "m-out m-team" : "m-out", inbound && !note ? c.name.split(" ")[0] : note || String(a.author).includes("@") ? whoWrote(a.author) : "Nimbl", a.date, a.type, full);
        }).join("") + "</ul></div>"
      : "";
    if (!S.wide) {
      h += renderRole(c) + timeline;
      if (c.card) h += '<div class="row"><button type="button" class="btn" data-act="wide">Show the full client card ⇤</button></div>';
      return h;
    }
    return '<div class="cols"><div class="col">' + h + timeline + '</div><div class="col">' + renderRole(c) + renderCard(c) + "</div></div>";
  }

  // The open role (and any newer ones) with its job descriptions: open the posting, preview or
  // download the Nimbl PDF, or save the posting for Claude to write up.
  function renderRole(c) {
    const lead = c.lead || {};
    const card = c.card || {};
    const jds = card.jobDescriptions || [];
    const roles = (card.roles || []).filter((r) => r.url && r.url !== card.jobUrl);
    if (!lead.jobTitle && !jds.length && !roles.length) return "";
    let h = '<div class="sec"><h3>Open role</h3><div class="card">';
    if (lead.jobTitle) {
      h += '<div><strong>' + esc(lead.jobTitle) + "</strong>" + (card.employmentType ? '<div class="sub">' + esc(card.employmentType) + (card.datePosted ? " · posted " + esc(card.datePosted) : "") + "</div>" : "") + "</div>";
      if (card.jobUrl) h += '<div class="row"><a href="' + esc(card.jobUrl) + '" target="_blank" rel="noopener">Open the job posting ↗</a></div>';
    }
    jds.forEach((j) => {
      h += '<div class="jd-line"><span>' + esc(j.title) + "</span>" + (j.status === "ready"
        ? '<span class="row"><button type="button" class="btn btn-primary" data-act="jd-download" data-id="' + esc(j.id) + '" data-title="' + esc(j.title) + '">Download PDF</button>' +
          (S.radarUrl ? '<a href="' + esc(S.radarUrl + "/api/job-descriptions/" + encodeURIComponent(j.id) + "/pdf") + '" target="_blank" rel="noopener">Preview ↗</a>' : "") + "</span>"
        : '<span class="chip warn">Waiting for Claude</span>') + "</div>";
    });
    if (!jds.length && card.jobUrl) {
      h += '<div class="row"><button type="button" class="btn" data-act="jd-new">Make a Nimbl job description</button></div>' +
        '<p class="note">Saves this posting in Radar; then ask Claude in chat to write it up on the letterhead.</p>';
    }
    if (roles.length) {
      h += '<div class="sub">Also posted:</div><ul class="plain">' + roles.map((r) => '<li><a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title || "Job posting") + " ↗</a>" + (r.date ? ' <span class="muted">' + esc(r.date) + "</span>" : "") + "</li>").join("") + "</ul>";
    }
    return h + "</div></div>";
  }

  // The bigger view: the company around this person, like Radar's client card.
  function renderCard(c) {
    const lead = c.lead || {};
    const card = c.card;
    if (!card) return "";
    const pri = lead.priority === "High" ? "good" : lead.priority === "Low" ? "" : "warn";
    let h = '<div class="sec"><h3>Company</h3><div class="card">' +
      '<div class="row"><strong>' + esc(lead.company) + '</strong><span class="chip teal">' + esc(lead.status || "") + "</span>" + (lead.priority ? '<span class="chip ' + pri + '">' + esc(lead.priority) + "</span>" : "") + "</div>" +
      (card.linkedinSummary ? '<div class="sub">' + esc(card.linkedinSummary) + "</div>" : card.estSize ? '<div class="sub">' + esc(card.estSize) + "</div>" : "") +
      '<div class="row">' + (card.website ? '<a href="' + esc(card.website) + '" target="_blank" rel="noopener">Website ↗</a>' : "") +
        (card.linkedin ? '<a href="' + esc(card.linkedin) + '" target="_blank" rel="noopener">Company LinkedIn ↗</a>' : "") + "</div>" +
      (card.nearshoreFit ? '<details><summary>Nearshore fit</summary><p class="note">' + esc(card.nearshoreFit) + "</p></details>" : "") +
      (card.companyProfile ? '<details><summary>About the company</summary><p class="note">' + esc(card.companyProfile) + "</p></details>" : "") +
      "</div></div>";
    const people = card.people || [];
    if (people.length) {
      h += '<div class="sec"><h3>People at ' + esc(lead.company) + '</h3><ul class="people">' + people.map((p) => {
        const me = p.id === c.id;
        const nm = p.linkedin && !me ? '<a href="' + esc(p.linkedin) + '">' + esc(p.name) + "</a>" : "<strong>" + esc(p.name) + "</strong>";
        return "<li>" + nm + (p.isPrimary ? ' <span class="chip good">First</span>' : "") + (me ? ' <span class="muted">(this profile)</span>' : "") +
          '<div class="sub">' + esc(p.title || "") + (p.title ? " · " : "") + esc(p.stage) + (p.nextFollowUp ? " · " + esc(followLabel(p.nextFollowUp)) : "") + "</div></li>";
      }).join("") + "</ul></div>";
    }
    const notes = card.notes || [];
    if (notes.length) {
      h += '<div class="sec"><h3>Notes</h3><ul class="msgs">' + notes.map((n) => bubble("m-note", whoWrote(n.author), n.date, "", n.text)).join("") + "</ul></div>";
    }
    return h;
  }

  function renderAdd(p) {
    const list = S.searchResults || S.companies;
    let h = '<div class="sec"><div class="row"><span class="name">' + esc(p.name || "This person") + '</span>' + '<span class="chip warn">Not a client contact</span></div></div>' + otherSide();
    if (S.page.type === "messaging" && !p.slug) return h + '<p class="note">Open their profile to add them to Radar.</p>';
    h += '<div class="sec">' + field("name", "Name", p.name) + field("title", "Title", p.title) + field("loc", "Location", p.location) + "</div>";
    h += '<div class="sec"><h3>Company</h3>' +
      '<input type="search" id="rp-search" aria-label="Search companies in Radar" placeholder="Search companies…" value="' + esc(S.search || "") + '">';
    if (list && list.length) {
      h += list.map((l) => '<button type="button" class="pick" data-act="pick" data-id="' + esc(l.id) + '" aria-pressed="' + (S.chosenLead && S.chosenLead.id === l.id) + '">' +
        esc(l.company) + "<small>" + (l.inCrm ? "CRM · " : "") + esc(l.status) + "</small></button>").join("");
    } else {
      h += '<p class="note">' + (p.company && !S.searchResults ? "No company called “" + esc(p.company) + "” in Radar. Search above, or add the company in Radar first." : "Search for the company above.") + "</p>";
    }
    h += '</div><div class="row"><button type="button" class="btn btn-primary" data-act="save-contact"' + (S.chosenLead ? "" : " disabled") + ">Save to Radar" + (S.chosenLead ? " · " + esc(S.chosenLead.company) : "") + "</button></div>";
    return h;
  }

  // ---------- actions ----------
  function flash(textValue, ok) { S.flash = { text: textValue, ok }; render(); clearTimeout(flash.t); flash.t = setTimeout(() => { S.flash = null; render(); }, 5000); }

  async function log(what, extra) {
    const c = S.contact;
    if (!c || S.busy) return;
    const touch = what === "connection" ? 1 : what === "message" ? Math.max(2, nextTouch(c)) : 0;
    let summary = extra || "";
    if (!summary && S.lastInserted && S.lastInserted.contactId === c.id && (what !== "message" || S.lastInserted.touch !== 1)) summary = S.lastInserted.text;
    if (!summary) { const d = (c.drafts || []).find((x) => x.touch === touch); if (d) summary = draftText(d); }
    if (!summary) summary = what === "connection" ? "Connection request sent on LinkedIn" : "Message sent on LinkedIn";
    S.busy = true;
    const r = await api("POST", "/activities", { contactId: c.id, what, touch, summary });
    S.busy = false;
    if (r && r.ok) {
      S.contact = r.data; S.replyOpen = false; S.lastInserted = null;
      flash(what === "reply" ? "Reply saved. " + c.name.split(" ")[0] + " is now marked Replied." : "Logged. Next follow-up updated in Radar.", true);
    } else flash((r && r.error) || "Couldn't log it.", false);
  }

  const closeMenu = () => { if (S.pdfMenu) { S.pdfMenu = false; render(); } };
  document.addEventListener("click", (e) => { if (e.target !== host) closeMenu(); }, true);
  root.addEventListener("click", async (e) => {
    if (S.pdfMenu && !e.target.closest(".pdf-row")) { S.pdfMenu = false; if (!e.target.closest("[data-act]")) render(); }
    const hits = root.getElementById("gs-list");
    if (hits && !e.target.closest(".gs")) hits.hidden = true;
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const act = b.getAttribute("data-act");
    if (act === "reload-page") { location.reload(); return; }
    if (cutOff()) return;
    const id = b.getAttribute("data-id");
    const other = S.page && S.page.type === "other";
    if (act === "close") { if (other) S.otherOpen = false; else { S.open = false; chrome.storage.local.set({ panelOpen: false }); } render(); return; }
    if (act === "open") { if (other) { S.otherOpen = true; loadHome(); } else { S.open = true; chrome.storage.local.set({ panelOpen: true }); render(); } return; }
    if (act === "profile") { if (S.view === "profile") { S.view = onPersonPage() ? "person" : "home"; if (S.view === "home") loadHome(); else render(); } else { S.view = "profile"; loadProfile(); } return; }
    if (act === "signin") { chrome.runtime.sendMessage({ type: "signIn" }); return; }
    if (act === "signout") {
      if (!confirm("Sign this browser out of Radar? You can sign in again any time.")) return;
      await chrome.runtime.sendMessage({ type: "signOut" });
      S.me = null; S.prof = null; S.home = null; S.needsKey = true;
      render();
      return;
    }
    if (act === "key-revoke") {
      const r = await api("DELETE", "/keys/" + encodeURIComponent(id));
      if (r && r.ok) { flash("That browser is disconnected.", true); loadProfile(); } else flash((r && r.error) || "Couldn't disconnect it.", false);
      return;
    }
    if (act === "mode") { const m = b.getAttribute("data-mode"); if (m !== S.mode) setMode(m); return; }
    if (act === "note-open" || act === "about-open") {
      const about = act === "about-open";
      if (about) { S.aboutOpen = true; S.aboutText = S.talent.about; } else S.noteOpen = true;
      render(); const el = root.getElementById(about ? "rp-about" : "rp-note"); if (el) el.focus(); return;
    }
    if (act === "note-cancel") { S.noteOpen = false; S.noteText = ""; render(); return; }
    if (act === "about-cancel") { S.aboutOpen = false; render(); return; }
    if (act === "note-save") { if (!S.noteText.trim()) { flash("Write the note first.", false); return; } saveTalent("POST", "/notes", { text: S.noteText }, "Note saved in Radar.", () => { S.noteOpen = false; S.noteText = ""; }); return; }
    if (act === "about-save") { saveTalent("PUT", "/about", { text: S.aboutText, was: S.talent.about }, "Note saved in Radar.", () => { S.aboutOpen = false; }); return; }
    if (act === "notes-all") { S.allNotes = true; render(); return; }
    if (act === "urgent-ok") { const n = urgentUnread(urgentNotes())[0]; if (n) urgentRead[n.on + "|" + n.text] = true; render(); return; }
    if (act === "sum-all") { S.sumAll = true; render(); return; }
    if (act === "untag") { const tag = b.getAttribute("data-tag"); saveTalent("PUT", "/tags", { tag, on: false }, tag + " taken off.", () => {}); return; }
    if (act === "pdf-menu") { S.pdfMenu = !S.pdfMenu; render(); const f = S.pdfMenu && root.querySelector(".pdf-menu button"); if (f) f.focus(); return; }
    if (act === "pdf") { S.pdfMenu = false; makePdf(!!b.getAttribute("data-named")); return; }
    if (act === "pdf-cancel") { S.pdfOpen = false; render(); return; }
    if (act === "ask-hide") { S.askHidden[S.talent.id] = true; render(); return; }
    if (act === "ask-pick") { pick("ask", ".pdf,.docx"); return; }
    if (act === "pdf-pick") { pick("pdf", ".pdf"); return; }
    if (act === "file-ask") { S.fileAsk = b.getAttribute("data-fid"); render(); const y = root.getElementById("rp-del-yes"); if (y) y.focus(); return; }
    if (act === "file-keep") { S.fileAsk = ""; render(); return; }
    if (act === "file-del") {
      const fid = b.getAttribute("data-fid"), seq = loadSeq; if (!S.talent || S.busy) return;
      S.busy = true; S.fileAsk = ""; render();
      const r = await api("DELETE", "/talent/" + encodeURIComponent(S.talent.id) + "/files/" + encodeURIComponent(fid));
      S.busy = false; if (seq !== loadSeq) { render(); return; }
      if (r && r.ok) { S.talent = r.data; flash("Deleted.", true); } else flash((r && r.error) || "Couldn't delete it. Try again.", false);
      return;
    }
    if (act === "note-ask") { S.noteAsk = b.getAttribute("data-nid"); render(); const y = root.getElementById("rp-note-yes"); if (y) y.focus(); return; }
    if (act === "note-keep") { S.noteAsk = ""; render(); return; }
    if (act === "note-del") {
      const nid = b.getAttribute("data-nid"), seq = loadSeq; if (!S.talent || S.busy) return;
      S.busy = true; S.noteAsk = ""; render();
      const r = await api("DELETE", "/talent/" + encodeURIComponent(S.talent.id) + "/notes/" + encodeURIComponent(nid));
      S.busy = false; if (seq !== loadSeq) { render(); return; }
      if (r && r.ok) { S.talent = r.data; flash("Note deleted.", true); } else flash((r && r.error) || "Couldn't delete it. Try again.", false);
      return;
    }
    if (act === "file-pick") { pick("", ".pdf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.rtf"); return; }
    if (act === "msgs-all") { S.allMessages = true; render(); return; }
    if (act === "roles-all") { S.allRoles = true; render(); return; }
    if (act === "roles-retry") { loadRoles(true); return; }
    if (act === "chat-save") { const list = unsaved(); if (list && list.length && !S.busy) saveMessages(list); return; }
    if (act === "log-open") { S.logOpen = true; render(); const el = root.getElementById("rp-log"); if (el) el.focus(); return; }
    if (act === "log-cancel") { S.logOpen = false; S.logText = ""; render(); return; }
    if (act === "log-dir") { S.logDir = b.getAttribute("data-dir"); render(); return; }
    if (act === "log-save") {
      if (!S.logText.trim()) { flash("Paste or type the message first.", false); return; }
      if (!S.busy) saveMessages([{ direction: S.logDir, text: S.logText.trim(), date: localDay() }]);
      return;
    }
    if (act === "role-assign") {
      const x = S.roles.items[+b.getAttribute("data-i")], seq = loadSeq;
      if (!x || !S.talent) return;
      b.disabled = true;
      const r = await api("POST", "/talent/" + encodeURIComponent(S.talent.id) + "/jobs", { matchId: x.matchId, leadId: x.leadId, url: x.url, jobTitle: x.jobTitle, score: x.score, reasons: x.why || x.good.join(", "), gaps: x.gap || x.check.join(". ") });
      if (seq !== loadSeq) return;
      if (r && r.ok) { S.talent = r.data; S.homeAt = 0; S.roles.items = S.roles.items.filter((y) => y !== x); flash("On the job at " + x.company + ", as Identified.", true); }
      else { b.disabled = false; flash((r && r.error) || "Couldn't assign them.", false); }
      return;
    }
    if (act === "role-keep" || act === "role-drop") {
      const x = S.roles.items[+b.getAttribute("data-i")], seq = loadSeq, drop = act === "role-drop";
      if (!x || !S.talent) return;
      b.disabled = true;
      const r = await api("POST", "/talent/" + encodeURIComponent(S.talent.id) + "/roles", { how: drop ? "dismissed" : "suggested", matchId: x.matchId, leadId: x.leadId, url: x.url, jobTitle: x.jobTitle, score: x.score, reasons: x.why || x.good.join(", "), gaps: x.gap || x.check.join(". ") });
      if (seq !== loadSeq) return;
      if (r && r.ok) { if (drop) S.roles.items = S.roles.items.filter((y) => y !== x); else x.saved = true; flash(drop ? "Radar won't suggest that job for them again." : "Saved for later on their Radar profile.", true); }
      else { b.disabled = false; flash((r && r.error) || "Couldn't save that.", false); }
      return;
    }
    if (act === "view") { const v = b.getAttribute("data-view"); if (v === S.view) return; S.view = v; if (v === "home") loadHome(); else render(); return; }
    if (act === "retry") { if (S.view === "home") loadHome(true); else if (S.view === "profile") loadProfile(); else refresh(); return; }
    if (act === "wide") { S.wide = !S.wide; chrome.storage.local.set({ panelWide: S.wide }); render(); return; }
    if (act === "jd-download") {
      b.disabled = true;
      const r = await chrome.runtime.sendMessage({ type: "downloadJd", id, title: b.getAttribute("data-title") || "Job description" });
      b.disabled = false;
      flash(r && r.ok ? "Downloading the PDF." : (r && r.error) || "Couldn't download the PDF.", !!(r && r.ok));
      return;
    }
    if (act === "jd-new") {
      const lead = S.contact && S.contact.lead;
      if (!lead) return;
      const r = await api("POST", "/job-descriptions", { leadId: lead.id, sourceUrl: (S.contact.card && S.contact.card.jobUrl) || "" });
      if (r && r.ok) {
        S.contact.card.jobDescriptions = [{ id: r.data.id, title: lead.jobTitle || "Job description", status: "waiting" }];
        flash("Saved in Radar. Ask Claude in chat to do the job description for " + lead.company + ".", true);
      } else flash((r && r.error) || "Couldn't save.", false);
      return;
    }
    if (act === "options") { chrome.runtime.sendMessage({ type: "openOptions" }); return; }
    if (act === "insert" || act === "copy") {
      const d = (S.contact.drafts || []).find((x) => x.id === id);
      if (!d) return;
      const value = draftText(d);
      const copied = await copy(value);
      if (act === "copy") { flash(copied ? "Copied." : "Couldn't copy: select the text and copy it.", copied); return; }
      const box = findBox();
      if (!box) {
        flash((copied ? "Copied to your clipboard. " : "") + (d.touch === 1 ? "Click Connect → Add a note, then press Insert again (or paste)." : "Open the message box on LinkedIn, then press Insert again (or paste)."), !!copied);
        return;
      }
      fillBox(box, value);
      S.lastInserted = { contactId: S.contact.id, text: value, touch: d.touch };
      flash("Inserted. Check it, press Send on LinkedIn, then log it here.", true);
      return;
    }
    if (act === "checked") {
      const r = await api("POST", "/contacts/" + encodeURIComponent(S.contact.id) + "/checked");
      if (r && r.ok) { S.contact = r.data; flash("Marked as checked in Radar.", true); } else flash((r && r.error) || "Couldn't update.", false);
      return;
    }
    if (act === "log-connection") { log("connection"); return; }
    if (act === "log-message") { log("message"); return; }
    if (act === "reply-open") { S.replyText = lastReplyFromThem(S.contact && S.contact.name); S.replyOpen = true; S.answers = []; render(); findAnswers(); const t = root.getElementById("rp-reply"); if (t) t.focus(); return; }
    if (act === "reply-cancel") { S.replyOpen = false; render(); return; }
    if (act === "log-reply") {
      const v = (root.getElementById("rp-reply") || {}).value || "";
      if (!v.trim()) { flash("Paste or type their reply first.", false); return; }
      log("reply", v.trim());
      return;
    }
    if (act === "pick") {
      const list = S.searchResults || S.companies;
      S.chosenLead = list.find((l) => l.id === id) || null;
      // keep what was typed in the form
      ["name", "title", "loc"].forEach((k) => { const el = root.getElementById("rp-" + k); if (el && S.person) S.person[k === "loc" ? "location" : k] = el.value; });
      render();
      return;
    }
    if (act === "add-talent") {
      if (S.busy || !S.person) return;
      const person = S.person;
      // The boxes are only there for someone who isn't a contact yet; otherwise use what the page says.
      ["name", "title", "loc"].forEach((k) => { const el = root.getElementById("rp-" + k); if (el) person[k === "loc" ? "location" : k] = el.value.trim(); });
      const seq = loadSeq;
      const body = { name: person.name, headline: person.title, location: person.location, linkedin: person.linkedin, profileText: profileText() };
      S.busy = true; S.savingTalent = true; render();
      const r = await api("POST", "/talent", body).catch(() => null);
      S.busy = false; S.savingTalent = false;
      if (seq !== loadSeq) { render(); return; } // moved to another profile meanwhile
      if (r && r.ok) { S.talent = r.data; S.homeAt = 0; S.thread = openThread(); loadRoles(true); flash((person.name || "They").split(" ")[0] + " is in Talent now.", true); }
      else if (r && r.status === 409) refresh(); // a colleague added them first: show where they stand
      else flash((r && r.error) || "Couldn't add them. Try again.", false);
      return;
    }
    if (act === "save-contact") {
      if (!S.chosenLead || S.busy) return;
      const v = (k) => ((root.getElementById("rp-" + k) || {}).value || "").trim();
      S.busy = true;
      const r = await api("POST", "/contacts", { leadId: S.chosenLead.id, name: v("name"), title: v("title"), location: v("loc"), linkedin: S.person.linkedin });
      S.busy = false;
      if (r && r.ok) { S.contact = r.data; flash("Saved to " + S.chosenLead.company + " in Radar.", true); }
      else flash((r && r.error) || "Couldn't save.", false);
    }
  });

  let searchTimer = null, answerTimer = null;
  root.addEventListener("input", (e) => {
    const t = e.target;
    if (t.matches("textarea[data-draft]")) {
      const id = t.getAttribute("data-draft");
      S.edits[id] = t.value;
      const cnt = root.querySelector('[data-count="' + CSS.escape(id) + '"]');
      if (cnt) { cnt.textContent = t.value.length + " / " + CONN_LIMIT; cnt.classList.toggle("over", t.value.length > CONN_LIMIT); }
    } else if (t.matches("textarea[data-reply]")) {
      S.replyText = t.value;
      clearTimeout(answerTimer); answerTimer = setTimeout(findAnswers, 500);
    } else if (t.matches("textarea[data-log]")) {
      S.logText = t.value;
    } else if (t.matches("textarea[data-note]")) {
      S.noteText = t.value;
    } else if (t.matches("textarea[data-about]")) {
      S.aboutText = t.value;
    } else if (t.id === "gs") {
      S.query = t.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(homeSearch, 250);
    } else if (t.id === "rp-search") {
      S.search = t.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => {
        await doSearch();
        const el = root.getElementById("rp-search");
        if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      }, 300);
    }
  });
  root.addEventListener("change", (e) => {
    if (e.target.matches("[data-tagadd]") && e.target.value) { const tag = e.target.value; e.target.blur(); saveTalent("PUT", "/tags", { tag, on: true }, "Tagged " + tag + ".", () => {}); return; }
    if (e.target.matches("select[data-jobstage]")) {
      const el = e.target, stage = el.value, seq = loadSeq, id = el.getAttribute("data-jobstage"), radar = S.radarUrl + "/#talent/" + encodeURIComponent(S.talent.id);
      el.blur();
      if (stage === "end") { render(); window.open(radar, "_blank", "noopener"); return; } // needs a date or a reason
      api("PUT", "/jobs/" + encodeURIComponent(id), { stage }).then((r) => {
        if (seq !== loadSeq) return;
        if (r && r.ok) { S.talent = r.data; S.homeAt = 0; flash("Moved to " + stage + ".", true); }
        else flash((r && r.error) || "Couldn't move them.", false);
      });
      return;
    }
    if (e.target.matches("select[data-fid]")) {
      const kind = e.target.value, seq = loadSeq;
      api("PUT", "/talent-files/" + encodeURIComponent(e.target.getAttribute("data-fid")), { kind }).then((r) => {
        if (seq !== loadSeq) return;
        if (r && r.ok) { S.talent = r.data; flash("Changed to " + kind + ".", true); if (/^(CV|LinkedIn PDF)$/.test(kind)) loadRoles(true); }
        else flash((r && r.error) || "Couldn't change that.", false);
      });
    }
  });
  // Dropping a file on Documents uploads it. A near miss anywhere on the panel does nothing, rather
  // than letting Chrome open the file over the LinkedIn page.
  ["dragover", "drop"].forEach((ev) => root.addEventListener(ev, (e) => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault(); e.stopPropagation();
    const zone = e.target.closest("[data-drop]");
    wrap.querySelectorAll("[data-drop]").forEach((z) => z.classList.toggle("over", ev === "dragover" && z === zone));
    if (ev !== "drop" || !zone) return;
    if (e.dataTransfer.files.length > 1) flash("One file at a time, please.", false); else upload(e.dataTransfer.files[0], zone.getAttribute("data-drop"));
  }));
  root.addEventListener("dragleave", (e) => { const z = e.target.closest && e.target.closest("[data-drop]"); if (z && !z.contains(e.relatedTarget)) z.classList.remove("over"); });
  function pick(how, accept) { pickFor = { how, id: S.talent ? S.talent.id : "" }; picker.accept = accept; picker.value = ""; picker.click(); }
  picker.addEventListener("change", () => {
    if (!picker.files[0]) return;
    // Moved to somebody else's profile while choosing: never file it under the wrong person.
    if (!S.talent || S.talent.id !== pickFor.id) { flash("You've moved to another profile, so the file wasn't saved.", false); return; }
    upload(picker.files[0], pickFor.how);
  });
  async function homeSearch() {
    const q = S.query.trim(), box = () => root.getElementById("gs-list");
    if (q.length < 2) { if (box()) box().hidden = true; return; }
    const r = await api("GET", "/search?q=" + encodeURIComponent(q));
    if (q !== S.query.trim() || !box()) return;
    box().hidden = false;
    box().innerHTML = r && r.ok ? window.RadarHome.hits(r.data, { radarUrl: r.radarUrl, q: q }) : "<p>Couldn't search just now.</p>";
  }
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && S.pdfMenu) { closeMenu(); const m = root.getElementById("rp-pdfbtn"); if (m) m.focus(); return; }
    if (e.target.id !== "gs") return;
    const l = root.getElementById("gs-list"), a = l && !l.hidden && (l.querySelector(".gs-all") || l.querySelector("a")); // a question opens the full search, a name opens the first person
    if (e.key === "Escape") { S.query = ""; e.target.value = ""; if (l) l.hidden = true; } else if (e.key === "Enter" && a) a.click();
  });
  // Keep LinkedIn's keyboard shortcuts from firing while typing in the panel.
  ["keydown", "keyup", "keypress"].forEach((ev) => root.addEventListener(ev, (e) => e.stopPropagation()));

  // ---------- follow LinkedIn's in-page navigation ----------
  let lastKey = "";
  function tick() {
    if (cutOff()) return;
    const pg = pageType();
    const key = pg ? pg.type + ":" + (pg.slug || pg.key) : "";
    if (key !== lastKey) {
      lastKey = key;
      S.page = pg;
      S.edits = {};
      refresh();
    } else if (pg && pg.type === "messaging" && !S.person && !S.loading) {
      refresh(); // conversation content arrived late
    } else if (S.talent && S.mode === "talent" && S.view === "person" && !S.busy && isOpen()) {
      // A chat was opened, closed, or has new messages: offer to save them.
      const was = JSON.stringify(S.thread), now = openThread();
      if (JSON.stringify(now) !== was) { S.thread = now; render(); }
    }
  }
  // Your saved choices first, so the panel opens the way you left it.
  chrome.storage.local.get({ panelOpen: true, panelWide: false, mode: "clients" }).then((v) => {
    S.open = v.panelOpen; S.wide = v.panelWide; S.mode = S.lastMode = v.mode === "talent" ? "talent" : "clients";
    timer = setInterval(tick, 800);
    tick();
  });
})();
