// Posting snapshot parsers: hiring-tool APIs from fixtures (fetch stubbed), and a real local server
// for the plain web page path.  node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { snapshot } = require("../server/snapshot");

const words = (n) => Array.from({ length: n }, (_, i) => "skill" + i).join(" ");
const body = "<p>About the role</p><ul><li>Lead delivery</li></ul><p>" + words(100) + "</p>";
const uuid = "11111111-2222-3333-4444-555555555555";

async function withFetch(map, fn) {
  const real = global.fetch;
  global.fetch = async (url) => {
    const key = Object.keys(map).find((k) => String(url).startsWith(k));
    const text = key ? JSON.stringify(map[key]) : "";
    return { ok: !!key, status: key ? 200 : 404, url: String(url), arrayBuffer: async () => Buffer.from(text) };
  };
  try { return await fn(); } finally { global.fetch = real; }
}

const cases = [
  ["Greenhouse", "https://job-boards.greenhouse.io/acme/jobs/123", { "https://boards-api.greenhouse.io/v1/boards/acme/jobs/123": { title: "Architect", location: { name: "Remote" }, content: body.replace(/</g, "&lt;").replace(/>/g, "&gt;") } }],
  ["Lever", "https://jobs.lever.co/acme/" + uuid, { ["https://api.lever.co/v0/postings/acme/" + uuid]: { text: "Architect", categories: { location: "Remote" }, description: body, lists: [{ text: "Needs", content: "<li>Apex</li>" }] } }],
  ["Ashby", "https://jobs.ashbyhq.com/acme/" + uuid, { "https://api.ashbyhq.com/posting-api/job-board/acme": { jobs: [{ id: uuid, title: "Architect", location: "Remote", descriptionHtml: body }] } }],
  ["Workable", "https://apply.workable.com/acme/j/ABC123", { "https://apply.workable.com/api/v2/accounts/acme/jobs/ABC123": { title: "Architect", description: body, requirements: "<p>Apex</p>" } }],
  ["SmartRecruiters", "https://jobs.smartrecruiters.com/acme/743999", { "https://api.smartrecruiters.com/v1/companies/acme/postings/743999": { name: "Architect", jobAd: { sections: { jobDescription: { title: "Job", text: body } } } } }],
];
for (const [via, url, map] of cases) {
  test(via + " posting is read through its API", async () => {
    const r = await withFetch(map, () => snapshot(url));
    assert.ok(r.ok, r.error);
    assert.strictEqual(r.via, via);
    assert.match(r.text, /Architect/);
    assert.match(r.text, /- Lead delivery/);
    assert.doesNotMatch(r.text, /<p>|&lt;/);
  });
}

test("plain pages: JobPosting data, page text, and the failure messages", async (t) => {
  const ld = { "@context": "https://schema.org", "@graph": [{ "@type": "JobPosting", title: "Data Engineer", description: body, jobLocationType: "TELECOMMUTE" }] };
  const pages = {
    "/ld": `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body>menu</body></html>`,
    "/text": `<html><head><title>Consultant at Acme</title></head><body><nav>NAVJUNK</nav><main>${body}</main><footer>FOOTJUNK</footer></body></html>`,
    "/closed": "<html><body><p>This job is closed</p></body></html>",
    "/thin": "<html><body><div id=app></div></body></html>",
  };
  const server = http.createServer((req, res) => { const p = pages[req.url]; res.writeHead(p ? 200 : 404, { "content-type": "text/html" }); res.end(p || ""); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const a = await snapshot(base + "/ld");
  assert.ok(a.ok, a.error);
  assert.match(a.text, /^Data Engineer\nRemote/);
  const b = await snapshot(base + "/text");
  assert.ok(b.ok, b.error);
  assert.match(b.text, /Consultant at Acme/);
  assert.doesNotMatch(b.text, /NAVJUNK|FOOTJUNK/);
  assert.match((await snapshot(base + "/closed")).error, /closed/);
  assert.match((await snapshot(base + "/thin")).error, /too little text/);
  assert.match((await snapshot(base + "/gone")).error, /404/);
  assert.match((await snapshot("https://www.linkedin.com/jobs/view/1")).error, /LinkedIn/);
  assert.match((await snapshot("not a link")).error, /isn't a link/);
});
