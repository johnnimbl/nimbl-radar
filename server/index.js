require("dotenv").config();
const fs = require("fs");
const path = require("path");
const express = require("express");
const passport = require("passport");
const { pool } = require("./db");
const { buildSession } = require("./session");
const { getState, putState, leadHistory } = require("./state");
const { emailOf, isOwner, requireOwner, actorPool, testUser } = require("./actor");
const objections = require("../public/objections");
const { listPlaybook, upsertPlaybookItem, deletePlaybookItem } = require("./playbook");
const { listFiles, saveFile, getFile, deleteFile, MAX_FILE_BYTES } = require("./files");
const { listJds, getJd, createJd, updateJd, deleteJd, snapshotJd } = require("./jds");
const { setRoleClosed, promoteRole } = require("./roles");
const { findEmail } = require("./emailfinder");
const calllink = require("./calllink");
const companyli = require("./companyli");
const { renderJobDescriptionPdf, renderProfilePdf } = require("./jdpdf");
const talent = require("./talent");
const screening = require("./screening");
const { extractText, readCandidate } = require("./textextract");
const posts = require("./posts");
const { saveWarmRoute } = require("./warmroute");
const backup = require("./backup");
const calendar = require("./calendar");
const tagging = require("./tags");
const talentSearch = require("./talentsearch");
const searches = require("./searches");
const ext = require("./ext");
const crypto = require("crypto");
const { configurePassport, ensureAuthenticated, googleLoginEnabled, ALLOWED_DOMAIN, isAllowedEmail } = require("./auth");

const app = express();
app.set("trust proxy", 1); // Render terminates TLS upstream; needed for secure cookies
app.use(express.json({ limit: "5mb" }));

// --- Security headers ------------------------------------------------------------
// Pages may only load their own scripts (no inline or third-party scripts), can't be framed by
// other sites, and browsers are told to always use HTTPS. API and PDF responses skip the page
// policy so Chrome's PDF viewer keeps working.
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(self), geolocation=(), payment=()",
  });
  if (req.secure) res.set("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  if (!req.path.startsWith("/api/")) {
    res.set("Content-Security-Policy", [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: https:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self' https://accounts.google.com",
      "object-src 'none'",
    ].join("; "));
  }
  next();
});

// --- Optional shared-password protection -----------------------------------
// Legacy stopgap, kept for local/dev use. If Google sign-in is configured
// (below) it supersedes this — leave APP_USER/APP_PASSWORD unset once Google
// login is on.
if (process.env.APP_USER && process.env.APP_PASSWORD) {
  app.use((req, res, next) => {
    const header = req.headers.authorization || "";
    const [scheme, encoded] = header.split(" ");
    if (scheme === "Basic" && encoded) {
      const [user, pass] = Buffer.from(encoded, "base64").toString().split(":");
      if (user === process.env.APP_USER && pass === process.env.APP_PASSWORD) return next();
    }
    res.set("WWW-Authenticate", 'Basic realm="Nimbl Radar"');
    res.status(401).send("Authentication required.");
  });
}

// --- Google sign-in ----------------------------------------------------------
// Restricted to accounts on ALLOWED_DOMAIN (see server/auth.js). Skipped
// entirely if GOOGLE_CLIENT_ID/SECRET aren't set, so local dev stays simple.
configurePassport();
app.use(buildSession(pool));
app.use(passport.initialize());
app.use(passport.session());

app.get("/auth/login", (req, res) => {
  if (req.isAuthenticated && req.isAuthenticated()) return res.redirect("/");
  res.sendFile(path.join(__dirname, "..", "public", "login.html"));
});

app.get("/auth/google", passport.authenticate("google", { scope: ["profile", "email"] }));

app.get(
  "/auth/google/callback",
  passport.authenticate("google", { failureRedirect: "/auth/login?error=domain", keepSessionInfo: true }),
  (req, res) => {
    ext.recordUser(pool, req.user).catch((err) => console.error("recordUser:", err.message));
    // Signing in from the extension's "Sign in with Google" lands back on the connect page.
    const back = req.session && req.session.returnTo;
    if (req.session) delete req.session.returnTo;
    res.redirect(back && /^\/ext\/connect(\?|$)/.test(back) ? back : "/");
  }
);

app.post("/auth/logout", (req, res) => {
  req.logout(() => res.redirect("/auth/login"));
});

app.get("/auth/me", (req, res) => {
  if (!googleLoginEnabled) {
    const t = testUser(req);
    return res.json({ enabled: false, user: t || null, isOwner: isOwner(req) });
  }
  if (req.isAuthenticated && req.isAuthenticated()) {
    if (req.session && !req.session.userRecorded2) { // "2": re-save once, photo links used to be cut off
      req.session.userRecorded2 = true;
      ext.recordUser(pool, req.user).catch((err) => console.error("recordUser:", err.message));
    }
    return res.json({ enabled: true, user: req.user, isOwner: isOwner(req) });
  }
  res.status(401).json({ enabled: true, user: null });
});

app.get("/", ensureAuthenticated, (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "index.html"));
});

app.get("/api/state", ensureAuthenticated, async (req, res) => {
  try {
    res.json(await getState(pool));
    // Using the app is what wakes it on Render's free tier, so check for a due weekly backup here.
    backup.backupIfDue(pool).catch((err) => console.error("Weekly backup failed:", err.message));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load state." });
  }
});

