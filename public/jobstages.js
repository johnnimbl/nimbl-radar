// The steps from shortlisting someone for a job to placing them. Shared by the app and the server.
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make(); else root.RadarJobStages = make();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var STAGES = ["Shortlisted", "Contacted", "Screening call", "Approved", "Sent to client", "Client interview", "Offer", "Placed", "Not going ahead"];
  var OUT = "Not going ahead";
  // Days in a stage before Radar points it out.
  var WAIT = { "Shortlisted": 5, "Contacted": 5, "Screening call": 5, "Approved": 3, "Sent to client": 5, "Client interview": 7, "Offer": 4 };
  var HINT = { "Shortlisted": "Picked for the job, not asked yet", "Contacted": "Asked about it, waiting to hear", "Screening call": "Call with Brian or Kai", "Approved": "Ready to send to the client",
    "Sent to client": "Client has their profile", "Client interview": "Talking to the client", "Offer": "Client wants them", "Placed": "Working with the client", "Not going ahead": "Didn't work out" };
  var REASONS = ["Client chose someone else", "Client said no", "Candidate said no", "Not a fit", "Rate too high", "Job closed", "No answer", "Other"];
  function idx(s) { return STAGES.indexOf(s); }
  function live(s) { return idx(s) !== -1 && s !== "Placed" && s !== OUT; }
  return { STAGES: STAGES, OUT: OUT, WAIT: WAIT, HINT: HINT, REASONS: REASONS, idx: idx, live: live };
});
