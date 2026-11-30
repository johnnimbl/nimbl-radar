// LinkedIn posts: drafts Claude writes each week (a scheduled task inserts them), which John edits,
// copies into LinkedIn himself and marks as posted. The app never posts anything.
const STATUSES = ["Draft", "Ready", "Posted", "Skipped"];
const PILLARS = ["Market notes", "Making nearshore work", "Inside the screening", "Career notes", "Building with AI", "Other"];
const FORMATS = ["Text", "Text + image", "PDF carousel", "Poll", "Video"];

const str = (v, max) => String(v == null ? "" : v).slice(0, max);
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
const dateStr = (d) => (d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : "");

function toJson(r) {
  return {
    id: r.id, postDate: dateStr(r.post_date), pillar: r.pillar, format: r.format, hook: r.hook, body: r.body,
    status: r.status, postedUrl: r.posted_url, outcome: r.outcome, notes: r.notes, createdBy: r.created_by || "",
    createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString(),
  };
}

async function listPosts(pool) {
  const r = await pool.query("select * from linkedin_posts order by post_date desc nulls last, created_at desc limit 300");
  return r.rows.map(toJson);
}

async function createPost(pool, body) {
  const r = await pool.query(
    "insert into linkedin_posts (post_date, pillar, format, hook, body) values ($1,$2,$3,$4,$5) returning *",
    [isoDate(body.postDate), PILLARS.includes(body.pillar) ? body.pillar : "Other", FORMATS.includes(body.format) ? body.format : "Text", str(body.hook, 300).trim(), str(body.body, 6000)]);
  return toJson(r.rows[0]);
}

async function updatePost(pool, id, body) {
  const sets = [], vals = [];
  const add = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if ("postDate" in body) add("post_date", isoDate(body.postDate));
  if ("pillar" in body && PILLARS.includes(body.pillar)) add("pillar", body.pillar);
  if ("format" in body && FORMATS.includes(body.format)) add("format", body.format);
  if ("hook" in body) add("hook", str(body.hook, 300).trim());
  if ("body" in body) add("body", str(body.body, 6000));
  if ("status" in body && STATUSES.includes(body.status)) {
    add("status", body.status);
    if (body.status === "Posted") sets.push("posted_at = coalesce(posted_at, now())");
  }
  if ("postedUrl" in body) add("posted_url", /^https:\/\/(www\.)?linkedin\.com\//.test(String(body.postedUrl || "")) ? str(body.postedUrl, 500) : "");
  if ("outcome" in body) add("outcome", str(body.outcome, 2000));
  if (!sets.length) return null;
  vals.push(String(id));
  const r = await pool.query(`update linkedin_posts set ${sets.join(", ")}, updated_at = now() where id = $${vals.length} returning *`, vals);
  return r.rows.length ? toJson(r.rows[0]) : null;
}

async function deletePost(pool, id) {
  await pool.query("delete from linkedin_posts where id = $1", [String(id)]);
}

module.exports = { listPosts, createPost, updatePost, deletePost, STATUSES, PILLARS, FORMATS };
