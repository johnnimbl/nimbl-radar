// A stand-in for Google Calendar, so tests never touch a real one. Used by calendar.test.js.
const http = require("node:http");
function fakeGoogle({ account = "john@nimbl.ai", scope = "https://www.googleapis.com/auth/calendar.events email", zone = "Europe/Madrid" } = {}) {
  const CT = require("../public/caltime");
  const g = { calendars: {}, sent: [], account, scope, revoked: false, dropNext: false, meet: true, notes: [], lang: "" };
  const timed = (t) => { if (t.date) return t; const ms = /Z$|[+-]\d\d:\d\d$/.test(t.dateTime) ? Date.parse(t.dateTime) : CT.toUtc(t.dateTime.slice(0, 10), t.dateTime.slice(11, 16), t.timeZone || zone);
    const w = CT.wall(ms, zone), off = Math.round((Date.parse(w.date + "T" + w.time + ":00Z") - ms) / 36e5); return { dateTime: w.date + "T" + w.time + ":00+0" + off + ":00", timeZone: zone }; };
  g.add = (cal, e) => { const ev = Object.assign({ id: "e" + Math.random().toString(36).slice(2), status: "confirmed", htmlLink: "https://calendar.google.com/event?eid=x" }, e, { start: timed(e.start), end: timed(e.end) }); g.calendars[cal].events.push(ev); return ev; };
  const ms = (t) => (t.date ? CT.toUtc(t.date, "00:00", zone) : Date.parse(t.dateTime));
  const server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (d) => { raw += d; }); req.on("end", () => {
      const u = new URL(req.url, "http://x"), out = (code, o) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
      const no = (code, reason) => out(code, { error: { code, message: reason, errors: [{ reason }] } });
      if (u.pathname === "/auth") { res.writeHead(302, { Location: u.searchParams.get("redirect_uri") + "?code=abc&state=" + u.searchParams.get("state") }); return res.end(); }
      if (u.pathname === "/token") { if (g.revoked) return out(400, { error: "invalid_grant" }); return out(200, { access_token: "at", refresh_token: /authorization_code/.test(raw) ? "rt-secret" : undefined, expires_in: 3600, scope: g.scope }); }
      if (u.pathname === "/userinfo") return out(200, { email: g.account });
      if (req.headers.authorization !== "Bearer at") return no(401, "authError");
      if (u.pathname.startsWith("/meet/v2/")) {
        if (!g.meet) return no(403, "forbidden");
        const c = g.call, r = "conferenceRecords/c1", p2 = u.pathname.slice(9), pg = Number(u.searchParams.get("pageToken") || 0);
        if (p2 === "conferenceRecords") return out(200, { conferenceRecords: c && u.searchParams.get("filter") === 'space.meeting_code = "abc-defg-hij"' ? [{ name: r, startTime: "x", endTime: c.live ? undefined : "y" }] : [] });
        if (p2 === r + "/transcripts") return out(200, { transcripts: [{ name: r + "/transcripts/t1", state: "FILE_GENERATED" }] });
        if (p2 === r + "/participants") return out(200, { participants: [{ name: r + "/participants/1", signedinUser: { displayName: "Kai Manson" } }, { name: r + "/participants/2", anonymousUser: { displayName: "Lukasz" } }] });
        if (p2 === r + "/transcripts/t1/entries") return out(200, { transcriptEntries: c.said.slice(pg, pg + 2).map(([n, text]) => ({ participant: r + "/participants/" + n, text })), nextPageToken: pg + 2 < c.said.length ? String(pg + 2) : undefined });
        if (req.method === "GET") return u.pathname === "/meet/v2/spaces/abc-defg-hij" ? out(200, { name: "spaces/jQCF" }) : no(404, "notFound");
        g.notes.push({ space: u.pathname.slice(9), mask: u.searchParams.get("updateMask") }); return out(200, { name: "spaces/jQCF", config: JSON.parse(raw).config });
      }
      const m = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(u.pathname), cal = m && g.calendars[decodeURIComponent(m[1])];
      if (!cal) return no(404, "notFound");
      if (m[2]) { const e = cal.events.find((x) => x.id === m[2]); return e ? out(200, e) : no(404, "notFound"); }
      if (req.method === "POST") {
        if (cal.role !== "writer" && cal.role !== "owner") return no(403, "forbidden");
        const b = JSON.parse(raw); if (cal.events.some((x) => x.id === b.id)) return no(409, "duplicate");
        const e = g.add(decodeURIComponent(m[1]), Object.assign(b, { hangoutLink: b.conferenceData && u.searchParams.get("conferenceDataVersion") === "1" ? "https://meet.google.com/abc-defg-hij" : undefined, attendees: b.attendees.map((a) => Object.assign({ responseStatus: "needsAction" }, a)) }));
        if (u.searchParams.get("sendUpdates") === "all") g.sent.push({ to: b.attendees.map((a) => a.email), title: b.summary, body: b.description });
        if (g.dropNext) { g.dropNext = false; return req.socket.destroy(); }
        return out(200, e);
      }
      const lo = Date.parse(u.searchParams.get("timeMin")), hi = Date.parse(u.searchParams.get("timeMax"));
      const all = cal.events.filter((e) => e.status !== "cancelled" && ms(e.start) < hi && ms(e.end) > lo).sort((a, b) => ms(a.start) - ms(b.start)), at = Number(u.searchParams.get("pageToken") || 0), size = g.page || 250;
      out(200, { accessRole: cal.role, items: all.slice(at, at + size), nextPageToken: at + size < all.length ? String(at + size) : undefined });
    });
  });
  g.listen = (port) => new Promise((r) => server.listen(port || 0, "127.0.0.1", () => { g.url = "http://127.0.0.1:" + server.address().port; r(g.url); }));
  g.close = () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  return g;
}
module.exports = { fakeGoogle };
