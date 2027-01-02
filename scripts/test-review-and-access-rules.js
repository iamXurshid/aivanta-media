"use strict";
// Rules for admin sign-in, post approval, account connection, uploads, plans,
// messages and database errors.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

process.env.AIVANTA_RUNTIME_CONTEXT = "production";
process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
process.env.URL = "https://aivanta-news.netlify.app";
process.env.META_APP_ID = "app";
process.env.META_APP_SECRET = "secret";
console.error = () => {};

const root = path.join(__dirname, "..");
const { handleSuperAdminAuth } = require("../netlify/functions/super-admin-auth");
const adminShared = require("../netlify/functions/_shared/super-admin-auth");
const platformText = require("../netlify/functions/_shared/platform-text");
const { verifyStoredFile } = require("../netlify/functions/_shared/stored-file");

const OWNER = { id: "00000000-0000-4000-8000-000000000001", email: "owner@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };
const jwt = claims => "h." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".s";

function attemptsTable(clock) {
  const rows = [];
  return {
    rows,
    rest: async (url, opts = {}) => {
      await new Promise(resolve => setImmediate(resolve));
      if (!url.startsWith("super_admin_auth_attempts")) return [{ id: "audit" }];
      if (opts.method === "POST") {
        const row = { id: String(rows.length), created_at: new Date(clock.now).toISOString(), ...JSON.parse(opts.body) };
        rows.push(row);
        return [row];
      }
      const query = new URLSearchParams(url.split("?")[1]);
      return [...rows].reverse().filter(row => [...query].every(([key, value]) =>
        ["select", "order", "limit"].includes(key)
        || (value.startsWith("eq.") ? String(row[key]) === value.slice(3) : row[key] >= value.slice(4))
      )).slice(0, Number(query.get("limit") || 1000));
    }
  };
}

async function adminSignIn() {
  const clock = { now: Date.parse("2027-01-02T09:00:00Z") };
  const table = attemptsTable(clock);
  let checked = 0;
  const token = jwt({ sub: OWNER.id, session_id: "session-1", iat: clock.now / 1000, exp: clock.now / 1000 + 3600 });
  const deps = {
    envReady: () => true, now: () => clock.now, authorizedEmail: OWNER.email, rest: table.rest, signOut: async () => {},
    fetchSupabaseUser: async () => OWNER,
    passwordSignIn: async (email, password) => { checked++; return password === "right" ? { ok: true, data: { access_token: token, user: OWNER } } : { ok: false }; }
  };
  const login = (password, ip) => handleSuperAdminAuth({
    httpMethod: "POST", headers: { "x-nf-client-connection-ip": ip }, body: JSON.stringify({ email: OWNER.email, password })
  }, deps);
  const open = bearer => adminShared.requireSuperAdmin({ headers: { authorization: "Bearer " + bearer } }, deps);

  assert.equal((await open(token)).error.statusCode, 401, "a session that was not opened on the admin page is refused");

  adminShared.resetMemoryBruteForceForTests();
  const parallel = await Promise.all(Array.from({ length: 40 }, (_, i) => login("guess" + i, "198.51.100.7")));
  assert.ok(checked <= 5, "parallel requests share one limit, checked: " + checked);
  assert.ok(parallel.filter(r => r.statusCode === 429).length >= 35);
  assert.equal((await login("right", "198.51.100.7")).statusCode, 429, "the address stays locked");

  const owner = await login("right", "203.0.113.4");
  assert.equal(owner.statusCode, 200, "the owner can still sign in from another address");
  assert.equal((await open(token)).user.id, OWNER.id, "the session opened on the admin page works");
  const refreshed = jwt({ sub: OWNER.id, session_id: "session-1", iat: clock.now / 1000 + 5, exp: clock.now / 1000 + 3600 });
  assert.equal((await open(refreshed)).user.id, OWNER.id, "a refreshed token of the same session works");
  const other = jwt({ sub: OWNER.id, session_id: "session-2", iat: clock.now / 1000, exp: clock.now / 1000 + 3600 });
  assert.equal((await open(other)).error.statusCode, 401, "another session of the same user is refused");

  // Many addresses: unknown ones are slowed down, the owner's known address is not.
  for (let i = 0; i < 30; i++) await login("spread" + i, "192.0.2." + i);
  checked = 0;
  for (let i = 0; i < 10; i++) await login("spread" + i, "192.0.3." + i);
  assert.ok(checked <= 1, "unknown addresses get one check per slot");
  assert.equal((await login("right", "203.0.113.4")).statusCode, 200, "the owner's own address is not slowed down");

  // IPv6 addresses of one network share the limit.
  assert.equal(adminShared.rateLimitIp("2001:db8:1:2:aaaa::1"), adminShared.rateLimitIp("2001:0db8:1:2:bbbb:cccc::9"));
  assert.notEqual(adminShared.rateLimitIp("2001:db8:1:2::1"), adminShared.rateLimitIp("2001:db8:1:3::1"));

  checked = 0;
  const broken = { ...deps, rest: async () => { throw new Error("unavailable"); } };
  const closed = await handleSuperAdminAuth({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": "203.0.113.9" }, body: JSON.stringify({ email: OWNER.email, password: "right" }) }, broken);
  assert.equal(closed.statusCode, 503, "sign-in is closed while the attempt log is unavailable");
  assert.equal(checked, 0);

  const temporary = async secret => {
    process.env.SUPER_ADMIN_TEMP_PASSWORD = secret;
    try {
      return (await handleSuperAdminAuth({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": "203.0.113.4" }, body: JSON.stringify({ email: OWNER.email, password: secret }) },
        { ...deps, temporaryPasswordSignIn: async () => ({ ok: true, data: { access_token: token, user: OWNER } }) })).statusCode;
    } finally { delete process.env.SUPER_ADMIN_TEMP_PASSWORD; }
  };
  assert.equal(await temporary("1234"), 503, "a short temporary password is refused");
  assert.equal(await temporary("a".repeat(30)), 503, "a repetitive temporary password is refused");
  assert.equal(await temporary("Kq7vRz2mXw9TpLc4HsNd"), 200, "a 20-character random password works");
}

function channelText() {
  const post = { title: "T", content: "Main", platform_variants: { facebook: { text: "Other" }, youtube: { title: "T", privacy_status: "public" }, newsroom: { text: "ignored" } } };
  assert.deepEqual(platformText.platformOverrides(post), [{ platform: "facebook", field: "text", value: "Other" }]);
  assert.equal(platformText.overridesReviewed(post, "telegram"), true, "channels with the main text need no extra review");
  assert.equal(platformText.overridesReviewed(post, "facebook"), false);
  const reviewed = { ...post, approved_overrides_hash: platformText.overridesHash(post) };
  assert.equal(platformText.overridesReviewed(reviewed, "facebook"), true);
  reviewed.platform_variants = { facebook: { text: "Changed later" } };
  assert.equal(platformText.overridesReviewed(reviewed, "facebook"), false, "a later change needs a new review");
  assert.equal(platformText.overridesHash({ content: "x", platform_variants: {} }), null);
}

async function accountConnection() {
  const states = new Map();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    const reply = body => new Response(JSON.stringify(body), { status: 200 });
    if (url.pathname === "/auth/v1/user") return reply({ id: "u1" });
    if (url.pathname.endsWith("/workspace_clients")) return reply([{ id: "c1", workspace_id: "w1", status: "active" }]);
    if (url.pathname.endsWith("/workspace_members")) return reply([{ role: "editor" }]);
    if (url.pathname.endsWith("/meta_oauth_states")) {
      if (options.method === "POST") { const row = JSON.parse(options.body); states.set(row.state_hash, row); return reply([row]); }
      const row = states.get(url.searchParams.get("state_hash").slice(3));
      return reply(row ? [row] : []);
    }
    if (url.hostname === "graph.facebook.com") return new Response("{}", { status: 400 });
    return reply([]);
  };
  try {
    const started = await require("../netlify/functions/meta-oauth-start").handler({
      httpMethod: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ client_id: "c1", provider: "facebook_login" })
    });
    assert.equal(started.statusCode, 200, started.body);
    const setCookie = started.headers["Set-Cookie"];
    assert.match(setCookie, /HttpOnly; Secure; SameSite=Lax/);
    const state = new URL(JSON.parse(started.body).authorization_url).searchParams.get("state");
    const finish = async cookie => new URL((await require("../netlify/functions/meta-oauth-callback").handler({
      httpMethod: "GET", headers: cookie ? { cookie } : {}, rawQuery: "code=c&state=" + state
    })).headers.Location).searchParams.get("meta");
    assert.equal(await finish(""), "invalid_state", "another browser cannot finish the connection");
    assert.equal(await finish("__Secure-aivanta_oauth_meta=" + "x".repeat(43)), "invalid_state");
    assert.equal(await finish("a=1; " + setCookie.split(";")[0]), "error", "the same browser reaches the provider step");
  } finally { globalThis.fetch = realFetch; }
}

async function storedFiles() {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const check = (status, length, bytes, mime = "image/png") => verifyStoredFile({
    supabaseUrl: "https://storage.test/", serviceKey: "k", bucket: "b", path: "c/uploads/a.png", mime, maxBytes: 1000,
    fetchImpl: async (url, { method }) => method === "HEAD"
      ? new Response(null, { status, headers: { "content-length": String(length) } }) : new Response(bytes, { status: 200 })
  });
  assert.deepEqual(await check(200, 500, png), { size: 500 }, "the real size is used");
  assert.equal((await check(404, 0, png)).status, 400);
  assert.equal((await check(200, 5000, png)).status, 413);
  assert.equal((await check(200, 500, Buffer.from("<script>alert(1)</script>"))).status, 400);
  assert.equal((await check(200, 500, png, "video/mp4")).status, 400);
}

async function editorRules() {
  const CLIENT = "c1110000-0000-0000-0000-000000000001", ID = "d1110000-0000-0000-0000-000000000001";
  for (const [role, planStatus, assetStatus] of [["editor", 403, "review"], ["admin", 200, "approved"]]) {
    const deps = {
      authenticate: async () => ({ user: { id: "u1" } }), audit: async () => {}, supabaseUrl: "https://storage.test", serviceKey: "k",
      json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }),
      fetchImpl: async (url, { method }) => method === "HEAD"
        ? new Response(null, { status: 200, headers: { "content-length": "20" } })
        : method === "GET" ? new Response(Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")) : new Response("{}"),
      rest: async (url, opts = {}) => {
        const table = url.split("?")[0];
        if (table === "workspace_clients") return [{ id: CLIENT, workspace_id: "w1", timezone: "UTC" }];
        if (table === "workspace_members") return [{ role }];
        if (opts.body) return [{ id: ID, ...JSON.parse(opts.body) }];
        return [{ id: ID, plan_items: [{ title: "x", platform: "facebook" }], status: "draft" }];
      }
    };
    const plan = await require("../netlify/functions/content-ops")._internals.createHandler(deps)({
      httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "approve_plan", client_id: CLIENT, plan_id: ID })
    });
    assert.equal(plan.statusCode, planStatus, role + " approves a plan: " + plan.body);
    const upload = await require("../netlify/functions/media-library")._internals.createHandler(deps)({
      httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "register_upload", client_id: CLIENT, storage_path: CLIENT + "/uploads/a.png", mime_type: "image/png", file_size_bytes: 999 })
    });
    const asset = JSON.parse(upload.body).asset;
    assert.equal(asset.status, assetStatus, role + " upload status");
    assert.equal(asset.file_size_bytes, 20);
  }
}

