// What people search Talent for: their recent searches, the ones they keep as "your roles", and what the
// team looks for most (public/find.js). A person sees only their own list; the team's is just words and a count.
const T = require("../public/tags.js");
const fail = (status, message) => Object.assign(new Error(message), { status });
const tidy = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 200);
const key = (s) => T.flat(tidy(s));
const who = (e) => String(e || "").toLowerCase();

// The same search again within half an hour (a refresh, the back button) counts once.
async function log(pool, email, q, found) {
  const k = key(q); if (!k || !email) return;
  const r = await pool.query("update talent_searches set at = now(), found = $3 where id = (select id from talent_searches where author = $1 and key = $2 and at > now() - interval '30 minutes' order by at desc limit 1) returning id", [who(email), k, found]);
  if (!r.rowCount) await pool.query("insert into talent_searches (author, q, key, found) values ($1,$2,$3,$4)", [who(email), tidy(q), k, found]);
  await pool.query("delete from talent_searches where at < now() - interval '180 days'");
}
async function list(pool, email) {
  const [mine, saved, team] = await Promise.all([
    pool.query("select * from (select distinct on (key) q, key, found, at from talent_searches where author = $1 order by key, at desc) x order by at desc limit 60", [who(email)]),
    pool.query("select items from talent_saved where author = $1", [who(email)]),
    pool.query("select (array_agg(q order by at desc))[1] q, count(*)::int n from talent_searches where at > now() - interval '30 days' group by key having count(*) > 1 order by n desc, max(at) desc limit 6"),
  ]);
  const found = {}; mine.rows.forEach((r) => { found[r.key] = r.found; });
  return {
    recent: mine.rows.slice(0, 8).map((r) => ({ q: r.q, found: r.found, at: r.at.toISOString() })),
    saved: saved.rowCount ? saved.rows[0].items.map((q) => ({ q, found: key(q) in found ? found[key(q)] : null })) : null, // null: hasn't chosen any yet
    team: team.rows,
  };
}
async function save(pool, email, items) {
  if (!Array.isArray(items)) throw fail(400, "Radar couldn't read that list.");
  const seen = new Set(), keep = items.filter((q) => typeof q === "string").map(tidy).filter((q) => q && !seen.has(key(q)) && seen.add(key(q)));
  if (keep.length > 24) throw fail(400, "That's the most you can keep. Take one off first.");
  await pool.query("insert into talent_saved (author, items) values ($1,$2) on conflict (author) do update set items = excluded.items, updated_at = now()", [who(email), JSON.stringify(keep)]);
  return list(pool, email);
}
// One search, or all of yours.
async function forget(pool, email, q) {
  await pool.query("delete from talent_searches where author = $1 and ($2 = '' or key = $2)", [who(email), key(q)]);
  return list(pool, email);
}
module.exports = { log, list, save, forget };
