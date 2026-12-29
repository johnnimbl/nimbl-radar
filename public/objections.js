// Finds John's saved answer to what a client just said. Used by the web app and by /api/ext, so both
// always agree. It only looks for words: no AI, and the client's message isn't stored by this.
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make(); else root.RadarObjections = make();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // The eight answers Radar started with, by id, so they keep working when the wording is edited.
  var RULES = {
    "obj-cost": /\b(too|quite|very|bit|more|pretty) (expensive|pricey|costly|high)\b|\bcheaper\b|\b(bigger|more|enough|much) (of a )?savings?\b|\bover (our |the )?budget\b|\b(no|limited|tight|out of|don'?t have (the|a|any)) budget\b|\bbudget (is|was|has been) (tight|frozen|limited|cut|gone)\b|\b(rates?|prices?|costs?) (is|are|seems?|looks?) (too |a bit |quite |pretty )?(high|steep)\b/,
    "obj-timezone": /\btime ?-?zones?\b|\btime difference\b|\b(us|our|same|working|business|overlapping) hours\b|\bhours? (of )?overlap\b|\boverlap (in|with|of) \w+ hours?\b/,
    "obj-quality": /\b(english|language) (level|skills?|barrier|proficiency|is|isn'?t)\b|\bspeak(s|ing)? (good |fluent |great )?english\b|\b(poor|low|bad) quality\b|\bquality (of|is|has|varies|concerns?|issues?|control)\b|\b(worried|concerned|unsure|nervous) about (the )?(quality|skill|level|english|communication)\b|\bhow (do|are) (you|they) (vet|vetted|screen|screened|test|tested)\b/,
    "obj-legal": /\b(legal|tax|compliance|misclassif\w+|employer of record|eor|intellectual property|ip (rights|assignment|ownership)|co-?employment|w-?2|1099)\b/,
    "obj-manage": /\b(no|not enough|don'?t have (the |any |enough )?|haven'?t (got )?(the |any )?)\s*(time|bandwidth|capacity) (to|for) (\w+ )?(manag\w+|onboard\w*|train\w*|supervis\w+)\b|\b(manage|onboard|train|supervise) (another|more|one more|an extra|new|remote)\b/,
    "obj-vendor": /\b(already|currently|existing|current|preferred|approved) (\w+ ){0,3}(vendors?|partners?|agency|agencies|suppliers?|staffing|provider|providers|recruiters?|firm)\b|\b(work|working|partner|partnered) with (a|an|another|other|several|some|our) (\w+ )?(vendors?|partners?|agency|agencies|suppliers?|recruiters?|provider|providers|firm)\b|\bvendor list\b|\bpsl\b|\b(happy|covered|all set|good) with (our|who|what) \b|\bwe('re| are) all set\b|\bnot (ready|looking|planning) to (switch|change)\b/,
    "obj-investors": /\binvestors?\b|\b(the )?board (would|will|won'?t|wants?|sees?|may|might)\b|\b(don'?t|do not|won'?t|never|not) (want to |looking to |going to |allowed to )?(outsourc\w+|offshor\w+)\b|\b(looks?|sounds?|seems?|feels?|see (it|this) as|seen as) (like )?outsourcing\b|\b(in-?house|on-?site|on-?shore|us-?based|local) only\b|\bonly (hire|hiring|use|using) (in-?house|locally|us|on-?shore|in the us)\b/,
    "obj-badexp": /\b(tried|did|done|used) (it|this|that|nearshor\w+|offshor\w+|outsourc\w+|latam)\b[^.!?]{0,60}\b(before|bad|badly|didn'?t work|did not work|wrong|past|failed|poor\w*)\b|\b(bad|poor|terrible|negative|mixed) experiences?\b|\b(been )?burn(ed|t) (before|by|in)\b|\bdidn'?t (work|go) (out )?(well|out|for us|great)\b/
  };
  var STOP = /^(this|that|they|them|their|there|then|with|have|will|would|been|about|another|before|want|does|dont|cant|what|when|your|need|just|from|were|like|more|some|could|should|already)$/;
  function plain(s) { return String(s || "").toLowerCase().replace(/[\u2018\u2019\u00b4`]/g, "'").replace(/\s+/g, " "); }
  function words(s) {
    var seen = {};
    return (plain(s).replace(/'/g, "").match(/[a-z\u00c0-\u024f0-9]{4,}/g) || []).filter(function (w) { if (STOP.test(w) || seen[w]) return false; return (seen[w] = true); });
  }
  // Reminders John left for himself ("TODO: …") are never shown as an answer.
  function answer(body) { return String(body || "").split("\n").filter(function (l) { return !/^\s*todo\b/i.test(l); }).join("\n").trim(); }

  function match(text, items) {
    var t = plain(text).slice(0, 8000), have = {};
    if (!t.trim()) return [];
    words(t).forEach(function (w) { have[w] = true; });
    return (items || []).map(function (o) {
      if (o.kind !== "objection" || !answer(o.body)) return null;
      var at = -1;
      if (Object.prototype.hasOwnProperty.call(RULES, o.id)) at = t.search(RULES[o.id]);
      else {
        // One John added himself: most of the words in its title have to be there.
        var w = words(o.title), hit = w.filter(function (x) { return have[x]; });
        if (w.length && hit.length >= Math.max(Math.min(2, w.length), Math.ceil(w.length * 0.6))) at = t.indexOf(hit[0]);
      }
      return at < 0 ? null : { id: o.id, title: o.title, answer: answer(o.body), at: at };
    }).filter(Boolean).sort(function (a, b) { return a.at - b.at; }).slice(0, 2)
      .map(function (o) { return { id: o.id, title: o.title, answer: o.answer }; });
  }
  return { match: match, answer: answer };
});
