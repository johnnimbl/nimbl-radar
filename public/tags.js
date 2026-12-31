// The team's search tags, and the rules that put them on candidates and roles by themselves.
// Used by the server (candidates) and by the page (roles). Nothing is guessed: a tag needs the words to be there.
(function (root, make) { if (typeof module === "object" && module.exports) module.exports = make(); else root.RadarTags = make(); }(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // In the team's own order. [tag, words, how]. how: a number is how many times a word must come up in the body of a
  // CV or LinkedIn profile to count (once is enough in the headline, skills or certificates); "job" means it's a kind of
  // work, read from the job titles; "sf" means a kind of work for somebody whose field is Salesforce.
  var RULES = [
    ["Android", /\bandroid\b/, 3], ["iOS", /\bios\b|\bswiftui\b|objective-c/, 3], ["Javascript", /\bjavascript\b|\btypescript\b/, 3], ["React", /\breact(js|\.js)?\b(?! ?native)/, 3], ["Angular", /\bangular(js)?\b/, 3],
    ["Vue.js", /\bvue(\.?js)?\b/, 2], ["Golang", /\bgolang\b|[&,|\/] ?go(?= ?([|,\/)]|$))/, 2], ["Python", /\bpython\b/, 3], ["Java", /\bjava\b(?! ?script)/, 3], ["Kotlin", /\bkotlin\b/, 2], ["PHP", /\bphp\b|\blaravel\b/, 3], ["Scala", /\bscala\b/, 2],
    ["Data Scientist", /\bdata scientist\b|cientista de dados|cientific[oa] de datos/, "job"], ["Data Engineer", /\bdata (platform )?engin|\bdata & ai engineer|engenheir[oa] de dados|ingenier[oa] de datos|databricks (data |solutions? )?(engineer|architect)|(architect|consultant),? \(?databricks/, "job"],
    ["Machine Learning Engineer", /machine learning engineer|\bml(ops)? engineer/, "job"], ["Computer Vision", /computer vision|\bopencv\b/, 2],
    ["Salesforce Developer", /(?<!platform )(?<!javascript )\b(developer|desenvolvedora?|desarrolladora?|programmer)\b|salesforce (platform |software )?engineer|platform engineer/, "sf"], ["Salesforce QA", /\bqa\b|quality assurance|\btester\b|test (analyst|engineer|automation)/, "sf"],
    ["Salesforce TA", /technical architect|arquitect[oa] tecnic/, "sf"], ["Salesforce SA", /solutions? architect|arquitect[oa] de solu|(salesforce|certified|crm|cloud|principal|enterprise|senior|sr\.?) architect|architect(ure)? \(?salesforce/, "sf"],
    ["Full Stack Engineer", /full[- ]?stack (?!market)/, "job"], ["Devops Engineer", /devops engineer|site reliability engineer|\bsre\b/, "job"], ["Puppet", /\bpuppet\b/, 2], ["React Native", /react native/, 2], ["AWS", /\baws\b|amazon web services/, 3], ["NodeJS", /\bnode\.? ?js\b/, 3],
    ["CPQ", /\bcpq\b|revenue cloud|steelbrick/, 3], ["LWC", /\blwcs?\b|lightning web component/, 2], ["Salesforce Tech Lead", /tech(nical)? lead|lead (salesforce )?(developer|engineer)|team lead|engineer lead|lider tecnic/, "sf"],
    ["Salesforce Marketing Cloud", /marketing cloud(?! account)|\bsfmc\b|exacttarget/, 3], ["Marketing Automation", /marketing automation|\bpardot\b|account engagement|\bmarketo\b|\bhubspot\b|adobe campaign|\beloqua\b|\bmartech\b/, 3],
    ["Mulesoft Developer", /mulesoft (developer|engineer|consultant)|\bmulesoft\b(?![^|.;]{0,30}architect)/, 4], ["Mulesoft Architect", /mulesoft[^|.;]{0,30}architect/, 1],
    ["Salesforce Consultant / BA", /\bconsult(ant|ora?)\b|business (systems )?analyst|functional analyst|analista funcional|product owner/, "sf"], ["Snowflake", /\bsnowflake\b/, 3], ["CDP", /data cloud|data 360|\bcdp\b|customer data platform/, 3], ["CRM Analytics", /crm analytics|einstein analytics|tableau crm/, 2],
    ["Magento", /\bmagento\b/, 2], ["Change Management", /change (management|manager|lead|enablement|practitioner|consultant|specialist)s?\b|organi[sz]ational change|\bprosci\b|\badkar\b|\bocm\b|gestion del cambio|gestao d[ae]s? mudanca/, 5], ["Project Manager", /project manager|delivery manager|delivery lead|scrum master|\bpmo\b|gerente de projeto|gestora? de proyecto/, "job"], [".NET", /(^|[^a-z])\.net\b|\bc#|\basp\.net/, 3], ["MS Dynamics", /dynamics (365|crm|ax|nav)|(ms|microsoft) dynamics/, 2],
    ["Adobe Experience Manager", /adobe experience manager|\baem\b/, 2], ["Oracle Cloud", /oracle (fusion )?cloud|oracle fusion/, 2], ["BOOMI", /\bboomi\b/, 2], ["Sales Operations Manager", /(sales|revenue) op(eration)?s (manager|lead|director|head)|\brevops\b/, "job"], ["Agent Force", /\bagent ?force\b|\bagentblazer\b/, 3], ["Thoughtspot", /thoughtspot/, 1],
    ["Databricks", /\bdatabricks\b/, 3], ["Forward Deployed Engineer", /forward[- ]deployed|\bfde\b/, "job"], ["Salesforce Admin", /(?<!cloud )(?<!certified platform )(?<!certified )\badmin(istrator|istradora?)?\b/, "sf"]
  ];
  var TAGS = RULES.map(function (r) { return r[0]; }), RULE = {};
  RULES.forEach(function (r) { RULE[r[0]] = r; });
  function flat(s) { return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0142/g, "l").replace(/\u0141/g, "L").replace(/\s+/g, " ").toLowerCase(); }
  function times(re, text) { return (text.match(new RegExp(re.source, "g")) || []).length; }
  var SF = /salesforce|sfdc|marketing cloud|agentforce|\bapex\b|sales cloud|service cloud|data 360/;
  var BODY_JOB = 5; // a kind of work that isn't in the headline has to come up this often further down

  // p: { headline, skills, certifications, text }. Strongest first.
  function forPerson(p) {
    var head = flat(p.headline), jobs = head.replace(/marketing cloud (\([^)]*\) )?(technical |senior )?developer/g, "marketing cloud"), list = flat([].concat(p.skills || [], p.certifications || []).join(" , ")), body = flat(p.text);
    var sf = SF.test(head + " , " + list), out = [];
    RULES.forEach(function (r, i) {
      var n = times(r[1], body), w = 0;
      if (typeof r[2] === "number") w = r[1].test(head) ? 100 : r[1].test(list) ? 50 : n >= r[2] ? 10 : 0;
      else if (r[2] === "job" || sf) w = r[1].test(jobs) ? 100 : n >= BODY_JOB ? 5 : 0;
      if (w) out.push({ tag: r[0], w: w + Math.min(n, 40), i: i });
    });
    var has = function (t) { return out.some(function (x) { return x.tag === t; }); };
    if (has("Mulesoft Architect") && !/mulesoft (developer|engineer)/.test(head)) out = out.filter(function (x) { return x.tag !== "Mulesoft Developer"; });
    return out.sort(function (a, b) { return b.w - a.w || a.i - b.i; }).map(function (x) { return x.tag; });
  }
  // r: { title, roleType, skills }. A job's title says what kind of work it is; its skills say with what.
  function forRole(r) {
    var type = flat(r.roleType), title = flat(r.title), jobs = title.replace(/marketing cloud (\([^)]*\) )?(technical |senior )?developer/g, "marketing cloud") + (/salesforce ba\b/.test(type) ? " , business analyst" : ""), all = title + " , " + flat(r.skills);
    var sf = SF.test(title + " , " + type);
    return RULES.map(function (x, i) {
      var on = typeof x[2] === "number" ? x[1].test(all) : (x[2] === "job" || sf) && x[1].test(jobs);
      if (x[0] === "Data Engineer" && /data engineer|databricks/.test(type)) on = true;
      if (x[0] === "Forward Deployed Engineer" && /forward deployed/.test(type)) on = true;
      if (x[0] === "Mulesoft Developer") on = on && /mulesoft/.test(title);
      return on ? { tag: x[0], w: x[1].test(title) ? 1 : 0, i: i } : null;
    }).filter(Boolean).sort(function (a, b) { return b.w - a.w || a.i - b.i; }).map(function (x) { return x.tag; });
  }
  // What a person changed by hand always wins.
  function withEdits(auto, e) {
    if (!e) return auto;
    var add = e.add || [], del = e.del || [];
    return add.filter(function (t) { return TAGS.indexOf(t) !== -1; }).concat(auto.filter(function (t) { return del.indexOf(t) === -1 && add.indexOf(t) === -1; }));
  }

  // Certificates by their usual names. Salesforce renames them, so old and new names count as the same one.
  // Third item: true when the name alone is proof; otherwise "certified" or "certification" must be next to it.
  var CERTS = [
    ["Platform Developer II", /platform developer (ii|2)\b/, true], ["Platform Developer I", /platform developer( i\b| 1\b|(?! ?(ii|2)\b))/, false], ["JavaScript Developer I", /javascript developer/, false], ["Platform App Builder", /(platform )?app builder/, true],
    ["Advanced Administrator", /advanced administrator/, false], ["Salesforce Administrator", /(?<!advanced |cloud |engagement |copado certified |cpq )(platform )?administrator/, false],
    ["Marketing Cloud Next Consultant", /marketing cloud next consultant/, false], ["Marketing Cloud Administrator", /marketing cloud (engagement )?administrator/, false], ["Marketing Cloud Developer", /marketing cloud (engagement )?developer/, false], ["Marketing Cloud Consultant", /marketing cloud (engagement )?consultant/, false],
    ["Marketing Cloud Email Specialist", /(marketing cloud )?(engagement )?email specialist/, true], ["Marketing Cloud Personalization", /marketing cloud personali[sz]ation( accredited)?/, false], ["Marketing Cloud Account Engagement (Pardot)", /(pardot|account engagement) (specialist|consultant)/, false],
    ["Data Cloud Consultant", /(data cloud|data 360) consultant/, false], ["Agentforce Specialist", /agentforce specialist|(?<!ass)ai specialist/, false], ["AI Associate", /\bai associate/, false], ["Sales Cloud Consultant", /sales cloud consultant|agentforce sales consultant/, false], ["Service Cloud Consultant", /service cloud consultant|agentforce service consultant/, false],
    ["Experience Cloud Consultant", /(experience|community) cloud consultant/, false], ["Field Service Consultant", /field service( lightning)? consultant/, false], ["Nonprofit Cloud Consultant", /non-?profit (cloud|success pack) consultant/, false], ["CPQ Specialist", /\bcpq (specialist|administrator)/, false], ["Revenue Cloud Consultant", /revenue cloud (consultant|specialist)|cloud revenue specialist/, false],
    ["OmniStudio Consultant", /omni ?studio consultant/, false], ["OmniStudio Developer", /omni ?studio developer/, false], ["Business Analyst", /certified business analyst/, true], ["Slack", /certified slack/, true], ["Application Architect", /application architect/, false], ["System Architect", /system architect/, false], ["Data Architect", /(certified |platform )(platform )?data architect/, false],
    ["Integration Architect", /(certified |platform )(platform )?integration architect/, false], ["Sharing and Visibility Architect", /sharing (and|&) visibility/, true], ["Identity and Access Management Architect", /identity (and|&) access management/, false], ["B2B Solution Architect", /b2b solution architect/, true], ["B2C Solution Architect", /b2c solution architect/, true],
    ["AWS Cloud Practitioner", /(aws )?(certified )?cloud practitioner/, true], ["AWS Developer", /aws certified developer|aws developer associate/, true], ["AWS Solutions Architect", /aws certified solutions architect/, true], ["AWS Data Engineer", /aws certified data engineer/, true],
    ["Databricks Data Engineer", /databricks certified (associate |professional )?data engineer|databricks data engineer (associate|professional)/, true], ["Databricks Data Analyst", /databricks certified data analyst/, true], ["Databricks (any)", /databricks certified/, true], ["Snowflake SnowPro", /snowpro/, true],
    ["MuleSoft Developer", /mulesoft certified developer/, true], ["MuleSoft Architect", /mulesoft certified (platform|integration) architect/, true], ["Microsoft Azure", /microsoft certified:? azure|azure (fundamentals|data engineer associate|administrator associate)/, true], ["Copado", /copado (certified|fundamentals)/, true], ["dbt", /dbt (fundamentals|analytics engineering) cert/, true],
    ["PMP", /\bpmp\b/, true], ["Prosci Change Management", /\bprosci\b/, true], ["Scrum Master", /certified scrum ?master|\bcsm\b|\bpsm ?i+\b|professional scrum master/, true], ["Product Owner", /certified scrum product owner|\bcspo\b|\bpspo\b/, true]
  ];
  function certsFor(p) {
    var seen = {}, out = [], body = flat(p.text);
    var add = function (c) { if (!seen[c]) { seen[c] = 1; out.push(c); } };
    (p.certifications || []).forEach(function (raw) {
      var f = flat(raw), hit = CERTS.filter(function (c) { return c[1].test(f) || c[1].test("certified " + f); })[0];
      add(hit ? hit[0] : String(raw).trim());
    });
    [flat(p.headline), body].forEach(function (text) {
      CERTS.forEach(function (c) {
        var re = new RegExp(c[1].source, "g"), m;
        while ((m = re.exec(text))) {
          if (!m[0]) { re.lastIndex++; continue; }
          var before = text.slice(Math.max(0, m.index - 34), m.index), after = text.slice(m.index + m[0].length, m.index + m[0].length + 16);
          if (c[2] || /certified[^.!?]{0,24}$/.test(before) || /certified/.test(m[0]) || /^\s?(\(?\w{0,3}\)?\s?)certifi/.test(after)) { add(c[0]); break; }
        }
      });
    });
    if (seen["Databricks Data Engineer"] || seen["Databricks Data Analyst"]) out = out.filter(function (c) { return c !== "Databricks (any)"; });
    return out;
  }
  // A LinkedIn headline cut down to what they do: their job titles, then a skill or two if there's room. Badges,
  // certificate counts and slogans go. The full one is kept, and searching and matching still use it.
  var TITLE = /architect|arquitect|developer|desarrollador|consultant|consultor|engineer|enginner|administrat|\badmin\b|analyst|analista|manager|\blead(er)?\b|designer|specialist|tester|trainer|marketer|scientist|director/i;
  var BADGE = /certifi|ranger|superbadge|blazer|\bmba\b|candidate|\bremote\b|\byears\b|biomedical|professor|under control/i;
  function shortHeadline(h, max) {
    max = max || 64;
    var full = String(h || "").replace(/[^\S ]|[\u2060\u200b-\u200d\ufe0f]/g, "").replace(/[\u{1f000}-\u{1ffff}\u2600-\u27bf]/gu, "").replace(/#\S+/g, "").replace(/\s+/g, " ").trim();
    if (full.length <= max && !/\|/.test(full)) return full;
    var parts = full.split(/\|/.test(full) ? /\s*\|+\s*|\s+[·•]\s+/ : /\s+[·•]\s+|\s+-\s+(?=[A-Z])/).map(function (x) { return x.replace(/^\d+\s?x\s+certified\s+/i, "").replace(/^(certified|bilingual)\s+/i, "").replace(/\s(PL|SR)$/, "").replace(/[\s,|-]+$/, "").trim(); }).filter(Boolean);
    var good = parts.filter(function (x) { return !BADGE.test(x); }); if (!good.length) good = parts;
    var jobs = good.filter(function (x) { return TITLE.test(x); }), rest = good.filter(function (x) { return !TITLE.test(x) && x.length <= 28; });
    var out = [jobs[0] || good[0] || full];
    jobs.slice(1, 2).concat(rest).forEach(function (x) { if (out.length < 3 && out.concat(x).join(" · ").length <= max && out.join(" ").toLowerCase().indexOf(x.toLowerCase()) === -1) out.push(x); });
    var s = out.join(" · ");
    if (s.length <= max) return s;
    var cut = s.slice(0, max + 1), at = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf(" / "), cut.lastIndexOf(" ("), cut.lastIndexOf(" & "));
    return at > 24 ? cut.slice(0, at) : cut.slice(0, cut.lastIndexOf(" ")) + "…";
  }

  return { shortHeadline: shortHeadline, TITLE: TITLE, RULES: RULES, TAGS: TAGS, RULE: RULE, CERTS: CERTS.map(function (c) { return c[0]; }), flat: flat, forPerson: forPerson, forRole: forRole, withEdits: withEdits, certsFor: certsFor };
}));
