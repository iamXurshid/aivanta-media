"use strict";
// Regression: editors must not approve their own content or switch off the approval requirement.
// Runs the real handlers against an in-memory Supabase mock (no network, no database).
const assert = require("node:assert/strict");
process.env.AIVANTA_RUNTIME_CONTEXT = "production";
process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-key-not-real";

const WS = "aaaa0000-0000-0000-0000-000000000001";
const CLIENT = "c1110000-0000-0000-0000-000000000001";
const POST = "e1110000-0000-0000-0000-000000000001";
const USERS = { owner: "11111111-1111-1111-1111-111111111111", admin: "22222222-2222-2222-2222-222222222222",
  editor: "44444444-4444-4444-4444-444444444444", viewer: "33333333-3333-3333-3333-333333333333" };
let currentUser = null;
let writes = [];
let postRow;

function reset() {
  writes = [];
  postRow = { id: POST, client_id: CLIENT, title: "T", content: "C", media: [], status: "in_review", approval_status: "pending", created_by: USERS.editor };
}
function rows(table) {
  return {
    workspace_members: Object.entries(USERS).map(([role, id]) => ({ workspace_id: WS, user_id: id, role })),
    workspace_clients: [{ id: CLIENT, workspace_id: WS, name: "A", status: "active", approval_required: true, timezone: "UTC" }],
    workspace_subscriptions: [{ workspace_id: WS, plan_id: "internal", status: "grandfathered" }],
    marketing_posts: [postRow]
  }[table] || [];
}
function match(list, params) {
  return list.filter(row => [...params.entries()].every(([k, v]) => ["select", "order", "limit"].includes(k) ||
    (v.startsWith("eq.") ? String(row[k]) === v.slice(3) : v.startsWith("in.(") ? v.slice(4, -1).split(",").includes(String(row[k])) : true)));
}
global.fetch = async (url, opts = {}) => {
  const u = new URL(String(url));
  const method = (opts.method || "GET").toUpperCase();
  const mk = (status, data) => ({ ok: status < 400, status, text: async () => JSON.stringify(data), json: async () => data, headers: new Map() });
  if (u.pathname === "/auth/v1/user") return currentUser ? mk(200, { id: currentUser }) : mk(401, {});
  if (u.pathname.startsWith("/rest/v1/")) {
    const table = u.pathname.slice(9);
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (method !== "GET") writes.push({ table, method, body });
    const list = rows(table);
    if (method === "GET") return mk(200, match(list, u.searchParams));
    if (method === "POST") return mk(201, (Array.isArray(body) ? body : [body]).map(b => ({ id: "99990000-0000-0000-0000-000000000001", ...b })));
    if (method === "PATCH") return mk(200, match(list, u.searchParams).map(r => ({ ...r, ...body })));
    if (method === "DELETE") return mk(200, match(list, u.searchParams));
  }
  return mk(404, {});
};

const contentOps = require("../netlify/functions/content-ops").handler;
const publisher = require("../netlify/functions/marketing-publisher").handler;
const accounts = require("../netlify/functions/social-account-manager").handler;

async function call(handler, role, method, body) {
  reset();
  currentUser = role ? USERS[role] : null;
  const res = await handler({ httpMethod: method, headers: { host: "aivanta-news.netlify.app", authorization: "Bearer t" },
    queryStringParameters: {}, body: body ? JSON.stringify(body) : undefined }, {});
  return { status: res.statusCode, writes: writes.filter(w => w.table !== "audit_events"), body: JSON.parse(res.body || "{}") };
}
const approvedWrites = ws => ws.filter(w => w.table === "marketing_posts" && w.body && (w.body.approval_status === "approved" || w.body.status === "approved"));

let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log("PASS:", name); }

