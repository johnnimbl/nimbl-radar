// The steps from shortlisting someone for a job to placing them. Shared by the app and the server.
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make(); else root.RadarJobStages = make();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // Nimbl's own names. The last two are how it ends when it doesn't work out.
  var STAGES = ["Identified", "Contacted", "Call Booked", "Screen Approved", "Presented", "Interviewing", "Pre-approved", "Placed", "Screen Rejected", "Not Placed"];
  var OUTS = ["Screen Rejected", "Not Placed"];
  // Days in a stage before Radar points it out.
  var WAIT = { "Identified": 5, "Contacted": 5, "Call Booked": 5, "Screen Approved": 3, "Presented": 5, "Interviewing": 7, "Pre-approved": 4 };
  var HINT = { "Identified": "Picked for the job, not asked yet", "Contacted": "Asked about it, waiting to hear", "Call Booked": "Call with Brian or Kai", "Screen Approved": "Ready to send to the client",
    "Presented": "Client has their profile", "Interviewing": "Talking to the client", "Pre-approved": "Client wants them, not signed yet", "Placed": "Working with the client", "Screen Rejected": "Didn't pass our call", "Not Placed": "Dropped out at any other point" };
  var REASONS = { "Screen Rejected": ["Not a fit", "English not strong enough", "Not enough experience", "Rate too high", "US hours don't work", "Other"],
    "Not Placed": ["Client chose someone else", "Client said no", "Candidate said no", "Not a fit", "Rate too high", "Job closed", "No answer", "Other"] };
  // What the steps were called before 30 Dec 2026, for a page still open from then.
  var OLD = { "Shortlisted": "Identified", "Screening call": "Call Booked", "Approved": "Screen Approved", "Sent to client": "Presented", "Client interview": "Interviewing", "Offer": "Pre-approved", "Not going ahead": "Not Placed" };
  function now(s) { return OLD[s] || s; }
  function isOut(s) { return OUTS.indexOf(s) !== -1; }
  function idx(s) { return STAGES.indexOf(s); }
  function live(s) { return idx(s) !== -1 && s !== "Placed" && !isOut(s); }
  return { STAGES: STAGES, PATH: STAGES.slice(0, 8), now: now, isOut: isOut, WAIT: WAIT, HINT: HINT, REASONS: REASONS, idx: idx, live: live };
});
