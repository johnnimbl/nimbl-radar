// Times, time zones and the wording of a call invitation. Used by the Calendar page and by the server,
// so what is shown before sending is exactly what is sent.
(function (root, make) { if (typeof module === "object" && module.exports) module.exports = make(); else root.RadarCalTime = make(); }(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var ZONE = "Europe/Madrid"; // the team's calendars
  var fmts = {};
  function parts(ms, zone) {
    var f = fmts[zone] || (fmts[zone] = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }));
    var o = {}; f.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
    return { date: o.year + "-" + o.month + "-" + o.day, time: o.hour + ":" + o.minute };
  }
  function naive(date, time) { return Date.parse(date + "T" + time + ":00Z"); }
  // The moment when clocks in `zone` show this date and time. Two passes settle clock changes.
  function toUtc(date, time, zone) {
    var want = naive(date, time), ms = want;
    for (var i = 0; i < 2; i++) { var p = parts(ms, zone || ZONE); ms += want - naive(p.date, p.time); }
    return ms;
  }
  function hhmm(min) { return String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0"); }
  function mins(time) { var p = String(time).split(":"); return +p[0] * 60 + +p[1]; }
  function addDays(date, n) { return new Date(Date.parse(date + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10); }
  function monday(date) { return addDays(date, -((new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7)); }

  // Where someone's clock is, from the location on their profile. Only for places with one main time;
  // anywhere spread over several (the US, Canada, Russia...) gives nothing rather than a guess.
  var PLACES = [
    [/tijuana|baja california(?! sur)/, "America/Tijuana", "Tijuana"], [/cancun|quintana roo|playa del carmen/, "America/Cancun", "Cancún"], [/hermosillo|sonora/, "America/Hermosillo", "Sonora"],
    [/manaus|amazonas.*bra/, "America/Manaus", "Manaus"], [/canary|canarias|tenerife|las palmas/, "Atlantic/Canary", "the Canary Islands"], [/azores|acores/, "Atlantic/Azores", "the Azores"],
    [/mexico/, "America/Mexico_City", "Mexico City"], [/bra[sz]il/, "America/Sao_Paulo", "São Paulo"], [/argentina/, "America/Argentina/Buenos_Aires", "Argentina"], [/colombia/, "America/Bogota", "Colombia"],
    [/peru/, "America/Lima", "Peru"], [/chile/, "America/Santiago", "Chile"], [/ecuador/, "America/Guayaquil", "Ecuador"], [/uruguay/, "America/Montevideo", "Uruguay"], [/paraguay/, "America/Asuncion", "Paraguay"],
    [/bolivia/, "America/La_Paz", "Bolivia"], [/venezuela/, "America/Caracas", "Venezuela"], [/costa rica/, "America/Costa_Rica", "Costa Rica"], [/panama/, "America/Panama", "Panama"], [/guatemala/, "America/Guatemala", "Guatemala"],
    [/el salvador/, "America/El_Salvador", "El Salvador"], [/honduras/, "America/Tegucigalpa", "Honduras"], [/nicaragua/, "America/Managua", "Nicaragua"], [/dominican/, "America/Santo_Domingo", "the Dominican Republic"], [/puerto rico/, "America/Puerto_Rico", "Puerto Rico"],
    [/spain|espana/, "Europe/Madrid", "Spain"], [/portugal/, "Europe/Lisbon", "Portugal"], [/united kingdom|england|scotland|wales/, "Europe/London", "the UK"], [/ireland/, "Europe/Dublin", "Ireland"],
    [/poland/, "Europe/Warsaw", "Poland"], [/romania/, "Europe/Bucharest", "Romania"], [/bulgaria/, "Europe/Sofia", "Bulgaria"], [/croatia/, "Europe/Zagreb", "Croatia"], [/hungary/, "Europe/Budapest", "Hungary"],
    [/serbia/, "Europe/Belgrade", "Serbia"], [/albania/, "Europe/Tirane", "Albania"], [/czech/, "Europe/Prague", "Czechia"], [/slovakia/, "Europe/Bratislava", "Slovakia"], [/slovenia/, "Europe/Ljubljana", "Slovenia"],
    [/macedonia/, "Europe/Skopje", "North Macedonia"], [/bosnia/, "Europe/Sarajevo", "Bosnia and Herzegovina"], [/montenegro/, "Europe/Podgorica", "Montenegro"], [/latvia/, "Europe/Riga", "Latvia"], [/lithuania/, "Europe/Vilnius", "Lithuania"],
    [/estonia/, "Europe/Tallinn", "Estonia"], [/greece/, "Europe/Athens", "Greece"], [/ukraine/, "Europe/Kyiv", "Ukraine"], [/turkey|turkiye/, "Europe/Istanbul", "Turkey"], [/germany/, "Europe/Berlin", "Germany"], [/france/, "Europe/Paris", "France"],
    [/italy/, "Europe/Rome", "Italy"], [/netherlands/, "Europe/Amsterdam", "the Netherlands"], [/belgium/, "Europe/Brussels", "Belgium"], [/philippines/, "Asia/Manila", "the Philippines"], [/india(?!na)/, "Asia/Kolkata", "India"]
  ];
  function zoneFor(location) {
    var s = String(location || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (/new mexico|united states|\busa\b/.test(s)) return null;
    for (var i = 0; i < PLACES.length; i++) if (PLACES[i][0].test(s)) return { zone: PLACES[i][1], label: PLACES[i][2] };
    return null;
  }

  function first(n) { return String(n || "").trim().split(/\s+/)[0] || ""; }
  // "Łukasz & Kai (J)", the way the team titles its calls: candidate, who's calling, who booked it.
  var NOTES = "Google Meet will take notes and a transcript of our call. We keep them with your profile and use them to write up what we talked about. If you'd rather it didn't, tell us before or at the start and we'll switch it off. You can also ask us to delete them afterwards.";
  // Adds or takes out the line about notes, leaving anything typed by hand alone.
  function withNotes(text, on) {
    var t = String(text || "").replace(NOTES, "").replace(/\n{3,}/g, "\n\n").trim();
    return on ? (t ? t + "\n\n" : "") + NOTES : t;
  }
  function invite(o) {
    var who = first(o.person), by = first(o.booker);
    return { title: first(o.name) + " & " + who + (by && by.toLowerCase() !== who.toLowerCase() ? " (" + by.charAt(0).toUpperCase() + ")" : ""),
      description: withNotes([o.role, o.linkedin].filter(Boolean).join("\n"), o.notes) };
  }
  return { ZONE: ZONE, wall: parts, toUtc: toUtc, hhmm: hhmm, mins: mins, addDays: addDays, monday: monday, zoneFor: zoneFor, invite: invite, NOTES: NOTES, withNotes: withNotes, first: first };
}));