async function databaseErrorsAndMessages() {
  const { rest } = require("../netlify/functions/_shared/aivanta");
  const realFetch = globalThis.fetch;
  const failWith = (status, code, message) => { globalThis.fetch = async () => new Response(JSON.stringify({ code, message }), { status }); };
  try {
    failWith(409, "23503", 'insert or update on table "marketing_posts" violates foreign key constraint "marketing_posts_fkey"');
    await assert.rejects(rest("marketing_posts", { method: "POST", body: "{}" }), error =>
      !/marketing_posts|constraint/.test(error.message) && /marketing_posts_fkey/.test(error.databaseMessage) && error.status === 409);
    failWith(400, "22023", "Selected campaign does not belong to this client.");
    await assert.rejects(rest("rpc/x", { method: "POST", body: "{}" }), /^Error: Selected campaign does not belong/);

    const ME = "a0000000-0000-4000-8000-00000000000a", YOU = "b0000000-0000-4000-8000-00000000000b", CHAT = "c0000000-0000-4000-8000-00000000000c";
    let blocked = false, insert = () => new Response(JSON.stringify([{ id: "m1" }]), { status: 201 });
    globalThis.fetch = async (input, options = {}) => {
      const url = new URL(String(input)), table = url.pathname.split("/").pop(), reply = body => new Response(JSON.stringify(body), { status: 200 });
      if (url.pathname === "/auth/v1/user") return reply({ id: ME });
      if (table === "social_user_blocks") return reply(blocked && url.searchParams.get("blocked_id") === "eq." + ME ? [{ blocker_id: YOU }] : []);
      if (table === "social_conversation_members") return reply([{ user_id: ME }, { user_id: YOU }]);
      if (table === "social_messages" && options.method === "POST") return insert();
      return reply([{ id: CHAT, user_id: YOU }]);
    };
    const send = body => require("../netlify/functions/social-messages").handler({ httpMethod: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify(body) });
    const message = { action: "send", conversation_id: CHAT, body: "hi" };
    assert.equal((await send(message)).statusCode, 201);
    insert = () => new Response(JSON.stringify({ code: "P0001", message: "MESSAGE_RATE_LIMIT" }), { status: 400 });
    assert.equal((await send(message)).statusCode, 429);
    blocked = true;
    assert.equal((await send(message)).statusCode, 403);
    assert.equal((await send({ action: "start", user_id: YOU })).statusCode, 403);
  } finally { globalThis.fetch = realFetch; }
}


