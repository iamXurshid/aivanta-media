"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  handleSuperAdminAuth
} = require("../netlify/functions/super-admin-auth");
const {
  handleSuperAdminApi
} = require("../netlify/functions/super-admin-api");
const {
  resetMemoryBruteForceForTests,
  classifyPresence,
  sanitizeMetadata
} = require("../netlify/functions/_shared/super-admin-auth");
const {
  computeFinancialReport
} = require("../netlify/functions/_shared/super-admin-finance");

const ROOT = path.resolve(__dirname, "..");

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return header + "." + body + ".signature";
}

async function run() {
  const nowMs = Date.parse("2026-12-28T03:00:00.000Z");
  const nowSec = Math.floor(nowMs / 1000);

  const ownerUser = {
    id: "00000000-0000-4000-8000-000000000001",
    email: "xurshid@lenthe.org",
    email_confirmed_at: "2026-01-01T00:00:00Z",
    app_metadata: { provider: "email" },
    user_metadata: { full_name: "Xurshid" }
  };

  const normalUser = {
    id: "00000000-0000-4000-8000-000000000002",
    email: "normal@example.com",
    email_confirmed_at: "2026-02-01T00:00:00Z",
    app_metadata: {},
    user_metadata: { full_name: "Normal User" }
  };

  const workspaceAdminUser = {
    id: "00000000-0000-4000-8000-000000000003",
    email: "wsadmin@example.com",
    email_confirmed_at: "2026-02-01T00:00:00Z",
    app_metadata: { role: "admin" },
    user_metadata: { super_admin: true } // Spoofed user_metadata must NEVER grant access!
  };

  const passwordClaims = { aal: "aal1", role: "authenticated", amr: [{ method: "password", timestamp: nowSec - 60 }] };
  const validOwnerToken = makeJwt({ ...passwordClaims, sub: ownerUser.id, iat: nowSec - 60, exp: nowSec + 3600 });
  const validNormalToken = makeJwt({ ...passwordClaims, sub: normalUser.id, iat: nowSec - 60, exp: nowSec + 3600 });
  const validWsAdminToken = makeJwt({ ...passwordClaims, sub: workspaceAdminUser.id, iat: nowSec - 60, exp: nowSec + 3600 });
  const expiredOwnerToken = makeJwt({ sub: ownerUser.id, iat: nowSec - 7200, exp: nowSec - 10 });
  const staleOwnerToken = makeJwt({ sub: ownerUser.id, iat: nowSec - 40000, exp: nowSec + 3600 });

  const auditEntries = [];
  const signedOutTokens = [];
  const updatedAuthUsers = [];
  const restWrites = [];

  const mockDeps = {
    envReady: () => true,
    now: () => nowMs,
    authorizedEmail: "xurshid@lenthe.org",
    signOut: async (tok) => { signedOutTokens.push(tok); },
    fetchSupabaseUser: async (tok) => {
      if (tok === validOwnerToken || tok === expiredOwnerToken || tok === staleOwnerToken) return ownerUser;
      if (tok === validNormalToken) return normalUser;
      if (tok === validWsAdminToken) return workspaceAdminUser;
      return null;
    },
    fetchAuthUsers: async (page) => {
      if (page > 1) return { ok: true, users: [] };
      return {
        ok: true,
        users: [
          { ...ownerUser, created_at: "2026-01-01T00:00:00Z", last_sign_in_at: "2026-12-28T02:55:00Z" },
          { ...normalUser, created_at: "2026-12-20T00:00:00Z", last_sign_in_at: "2026-12-28T02:40:00Z" },
          { ...workspaceAdminUser, created_at: "2026-12-27T12:00:00Z", last_sign_in_at: "2026-12-28T02:58:00Z" }
        ]
      };
    },
    updateAuthUser: async (uid, patch) => {
      updatedAuthUsers.push({ uid, patch });
      return { id: uid, ...patch };
    },
    rest: async (urlPath, opts = {}) => {
      if (opts.method === "POST") {
        const parsed = opts.body ? JSON.parse(opts.body) : {};
        if (urlPath.startsWith("super_admin_audit_logs")) auditEntries.push(parsed);
        restWrites.push({ urlPath, body: parsed });
        return [{ id: "mock-id-1", ...parsed }];
      }
      if (urlPath.startsWith("super_admin_auth_attempts")) return [];
      if (urlPath.startsWith("user_presence")) {
        return [
          { user_id: ownerUser.id, last_seen_at: "2026-12-28T02:58:00Z", last_path: "/superadmin.html" },
          { user_id: normalUser.id, last_seen_at: "2026-12-28T02:45:00Z", last_path: "/marketing-studio.html" }
        ];
      }
      if (urlPath.startsWith("workspaces")) {
        return [
          { id: "ws-1", name: "Alpha Studio", slug: "alpha", status: "active", created_at: "2026-12-01T00:00:00Z" },
          { id: "ws-2", name: "Beta Media", slug: "beta", status: "suspended", created_at: "2026-12-10T00:00:00Z" }
        ];
      }
      if (urlPath.startsWith("workspace_members")) {
        return [
          { workspace_id: "ws-1", user_id: normalUser.id, role: "owner" },
          { workspace_id: "ws-2", user_id: workspaceAdminUser.id, role: "admin" }
        ];
      }
      if (urlPath.startsWith("workspace_subscriptions")) {
        return [{ workspace_id: "ws-1", plan_id: "starter", status: "active", updated_at: "2026-12-15T00:00:00Z" }];
      }
      if (urlPath.startsWith("social_accounts")) {
        assert.ok(!urlPath.includes("ciphertext"), "Super Admin API must NEVER select token ciphertexts");
        return [{ id: "sa-1", client_id: "cl-1", platform: "instagram", account_name: "Alpha IG", status: "connected", created_at: "2026-12-15T00:00:00Z" }];
      }
      if (urlPath.startsWith("workspace_clients")) return [{ id: "cl-1", workspace_id: "ws-1", name: "Alpha Client" }];
      return [];
    }
  };

  // TEST 0: CORS never falls back to a wildcard origin.
  const authModule = require("../netlify/functions/_shared/super-admin-auth");
  const previousAllowedOrigin = process.env.AIVANTA_ALLOWED_ORIGIN;
  delete process.env.AIVANTA_ALLOWED_ORIGIN;
  const noWildcardCors = authModule.noStoreJson(200, { ok: true });
  assert.equal(Object.hasOwn(noWildcardCors.headers, "Access-Control-Allow-Origin"), false);
  process.env.AIVANTA_ALLOWED_ORIGIN = "https://app.example.com";
  const exactOriginCors = authModule.noStoreJson(200, { ok: true });
  assert.equal(exactOriginCors.headers["Access-Control-Allow-Origin"], "https://app.example.com");
  if (previousAllowedOrigin === undefined) delete process.env.AIVANTA_ALLOWED_ORIGIN;
  else process.env.AIVANTA_ALLOWED_ORIGIN = previousAllowedOrigin;

  // TEST 1: Authorized Super Admin can sign in and redirects to /superadmin.html
  resetMemoryBruteForceForTests();
  const loginOk = await handleSuperAdminAuth({
    httpMethod: "POST",
    headers: { "x-forwarded-for": "203.0.113.10" },
    body: JSON.stringify({ action: "login", email: "XURSHID@LENTHE.ORG", password: "test-only-fixture-pass" })
  }, {
    ...mockDeps,
    passwordSignIn: async (email) => ({
      ok: true,
      data: { access_token: validOwnerToken, refresh_token: "rt", expires_at: nowSec + 3600, user: { ...ownerUser, email } }
    })
  });
  assert.equal(loginOk.statusCode, 200);
  const loginBody = JSON.parse(loginOk.body);
  assert.equal(loginBody.authorized, true);
  assert.equal(loginBody.redirect_to, "/superadmin.html");
  assert.ok(auditEntries.some(e => e.action === "auth.login_succeeded" && e.outcome === "success"));

  // TEST 2: Public registration on Super Admin auth endpoint is forbidden
  const regAttempt = await handleSuperAdminAuth({
    httpMethod: "POST",
    headers: {},
    body: JSON.stringify({ action: "signup", email: "attacker@evil.com", password: "123" })
  }, mockDeps);
  assert.equal(regAttempt.statusCode, 403);

  // TEST 3: Non-owner trying Super Admin login gets generic error & token is revoked
  const nonOwnerLogin = await handleSuperAdminAuth({
    httpMethod: "POST",
    headers: { "x-forwarded-for": "203.0.113.20" },
    body: JSON.stringify({ action: "login", email: normalUser.email, password: "correct-user-password" })
  }, {
    ...mockDeps,
    passwordSignIn: async () => ({
      ok: true,
      data: { access_token: validNormalToken, user: normalUser }
    })
  });
  assert.equal(nonOwnerLogin.statusCode, 401);
  assert.equal(JSON.parse(nonOwnerLogin.body).error, "Invalid credentials.");
  assert.ok(signedOutTokens.includes(validNormalToken), "Non-owner token must be revoked");

  // TEST 4: Brute-force protection locks out after 5 failures
  resetMemoryBruteForceForTests();
  const failDeps = { ...mockDeps, passwordSignIn: async () => ({ ok: false, data: null }) };
  for (let i = 0; i < 5; i++) {
    const r = await handleSuperAdminAuth({
      httpMethod: "POST",
      headers: { "x-forwarded-for": "198.51.100.5" },
      body: JSON.stringify({ action: "login", email: "xurshid@lenthe.org", password: "wrong-" + i })
    }, failDeps);
    assert.equal(r.statusCode, 401);
    assert.equal(JSON.parse(r.body).error, "Invalid credentials.");
  }
  const locked = await handleSuperAdminAuth({
    httpMethod: "POST",
    headers: { "x-forwarded-for": "198.51.100.5" },
    body: JSON.stringify({ action: "login", email: "xurshid@lenthe.org", password: "wrong-6" })
  }, failDeps);
  assert.equal(locked.statusCode, 429);
  assert.ok(locked.headers["Retry-After"]);

  // TEST 5: Direct API requests without authorization are rejected (401)
  const noAuth = await handleSuperAdminApi({ httpMethod: "GET", headers: {}, queryStringParameters: { section: "overview" } }, mockDeps);
  assert.equal(noAuth.statusCode, 401);

  // TEST 6: Expired and overly stale sessions are rejected (401)
  const expRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + expiredOwnerToken }, queryStringParameters: { section: "overview" } }, mockDeps);
  assert.equal(expRes.statusCode, 401);
  const staleRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + staleOwnerToken }, queryStringParameters: { section: "overview" } }, mockDeps);
  assert.equal(staleRes.statusCode, 401);

  // TEST 7: Normal users cannot call Super Admin APIs (403)
  const normalApiRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + validNormalToken }, queryStringParameters: { section: "users" } }, mockDeps);
  assert.equal(normalApiRes.statusCode, 403);

  // TEST 8: Workspace admins (even with spoofed user_metadata.super_admin=true) cannot access global financial data (403)
  const wsAdminFinRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + validWsAdminToken }, queryStringParameters: { section: "finance" } }, mockDeps);
  assert.equal(wsAdminFinRes.statusCode, 403);

  // TEST 9: Authorized Super Admin accesses overview, paginated users, and presence classification
  const overviewRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + validOwnerToken }, queryStringParameters: { section: "overview" } }, mockDeps);
  assert.equal(overviewRes.statusCode, 200);
  const ov = JSON.parse(overviewRes.body);
  assert.equal(ov.kpis.total_registered_users, 3);
  assert.equal(ov.kpis.currently_online_users, 1);
  assert.equal(ov.kpis.recently_active_users, 1);

  const pagedUsersRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + validOwnerToken }, queryStringParameters: { section: "users", page: "1", page_size: "2" } }, mockDeps);
  assert.equal(pagedUsersRes.statusCode, 200);
  const pu = JSON.parse(pagedUsersRes.body);
  assert.equal(pu.users.length, 2);
  assert.equal(pu.pagination.total, 3);
  assert.equal(pu.pagination.total_pages, 2);

  // TEST 9B: Auth directory pagination must disclose truncation at the safety cap.
  const paginationSource = fs.readFileSync(path.join(ROOT, "netlify/functions/super-admin-api.js"), "utf8");
  assert.ok(paginationSource.includes("auth_users_truncated"), "Admin API must disclose auth directory truncation");
  assert.ok(paginationSource.includes("AUTH_USERS_INCOMPLETE"), "User detail must not claim not-found from an incomplete auth directory");
  assert.ok(paginationSource.includes("Auth user listing reached the configured page safety limit."), "Auth pagination must detect a full final page");

  // TEST 9C: Failed dashboard queries must be surfaced as data-quality errors, not only zero-valued metrics.
  assert.ok(paginationSource.includes("query_errors:"), "Dashboard responses must expose failed source queries");
  assert.ok(paginationSource.includes("auth_users_complete:"), "Dashboard responses must expose auth directory completeness");

  // TEST 9D: Frontend must visibly warn when Auth pagination or source queries are incomplete.
  "use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  handleSuperAdminAuth
} = require("../netlify/functions/super-admin-auth");
const {
  handleSuperAdminApi
} = require("../netlify/functions/super-admin-api");
const {
  resetMemoryBruteForceForTests,
  classifyPresence,
  sanitizeMetadata
} = require("../netlify/functions/_shared/super-admin-auth");
const {
  computeFinancialReport
} = require("../netlify/functions/_shared/super-admin-finance");

