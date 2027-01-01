"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { _internals } = require("../netlify/functions/content-ops");
const root = path.join(__dirname, "..");

for (const page of ["content-calendar.html", "content-manager.html", "content-planner.html", "media-library.html"]) {
  const html = fs.readFileSync(path.join(root, page), "utf8");
  assert.match(html, /<header class="co-header avm-header">/, page + ": final header style must exist before first paint");
  assert.match(html, /href="\/site-menu\.css"/, page + ": shared menu CSS");
}
const css = fs.readFileSync(path.join(root, "site-menu.css"), "utf8");
assert.match(css, /header\.avm-header\{[^}]*min-height:68px/);
assert.match(css, /header\.co-header:not\(:has\(> \.avm-header-controls\)\)::after\{[^}]*min-height:42px/);

const A = "c1110000-0000-0000-0000-000000000001";
const B = "c2220000-0000-0000-0000-000000000002";
const id = n => "e1110000-0000-0000-0000-" + String(n).padStart(12, "0");

async function run() {
  let posts, patches, role;
  function reset(r = "owner") {
    role = r;
    patches = [];
    posts = [
      { id: id(1), client_id: A, target_platforms: ["instagram"] },
      { id: id(2), client_id: A, target_platforms: ["instagram"] },
      { id: id(3), client_id: A, target_platforms: ["tiktok"] },
      { id: id(4), client_id: B, target_platforms: ["instagram"] }
    ];
  }
  async function rest(url, opts = {}) {
    const [table, qs = ""] = url.split("?");
    const params = new URLSearchParams(qs);
    if (table === "workspace_clients") {
      const c = params.get("id").slice(3);
      return [{ id: c, workspace_id: c }];
    }
    if (table === "workspace_members") return role ? [{ role }] : [];
    assert.equal(table, "marketing_posts");
    assert.equal(params.get("client_id"), "eq." + A, "workspace filter required");
    const ids = params.get("id");
    assert.ok(ids && (ids.startsWith("in.(") || ids.startsWith("eq.")));
    const wanted = ids.startsWith("in.(") ? ids.slice(4, -1).split(",") : [ids.slice(3)];
    const hit = posts.filter(p => wanted.includes(p.id) && p.client_id === A);
    if (opts.method === "PATCH") {
      const patch = JSON.parse(opts.body);
      patches.push({ wanted, patch });
      hit.forEach(p => Object.assign(p, patch));
    }
    return hit.map(p => ({ ...p }));
  }
  const handler = _internals.createHandler({
    authenticate: async () => ({ user: { id: id(99) } }),
    rest,
    json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }),
    audit: async () => {}
  });
  const call = body => handler({
    httpMethod: "POST",
    body: JSON.stringify({ client_id: A, post_ids: posts.map(p => p.id), ...body })
  });
  const foreignUntouched = () => assert.deepEqual(posts[3], { id: id(4), client_id: B, target_platforms: ["instagram"] });
  const start = "2027-01-08T10:00:00.000Z";

  reset();
  let res = await call({ action: "bulk_schedule", scheduled_at: start });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(patches.length, 1);
  assert.equal(JSON.parse(res.body).affected_count, 3);
  for (const p of posts.slice(0, 3)) {
    assert.equal(p.scheduled_at, start);
    assert.equal(p.status, "scheduled");
  }
  foreignUntouched();

  reset();
  res = await call({ action: "bulk_schedule", scheduled_at: start, stagger_hours: 2 });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(posts.slice(0, 3).map(p => p.scheduled_at), [
    "2027-01-08T10:00:00.000Z", "2027-01-08T12:00:00.000Z", "2027-01-08T14:00:00.000Z"
  ]);
  foreignUntouched();

  reset();
  res = await call({ action: "bulk_platforms", mode: "replace", platforms: ["youtube"] });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(patches.length, 1);
  assert.ok(posts.slice(0, 3).every(p => JSON.stringify(p.target_platforms) === '["youtube"]'));
  foreignUntouched();

  reset();
  res = await call({ action: "bulk_platforms", mode: "add", platforms: ["telegram"] });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(patches.length, 2);
  assert.deepEqual(posts.slice(0, 3).map(p => p.target_platforms), [
    ["instagram", "telegram"], ["instagram", "telegram"], ["tiktok", "telegram"]
  ]);
  foreignUntouched();

  reset();
  res = await call({ action: "bulk_platforms", mode: "remove", platforms: ["instagram"] });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(posts.slice(0, 3).map(p => p.target_platforms), [[], [], ["tiktok"]]);
  foreignUntouched();

  reset();
  res = await call({ action: "bulk_platforms", mode: "replace", platforms: [] });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(patches.length, 1);
  assert.ok(posts.slice(0, 3).every(p => p.target_platforms.length === 0));

  reset("viewer");
  res = await call({ action: "bulk_schedule", scheduled_at: start });
  assert.equal(res.statusCode, 403);
  assert.equal(patches.length, 0);

  console.log("PASS: Content Ops initial header reservation and batched bulk updates.");
}
run().catch(e => { console.error(e); process.exit(1); });