function assetApprovalRoles() {
  const brand = fs.readFileSync(path.join(root, "netlify/functions/brand-os.js"), "utf8");
  const creative = fs.readFileSync(path.join(root, "netlify/functions/creative-studio.js"), "utf8");
  for (const [name, source] of [["Brand OS", brand], ["Creative Studio", creative]]) {
    assert.match(source, /APPROVER_ROLES\s*=\s*new Set\(\["owner",\s*"admin"\]\)/,
      name + " must limit approval roles to owners and admins");
    assert.match(source, /if\(!APPROVER_ROLES\.has\(client\.role\)\)return json\(403/,
      name + " must deny editor approval before changing asset status");
    assert.match(source, /return role(&&[^?]+)?\?\{\.\.\.c,role\}:null/,
      name + " must retain the authenticated workspace role for authorization");
  }
}

function databaseRules() {
  const sql = fs.readFileSync(path.join(root, "supabase/migrations/20270102060000_social_privacy_and_review_rules.sql"), "utf8");
  const grant = /grant select \(([^)]+)\) on public\.social_profiles to authenticated/.exec(sql)[1];
  assert.ok(!grant.includes("location_city"), "the city is not selectable");
  assert.doesNotMatch(sql, /grant [^;]*\bto (anon|public)\b/i, "the migration opens nothing to visitors");
  for (const [, name] of sql.matchAll(/create or replace function public\.(\w+)/g)) {
    assert.ok(sql.indexOf("revoke all on function") < sql.lastIndexOf(name), name + " has explicit access rules");
  }
  assert.match(sql, /revoke insert, update, delete on public\.ai_chat_messages/);
  const privateHelpers = fs.readFileSync(path.join(root, "supabase/migrations/20270102110000_private_social_rls_helpers.sql"), "utf8");
  assert.match(privateHelpers, /create schema if not exists private/);
  assert.match(privateHelpers, /create or replace function private\.aivanta_social_blocked_with/);
  assert.match(privateHelpers, /create or replace function private\.aivanta_social_can_interact/);
  assert.match(privateHelpers, /grant execute on function private\.aivanta_social_blocked_with\(uuid\) to authenticated/);
  assert.match(privateHelpers, /grant execute on function private\.aivanta_social_can_interact\(uuid, uuid\) to authenticated/);
  assert.match(privateHelpers, /drop function if exists public\.aivanta_social_can_interact/);
  assert.match(privateHelpers, /drop function if exists public\.aivanta_social_blocked_with/);
  const workspaceHelpers = fs.readFileSync(path.join(root, "supabase/migrations/20270102120000_private_workspace_rls_helpers.sql"), "utf8");
  for (const name of ["aivanta_is_workspace_member", "aivanta_is_client_member", "aivanta_is_conversation_member"]) {
    assert.ok(workspaceHelpers.includes("create or replace function private." + name), name + " is created in private schema");
    assert.ok(workspaceHelpers.includes("drop function public." + name), name + " public RPC is removed");
  }
  assert.match(workspaceHelpers, /alter policy "members can read their workspaces"/);
  assert.match(workspaceHelpers, /alter policy "client members read video batches"/);
  assert.match(workspaceHelpers, /alter policy "participants read messages"/);

  const social = fs.readFileSync(path.join(root, "social.js"), "utf8");
  assert.doesNotMatch(social, /from\('social_profiles'\)\.select\('\*'\)|split\('@'\)/, "the page reads listed fields and does not use the email as a name");
}

(async () => {
  await adminSignIn();
  channelText();
  await accountConnection();
  await storedFiles();
  await editorRules();
  await databaseErrorsAndMessages();
  assetApprovalRoles();
  databaseRules();
  console.log("Review and access rule tests passed.");
})().catch(error => { console.log(error); process.exitCode = 1; });
