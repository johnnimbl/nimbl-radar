// Google Calendar: see the team's week in Radar and book candidate calls into it.
// - Each person connects their own Google account once (scope calendar.events). Radar then sees only the
//   calendars Google already lets that person see, and books only where they could book by hand.
// - The long-lived token is encrypted (key from SESSION_SECRET) and kept in app_settings, never sent to
//   the browser and not part of Radar's backups.
// - Other people's events reach the browser as "Busy" unless they are candidate calls.
// - Nothing here runs by itself: an invitation goes out only from POST /api/calendar/book.
const crypto = require("crypto");
const CT = require("../public/caltime");
const screening = require("./screening");

const SCOPE = "https://www.googleapis.com/auth/calendar.events";
// Lets Radar switch on notes and transcripts for the calls it books. Optional: booking works without it.
const MEET_SCOPE = "https://www.googleapis.com/auth/meetings.space.settings https://www.googleapis.com/auth/meetings.space.readonly"; // the second reads the transcript afterwards
// Tests stand in for Google with a local server; never possible in production.
const FAKE = process.env.NODE_ENV !== "production" ? process.env.RADAR_FAKE_GOOGLE || "" : "";
const URLS = FAKE ? { auth: FAKE + "/auth", token: FAKE + "/token", info: FAKE + "/userinfo", api: FAKE + "/calendar/v3", meet: FAKE + "/meet/v2" }
  : { auth: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", info: "https://www.googleapis.com/oauth2/v3/userinfo", api: "https://www.googleapis.com/calendar/v3", meet: "https://meet.googleapis.com/v2" };

// Whose calendars appear: CALENDAR_PEOPLE="Name <email>, Name <email>"
const PEOPLE = (process.env.CALENDAR_PEOPLE || "Kai Manson <kai@nimbl.ai>, Brian O'Hare <brian@nimbl.ai>, John Villarde <john@nimbl.ai>")
  .split(",").map((s) => /^\s*(.+?)\s*<([^>]+)>\s*$/.exec(s)).filter(Boolean).map((m) => ({ id: m[2].trim().toLowerCase(), name: m[1], short: CT.first(m[1]) }));

const fail = (status, message, code) => Object.assign(new Error(message), { status, code });
const str = (v, max) => String(v == null ? "" : v).slice(0, max);
const configured = () => !!FAKE || Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.PUBLIC_URL);