// --- Chrome extension: keys (managed in Radar) and the key-authenticated API ----
app.get("/api/extension-keys", ensureAuthenticated, async (req, res) => {
  try {
    // The owner sees and can revoke everyone's keys; everyone else only their own.
    const all = await ext.listKeys(pool);
    const me = emailOf(req);
    res.json({ items: isOwner(req) ? all : all.filter((k) => String(k.createdBy || "").toLowerCase() === me) });
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to load keys." }); }
});
app.post("/api/extension-keys", ensureAuthenticated, async (req, res) => {
  try { res.json({ key: await ext.createKey(pool, (req.body || {}).label, emailOf(req)) }); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to create a key." }); }
});
app.delete("/api/extension-keys/:id", ensureAuthenticated, async (req, res) => {
  try {
    if (!isOwner(req)) {
      const mine = (await ext.listKeys(pool)).some((k) => String(k.id) === String(req.params.id) && String(k.createdBy || "").toLowerCase() === emailOf(req));
      if (!mine) return res.status(403).json({ error: "You can only revoke your own keys." });
    }
    await ext.revokeKey(pool, req.params.id); res.json({ ok: true });
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to revoke the key." }); }
});
const extCandidate = require("./extcandidate");
const hiring = require("./hiring");
const nimblcv = require("./nimblcv");
const decodeName = (n) => { try { return decodeURIComponent(String(n || "")); } catch (e) { return String(n || ""); } };
const extApi = express.Router();
extApi.use(ext.keyAuth(pool));
const as = (req) => actorPool(pool, req.extUser || "");
const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Something went wrong in Radar." });
  }
};
extApi.get("/ping", wrap(async (req) => ({ ok: true, user: req.extUser })));
extApi.get("/lookup", wrap((req) => ext.lookup(as(req), req.query)));
extApi.get("/home", wrap(async (req) => {
  const [base, more] = await Promise.all([ext.home(pool, { me: req.query.scope === "me" ? req.extUser : "" }), extCandidate.home(pool)]);
  return Object.assign(base, more);
}));
extApi.get("/search", wrap((req) => extCandidate.search(pool, req.query.q, req.extUser)));
extApi.get("/talent/:id", wrap(async (req) => {
  const t = await extCandidate.journey(pool, req.params.id);
  if (!t) throw Object.assign(new Error("That candidate isn't in Radar any more."), { status: 404 });
  return t;
}));
extApi.post("/talent/:id/messages", wrap((req) => extCandidate.saveMessages(as(req), req.params.id, req.body)));
extApi.post("/talent/:id/notes", wrap((req) => extCandidate.addNote(as(req), req.params.id, req.body)));
extApi.put("/talent/:id/tags", wrap(async (req) => { await tagging.setTag(as(req), "talent", req.params.id, req.body); return extCandidate.journey(pool, req.params.id); }));
extApi.put("/talent/:id/about", wrap((req) => extCandidate.setAbout(as(req), req.params.id, req.body)));
extApi.post("/talent/:id/files", express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES + 1024 }), wrap((req) =>
  extCandidate.addFile(as(req), req.params.id, { name: decodeName(req.get("X-File-Name")), kind: String(req.query.kind || ""), body: req.body, email: req.extUser })));