const ROOT = path.resolve(__dirname, "..");

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return header + "." + body + ".signature";
}

async function run() {
  const nowMs = Date.parse("2026-12-28T03:00:00.000Z");
  const nowSec = Math.floor(nowMs / 1000);

  const ownerUser = {
    id: "00000000-0000-4000-8000-000000000001",
    email: "xurshid@lenthe.org",
    email_confirmed_at: "2026-01-01T00:00:00Z",
    app_metadata: { provider: "email" },
    user_metadata: { full_name: "Xurshid" }
  };

  const normalUser = {
    id: "00000000-0000-4000-8000-000000000002",
    email: "normal@example.com",
    email_confirmed_at: "2026-02-01T00:00:00Z",
    app_metadata: {},
    user_metadata: { full_name: "Normal User" }
  };

  const workspaceAdminUser = {
    id: "00000000-0000-4000-8000-000000000003",
    email: "wsadmin@example.com",
    email_confirmed_at: "2026-02-01T00:00:00Z",
    app_metadata: { role: "admin" },
    user_metadata: { super_admin: true } // Spoofed user_metadata must NEVER grant access!
  };

  const passwordClaims = { aal: "aal1", role: "authenticated", amr: [{ method: "password", timestamp: nowSec - 60 }] };
  const validOwnerToken = makeJwt({ ...passwordClaims, sub: ownerUser.id, iat: nowSec - 60, exp: nowSec + 3600 });
  const validNormalToken = makeJwt({ ...passwordClaims, sub: normalUser.id, iat: nowSec - 60, exp: nowSec + 3600 });
  const validWsAdminToken = makeJwt({ ...passwordClaims, sub: workspaceAdminUser.id, iat: nowSec - 60, exp: nowSec + 3600 });
  const expiredOwnerToken = makeJwt({ sub: ownerUser.id, iat: nowSec - 7200, exp: nowSec - 10 });
  const staleOwnerToken = makeJwt({ sub: ownerUser.id, iat: nowSec - 40000, exp: nowSec + 3600 });

  const auditEntries = [];
  const signedOutTokens = [];
  const updatedAuthUsers = [];
  const restWrites = [];

  const mockDeps = {
    envReady: () => true,
    now: () => nowMs,
    authorizedEmail: "xurshid@lenthe.org",
    signOut: async (tok) => { signedOutTokens.push(tok); },
    fetchSupabaseUser: async (tok) => {
      if (tok === validOwnerToken || tok === expiredOwnerToken || tok === staleOwnerToken) return ownerUser;
      if (tok === validNormalToken) return normalUser;
      if (tok === validWsAdminToken) return workspaceAdminUser;
      return null;
    },
    fetchAuthUsers: async (page) => {
      if (page > 1) return { ok: true, users: [] };
      return {
        ok: true,
        users: [
          { ...ownerUser, created_at: "2026-01-01T00:00:00Z", last_sign_in_at: "2026-12-28T02:55:00Z" },
          { ...normalUser, created_at: "2026-12-20T00:00:00Z", last_sign_in_at: "2026-12-28T02:40:00Z" },
          { ...workspaceAdminUser, created_at: "2026-12-27T12:00:00Z", last_sign_in_at: "2026-12-28T02:58:00Z" }
        ]
      };
    },
    updateAuthUser: async (uid, patch) => {
      updatedAuthUsers.push({ uid, patch });
      return { id: uid, ...patch };
    },
    rest: async (urlPath, opts = {}) => {
      if (opts.method === "POST") {
        const parsed = opts.body ? JSON.parse(opts.body) : {};
        if (urlPath.startsWith("super_admin_audit_logs")) auditEntries.push(parsed);
        restWrites.push({ urlPath, body: parsed });
        return [{ id: "mock-id-1", ...parsed }];
      }
      if (urlPath.startsWith("super_admin_auth_attempts")) return [];
      if (urlPath.startsWith("user_presence")) {
        return [
          { user_id: ownerUser.id, last_seen_at: "2026-12-28T02:58:00Z", last_path: "/superadmin.html" },
          { user_id: normalUser.id, last_seen_at: "2026-12-28T02:45:00Z", last_path: "/marketing-studio.html" }
        ];
      }
      if (urlPath.startsWith("workspaces")) {
        return [
          { id: "ws-1", name: "Alpha Studio", slug: "alpha", status: "active", created_at: "2026-12-01T00:00:00Z" },
          { id: "ws-2", name: "Beta Media", slug: "beta", status: "suspended", created_at: "2026-12-10T00:00:00Z" }
        ];
      }
      if (urlPath.startsWith("workspace_members")) {
        return [
          { workspace_id: "ws-1", user_id: normalUser.id, role: "owner" },
          { workspace_id: "ws-2", user_id: workspaceAdminUser.id, role: "admin" }
        ];
      }
      if (urlPath.startsWith("workspace_subscriptions")) {
        return [{ workspace_id: "ws-1", plan_id: "starter", status: "active", updated_at: "2026-12-15T00:00:00Z" }];
      }
      if (urlPath.startsWith("social_accounts")) {
        assert.ok(!urlPath.includes("ciphertext"), "Super Admin API must NEVER select token ciphertexts");
        return [{ id: "sa-1", client_id: "cl-1", platform: "instagram", account_name: "Alpha IG", status: "connected", created_at: "2026-12-15T00:00:00Z" }];
      }
      if (urlPath.startsWith("workspace_clients")) return [{ id: "cl-1", workspace_id: "ws-1", name: "Alpha Client" }];
      return [];
    }
  };

  // TEST 0: CORS never falls back to a wildcard origin.
  const authModule = require("../netlify/functions/_shared/super-admin-auth");
  const previousAllowedOrigin = process.env.AIVANTA_ALLOWED_ORIGIN;
  delete process.env.AIVANTA_ALLOWED_ORIGIN;
  const noWildcardCors = authModule.noStoreJson(200, { ok: true });
  assert.equal(Object.hasOwn(noWildcardCors.headers, "Access-Control-Allow-Origin"), false);
  process.env.AIVANTA_ALLOWED_ORIGIN = "https://app.example.com";
  const exactOriginCors = authModule.noStoreJson(200, { ok: true });
  assert.equal(exactOriginCors.headers["Access-Control-Allow-Origin"], "https://app.example.com");
  if (previousAllowedOrigin === undefined) delete process.env.AIVANTA_ALLOWED_ORIGIN;
  else process.env.AIVANTA_ALLOWED_ORIGIN = previousAllowedOrigin;

  // TEST 1: Authorized Super Admin can sign in and redirects to /superadmin.html
  resetMemoryBruteForceForTests();
  const loginOk = await handleSuperAdminAuth({
    httpMethod: "POST",
    headers: { "x-forwarded-for": "203.0.113.10" },
    body: JSON.stringify({ action: "login", email: "XURSHID@LENTHE.ORG", password: "test-only-fixture-pass" })
  }, {
    ...mockDeps,
    passwordSignIn: async (email) => ({
      ok: true,
      data: { access_token: validOwnerToken, refresh_token: "rt", expires_at: nowSec + 3600, user: { ...ownerUser, email } }
    })
  });
  assert.equal(loginOk.statusCode, 200);
  const loginBody = JSON.parse(loginOk.body);
  assert.equal(loginBody.authorized, true);
  assert.equal(loginBody.redirect_to, "/superadmin.html");
  assert.ok(auditEntries.some(e => e.action === "auth.login_succeeded" && e.outcome === "success"));

  // TEST 2: Public registration on Super Admin auth endpoint is forbidden
  const regAttempt = await handleSuperAdminAuth({
    httpMethod: "POST",
    headers: {},
    body: JSON.stringify({ action: "signup", email: "attacker@evil.com", password: "123" })
  }, mockDeps);
  assert.equal(regAttempt.statusCode, 403);

  // TEST 3: Non-owner trying Super Admin login gets generic error & token is revoked
  const nonOwnerLogin = await handleSuperAdminAuth({
    httpMethod: "POST",
    headers: { "x-forwarded-for": "203.0.113.20" },
    body: JSON.stringify({ action: "login", email: normalUser.email, password: "correct-user-password" })
  }, {
    ...mockDeps,
    passwordSignIn: async () => ({
      ok: true,
      data: { access_token: validNormalToken, user: normalUser }
    })
  });
  assert.equal(nonOwnerLogin.statusCode, 401);
  assert.equal(JSON.parse(nonOwnerLogin.body).error, "Invalid credentials.");
  assert.ok(signedOutTokens.includes(validNormalToken), "Non-owner token must be revoked");

  // TEST 4: Brute-force protection locks out after 5 failures
  resetMemoryBruteForceForTests();
  const failDeps = { ...mockDeps, passwordSignIn: async () => ({ ok: false, data: null }) };
  for (let i = 0; i < 5; i++) {
    const r = await handleSuperAdminAuth({
      httpMethod: "POST",
      headers: { "x-forwarded-for": "198.51.100.5" },
      body: JSON.stringify({ action: "login", email: "xurshid@lenthe.org", password: "wrong-" + i })
    }, failDeps);
    assert.equal(r.statusCode, 401);
    assert.equal(JSON.parse(r.body).error, "Invalid credentials.");
  }
  const locked = await handleSuperAdminAuth({
    httpMethod: "POST",
    headers: { "x-forwarded-for": "198.51.100.5" },
    body: JSON.stringify({ action: "login", email: "xurshid@lenthe.org", password: "wrong-6" })
  }, failDeps);
  assert.equal(locked.statusCode, 429);
  assert.ok(locked.headers["Retry-After"]);

  // TEST 5: Direct API requests without authorization are rejected (401)
  const noAuth = await handleSuperAdminApi({ httpMethod: "GET", headers: {}, queryStringParameters: { section: "overview" } }, mockDeps);
  assert.equal(noAuth.statusCode, 401);

  // TEST 6: Expired and overly stale sessions are rejected (401)
  const expRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + expiredOwnerToken }, queryStringParameters: { section: "overview" } }, mockDeps);
  assert.equal(expRes.statusCode, 401);
  const staleRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + staleOwnerToken }, queryStringParameters: { section: "overview" } }, mockDeps);
  assert.equal(staleRes.statusCode, 401);

  // TEST 7: Normal users cannot call Super Admin APIs (403)
  const normalApiRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + validNormalToken }, queryStringParameters: { section: "users" } }, mockDeps);
  assert.equal(normalApiRes.statusCode, 403);

  // TEST 8: Workspace admins (even with spoofed user_metadata.super_admin=true) cannot access global financial data (403)
  const wsAdminFinRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + validWsAdminToken }, queryStringParameters: { section: "finance" } }, mockDeps);
  assert.equal(wsAdminFinRes.statusCode, 403);

  // TEST 9: Authorized Super Admin accesses overview, paginated users, and presence classification
  const overviewRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + validOwnerToken }, queryStringParameters: { section: "overview" } }, mockDeps);
  assert.equal(overviewRes.statusCode, 200);
  const ov = JSON.parse(overviewRes.body);
  assert.equal(ov.kpis.total_registered_users, 3);
  assert.equal(ov.kpis.currently_online_users, 1);
  assert.equal(ov.kpis.recently_active_users, 1);

  const pagedUsersRes = await handleSuperAdminApi({ httpMethod: "GET", headers: { authorization: "Bearer " + validOwnerToken }, queryStringParameters: { section: "users", page: "1", page_size: "2" } }, mockDeps);
  assert.equal(pagedUsersRes.statusCode, 200);
  const pu = JSON.parse(pagedUsersRes.body);
  assert.equal(pu.users.length, 2);
  assert.equal(pu.pagination.total, 3);
  assert.equal(pu.pagination.total_pages, 2);

  // TEST 9B: Auth directory pagination must disclose truncation at the safety cap.
  const paginationSource = fs.readFileSync(path.join(ROOT, "netlify/functions/super-admin-api.js"), "utf8");
  assert.ok(paginationSource.includes("auth_users_truncated"), "Admin API must disclose auth directory truncation");
  assert.ok(paginationSource.includes("AUTH_USERS_INCOMPLETE"), "User detail must not claim not-found from an incomplete auth directory");
  assert.ok(paginationSource.includes("Auth user listing reached the configured page safety limit."), "Auth pagination must detect a full final page");

  // TEST 9C: Failed dashboard queries must be surfaced as data-quality errors, not only zero-valued metrics.
  assert.ok(paginationSource.includes("query_errors:"), "Dashboard responses must expose failed source queries");
  assert.ok(paginationSource.includes("auth_users_complete:"), "Dashboard responses must expose auth directory completeness");

  // TEST 9D: Frontend must visibly warn when Auth pagination or source queries are incomplete.
  const superAdminUi = fs.readFileSync(path.join(ROOT, "superadmin.js"), "utf8");
  const qualityStart = superAdminUi.indexOf("  function dataQualityMessages(data) {");
  const qualityEnd = superAdminUi.indexOf("  function renderOverview(data) {", qualityStart);
  assert.ok(qualityStart >= 0 && qualityEnd > qualityStart, "Super Admin UI must define data-quality warning logic");
  const qualityHelpers = superAdminUi.slice(qualityStart, qualityEnd);
  const dataQualityMessages = new Function("obj", "arr", "t", "fmtNum", qualityHelpers + "\nreturn dataQualityMessages;");
  const translate = (key, values = {}) => key + (values.count ? ":" + values.count : "");
  const qualityWarnings = dataQualityMessages(
    (value) => value && typeof value === "object" ? value : {},
    (value) => Array.isArray(value) ? value : [],
    translate,
    String
  );
  assert.deepEqual(qualityWarnings({ data_quality: { auth_users_complete: false, query_errors: ["failed"] } }), [
    "quality.authIncomplete", "quality.queryErrors:1"
  ], "Incomplete Auth directory and failed queries must both produce warnings");
  assert.deepEqual(qualityWarnings({ data_quality: { auth_users_complete: true, query_errors: [] } }), [],
    "Complete data sources must not show a warning");
  assert.deepEqual(qualityWarnings({ data_quality: { auth_users_complete: true, query_errors: ["failed"] } }), [
    "quality.queryErrors:1"
  ], "Failed source queries must show a warning even when Auth pagination is complete");
  for (const key of ["quality.title", "quality.authIncomplete", "quality.queryErrors"]) {
    assert.ok(superAdminUi.includes('"' + key + '"'), "Super Admin UI must translate " + key + " in UZ/EN/RU dictionaries");
  }
  assert.ok((superAdminUi.match(/dataQualityAlert\(d\)/g) || []).length >= 3,
    "Overview, users, and user detail must render data-quality warnings");

  // TEST 10A: Owner-only bootstrap preserves existing app_metadata and never accepts a client target ID.
  const bootstrapOwner = await handleSuperAdminApi({
    httpMethod: "POST",
    headers: { authorization: "Bearer " + validOwnerToken },
    body: JSON.stringify({ action: "bootstrap_owner_super_admin", user_id: normalUser.id })
  }, mockDeps);
  assert.equal(bootstrapOwner.statusCode, 200);
  assert.equal(updatedAuthUsers.length, 1);
  assert.equal(updatedAuthUsers[0].uid, ownerUser.id);
  assert.deepEqual(updatedAuthUsers[0].patch.app_metadata, {
    provider: "email",
    super_admin: true
  });
  assert.ok(auditEntries.some(e => e.action === "owner.super_admin_bootstrapped" && e.target_id === ownerUser.id));

  // TEST 10: Audited mutations & self-suspension guard
  const selfSuspend = await handleSuperAdminApi({
    httpMethod: "POST",
    headers: { authorization: "Bearer " + validOwnerToken },
    body: JSON.stringify({ action: "set_account_status", user_id: ownerUser.id, status: "suspended", reason: "test" })
  }, mockDeps);
  assert.equal(selfSuspend.statusCode, 400);

  const suspendOk = await handleSuperAdminApi({
    httpMethod: "POST",
    headers: { authorization: "Bearer " + validOwnerToken },
    body: JSON.stringify({ action: "set_account_status", user_id: normalUser.id, status: "suspended", reason: "Abuse investigation" })
  }, mockDeps);
  assert.equal(suspendOk.statusCode, 200);
  assert.equal(updatedAuthUsers.length, 2);
  assert.ok(auditEntries.some(e => e.action === "user.suspended" && e.target_id === normalUser.id));

  const badPlan = await handleSuperAdminApi({
    httpMethod: "POST",
    headers: { authorization: "Bearer " + validOwnerToken },
    body: JSON.stringify({ action: "change_subscription", workspace_id: "ws-1", plan_id: "nonexistent_plan", status: "active", reason: "test" })
  }, mockDeps);
  assert.equal(badPlan.statusCode, 400);

  const goodPlan = await handleSuperAdminApi({
    httpMethod: "POST",
    headers: { authorization: "Bearer " + validOwnerToken },
    body: JSON.stringify({ action: "change_subscription", workspace_id: "ws-1", plan_id: "growth", status: "active", reason: "Owner approved upgrade" })
  }, mockDeps);
  assert.equal(goodPlan.statusCode, 200);
  assert.ok(auditEntries.some(e => e.action === "subscription.changed" && e.target_id === "ws-1"));

  // TEST 11: Financial calculations match source records & NEVER multiply price * user_count
  const zeroPaidReport = computeFinancialReport({
    paymentOrders: [],
    aiCostEvents: [],
    operationalExpenses: [],
    subscriptions: [
      { workspace_id: "ws-1", plan_id: "business", status: "active" },
      { workspace_id: "ws-2", plan_id: "growth", status: "active" }
    ],
    workspaces: [{ id: "ws-1", name: "Alpha" }, { id: "ws-2", name: "Beta" }],
    now: new Date(nowMs)
  });
  assert.equal(zeroPaidReport.revenue.total_usd, 0, "Must never fabricate revenue from subscription counts");
  assert.equal(zeroPaidReport.revenue.mrr_usd, null);
  assert.equal(zeroPaidReport.revenue.arr.value_usd, null);
  assert.equal(zeroPaidReport.revenue.arr.status, "unavailable");
  assert.equal(zeroPaidReport.costs.storage_status, "unavailable");
  assert.equal(zeroPaidReport.costs.infrastructure_status, "unavailable");

  const realFinanceReport = computeFinancialReport({
    paymentOrders: [
      { id: "o1", workspace_id: "ws-1", plan_id: "starter", amount_minor: 4900, currency: "usd", status: "paid", paid_at: "2026-12-28T01:00:00Z", period_start: "2026-12-15T00:00:00Z", period_end: "2027-01-14T00:00:00Z" },
      { id: "o2", workspace_id: "ws-2", plan_id: "growth", amount_minor: 9900, currency: "usd", status: "paid", paid_at: "2026-12-20T01:00:00Z", period_start: "2026-12-15T00:00:00Z", period_end: "2027-01-14T00:00:00Z" },
      { id: "o3", workspace_id: "ws-2", plan_id: "growth", amount_minor: 9900, currency: "usd", status: "failed", created_at: "2026-12-21T01:00:00Z" },
      { id: "o4", workspace_id: "ws-1", plan_id: "starter", amount_minor: 1000, currency: "usd", status: "refunded", created_at: "2026-12-22T01:00:00Z" },
      { id: "o5", workspace_id: "ws-1", plan_id: "starter", amount_minor: 2500, currency: "usd", status: "pending", created_at: "2026-12-28T02:00:00Z" }
    ],
    aiCostEvents: [
      { workspace_id: "ws-1", provider: "openai", model: "gpt-4o-mini", actual_usd: 12.5, status: "settled", created_at: "2026-12-27T00:00:00Z" },
      { workspace_id: "ws-2", provider: "video-render", model: "remotion-v1", actual_usd: 7.5, status: "settled", created_at: "2026-12-27T00:00:00Z" },
      { workspace_id: "ws-2", provider: "openai", model: "gpt-4o-mini", reserved_usd: 50, status: "released", created_at: "2026-12-27T00:00:00Z" }
    ],
    operationalExpenses: [
      { category: "storage", provider: "Supabase Storage", amount_usd: 5, is_direct_cogs: true, occurred_on: "2026-12-25" },
      { category: "infrastructure", provider: "Netlify", amount_usd: 19, is_direct_cogs: false, occurred_on: "2026-12-25" }
    ],
    workspaces: [{ id: "ws-1", name: "Alpha" }, { id: "ws-2", name: "Beta" }],
    now: new Date(nowMs)
  });
  assert.equal(realFinanceReport.revenue.total_usd, 148);
  assert.equal(realFinanceReport.payments.refunded_usd, 10);
  assert.equal(realFinanceReport.revenue.net_after_refunds_usd, 138);
  assert.equal(realFinanceReport.payments.outstanding_usd, 25);
  assert.equal(realFinanceReport.payments.successful_count, 2);
  assert.equal(realFinanceReport.payments.failed_count, 1);
  assert.equal(realFinanceReport.revenue.today_usd, 49);
  assert.equal(realFinanceReport.revenue.mrr_usd, 148);
  assert.equal(realFinanceReport.revenue.arr.value_usd, 1776);
  assert.equal(realFinanceReport.costs.ai_usd, 12.5);
  assert.equal(realFinanceReport.costs.video_rendering_usd, 7.5);
  assert.equal(realFinanceReport.costs.storage_usd, 5);
  assert.equal(realFinanceReport.costs.infrastructure_usd, 19);
  assert.equal(realFinanceReport.costs.direct_cogs_usd, 25);
  assert.equal(realFinanceReport.costs.total_recorded_expenses_usd, 44);
  assert.equal(realFinanceReport.profitability.gross_profit_usd, 113); // 138 - 25
  assert.equal(realFinanceReport.profitability.net_profit_usd, 94);    // 138 - 44
  assert.equal(realFinanceReport.profitability.completeness, "complete");
  assert.equal(realFinanceReport.charts.daily.length, 14);
  assert.equal(realFinanceReport.charts.monthly.length, 12);

  // TEST 12: Metadata sanitizer strips secrets
  const cleanMeta = sanitizeMetadata({ reason: "ok", password: "secret", access_token: "abc", nested: { service_role_key: "xyz" } });
  assert.equal(cleanMeta.password, "[redacted]");
  assert.equal(cleanMeta.access_token, "[redacted]");
  assert.equal(cleanMeta.nested.service_role_key, "[redacted]");

  // TEST 13: Presence classification thresholds
  assert.equal(classifyPresence(new Date(nowMs - 2 * 60 * 1000).toISOString(), nowMs), "online");
  assert.equal(classifyPresence(new Date(nowMs - 15 * 60 * 1000).toISOString(), nowMs), "recently_active");
  assert.equal(classifyPresence(new Date(nowMs - 60 * 60 * 1000).toISOString(), nowMs), "offline");

  // TEST 14: Frontend bundles & public navigation hygiene (zero secrets, zero public link to /superadmin.html)
  const siteMenuJs = fs.readFileSync(path.join(ROOT, "site-menu.js"), "utf8");
  assert.ok(!siteMenuJs.includes("superadmin"), "Normal user navigation must NOT link to /superadmin.html");

  for (const rel of ["superadmin.html", "superadmin.css", "superadmin.js"]) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(!/service_role|sb_secret_|sk_live_|sk_test_/i.test(content), rel + " must never contain secrets");
    assert.ok(!/[🌀-🫿]/u.test(content), rel + " must not contain emoji icons");
  }

  const msJs = fs.readFileSync(path.join(ROOT, "marketing-studio.js"), "utf8");
  assert.ok(msJs.includes("/.netlify/functions/super-admin-auth"), "Login flow must check server-side Super Admin redirect");
  assert.ok(msJs.includes("/.netlify/functions/user-presence"), "Authenticated workspace must send presence heartbeat");

  // TEST 15: Migration SQL RLS & least-privilege verification
  const migSql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261228010000_super_admin_control_center.sql"), "utf8");
  for (const tbl of ["public.user_presence", "public.super_admin_audit_logs", "public.super_admin_auth_attempts", "public.platform_operational_expenses"]) {
    assert.ok(migSql.includes("ALTER TABLE " + tbl + " ENABLE ROW LEVEL SECURITY;"), tbl + " must enable RLS");
  }
  for (const privTbl of ["public.super_admin_audit_logs", "public.super_admin_auth_attempts", "public.platform_operational_expenses"]) {
    assert.ok(migSql.includes("REVOKE ALL ON TABLE " + privTbl + " FROM PUBLIC, anon, authenticated;"), privTbl + " must revoke client grants");
  }
  assert.ok(migSql.includes("(select auth.uid()) = user_id"), "user_presence RLS must use initPlan (select auth.uid())");
  assert.ok(!/auth\.role\s*\(/i.test(migSql), "Migration must not use deprecated auth.role()");
  assert.ok(!/user_metadata/i.test(migSql), "Migration must not use user_metadata in RLS");
  assert.ok(!/SECURITY DEFINER/i.test(migSql), "Migration must not add SECURITY DEFINER functions");

  // TEST 16: ACL hardening migration must preserve only the runtime-required service_role grants.
  const aclHardeningSql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20270101160000_super_admin_acl_hardening.sql"), "utf8");
  const expectedAcl = [
    ["public.user_presence", "SELECT, INSERT, UPDATE"],
    ["public.super_admin_auth_attempts", "SELECT, INSERT"],
    ["public.platform_operational_expenses", "SELECT, INSERT"]
  ];
  for (const [table, privileges] of expectedAcl) {
    assert.ok(
      aclHardeningSql.includes("REVOKE ALL ON TABLE " + table + " FROM service_role;"),
      table + " must first revoke inherited service_role privileges"
    );
    assert.ok(
      aclHardeningSql.includes("GRANT " + privileges + " ON TABLE " + table + " TO service_role;"),
      table + " must grant only runtime-required privileges"
    );
  }
  assert.ok(
    !/GRANT\\s+(?:ALL|[^;]*(?:DELETE|TRUNCATE|REFERENCES|TRIGGER|MAINTAIN))\\s+ON\\s+TABLE\\s+public\\.(?:user_presence|super_admin_auth_attempts|platform_operational_expenses)\\s+TO\\s+service_role/i.test(aclHardeningSql),
    "ACL hardening must not restore destructive or unused service_role privileges"
  );
  assert.ok(
    !/REVOKE\\s+ALL\\s+ON\\s+TABLE\\s+public\\.super_admin_audit_logs\\s+FROM\\s+service_role/i.test(aclHardeningSql),
    "Existing append-only audit-log grant must remain unchanged by this follow-up"
  );

  // TEST 17: AI Agent monitoring contract.
  const adminApiSource = fs.readFileSync(path.join(ROOT, "netlify/functions/super-admin-api.js"), "utf8");
  const agentMonitoringUiSource = fs.readFileSync(path.join(ROOT, "superadmin.js"), "utf8");
  assert.ok(adminApiSource.includes("recent_agent_runs: recentRuns"), "AI Agent monitoring must return recent runs");
  assert.ok(adminApiSource.includes("stale_running") && adminApiSource.includes("average_duration_ms") && adminApiSource.includes("failed_24h"), "AI Agent monitoring must calculate health and duration metrics");
  assert.ok(agentMonitoringUiSource.includes('t("ai.runMonitoring")') && agentMonitoringUiSource.includes('t("ai.staleWarning"'), "Super Admin AI costs view must render monitoring and stale-run warning");
  assert.ok(agentMonitoringUiSource.includes('esc(r.error_code || DASH)'), "Agent run error codes must be escaped before rendering");

  console.log("PASS: test-super-admin-security-and-finance.js (17/17 checks passed)");
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