// ---------------------------------------------------------------- the connection
const secretKey = () => crypto.createHash("sha256").update("radar-calendar:" + (process.env.SESSION_SECRET || "dev")).digest();
function seal(text) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", secretKey(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
function unseal(b64) {
  try {
    const b = Buffer.from(b64, "base64"), d = crypto.createDecipheriv("aes-256-gcm", secretKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return d.update(b.subarray(28), undefined, "utf8") + d.final("utf8");
  } catch (e) { return ""; } // SESSION_SECRET changed: connect again
}
const settingKey = (email) => "calendar:" + String(email || "local").toLowerCase();
async function load(pool, email) {
  const r = await pool.query("select value from app_settings where key = $1", [settingKey(email)]);
  const v = r.rowCount ? r.rows[0].value : null;
  return v && v.token ? { email: v.email, refresh: unseal(v.token) } : null;
}
const redirectUri = () => (process.env.PUBLIC_URL || "").replace(/\/$/, "") + "/auth/calendar/callback";
function authUrl(state, hint) {
  const p = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID || "test", redirect_uri: redirectUri(), response_type: "code",
    scope: SCOPE + " " + MEET_SCOPE + " email", access_type: "offline", prompt: "consent", state });
  if (hint) p.set("login_hint", hint);
  return URLS.auth + "?" + p;
}
async function tokenRequest(params) {
  const res = await fetch(URLS.token, { method: "POST", signal: AbortSignal.timeout(15000), headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(Object.assign({ client_id: process.env.GOOGLE_CLIENT_ID || "test", client_secret: process.env.GOOGLE_CLIENT_SECRET || "test" }, params)).toString() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error("Google: " + (data.error_description || data.error || res.status)), { google: data.error });
  return data;
}
async function finishConnect(pool, email, code, allowed) {
  const tok = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri() });
  if (!String(tok.scope || "").split(" ").includes(SCOPE)) throw fail(400, "The calendar box wasn't ticked on Google's page. Connect again and tick it.");
  if (!tok.refresh_token) throw fail(400, "Google didn't give Radar lasting access. Try connecting again.");
  const info = await fetch(URLS.info, { headers: { Authorization: "Bearer " + tok.access_token }, signal: AbortSignal.timeout(15000) }).then((r) => r.json());
  const account = String((info && info.email) || "").toLowerCase();
  if (!account || !allowed(account)) throw fail(400, "Choose your Nimbl Google account.");
  await pool.query(`insert into app_settings (key, value, updated_at) values ($1, $2, now()) on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [settingKey(email), JSON.stringify({ email: account, token: seal(tok.refresh_token), connectedAt: new Date().toISOString() })]);
  tokens.delete(settingKey(email));
}
// Only forgets the token here: telling Google to revoke it would also cut off the Drive backups.
async function disconnect(pool, email) {
  tokens.delete(settingKey(email));
  await pool.query("delete from app_settings where key = $1", [settingKey(email)]);
}
async function status(pool, email) {
  const c = await load(pool, email);
  return { configured: configured(), connected: !!(c && c.refresh), account: (c && c.email) || "" };
}

const tokens = new Map(); // short-lived access tokens, in memory
async function accessToken(pool, email) {
  const key = settingKey(email), hit = tokens.get(key);
  if (hit && hit.until > Date.now()) return hit.token;
  const c = await load(pool, email);
  if (!c || !c.refresh) throw fail(409, "Connect your Google Calendar first.", "connect");
  let t;
  try { t = await tokenRequest({ refresh_token: c.refresh, grant_type: "refresh_token" }); } catch (e) {
    if (e.google === "invalid_grant") { await disconnect(pool, email); throw fail(409, "Google has ended Radar's access to your calendar. Connect it again.", "connect"); }
    throw fail(502, "Google Calendar isn't answering. Try again in a minute.");
  }
  tokens.set(key, { token: t.access_token, until: Date.now() + ((t.expires_in || 3600) - 120) * 1000 });
  return t.access_token;
}
async function google(pool, email, method, path, body, base) {
  const token = await accessToken(pool, email);
  let res;
  try {
    res = await fetch((base || URLS.api) + path, { method, signal: AbortSignal.timeout(15000), headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) { throw fail(502, "Google Calendar isn't answering. Try again in a minute.", "unreachable"); }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  const g = data.error || {}, reason = (g.errors && g.errors[0] && g.errors[0].reason) || "";
  const err = fail(502, "Google Calendar said: " + str(g.message || res.status, 200));
  err.google = res.status;
  if (res.status === 401) { tokens.delete(settingKey(email)); err.message = "Google didn't accept the connection. Try again."; }
  if (reason === "accessNotConfigured" || g.status === "SERVICE_DISABLED") err.message = "The Google Calendar API is switched off in Radar's Google Cloud project.";
  else if (/rateLimit|quota/i.test(reason) || res.status === 429) err.message = "Google Calendar is busy. Try again in a minute.";
  else if (res.status === 403) err.noAccess = true;
  throw err;
}

// ---------------------------------------------------------------- reading the week
const calPath = (id) => "/calendars/" + encodeURIComponent(id) + "/events";
const iso = (ms) => new Date(ms).toISOString();
async function fetchEvents(pool, email, personId, fromMs, toMs) {
  const items = []; let pageToken = "", role = "";
  do {
    const p = new URLSearchParams({ timeMin: iso(fromMs), timeMax: iso(toMs), singleEvents: "true", orderBy: "startTime", timeZone: CT.ZONE, maxResults: "250" });
    if (pageToken) p.set("pageToken", pageToken);
    const d = await google(pool, email, "GET", calPath(personId) + "?" + p);
    items.push(...(d.items || [])); pageToken = d.nextPageToken || ""; role = d.accessRole || role;
  } while (pageToken);
  return { items, role };
}
const declined = (e) => (e.attendees || []).some((a) => a.self && a.responseStatus === "declined");
const counts = (e) => e.status !== "cancelled" && e.eventType !== "workingLocation" && !declined(e); // worth showing
const blocks = (e) => counts(e) && e.transparency !== "transparent";                                // makes them busy
// Calls booked in Radar, and those booked by hand the usual way: "Name & Kai (J)", or a LinkedIn profile in the notes.
const isCall = (e) => !!(((e.extendedProperties || {}).private || {}).radarTalent) || /linkedin\.com\/in\//i.test(e.description || "") || /^\S.* & \S.* \(\p{L}\)$/u.test((e.summary || "").trim());
const wallOf = (t) => ({ date: t.dateTime.slice(0, 10), min: CT.mins(t.dateTime.slice(11, 16)) }); // Google answers in CT.ZONE

// One box per day an event touches.
function boxes(e, own, sheets) {
  const secret = !own && /^(private|confidential)$/.test(e.visibility || "");
  const call = !secret && isCall(e), shown = own || call;
  const sheet = sheets.get(e.id), guest = (e.attendees || []).find((a) => !a.self && !a.organizer && !PEOPLE.some((p) => p.id === String(a.email).toLowerCase()));
  const base = { id: e.id, title: shown ? e.summary || "(no title)" : "Busy", kind: call ? "call" : "busy", free: e.transparency === "transparent",
    link: shown ? e.htmlLink || "" : "", meet: shown ? e.hangoutLink || "" : "", screeningId: sheet ? sheet.id : "", guest: call && guest ? guest.responseStatus || "needsAction" : "" };
  if (e.start.date) {
    const out = [];
    for (let d = e.start.date, i = 0; d < e.end.date && i < 60; d = CT.addDays(d, 1), i++) out.push(Object.assign({}, base, { date: d, allDay: true }));
    return out;
  }
  const a = wallOf(e.start), z = wallOf(e.end), out = [];
  base.when = a.date + "T" + CT.hhmm(a.min);
  for (let d = a.date, i = 0; d <= z.date && i < 60; d = CT.addDays(d, 1), i++) {
    const from = d === a.date ? a.min : 0, to = d === z.date ? z.min : 1440;
    if (to > from) out.push(Object.assign({}, base, { date: d, from, to }));
  }
  return out;
}

// Calls booked from Radar and then moved or cancelled in Google: bring the call sheets into line.
async function syncSheets(pool, email, person, items, from, to) {
  const rows = (await pool.query("select id, event_id, call_date::text d, call_time t, call_minutes m from screenings where event_calendar = $1 and event_id <> '' and status = 'booked'", [person.id])).rows;
  const byId = new Map(items.map((e) => [e.id, e])), sheets = new Map(rows.map((r) => [r.event_id, r]));
  for (const r of rows) {
    let e = byId.get(r.event_id);
    if (!e && (r.d < from || r.d > to)) continue; // planned for another week: checked when that week is open
    if (!e) {
      try { e = await google(pool, email, "GET", calPath(person.id) + "/" + encodeURIComponent(r.event_id) + "?timeZone=" + encodeURIComponent(CT.ZONE)); } catch (err) {
        if (err.google !== 404 && err.google !== 410) continue;
        e = { status: "cancelled" };
      }
    }
    if (e.status === "cancelled") {
      await pool.query("update screenings set status = 'prep', call_date = null, call_time = '', event_id = '', event_calendar = '', meet_link = '', updated_at = now() where id = $1 and event_id = $2", [r.id, r.event_id]);
      sheets.delete(r.event_id);
    } else if (e.start && e.start.dateTime) {
      const a = wallOf(e.start), time = CT.hhmm(a.min), m = Math.round((Date.parse(e.end.dateTime) - Date.parse(e.start.dateTime)) / 60000);
      if (a.date !== r.d || time !== r.t || m !== r.m) await pool.query("update screenings set call_date = $2, call_time = $3, call_minutes = $4, updated_at = now() where id = $1", [r.id, a.date, time, m]);
    }
  }
  return sheets;
}

async function week(pool, email, q) {
  const s = await status(pool, email);
  const people = PEOPLE.map((p) => ({ id: p.id, name: p.name, short: p.short, me: p.id === (s.account || email) }));
  const start = /^\d{4}-\d{2}-\d{2}$/.test(q.start || "") && !isNaN(Date.parse(q.start)) ? CT.monday(q.start) : CT.monday(CT.wall(Date.now(), CT.ZONE).date);
  const person = PEOPLE.find((p) => p.id === q.person) || PEOPLE[0];
  const out = Object.assign(s, { people, person: person.id, start, events: [], canBook: false, problem: "" });
  if (!s.connected) return out;
  const end = CT.addDays(start, 6);
  try {
    const got = await fetchEvents(pool, email, person.id, CT.toUtc(start, "00:00"), CT.toUtc(CT.addDays(start, 7), "00:00"));
    const sheets = await syncSheets(pool, email, person, got.items, start, end);
    out.canBook = /^(owner|writer|writerWithoutPrivateAccess)$/.test(got.role);
    out.events = got.items.filter(counts).flatMap((e) => boxes(e, person.id === s.account, sheets)).filter((b) => b.date >= start && b.date <= end);
  } catch (err) {
    if (err.code === "connect") return Object.assign(out, { connected: false, problem: err.message });
    if (err.google === 404 || err.noAccess) out.problem = person.short + "'s calendar isn't shared with " + s.account + ". " + person.short + " can share it from Google Calendar's settings, with \"Make changes to events\".";
    else throw err;
  }
  return out;
}

// ---------------------------------------------------------------- the candidate being booked
// The address on file, or the first one in their CV or LinkedIn PDF.
async function findEmail(pool, t) {
  if (t.email) return { email: t.email, from: "" };
  const files = (await pool.query("select name, kind, data from talent_files where talent_id = $1 and kind in ('CV','LinkedIn PDF') order by uploaded_at desc limit 3", [t.id])).rows;
  for (const f of files) {
    const r = await require("./textextract").extractText(f.name, f.data).catch(() => null);
    const hit = (((r && r.text) || "").match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g) || []).find((x) => !/@nimbl\.ai$/i.test(x));
    if (hit) return { email: hit, from: f.kind };
  }
  return { email: "", from: "" };
}
async function candidate(pool, id) {
  const t = (await pool.query("select id, name, email, linkedin, location from talent where id = $1", [String(id)])).rows[0];
  if (!t) throw fail(404, "That candidate isn't in Radar any more.");
  const [mail, list, matches, sheets] = await Promise.all([findEmail(pool, t), screening.list(pool),
    pool.query("select lead_id from talent_matches where talent_id = $1 and status <> 'dismissed'", [t.id]),
    pool.query("select jd_id, role_title from screenings where talent_id = $1 and status = 'prep' order by updated_at desc limit 1", [t.id])]);
  const mine = new Set(matches.rows.map((m) => m.lead_id)), prep = sheets.rows[0];
  return { id: t.id, name: t.name, linkedin: t.linkedin, email: mail.email, emailFrom: mail.from, zone: CT.zoneFor(t.location),
    roles: list.roles.map((r) => ({ jdId: r.jdId, title: r.title, company: r.company, match: mine.has(r.leadId) })).sort((a, b) => b.match - a.match),
    jdId: prep ? prep.jd_id : "", roleTitle: prep ? prep.role_title : "" };
}

// ---------------------------------------------------------------- booking
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[A-Za-z]{2,}$/;
// The candidate reads the title and description, so a client's name must not be in them.
async function clientNamed(pool, text, talentId, jdId) {
  const rows = (await pool.query(`select distinct company from leads where id in (select lead_id from job_descriptions where id = $1 union select lead_id from talent_matches where talent_id = $2)`, [jdId, talentId])).rows;
  const flat = " " + text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ") + " ";
  return (rows.map((r) => r.company).find((c) => { const k = String(c || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); return k.length > 2 && flat.includes(" " + k + " "); })) || "";
}

// Has Google Meet start notes and the transcript by itself. Only the call's organiser may, and only on some
// Google plans, so a "no" is normal: the person is told to press the button in the call instead.
async function autoNotes(pool, email, meetLink) {
  const code = meetCode(meetLink);
  if (!code) return false;
  const config = { artifactConfig: { transcriptionConfig: { autoTranscriptionGeneration: "ON" }, smartNotesConfig: { autoSmartNotesGeneration: "ON" } } };
  const mask = "config.artifactConfig.transcriptionConfig,config.artifactConfig.smartNotesConfig";
  try {
    const space = await google(pool, email, "GET", "/spaces/" + code, null, URLS.meet).catch(() => null);
    const name = space && /^spaces\/[\w-]+$/.test(space.name || "") ? space.name : "spaces/" + code;
    const got = await google(pool, email, "PATCH", "/" + name + "?updateMask=" + encodeURIComponent(mask), { config }, URLS.meet);
    const a = (got.config || {}).artifactConfig || {};
    return (a.transcriptionConfig || {}).autoTranscriptionGeneration === "ON" && (a.smartNotesConfig || {}).autoSmartNotesGeneration === "ON";
  } catch (e) { console.error("Meet notes not switched on:", e.google || "", e.message); return false; }
}

async function book(pool, email, body) {
  const b = body || {}, person = PEOPLE.find((p) => p.id === b.person);
  if (!person) throw fail(400, "Choose who is taking the call.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || "") || isNaN(Date.parse(b.date)) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || "")) throw fail(400, "Pick a day and time.");
  const minutes = Number(b.minutes);
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 240) throw fail(400, "Choose how long the call is.");
  const from = CT.toUtc(b.date, b.time), to = from + minutes * 60000;
  if (from < Date.now()) throw fail(400, "That time has passed. Pick a later one.");
  const guest = str(b.email, 200).trim();
  if (!EMAIL.test(guest)) throw fail(400, "Check the candidate's email address.");
  const title = str(b.title, 200).trim(), description = str(b.description, 4000).trim(), role = str(b.roleTitle, 200).trim(), jdId = str(b.jdId, 80);
  if (!title) throw fail(400, "The invitation needs a title.");
  if (!role && !jdId) throw fail(400, "Choose a role, or type its name.");
  if (!/^[0-9a-f]{16,40}$/.test(b.requestId || "")) throw fail(400, "Refresh the page and try again.");
  const t = (await pool.query("select id, email from talent where id = $1", [str(b.talentId, 80)])).rows[0];
  if (!t) throw fail(404, "That candidate isn't in Radar any more.");
  const named = await clientNamed(pool, title + "\n" + description, t.id, jdId);
  if (named) throw fail(400, "The invitation mentions " + named + ", and the candidate will see it. Take it out first.", "client");

  // The same request twice (a double click, a lost connection) finds the first booking instead of making another.
  const eventId = "radar" + b.requestId;
  let ev = await google(pool, email, "GET", calPath(person.id) + "/" + eventId).catch((e) => { if (e.google === 404) return null; throw e; });
  if (ev && ev.status === "cancelled") throw fail(409, "This call was cancelled in Google Calendar. Start again to book a new one.");
  if (ev && Date.parse(ev.start.dateTime) !== from) throw fail(409, "This call is already booked for another time. Refresh the page to see it.");
  if (!ev) {
    if (b.force !== true) {
      const clash = (await fetchEvents(pool, email, person.id, from, to)).items.some(blocks);
      if (clash) throw fail(409, person.short + " has something else at that time.", "busy");
    }
    try {
      ev = await google(pool, email, "POST", calPath(person.id) + "?sendUpdates=all&conferenceDataVersion=1", {
        id: eventId, summary: title, description, start: { dateTime: b.date + "T" + b.time + ":00", timeZone: CT.ZONE }, end: { dateTime: iso(to), timeZone: CT.ZONE },
        attendees: [{ email: guest }], guestsCanModify: true, conferenceData: { createRequest: { requestId: b.requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } },
        extendedProperties: { private: { radarTalent: t.id } }, // only visible on this copy, not to the candidate
      });
    } catch (e) {
      if (e.code === "unreachable") throw fail(502, "Google didn't confirm the booking. Press send again: Radar checks first, so it can't be booked twice.");
      if (e.noAccess) throw fail(403, "You can see " + person.short + "'s calendar but not add to it. " + person.short + " can change that in Google Calendar's sharing settings.");
      throw e;
    }
  }

  // The invitation is out. Whatever happens next must not look like it failed.
  const notes = b.notes === true ? ((await autoNotes(pool, email, ev.hangoutLink)) ? "on" : "manual") : "off";
  let sheet = null;
  try {
    if (guest !== t.email) await pool.query("update talent set email = $2, updated_at = now() where id = $1", [t.id, guest]);
    const done = (await pool.query("select id from screenings where event_id = $1", [eventId])).rows[0];
    const open = done || (await pool.query(`select id from screenings where talent_id = $1 and status = 'prep' and event_id = '' and ((jd_id <> '' and jd_id = $2) or lower(role_title) = lower($3)) order by updated_at desc limit 1`, [t.id, jdId, role])).rows[0];
    const facts = { interviewer: person.short, callDate: b.date, callTime: b.time };
    sheet = open ? await screening.update(pool, open.id, facts) : await screening.create(pool, Object.assign({ talentId: t.id, jdId, roleTitle: role }, facts), email);
    await pool.query("update screenings set event_id = $2, event_calendar = $3, meet_link = $4, call_minutes = $5, event_by = $6, call_notes = $7 where id = $1", [sheet.id, eventId, person.id, ev.hangoutLink || "", minutes, email, b.notes === true]);
  } catch (e) { console.error("Call booked, sheet not saved:", e.message); }
  return { ok: true, eventId, sentTo: guest, link: ev.htmlLink || "", meet: ev.hangoutLink || "", notes, screeningId: sheet ? sheet.id : "" };
}

// ---------------------------------------------------------------- the transcript, after the call
// Google gives a call's transcript only to its organiser, so the person who booked it is tried first, then the
// person whose calendar it's in. Only for calls booked here whose invitation said there'd be a transcript.
const meetCode = (link) => (/^https:\/\/meet\.google\.com\/([a-z]+-[a-z]+-[a-z]+)/.exec(link || "") || [])[1] || "";
async function readTranscript(pool, email, code) {
  const all = async (path, key, params) => {
    const out = []; let pageToken = "";
    do {
      const p = new URLSearchParams(Object.assign({ pageSize: "100" }, params)); if (pageToken) p.set("pageToken", pageToken);
      const d = await google(pool, email, "GET", path + "?" + p, null, URLS.meet);
      out.push(...(d[key] || [])); pageToken = d.nextPageToken || "";
    } while (pageToken);
    return out;
  };
  const records = (await all("/conferenceRecords", "conferenceRecords", { filter: 'space.meeting_code = "' + code + '"' })).sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
  if (records.some((r) => !r.endTime)) return { pending: true, text: "" };
  const lines = [];
  for (const r of records) {
    const list = await all("/" + r.name + "/transcripts", "transcripts");
    if (list.some((t) => t.state === "STARTED")) return { pending: true, text: "" };
    if (!list.length) continue;
    const names = new Map((await all("/" + r.name + "/participants", "participants")).map((p) => [p.name, ((p.signedinUser || p.anonymousUser || p.phoneUser || {}).displayName || "Guest").replace(/[\r\n:]+/g, " ")]));
    for (const t of list) for (const e of await all("/" + t.name + "/entries", "transcriptEntries")) {
      const who = names.get(e.participant) || "Guest", last = lines[lines.length - 1], text = String(e.text || "").trim();
      if (!text) continue;
      if (last && last.who === who) last.text += " " + text; else lines.push({ who, text });
    }
  }
  return { pending: false, text: lines.map((l) => l.who + ": " + l.text).join("\n") };
}
// Returns what happened, in words, for the "Check now" button.
async function pullOne(pool, id) {
  const s = (await pool.query("select id, event_by, event_calendar, meet_link, call_date::text d, call_time t, call_minutes m, transcript, transcript_state from screenings where id = $1", [String(id)])).rows[0];
  if (!s) throw fail(404, "That screening sheet no longer exists.");
  const code = meetCode(s.meet_link);
  if (!code || s.transcript || s.transcript_state === "deleted") return "";
  if (!s.d || !/^\d\d:\d\d$/.test(s.t) || CT.toUtc(s.d, s.t) > Date.now()) return "The call hasn't happened yet.";
  let said = "Nobody on this call has connected their Google Calendar to Radar.";
  for (const email of [...new Set([s.event_by, s.event_calendar])]) {
    if (!(await status(pool, email)).connected) continue;
    let got;
    try { got = await readTranscript(pool, email, code); } catch (e) { said = e.noAccess || e.google === 404 ? "Google didn't let Radar read this call's transcript. Paste it here instead." : e.message; continue; }
    if (got.pending) return "Google is still preparing the transcript. Radar will keep checking.";
    if (!got.text) { said = "Google has no transcript for this call yet. If nobody started it, there won't be one."; continue; }
    // Somebody may have pasted or deleted it meanwhile: theirs stands.
    const r = await pool.query("update screenings set transcript = $2, transcript_state = 'fetched', suggestions = '{}'::jsonb, status = case when status in ('prep','booked') then 'done' else status end, updated_at = now() where id = $1 and transcript = '' and transcript_state <> 'deleted' returning id", [s.id, got.text.slice(0, 200000)]);
    return r.rowCount ? "Transcript added." : "";
  }
  return said;
}
// Runs while Radar is awake, and when somebody opens Home or the call sheets. Google keeps transcripts for 30 days.
let lastPull = 0;
async function pullTranscripts(pool, gapMs = 5 * 60000) {
  if (Date.now() - lastPull < gapMs) return;
  lastPull = Date.now();
  const rows = (await pool.query("select id, call_date::text d, call_time t, call_minutes m from screenings where call_notes and event_id <> '' and transcript = '' and transcript_state = '' and status in ('booked','done') and call_date between current_date - 29 and current_date + 1")).rows;
  for (const s of rows) {
    if (!/^\d\d:\d\d$/.test(s.t) || CT.toUtc(s.d, s.t) + 10 * 60000 > Date.now()) continue;
    await pullOne(pool, s.id).catch((e) => console.error("Transcript:", e.message));
  }
}

module.exports = { pullOne, pullTranscripts, configured, authUrl, finishConnect, disconnect, status, week, candidate, book, PEOPLE, isCall, seal, unseal };