extApi.put("/talent-files/:id", wrap(async (req) => extCandidate.journey(pool, await extCandidate.setFileKind(as(req), req.params.id, (req.body || {}).kind))));
// Their LinkedIn PDF (or the profile written in Radar) on the Nimbl letterhead. ?v=named adds their name and employers.
extApi.get("/talent/:id/nimbl.pdf", async (req, res) => {
  try {
    const out = await nimblcv.nimblPdf(pool, req.params.id, { named: req.query.v === "named", email: req.extUser || "john@nimbl.ai" });
    if (!out.pdf) return res.status(out.status).json({ error: out.error });
    res.set({ "Content-Type": "application/pdf", "Content-Length": String(out.pdf.length), "Cache-Control": "private, no-store", "X-File-Name": encodeURIComponent(out.name) });
    res.end(out.pdf);
  } catch (err) { console.error(err); res.status(500).json({ error: "Radar couldn't build that PDF." }); }
});
extApi.post("/talent/:id/jobs", wrap(async (req) => { const b = req.body || {}; await hiring.assign(as(req), req.params.id, b.matchId ? { matchId: b.matchId } : { leadId: b.leadId, url: b.url, jobTitle: b.jobTitle, score: b.score, reasons: b.reasons, gaps: b.gaps }); return extCandidate.journey(pool, req.params.id); }));
extApi.put("/jobs/:id", wrap(async (req) => extCandidate.journey(pool, (await hiring.change(as(req), req.params.id, { stage: (req.body || {}).stage })).id)));
extApi.post("/talent/:id/roles", wrap((req) => extCandidate.markRole(as(req), req.params.id, req.body)));
extApi.delete("/talent/:id/notes/:noteId", wrap((req) => extCandidate.deleteNote(as(req), req.params.id, req.params.noteId)));
extApi.delete("/talent/:id/files/:fileId", wrap((req) => extCandidate.deleteFile(as(req), req.params.id, req.params.fileId)));
extApi.post("/role-suggestions", wrap((req) => extCandidate.suggestRoles(pool, req.body)));
extApi.get("/me", wrap((req) => ext.me(pool, req.extUser, req.extKeyId, isOwner(req))));
extApi.get("/profile", wrap((req) => ext.profile(pool, req.extUser, req.extKeyId, isOwner(req))));
// Sign out: revoke the key this browser is using.
extApi.delete("/key", wrap(async (req) => ({ ok: await ext.revokeOwnKey(pool, req.extUser, req.extKeyId) })));
// Disconnect another of your browsers.
extApi.delete("/keys/:id", wrap(async (req) => {
  const ok = await ext.revokeOwnKey(pool, req.extUser, req.params.id);
  if (!ok) throw Object.assign(new Error("That browser isn't connected to your account."), { status: 404 });
  return { ok };
}));
extApi.get("/leads", wrap(async (req) => ({ items: await ext.searchLeads(pool, req.query.q) })));
extApi.post("/contacts", wrap((req) => ext.addContact(as(req), req.body || {})));
extApi.post("/contacts/:id/checked", wrap((req) => ext.markChecked(as(req), req.params.id)));
extApi.post("/activities", wrap((req) => ext.logActivity(as(req), req.body || {})));
// Saved answers that fit what a client just wrote. The message is only looked at, never stored or logged here.
extApi.post("/answers", wrap(async (req) => ({ items: objections.match(String((req.body || {}).text || ""), await listPlaybook(pool)) })));
extApi.post("/notes", wrap((req) => ext.addNote(as(req), req.body || {})));
// Save the LinkedIn profile on screen as a candidate in Talent.
extApi.post("/talent", async (req, res) => {
  try {
    const b = req.body || {};
    const out = await talent.createTalent(as(req), {
      name: b.name, headline: b.headline, location: b.location, linkedin: b.linkedin,
      sourceText: nimblcv.ownText(b.profileText), source: "LinkedIn (Chrome extension)", notes: b.notes,
    });
    if (out.error) return res.status(out.status).json({ error: out.error, existingId: out.existingId || "" });
    res.json(await extCandidate.journey(pool, out.talent.id));
  } catch (err) { console.error(err); res.status(500).json({ error: "Couldn't save the candidate." }); }
});
extApi.post("/job-descriptions", wrap(async (req) => {
  const b = req.body || {};
  const lead = await pool.query("select id from leads where id = $1", [String(b.leadId || "")]);
  if (!lead.rows.length) throw Object.assign(new Error("Pick a company in Radar first."), { status: 400 });
  return createJd(as(req), b.leadId, { sourceUrl: b.sourceUrl, sourceText: b.sourceText }, { email: req.extUser || "" });
}));
extApi.get("/job-descriptions/:id/pdf", async (req, res) => {
  try {
    const jd = await getJd(pool, req.params.id);
    if (!jd) return res.status(404).json({ error: "Job description not found." });
    const pdf = await renderJobDescriptionPdf(jd);
    res.set({ "Content-Type": "application/pdf", "Content-Length": String(pdf.length), "Cache-Control": "private, no-store" });
    res.end(pdf);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to build the PDF." }); }
});
app.use("/api/ext", extApi);

// --- "Sign in with Google" for the Chrome extension -------------------------------
// The extension opens /ext/connect?ext=<extension id>. After the normal Radar sign-in, the person
// clicks Connect; the page creates a key for them and hands it straight to the extension
// (chrome.runtime.sendMessage, allowed by the extension's externally_connectable list).
app.get("/ext/connect", (req, res, next) => {
  if (googleLoginEnabled && !(req.isAuthenticated && req.isAuthenticated()) && req.session) {
    req.session.returnTo = req.originalUrl; // come back here after Google sign-in
  }
  next();
}, ensureAuthenticated, (req, res) => res.sendFile(path.join(__dirname, "..", "public", "ext-connect.html")));
app.post("/api/extension-keys/connect", ensureAuthenticated, async (req, res) => {
  if (!/application\/json/.test(req.headers["content-type"] || "")) return res.status(400).json({ error: "Bad request." });
  try {
    const email = emailOf(req);
    const key = await ext.createKey(pool, "Chrome · signed in with Google", email);
    res.json({ key, user: { email, name: (req.user && req.user.name) || "" } });
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to connect the extension." }); }
});

// --- Backups (Google Drive + download) ----------------------------------------
app.get("/auth/drive", ensureAuthenticated, requireOwner, (req, res) => {
  if (!backup.driveConfigured()) return res.status(400).send("Google sign-in isn't configured on this server.");
  const state = crypto.randomBytes(16).toString("hex");
  req.session.driveState = state;
  req.session.save(() => res.redirect(backup.authUrl(state, req.user && req.user.email)));
});
app.get("/auth/drive/callback", ensureAuthenticated, requireOwner, async (req, res) => {
  const expected = req.session && req.session.driveState;
  if (req.session) delete req.session.driveState;
  if (req.query.error) return res.redirect("/?backup=" + encodeURIComponent("cancelled"));
  if (!expected || req.query.state !== expected || !req.query.code) return res.redirect("/?backup=" + encodeURIComponent("error:Sign-in link expired, try again"));
  try {
    await backup.finishConnect(pool, String(req.query.code));
    await backup.runBackup(pool, "first");
    res.redirect("/?backup=connected");
  } catch (err) {
    console.error(err);
    res.redirect("/?backup=" + encodeURIComponent("error:" + String(err.message || err).slice(0, 160)));
  }
});
app.get("/api/backup/status", ensureAuthenticated, async (req, res) => {
  try { res.json(await backup.status(pool)); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to read backup status." }); }
});
app.post("/api/backup/run", ensureAuthenticated, async (req, res) => {
  try { res.json(await backup.runBackup(pool, "manual")); } catch (err) { console.error(err); res.status(500).json({ error: String(err.message || err) }); }
});
app.post("/api/backup/disconnect", ensureAuthenticated, requireOwner, async (req, res) => {
  try { await backup.disconnect(pool); res.json({ ok: true }); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to disconnect." }); }
});
app.get("/api/backup/download", ensureAuthenticated, async (req, res) => {
  try {
    const data = await backup.buildBackup(pool);
    const name = "Nimbl Radar backup " + data.exportedAt.slice(0, 10) + ".json";
    res.set({ "Content-Type": "application/json", "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(name), "Cache-Control": "private, no-store" });
    res.send(JSON.stringify(data));
  } catch (err) { console.error(err); res.status(500).send("Failed to build the backup."); }
});

app.put("/api/state", ensureAuthenticated, async (req, res) => {
  try {
    const result = await putState(pool, req.body || {}, { actor: emailOf(req), isOwner: isOwner(req) });
    const fresh = await getState(pool);
    fresh.conflicts = result.conflicts || [];
    res.json(fresh);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to save state." });
  }
});

app.get("/api/playbook", ensureAuthenticated, async (req, res) => {
  try {
    res.json(await listPlaybook(pool));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load the playbook." });
  }
});

app.put("/api/playbook/:id", ensureAuthenticated, async (req, res) => {
  try {
    const ok = await upsertPlaybookItem(pool, { ...(req.body || {}), id: req.params.id });
    if (!ok) return res.status(400).json({ error: "Invalid playbook item." });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to save the playbook item." });
  }
});

app.delete("/api/playbook/:id", ensureAuthenticated, async (req, res) => {
  try {
    await deletePlaybookItem(pool, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete the playbook item." });
  }
});

// --- Uploaded files ------------------------------------------------------------
app.get("/api/files", ensureAuthenticated, async (req, res) => {
  try {
    res.json(await listFiles(pool));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load files." });
  }
});

// The browser sends the raw file as the request body; its name travels in a header so it
// stays out of URLs and request logs.
app.post(
  "/api/leads/:id/files",
  ensureAuthenticated,
  express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES + 1024 }),
  async (req, res) => {
    try {
      const out = await saveFile(pool, {
        leadId: req.params.id,
        contactId: req.query.contactId,
        rawName: req.get("X-File-Name"),
        body: req.body,
        uploadedBy: emailOf(req),
      });
      if (out.error) return res.status(out.status).json({ error: out.error });
      res.json(out.file);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Failed to save the file." });
    }
  }
);

app.get("/api/files/:id", ensureAuthenticated, async (req, res) => {
  try {
    const f = await getFile(pool, req.params.id);
    if (!f) return res.status(404).send("File not found.");
    res.set({
      "Content-Type": f.contentType,
      "Content-Length": String(f.data.length),
      "Content-Disposition": (f.inline ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(f.name),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
    res.end(f.data);
  } catch (err) {
    console.error(err);
    res.status(500).send("Failed to load the file.");
  }
});

app.delete("/api/files/:id", ensureAuthenticated, async (req, res) => {
  try {
    await deleteFile(pool, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete the file." });
  }
});

// --- New-role alerts (written by the daily scan for companies in the CRM) ------
app.post("/api/role-alerts/:id/seen", ensureAuthenticated, async (req, res) => {
  try {
    await pool.query("update role_alerts set seen_at = coalesce(seen_at, now()) where id = $1", [String(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update the alert." });
  }
});

// Mark a role closed (or open again). alertId "" is the role the company was saved with.
app.post("/api/reply-suggestions/:id/:how(confirmed|dismissed)", ensureAuthenticated, async (req, res) => {
  try {
    const r = await pool.query("update reply_suggestions set status = $2, decided_at = now(), decided_by = $3 where id = $1 and status = 'pending' returning id",
      [String(req.params.id), req.params.how, emailOf(req)]);
    res.json({ ok: true, updated: r.rowCount });
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to update the reply." }); }
});

app.put("/api/leads/:id/warm-route", ensureAuthenticated, async (req, res) => {
  try {
    const r = await saveWarmRoute(pool, req.params.id, req.body, emailOf(req));
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.json(r);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to save the warm route." }); }
});

app.post("/api/leads/:id/roles/closed", ensureAuthenticated, async (req, res) => {
  try {
    const b = req.body || {};
    res.json(await setRoleClosed(actorPool(pool, emailOf(req)), req.params.id, String(b.alertId || ""), b.closed !== false));
  } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to update the role." });
  }
});

// Make a role found since the company's main role.
app.post("/api/leads/:id/roles/promote", ensureAuthenticated, async (req, res) => {
  try {
    res.json(await promoteRole(actorPool(pool, emailOf(req)), req.params.id, String((req.body || {}).alertId || "")));
  } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to change the main role." });
  }
});

// Find a contact's work email: the company website, then Hunter, then labelled guesses.
app.post("/api/contacts/:id/find-email", ensureAuthenticated, async (req, res) => {
  try {
    const b = req.body || {};
    res.json(await findEmail(actorPool(pool, emailOf(req)), req.params.id, { replace: b.replace === true }));
  } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to look up the email." });
  }
});

app.post("/api/leads/:id/role-alerts/seen", ensureAuthenticated, async (req, res) => {
  try {
    await pool.query("update role_alerts set seen_at = now() where lead_id = $1 and seen_at is null", [String(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update the alerts." });
  }
});

// --- Change history for one company (audit_log) --------------------------------
app.get("/api/leads/:id/history", ensureAuthenticated, async (req, res) => {
  try { res.json({ items: await leadHistory(pool, req.params.id) }); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to load the history." }); }
});

// --- Job descriptions (Nimbl letterhead PDFs) -----------------------------------
app.get("/api/job-descriptions", ensureAuthenticated, async (req, res) => {
  try { res.json({ items: await listJds(pool) }); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to load job descriptions." }); }
});
app.post("/api/leads/:id/job-descriptions", ensureAuthenticated, async (req, res) => {
  try {
    const lead = await pool.query("select id from leads where id = $1", [String(req.params.id)]);
    if (!lead.rows.length) return res.status(404).json({ error: "Lead not found." });
    res.json(await createJd(actorPool(pool, emailOf(req)), req.params.id, req.body || {}, { email: emailOf(req) }));
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to save the job description." }); }
});
app.post("/api/job-descriptions/:id/snapshot", ensureAuthenticated, async (req, res) => {
  try {
    const out = await snapshotJd(actorPool(pool, emailOf(req)), req.params.id);
    if (!out) return res.status(404).json({ error: "Job description not found." });
    res.json(out);
  } catch (err) { console.error(err); res.status(500).json({ error: "Couldn't read the posting." }); }
});
app.put("/api/job-descriptions/:id", ensureAuthenticated, async (req, res) => {
  try {
    const jd = await updateJd(actorPool(pool, emailOf(req)), req.params.id, req.body || {});
    if (!jd) return res.status(404).json({ error: "Job description not found." });
    res.json(jd);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to save the job description." }); }
});
app.delete("/api/job-descriptions/:id", ensureAuthenticated, async (req, res) => {
  try { await deleteJd(actorPool(pool, emailOf(req)), req.params.id); res.json({ ok: true }); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to delete the job description." }); }
});
async function sendJdPdf(req, res, id) {
  try {
    const jd = await getJd(pool, id);
    if (!jd) return res.status(404).send("Job description not found.");
    const pdf = await renderJobDescriptionPdf(jd);
    const name = "Nimbl.ai - " + ((jd.content && jd.content.title) || "Job description").replace(/[\\/:*?"<>|]+/g, " ").trim() + ".pdf";
    res.set({
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.length),
      "Content-Disposition": (req.query.download ? "attachment" : "inline") + "; filename*=UTF-8''" + encodeURIComponent(name),
      "Cache-Control": "private, no-store",
    });
    res.end(pdf);
  } catch (err) { console.error(err); res.status(500).send("Failed to build the PDF."); }
}
app.get("/api/job-descriptions/:id/pdf", ensureAuthenticated, (req, res) => sendJdPdf(req, res, req.params.id));

// --- Agent drafts (written by the morning scan; never sent by the app) ---------
// --- Screening sheets (server/screening.js) --------------------------------------
const screen = (fn) => async (req, res) => {
  try { res.json(await fn(req, actorPool(pool, emailOf(req)))); } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Something went wrong with that screening sheet." });
  }
};
const pull = () => calendar.pullTranscripts(pool).catch((err) => console.error("Transcripts:", err.message)); // in the background
app.get("/api/screenings", ensureAuthenticated, screen((req, db) => { pull(); return screening.list(db); }));
app.post("/api/screenings/:id/transcript", ensureAuthenticated, screen(async (req, db) => { const said = await calendar.pullOne(db, req.params.id); return { said, sheet: await screening.get(db, req.params.id) }; }));
app.delete("/api/screenings/:id/transcript", ensureAuthenticated, screen((req, db) => screening.forgetTranscript(db, req.params.id)));
app.get("/api/screenings/:id", ensureAuthenticated, screen((req, db) => screening.get(db, req.params.id)));
app.get("/api/screenings/:id/link", ensureAuthenticated, screen((req, db) => calllink.current(db, req.params.id)));
app.post("/api/screenings/:id/link", ensureAuthenticated, screen((req, db) => calllink.create(db, req.params.id, emailOf(req))));
app.delete("/api/screenings/:id/link", ensureAuthenticated, screen((req, db) => calllink.off(db, req.params.id)));
// The page behind that link: no sign-in, and nothing but the one sheet.
const guest = (fn) => async (req, res) => {
  res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
  if (calllink.limited(req.ip)) return res.status(429).json({ error: "Too many tries. Wait ten minutes and open the link again." });
  try { res.json(await fn(req, req.get("x-call-key"))); } catch (err) {
    if (err.status === 404) calllink.missed(req.ip);
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "That didn't save. Try again." });
  }
};
app.get(["/c", "/call"], (req, res) => { res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" }); 
  const origin = (process.env.PUBLIC_URL || req.protocol + "://" + req.get("host")).replace(/\/+$/, "").replace(/["<>&]/g, "");
  res.type("html").send(fs.readFileSync(path.join(__dirname, "..", "public", "call.html"), "utf8").replace("{{origin}}", origin));
});
app.get("/api/call", guest((req, key) => calllink.read(pool, key)));
const guestFile = (send) => async (req, res) => {
  res.set({ "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" });
  if (calllink.limited(req.ip)) return res.status(429).send("Too many tries. Wait ten minutes and open the link again.");
  try { await send(req, res); } catch (err) {
    if (err.status === 404) calllink.missed(req.ip); else if (!err.status) console.error(err);
    res.status(err.status || 500).send(err.status ? err.message : "That didn't open. Try again.");
  }
};
app.get("/api/call/jd/:key", guestFile(async (req, res) => sendJdPdf(req, res, await calllink.jdOf(pool, req.params.key))));
app.get("/api/call/file/:id/:key", guestFile(async (req, res) => sendTalentFile(req, res, await calllink.fileOf(pool, req.params.id, req.params.key))));
app.put("/api/call", guest((req, key) => calllink.write((who) => actorPool(pool, who), pool, key, req.body)));
app.post("/api/screenings", ensureAuthenticated, screen((req, db) => screening.create(db, req.body || {}, emailOf(req))));
app.put("/api/screenings/:id", ensureAuthenticated, screen((req, db) => screening.update(db, req.params.id, req.body || {})));
app.post("/api/screenings/:id/apply", ensureAuthenticated, screen((req, db) => screening.apply(db, req.params.id, (req.body || {}).keys)));
app.post("/api/screenings/:id/review", ensureAuthenticated, screen((req, db) => screening.review(db, req.params.id, emailOf(req))));
app.post("/api/screenings/:id/reopen", ensureAuthenticated, screen((req, db) => screening.reopen(db, req.params.id)));
app.delete("/api/screenings/:id", ensureAuthenticated, screen((req, db) => screening.remove(db, req.params.id)));

// --- Calendar (server/calendar.js): each person connects their own Google Calendar ---
app.get("/auth/calendar", ensureAuthenticated, (req, res) => {
  if (!calendar.configured()) return res.status(400).send("Google sign-in isn't configured on this server.");
  const state = crypto.randomBytes(16).toString("hex");
  const tid = /^[A-Za-z0-9_-]{1,80}$/.test(String(req.query.candidate || "")) ? String(req.query.candidate) : "";
  req.session.calendarState = { state, tid };
  req.session.save(() => res.redirect(calendar.authUrl(state, emailOf(req))));
});
app.get("/auth/calendar/callback", ensureAuthenticated, async (req, res) => {
  const want = (req.session && req.session.calendarState) || {};
  if (req.session) delete req.session.calendarState;
  const back = (r) => res.redirect("/?calendar=" + encodeURIComponent(r) + "#talent/calendar" + (want.tid ? "/" + want.tid : ""));
  if (req.query.error) return back("cancelled");
  if (!want.state || req.query.state !== want.state || !req.query.code) return back("error:The sign-in link expired. Try again.");
  try { await calendar.finishConnect(pool, emailOf(req), String(req.query.code), isAllowedEmail); back("connected"); } catch (err) {
    console.error("Calendar connect:", err.message);
    back("error:" + (err.status ? err.message : "Google didn't finish connecting. Try again."));
  }
});
const cal = (fn) => async (req, res) => {
  try { res.set("Cache-Control", "private, no-store"); res.json(await fn(req, actorPool(pool, emailOf(req)), emailOf(req))); } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Something went wrong with the calendar.", code: err.code || "" });
  }
};
app.get("/api/calendar", ensureAuthenticated, cal((req, db, who) => calendar.week(db, who, { start: String(req.query.start || ""), person: String(req.query.person || "") })));
app.get("/api/calendar/status", ensureAuthenticated, cal((req, db, who) => calendar.status(db, who)));
app.get("/api/calendar/candidate/:id", ensureAuthenticated, cal((req, db) => calendar.candidate(db, req.params.id)));
app.post("/api/calendar/book", ensureAuthenticated, cal((req, db, who) => calendar.book(db, who, req.body)));
app.post("/api/calendar/disconnect", ensureAuthenticated, cal(async (req, db, who) => { await calendar.disconnect(db, who); return { ok: true }; }));

// --- Talent (candidates and the roles they match) --------------------------------
app.get("/api/talent", ensureAuthenticated, async (req, res) => {
  try { res.json({ items: await talent.listTalent(pool) }); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to load talent." }); }
});
const tagged = (fn) => async (req, res) => {
  try { res.json(await fn(req, actorPool(pool, emailOf(req)))); } catch (err) { if (!err.status) console.error(err); res.status(err.status || 500).json({ error: err.status ? err.message : "Something went wrong. Try again." }); }
};
app.post("/api/talent/search", ensureAuthenticated, tagged(async (req) => {
  const r = await talentSearch.find(pool, req.body, emailOf(req)), q = (req.body || {}).q;
  // Keeping the list of recent searches must never get in the way of the search.
  if (q && !Array.isArray(req.body.filters) && r.filters.length) await searches.log(pool, emailOf(req), q, r.items.length).catch((err) => console.error("Search not remembered:", err.message));
  return r;
}));
app.get("/api/talent-searches", ensureAuthenticated, tagged((req) => searches.list(pool, emailOf(req))));
app.put("/api/talent-searches/saved", ensureAuthenticated, tagged((req) => searches.save(pool, emailOf(req), (req.body || {}).items)));
app.delete("/api/talent-searches", ensureAuthenticated, tagged((req) => searches.forget(pool, emailOf(req), (req.body || {}).q || "")));
app.get("/api/tags", ensureAuthenticated, tagged(async () => ({ leads: await tagging.edits(pool, "lead") })));
app.put("/api/tags/talent/:id", ensureAuthenticated, tagged(async (req, db) => { await tagging.setTag(db, "talent", req.params.id, req.body); return talent.getTalent(pool, req.params.id); }));
app.put("/api/tags/lead/:id", ensureAuthenticated, tagged(async (req, db) => { await tagging.setTag(db, "lead", req.params.id, req.body); return { leads: await tagging.edits(pool, "lead") }; }));
app.put("/api/talent/:id", ensureAuthenticated, async (req, res) => {
  try {
    const t = await talent.updateTalent(actorPool(pool, emailOf(req)), req.params.id, req.body || {});
    if (!t) return res.status(404).json({ error: "Candidate not found." });
    res.json(t);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to save the candidate." }); }
});
app.delete("/api/talent/:id", ensureAuthenticated, async (req, res) => {
  try {
    const out = await talent.eraseTalent(actorPool(pool, emailOf(req)), req.params.id);
    if (!out.ok) return res.status(out.status).json({ error: out.error });
    res.json(out);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to delete the candidate. Nothing was removed." }); }
});
app.post("/api/talent-matches/:id/:how(suggested|added|dismissed)", ensureAuthenticated, async (req, res) => {
  try {
    const t = await talent.setMatch(actorPool(pool, emailOf(req)), req.params.id, req.params.how, (req.body || {}).candidateId || "");
    if (!t) return res.status(404).json({ error: "Match not found." });
    res.json(t);
  } catch (err) { console.error(err); res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to update the match." }); }
});
// People on jobs (server/hiring.js). Each answers with the person as they now stand.
app.post("/api/talent/:id/jobs", ensureAuthenticated, tagged((req, db) => hiring.assign(db, req.params.id, req.body)));
// Open jobs that could suit them, worked out on the spot (the same rules as the Chrome extension).
app.get("/api/talent/:id/job-ideas", ensureAuthenticated, async (req, res) => {
  try { res.json(await extCandidate.suggestRoles(pool, { talentId: req.params.id })); }
  catch (err) { if (!err.status) console.error(err); res.status(err.status || 500).json({ error: err.status ? err.message : "Couldn't look for jobs." }); }
});
app.get("/api/leads/:id/people-ideas", ensureAuthenticated, tagged((req) => extCandidate.suggestPeople(pool, req.params.id)));
app.post("/api/talent/:id/job-ideas/not", ensureAuthenticated, tagged(async (req, db) => { await extCandidate.markRole(db, req.params.id, { ...req.body, how: "dismissed" }); return talent.getTalent(db, req.params.id); }));
app.put("/api/jobs/:id", ensureAuthenticated, tagged((req, db) => hiring.change(db, req.params.id, req.body)));
app.post("/api/jobs/:id/notes", ensureAuthenticated, tagged((req, db) => hiring.note(db, req.params.id, req.body)));
app.delete("/api/jobs/:id", ensureAuthenticated, tagged((req, db) => hiring.unassign(db, req.params.id)));
app.post("/api/talent/:id/activities", ensureAuthenticated, async (req, res) => {
  try {
    const t = await talent.addActivity(actorPool(pool, emailOf(req)), req.params.id, req.body || {});
    if (!t) return res.status(404).json({ error: "Candidate not found." });
    res.json(t);
  } catch (err) { if (!err.status) console.error(err); res.status(err.status || 500).json({ error: err.status ? err.message : "Failed to log that." }); }
});
app.put("/api/talent-activities/:id", ensureAuthenticated, async (req, res) => {
  try {
    const t = await talent.pinActivity(actorPool(pool, emailOf(req)), req.params.id, (req.body || {}).pinned === true);
    if (!t) return res.status(404).json({ error: "That entry no longer exists." });
    res.json(t);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to update that entry." }); }
});
// Add a candidate by hand (Talent tab), optionally from a CV or LinkedIn PDF read by /api/talent/read.
app.post("/api/talent", ensureAuthenticated, async (req, res) => {
  try {
    const out = await talent.createTalent(actorPool(pool, emailOf(req)), req.body || {});
    if (out.error) return res.status(out.status).json({ error: out.error, existingId: out.existingId || "" });
    res.json(out.talent);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to add the candidate." }); }
});
// Reads a CV or LinkedIn PDF and proposes the candidate's details; nothing is stored.
app.post(
  "/api/talent/read",
  ensureAuthenticated,
  express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES + 1024 }),
  async (req, res) => {
    try {
      let name = String(req.get("X-File-Name") || "");
      try { name = decodeURIComponent(name); } catch (e) { /* keep as sent */ }
      const out = await readCandidate(name, req.body);
      if (out.error) return res.status(out.status).json({ error: out.error });
      const existingId = out.fields.linkedin ? await talent.findByLinkedin(pool, out.fields.linkedin) : null;
      res.json({ fields: out.fields, text: out.text, existingId: existingId || "" });
    } catch (err) { console.error(err); res.status(500).json({ error: "Couldn't read that file." }); }
  }
);
app.delete("/api/talent-activities/:id", ensureAuthenticated, async (req, res) => {
  try {
    const t = await talent.deleteActivity(actorPool(pool, emailOf(req)), req.params.id);
    if (!t) return res.status(404).json({ error: "That entry no longer exists." });
    res.json(t);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to delete that entry." }); }
});
// Raw file body, name in a header (as for company files).
app.post(
  "/api/talent/:id/files",
  ensureAuthenticated,
  express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES + 1024 }),
  async (req, res) => {
    try {
      const fileName = decodeName(req.get("X-File-Name"));
      const kind = await extCandidate.fileKind(String(req.query.kind || ""), fileName, req.body);
      const out = await talent.saveTalentFile(pool, { talentId: req.params.id, rawName: req.get("X-File-Name"), kind, body: req.body, uploadedBy: emailOf(req) });
      if (out.error) return res.status(out.status).json({ error: out.error });
      await extCandidate.useWords(pool, req.params.id, kind, fileName, req.body);
      res.json(out.talent);
    } catch (err) { console.error(err); res.status(500).json({ error: "Failed to save the file." }); }
  }
);
// --- LinkedIn posts (drafts only; John posts them himself) -----------------------
app.get("/api/posts", ensureAuthenticated, async (req, res) => {
  try { res.json({ items: await posts.listPosts(pool) }); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to load posts." }); }
});
app.post("/api/posts", ensureAuthenticated, async (req, res) => {
  try { res.json(await posts.createPost(actorPool(pool, emailOf(req)), req.body || {})); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to add the post." }); }
});
app.put("/api/posts/:id", ensureAuthenticated, async (req, res) => {
  try {
    const p = await posts.updatePost(actorPool(pool, emailOf(req)), req.params.id, req.body || {});
    if (!p) return res.status(404).json({ error: "Post not found." });
    res.json(p);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to save the post." }); }
});
app.delete("/api/posts/:id", ensureAuthenticated, async (req, res) => {
  try { await posts.deletePost(actorPool(pool, emailOf(req)), req.params.id); res.json({ ok: true }); } catch (err) { console.error(err); res.status(500).json({ error: "Failed to delete the post." }); }
});

// Reads the text out of a dropped Word/PDF/text file (call notes); nothing is stored.
app.post(
  "/api/extract-text",
  ensureAuthenticated,
  express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES + 1024 }),
  async (req, res) => {
    try {
      let name = String(req.get("X-File-Name") || "");
      try { name = decodeURIComponent(name); } catch (e) { /* keep as sent */ }
      const out = await extractText(name, req.body);
      if (out.error) return res.status(out.status).json({ error: out.error });
      res.json({ text: out.text });
    } catch (err) { console.error(err); res.status(500).json({ error: "Couldn't read that file." }); }
  }
);
// ?download saves it. Otherwise PDFs and pictures open, and Radar's own pages (nobody else's) may show them inside a call sheet.
async function sendTalentFile(req, res, id) {
  try {
    const f = await talent.getTalentFile(pool, id);
    if (!f) return res.status(404).send("File not found.");
    res.set({
      "Content-Type": f.contentType,
      "Content-Length": String(f.data.length),
      "Content-Disposition": (f.inline && !("download" in req.query) ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(f.name),
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN",
      "Content-Security-Policy": "frame-ancestors 'self'",
      "Cache-Control": "private, no-store",
    });
    res.end(f.data);
  } catch (err) { console.error(err); res.status(500).send("Failed to load the file."); }
}
app.get("/api/talent-files/:id", ensureAuthenticated, (req, res) => sendTalentFile(req, res, req.params.id));
app.put("/api/talent-files/:id", ensureAuthenticated, async (req, res) => {
  try { res.json(await talent.getTalent(pool, await extCandidate.setFileKind(actorPool(pool, emailOf(req)), req.params.id, (req.body || {}).kind))); }
  catch (err) { if (!err.status) console.error(err); res.status(err.status || 500).json({ error: err.status ? err.message : "Couldn't change that." }); }
});
app.delete("/api/talent-files/:id", ensureAuthenticated, async (req, res) => {
  try {
    const t = await talent.deleteTalentFile(pool, req.params.id);
    if (!t) return res.status(404).json({ error: "That file no longer exists." });
    res.json(t);
  } catch (err) { console.error(err); res.status(500).json({ error: "Failed to delete the file." }); }
});
// The Nimbl PDF, opened in a tab from the button on a profile. ?v=named adds their name and employers.
app.get("/api/talent/:id/nimbl.pdf", ensureAuthenticated, async (req, res) => {
  const sorry = (status, text) => res.status(status).type("html").send('<!doctype html><meta charset="utf-8"><title>Nimbl PDF</title><body style="font:16px/1.5 Inter,system-ui,sans-serif;color:#0d0129;background:#fffcf7;max-width:36em;margin:12vh auto;padding:0 20px"><h1 style="font-size:22px">Radar couldn\'t make that PDF</h1><p>' + String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])) + "</p><p>Close this tab to go back to Radar.</p>");
  try {
    const out = await nimblcv.nimblPdf(pool, req.params.id, { named: req.query.v === "named", email: emailOf(req) || "john@nimbl.ai" });
    if (!out.pdf) return sorry(out.status, out.error || "Add their LinkedIn PDF first. On their LinkedIn profile press More, then Save to PDF.");
    const name = out.name.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) + ".pdf";
    res.set({ "Content-Type": "application/pdf", "Content-Length": String(out.pdf.length), "Cache-Control": "private, no-store", "Content-Disposition": "inline; filename=\"" + name.replace(/[^\x20-\x7e]/g, "_") + "\"; filename*=UTF-8''" + encodeURIComponent(name) });
    res.end(out.pdf);
  } catch (err) { console.error(err); sorry(500, "Something went wrong. Try again in a minute."); }
});
app.get("/api/talent/:id/profile.pdf", ensureAuthenticated, async (req, res) => {
  try {
    const t = await talent.getTalent(pool, req.params.id);
    if (!t) return res.status(404).send("Candidate not found.");
    if (!t.profile.headline && !t.profile.summary) return res.status(400).send("This candidate has no anonymised profile yet.");
    const pdf = await renderProfilePdf(t, { email: emailOf(req) || "john@nimbl.ai" });
    const name = (t.profile.headline || "candidate-profile").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${name}-nimbl.pdf"`);
    res.send(pdf);
  } catch (err) { console.error(err); res.status(500).send("Failed to build the profile PDF."); }
});

app.post("/api/agent-drafts/:id/:how(used|dismissed)", ensureAuthenticated, async (req, res) => {
  try {
    const col = req.params.how === "used" ? "used_at" : "dismissed_at";
    await pool.query(`update agent_drafts set ${col} = coalesce(${col}, now()) where id = $1`, [String(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update the draft." });
  }
});

// Oversized uploads are rejected by the body parser before the route runs.
app.use((err, req, res, next) => {
  if (err && err.type === "entity.too.large" && req.path.startsWith("/api/")) {
    return res.status(413).json({ error: "That file is over the 10 MB limit." });
  }
  next(err);
});

app.get("/index.html", ensureAuthenticated, (req, res) => res.redirect("/"));
app.use(express.static(path.join(__dirname, "..", "public")));

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Nimbl Radar listening on http://localhost:${port}`);
  backup.ensureSettingsTable(pool).catch((err) => console.error("app_settings:", err.message));
  ext.ensureSchema(pool).catch((err) => console.error("extension schema:", err.message));
  // While the server is awake, look for a due weekly backup every 3 hours.
  setInterval(() => backup.backupIfDue(pool).catch((err) => console.error("Weekly backup failed:", err.message)), 3 * 3600 * 1000);
  // Fill in companies' LinkedIn pages from the links on their own websites.
  const fillLinkedins = (limit) => companyli.fillCompanyLinkedins(pool, { limit })
    .then((r) => { if (r.checked) console.log(`Company LinkedIn: checked ${r.checked} websites, found ${r.found}.`); })
    .catch((err) => console.error("Company LinkedIn:", err.message));
  if (!process.env.RADAR_NO_BACKGROUND) {
    setInterval(pull, 10 * 60 * 1000);
    setTimeout(() => fillLinkedins(120), 20 * 1000);
    setInterval(() => fillLinkedins(25), 6 * 3600 * 1000);
  }
});