(async () => {
  for (const role of ["editor"]) {
    await check(role + " cannot create a post already approved", async () => {
      const r = await call(contentOps, role, "POST", { client_id: CLIENT, action: "create_post", title: "x", status: "approved" });
      assert.equal(r.status, 403); assert.equal(approvedWrites(r.writes).length, 0);
    });
    await check(role + " cannot set status approved via update_post", async () => {
      const r = await call(contentOps, role, "POST", { client_id: CLIENT, action: "update_post", post_id: POST, status: "approved" });
      assert.equal(r.status, 403); assert.equal(approvedWrites(r.writes).length, 0);
    });
    await check(role + " cannot set status approved via bulk_status", async () => {
      const r = await call(contentOps, role, "POST", { client_id: CLIENT, action: "bulk_status", post_ids: [POST], status: "approved" });
      assert.equal(r.status, 403); assert.equal(approvedWrites(r.writes).length, 0);
    });
    await check(role + " cannot approve via legacy marketing-publisher approve", async () => {
      const r = await call(publisher, role, "PATCH", { post_id: POST, action: "approve" });
      assert.equal(r.status, 403); assert.equal(approvedWrites(r.writes).length, 0);
      assert.equal(r.writes.filter(w => w.table === "marketing_publications").length, 0);
    });
    await check(role + " cannot disable approval_required via update_client", async () => {
      const r = await call(accounts, role, "POST", { action: "update_client", client_id: CLIENT, approval_required: false });
      assert.equal(r.status, 403); assert.equal(r.writes.filter(w => w.table === "workspace_clients").length, 0);
    });
    await check(role + " cannot disable approval_required via update_client_ai_mode", async () => {
      const r = await call(accounts, role, "POST", { action: "update_client_ai_mode", client_id: CLIENT, approval_required: false });
      assert.equal(r.status, 403); assert.equal(r.writes.filter(w => w.table === "workspace_clients").length, 0);
    });
  }
  for (const role of ["owner", "admin"]) {
    await check(role + " can still approve (content-ops create/update/bulk and publisher)", async () => {
      let r = await call(contentOps, role, "POST", { client_id: CLIENT, action: "create_post", title: "x", status: "approved" });
      assert.equal(r.status, 201); assert.equal(approvedWrites(r.writes).length, 1);
      r = await call(contentOps, role, "POST", { client_id: CLIENT, action: "update_post", post_id: POST, status: "approved" });
      assert.equal(r.status, 200);
      r = await call(contentOps, role, "POST", { client_id: CLIENT, action: "bulk_status", post_ids: [POST], status: "approved" });
      assert.equal(r.status, 200);
      r = await call(publisher, role, "PATCH", { post_id: POST, action: "approve" });
      assert.equal(r.status, 200); assert.equal(approvedWrites(r.writes).length, 1);
      r = await call(accounts, role, "POST", { action: "update_client_ai_mode", client_id: CLIENT, approval_required: false });
      assert.equal(r.status, 200);
    });
  }
  await check("editor keeps normal editing: create draft, submit to review, bulk in_review, rename client", async () => {
    let r = await call(contentOps, "editor", "POST", { client_id: CLIENT, action: "create_post", title: "x" });
    assert.equal(r.status, 201); assert.equal(r.writes[0].body.approval_status, "pending");
    r = await call(contentOps, "editor", "POST", { client_id: CLIENT, action: "update_post", post_id: POST, status: "in_review", content: "edited" });
    assert.equal(r.status, 200);
    r = await call(contentOps, "editor", "POST", { client_id: CLIENT, action: "bulk_status", post_ids: [POST], status: "in_review" });
    assert.equal(r.status, 200);
    r = await call(accounts, "editor", "POST", { action: "update_client", client_id: CLIENT, name: "Renamed brand" });
    assert.equal(r.status, 200);
  });
  await check("viewer and anonymous stay blocked on writes", async () => {
    let r = await call(contentOps, "viewer", "POST", { client_id: CLIENT, action: "create_post", title: "x", status: "approved" });
    assert.equal(r.status, 403); assert.equal(r.writes.length, 0);
    r = await call(publisher, "viewer", "PATCH", { post_id: POST, action: "approve" });
    assert.equal(r.status, 404); assert.equal(r.writes.length, 0);
    r = await call(contentOps, null, "POST", { client_id: CLIENT, action: "create_post", title: "x" });
    assert.equal(r.status, 401);
  });
  console.log("Content Ops approval RBAC: " + passed + "/" + passed + " checks passed");
})().catch(e => { console.error("FAIL:", e.message); process.exit(1); });
