"use strict";

const assert = require("node:assert/strict");
const { test, beforeEach, afterEach } = require("node:test");

const ENV_KEYS = ["SUPER_ADMIN_REQUIRE_MFA", "AIVANTA_RUNTIME_CONTEXT", "SUPER_ADMIN_EMAIL", "SUPER_ADMIN_REQUIRE_APP_METADATA", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
let saved;
let originalFetch;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
  // Legacy MFA-specific tests opt in explicitly; separate tests cover password-only default.\n  process.env.SUPER_ADMIN_REQUIRE_MFA = "true";
  // Wave 5.4: owner email is no longer hardcoded; tests configure SUPER_ADMIN_EMAIL explicitly.
  process.env.SUPER_ADMIN_EMAIL = "xurshid@lenthe.org";
  delete process.env.SUPER_ADMIN_REQUIRE_APP_METADATA;
  process.env.AIVANTA_RUNTIME_CONTEXT = "production";
  originalFetch = global.fetch;
  global.fetch = async () => { throw new Error("Network access is forbidden in this test."); };
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
  global.fetch = originalFetch;
});

const auth = require("../netlify/functions/_shared/super-admin-auth");
const api = require("../netlify/functions/super-admin-api");
const login = require("../netlify/functions/super-admin-auth");
const presence = require("../netlify/functions/user-presence");

const OWNER = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const WS = "00000000-0000-4000-8000-000000000003";
const FOREIGN_WS = "00000000-0000-4000-8000-000000000004";

function fixture(options = {}) {
  auth.resetMemoryBruteForceForTests();
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const owner = {
    id: OWNER, email: auth.getAuthorizedSuperAdminEmail(), email_confirmed_at: "2026-01-01T00:00:00Z",
    app_metadata: {}, user_metadata: {},
    factors: options.enrolled === false ? [] : [{ id: "factor-1", factor_type: "totp", status: "verified", friendly_name: "phone" }]
  };
  const other = { id: OTHER, email: "workspace-owner@example.com", email_confirmed_at: "2026-01-01T00:00:00Z",
    user_metadata: { super_admin: true, role: "owner" }, app_metadata: { role: "admin" },
    factors: [{ id: "factor-2", factor_type: "totp", status: "verified" }] };
  const tokens = new Map();
  function token(user, extra = {}) {
    const payload = { sub: user.id, role: "authenticated", aal: "aal1", iat: now, exp: now + 3600,
      amr: [{ method: "password", timestamp: now - 10 }], nonce: tokens.size, ...extra };
    const value = [Buffer.from('{"alg":"HS256"}').toString("base64url"), Buffer.from(JSON.stringify(payload)).toString("base64url"), "mock"].join(".");
    tokens.set(value, user);
    return value;
  }
  const aal2 = u => token(u, { aal: "aal2", amr: [{ method: "password", timestamp: now - 10 }, { method: "totp", timestamp: now }] });
  const f = { owner, other, token, aal2, tokens, audits: [], writes: [], attempts: [], mfaCalls: [], signedOut: [], failAudit: false, failLimiter: false };
  f.ownerAal1 = token(owner);
  f.ownerAal2 = aal2(owner);
  f.otherAal2 = aal2(other);
  f.deps = {
    envReady: () => true,
    now: () => nowMs,
    fetchSupabaseUser: async t => {
      const u = tokens.get(t);
      return u ? structuredClone(u) : null;
    },
    fetchAuthUsers: async () => ({ ok: true, users: [] }),
    updateAuthUser: async (id, patch) => { f.writes.push({ type: "auth-user", id, patch }); return {}; },
    signOut: async t => { f.signedOut.push(t); },
    rest: async (url, opts = {}) => {
      if (url.startsWith("super_admin_audit_logs") || url.startsWith("audit_events")) {
        if (opts.method === "POST") {
          if (f.failAudit) throw new Error("audit unavailable");
          f.audits.push({ table: url, ...JSON.parse(opts.body) });
          return [];
        }
      }
      if (url.startsWith("super_admin_auth_attempts")) {
        if (f.failLimiter) throw new Error("limiter unavailable");
        if (opts.method === "POST") { f.attempts.push(JSON.parse(opts.body)); return []; }
        const identifier = decodeURIComponent((url.match(/identifier_hash\.eq\.([^,]+)/) || [])[1] || "");
        const ip = decodeURIComponent((url.match(/ip_hash\.eq\.([^)]+)/) || [])[1] || "");
        return f.attempts.filter(a => !a.succeeded && (a.identifier_hash === identifier || a.ip_hash === ip));
      }
      if (url.startsWith("workspace_members?")) {
        return url.includes("workspace_id=eq." + WS) && url.includes("user_id=eq." + OTHER) ? [{ workspace_id: WS }] : [];
      }
      if (opts.method) {
        f.writes.push({ type: url, body: opts.body ? JSON.parse(opts.body) : null });
        return [{ id: "created" }];
      }
      return [];
    },
    mfaRequest: async (t, method, path, body) => {
      f.mfaCalls.push({ t, method, path, body });
      if (method === "POST" && path === "/factors") {
        owner.factors.push({ id: "factor-new", factor_type: "totp", status: "unverified", friendly_name: body.friendly_name });
        return { ok: true, status: 200, data: { id: "factor-new", type: "totp", totp: { secret: "MOCKSETUPKEY", qr_code: "<svg></svg>" } } };
      }
      if (method === "DELETE") {
        const id = decodeURIComponent(path.split("/")[2]);
        owner.factors = owner.factors.filter(x => x.id !== id);
        return { ok: true, status: 200, data: {} };
      }
      if (path.endsWith("/challenge")) return { ok: true, status: 200, data: { id: "challenge-1" } };
      if (path.endsWith("/verify")) {
        if (body.code !== "123456") return { ok: false, status: 422, data: { message: "upstream detail" } };
        const id = decodeURIComponent(path.split("/")[2]);
        owner.factors.find(x => x.id === id).status = "verified";
        return { ok: true, status: 200, data: { access_token: aal2(owner) } };
      }
      throw new Error("Unexpected MFA request");
    }
  };
  f.deps.passwordSignIn = async email => {
    const u = email === owner.email ? owner : other;
    return { ok: true, data: { access_token: u === owner ? f.ownerAal1 : f.otherAal2, refresh_token: "mock-refresh", user: structuredClone(u) } };
  };
  return f;
}

function ev(t, method = "GET", body, extra = {}) {
  return {
    httpMethod: method,
    headers: { ...(t ? { authorization: "Bearer " + t } : {}), "x-nf-client-connection-ip": "192.0.2.10", ...(extra.headers || {}) },
    queryStringParameters: extra.query || { section: "settings" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  };
}
const json = r => JSON.parse(r.body);

test("MFA is optional by default and can be explicitly enabled", async () => {
  const f = fixture();
  for (const context of ["production", "", "unknown", "deploy-preview", "branch-deploy"]) {
    process.env.AIVANTA_RUNTIME_CONTEXT = context;
    delete process.env.SUPER_ADMIN_REQUIRE_MFA;
    assert.equal(auth.isSuperAdminMfaRequired(), false);
    process.env.SUPER_ADMIN_REQUIRE_MFA = "false";
    assert.equal(auth.isSuperAdminMfaRequired(), false);
    process.env.SUPER_ADMIN_REQUIRE_MFA = "true";
    assert.equal(auth.isSuperAdminMfaRequired(), true);
  }
  process.env.SUPER_ADMIN_REQUIRE_MFA = "true";
  process.env.AIVANTA_RUNTIME_CONTEXT = "production";
  assert.equal((await api.handleSuperAdminApi(ev(f.ownerAal1), f.deps)).statusCode, 403);
  assert.equal((await api.handleSuperAdminApi(ev(f.ownerAal2), f.deps)).statusCode, 200);
});

test("password-only owner can sign in and access Super Admin when MFA is not enabled", async () => {
  const f = fixture();
  delete process.env.SUPER_ADMIN_REQUIRE_MFA;
  const loginResponse = await login.handleSuperAdminAuth(ev(null, "POST", { action: "login", email: f.owner.email, password: "fixture-password" }), f.deps);
  assert.equal(loginResponse.statusCode, 200);
  const session = json(loginResponse);
  assert.equal(session.authorized, true);
  assert.equal(session.mfa_required, undefined);
  assert.ok(session.access_token);
  assert.equal((await api.handleSuperAdminApi(ev(session.access_token), f.deps)).statusCode, 200);
  assert.ok(f.audits.some(a => a.action === "auth.login_succeeded"));
  assert.ok(!f.audits.some(a => a.action === "auth.login_mfa_pending"));
});

test("MFA-enabled owner cannot read sections or mutate with password-only session", async () => {
  process.env.SUPER_ADMIN_REQUIRE_MFA = "true";
  const f = fixture();
  for (const section of ["overview","users","user-detail","workspaces","subscriptions","finance","ai-costs","social-accounts","content-publishing","system-health","audit-logs","settings"]) {
    const r = await api.handleSuperAdminApi(ev(f.ownerAal1, "GET", undefined, { query: { section, aal: "aal2", mfa_required: "false" } }), f.deps);
    assert.equal(r.statusCode, 403, section);
    assert.equal(json(r).code, "MFA_REQUIRED");
  }
  for (const body of [
    { action: "change_subscription", workspace_id: WS, plan_id: "growth", reason: "test", aal: "aal2" },
    { action: "bootstrap_owner_super_admin", user_id: OTHER },
    { action: "set_account_status", user_id: OTHER, status: "suspended", reason: "test" },
    { action: "record_expense", category: "other", provider: "test", amount_usd: 1 }
  ]) {
    assert.equal((await api.handleSuperAdminApi(ev(f.ownerAal1, "POST", body), f.deps)).statusCode, 403);
  }
  assert.equal((await login.handleSuperAdminAuth(ev(f.ownerAal1), f.deps)).statusCode, 403);
  assert.equal(f.writes.length, 0);
  assert.ok(f.audits.every(a => a.action === "access.mfa_required" && a.outcome === "denied"));
});

test("non-owner cannot bootstrap Super Admin even with verified TOTP", async () => {
  const f = fixture();
  const r = await api.handleSuperAdminApi(
    ev(f.otherAal2, "POST", { action: "bootstrap_owner_super_admin", user_id: OWNER }),
    f.deps
  );
  assert.equal(r.statusCode, 403);
  assert.equal(f.writes.length, 0);
  assert.ok(f.audits.some(a => a.action === "access.denied" && a.outcome === "denied"));
});

test("MFA requires verified TOTP and claims bound to the authenticated user", async () => {
  process.env.SUPER_ADMIN_REQUIRE_MFA = "true";
  const f = fixture();
  assert.equal((await api.handleSuperAdminApi(ev(f.ownerAal2), f.deps)).statusCode, 200);
  const bad = [
    f.token(f.owner, { aal: "aal2", sub: OTHER, amr: [{ method: "totp", timestamp: f.deps.now() / 1000 }] }),
    f.token(f.owner, { aal: "aal2", amr: [{ method: "phone", timestamp: f.deps.now() / 1000 }] }),
    f.token(f.owner, { aal: "aal2", role: "anon", amr: [{ method: "totp", timestamp: f.deps.now() / 1000 }] }),
    f.token(f.owner, { aal: "aal2", exp: undefined, amr: [{ method: "totp", timestamp: f.deps.now() / 1000 }] }),
    f.token(f.owner, { aal: "AAL2", amr: [{ method: "totp", timestamp: f.deps.now() / 1000 }] })
  ];
  for (const t of bad) assert.equal((await api.handleSuperAdminApi(ev(t), f.deps)).statusCode, 403);
  f.owner.factors[0].status = "unverified";
  assert.equal((await api.handleSuperAdminApi(ev(f.ownerAal2), f.deps)).statusCode, 403);
  assert.equal((await api.handleSuperAdminApi(ev(f.otherAal2), f.deps)).statusCode, 403);
  assert.equal((await api.handleSuperAdminApi(ev("forged.token.value"), f.deps)).statusCode, 401);
});

test("refreshing a token does not extend the original admin session", async () => {
  const f = fixture();
  const now = Math.floor(Date.now() / 1000);
  const t = f.token(f.owner, { aal: "aal2", amr: [{ method: "password", timestamp: now - 9 * 3600 }, { method: "totp", timestamp: now - 9 * 3600 }] });
  assert.equal((await api.handleSuperAdminApi(ev(t), f.deps)).statusCode, 401);
});

test("password login returns only a pending first-factor session", async () => {
  process.env.SUPER_ADMIN_REQUIRE_MFA = "true";
  const f = fixture();
  const r = await login.handleSuperAdminAuth(ev(null, "POST", { action: "login", email: f.owner.email, password: "fixture-password" }), f.deps);
  assert.equal(r.statusCode, 200);
  const d = json(r);
  assert.equal(d.authorized, false);
  assert.equal(d.mfa_required, true);
  assert.equal(d.mfa_enrolled, true);
  assert.equal(d.refresh_token, undefined);
  assert.ok(f.audits.some(a => a.action === "auth.login_mfa_pending"));
  assert.ok(!f.audits.some(a => a.action === "auth.login_succeeded"));
  assert.equal((await api.handleSuperAdminApi(ev(d.access_token), f.deps)).statusCode, 403);

  const out = await login.handleSuperAdminAuth(ev(d.access_token, "POST", { action: "logout" }), f.deps);
  assert.equal(out.statusCode, 200);
  assert.deepEqual(f.signedOut, [d.access_token]);
});

test("non-owners cannot start enrollment or verification", async () => {
  const f = fixture({ enrolled: false });
  for (const action of ["mfa_enroll", "mfa_verify"]) {
    const anon = await login.handleSuperAdminAuth(ev(null, "POST", { action }), f.deps);
    assert.equal(anon.statusCode, 401);
    const other = await login.handleSuperAdminAuth(ev(f.otherAal2, "POST", { action, code: "123456", factor_id: "factor-2" }), f.deps);
    assert.equal(other.statusCode, 403);
  }
  assert.equal(f.mfaCalls.length, 0);
});

test("owner enrolls TOTP and completes verification with sanitized audit", async () => {
  process.env.SUPER_ADMIN_REQUIRE_MFA = "true";
  const f = fixture({ enrolled: false });
  f.owner.factors.push(
    { id: "old", factor_type: "totp", status: "unverified", friendly_name: "AIVANTA Super Admin old" },
    { id: "unrelated", factor_type: "totp", status: "unverified", friendly_name: "Other app" }
  );
  const e = await login.handleSuperAdminAuth(ev(f.ownerAal1, "POST", { action: "mfa_enroll" }), f.deps);
  assert.equal(e.statusCode, 200);
  assert.equal(json(e).factor_id, "factor-new");
  assert.match(e.headers["Cache-Control"], /no-store/);
  assert.ok(!f.owner.factors.some(x => x.id === "old"));
  assert.ok(f.owner.factors.some(x => x.id === "unrelated"));
  assert.equal((await api.handleSuperAdminApi(ev(f.ownerAal1), f.deps)).statusCode, 403);

  const foreign = await login.handleSuperAdminAuth(ev(f.ownerAal1, "POST", { action: "mfa_verify", factor_id: "factor-2", code: "123456" }), f.deps);
  assert.equal(foreign.statusCode, 400);

  const v = await login.handleSuperAdminAuth(ev(f.ownerAal1, "POST", { action: "mfa_verify", factor_id: "factor-new", code: "123456" }), f.deps);
  assert.equal(v.statusCode, 200);
  assert.equal(json(v).authorized, true);
  assert.equal((await api.handleSuperAdminApi(ev(json(v).access_token), f.deps)).statusCode, 200);
  const auditText = JSON.stringify(f.audits);
  for (const secret of ["MOCKSETUPKEY", "123456", f.ownerAal1, json(v).access_token]) assert.ok(!auditText.includes(secret));
  assert.ok(f.audits.some(a => a.action === "auth.mfa_verified"));
});

test("enrolled owner must verify existing factor and cannot replace it", async () => {
  const f = fixture();
  const e = await login.handleSuperAdminAuth(ev(f.ownerAal1, "POST", { action: "mfa_enroll" }), f.deps);
  assert.equal(e.statusCode, 409);
  assert.equal(f.mfaCalls.length, 0);
  const v = await login.handleSuperAdminAuth(ev(f.ownerAal1, "POST", { action: "mfa_verify", factor_id: "attacker-factor", code: "123456" }), f.deps);
  assert.equal(v.statusCode, 200);
  assert.ok(f.mfaCalls.every(c => c.path.startsWith("/factors/factor-1/")));
});

test("failed MFA attempts are limited and limiter outage fails closed", async () => {
  const f = fixture();
  for (let i = 0; i < 5; i++) {
    const r = await login.handleSuperAdminAuth(ev(f.ownerAal1, "POST", { action: "mfa_verify", code: "000000" }), f.deps);
    assert.equal(r.statusCode, 400);
    assert.ok(!r.body.includes("upstream detail"));
  }
  const blocked = await login.handleSuperAdminAuth(ev(f.ownerAal1, "POST", { action: "mfa_verify", code: "123456" }), f.deps);
  assert.equal(blocked.statusCode, 429);

  const g = fixture();
  g.failLimiter = true;
  const unavailable = await login.handleSuperAdminAuth(ev(g.ownerAal1, "POST", { action: "mfa_verify", code: "123456" }), g.deps);
  assert.equal(unavailable.statusCode, 503);
  assert.equal(g.mfaCalls.length, 0);
});

test("all admin reads and writes are audited", async () => {
  const f = fixture();
  assert.equal((await api.handleSuperAdminApi(ev(f.ownerAal2), f.deps)).statusCode, 200);
  assert.ok(f.audits.some(a => a.action === "admin.read" && a.metadata.section === "settings"));
  const bodies = [
    { action: "change_subscription", workspace_id: WS, plan_id: "growth", reason: "test" },
    { action: "set_account_status", user_id: OTHER, status: "suspended", reason: "test" },
    { action: "record_expense", category: "other", provider: "test", amount_usd: 1 }
  ];
  for (const body of bodies) {
    const before = f.audits.length;
    const r = await api.handleSuperAdminApi(ev(f.ownerAal2, "POST", body), f.deps);
    assert.ok(r.statusCode >= 200 && r.statusCode < 300, r.body);
    assert.equal(f.audits[before].action, "admin.mutation_requested");
    assert.equal(f.audits.length, before + 2);
  }
  const g = fixture();
  g.deps.updateAuthUser = async () => { throw new Error("internal upstream details"); };
  const failed = await api.handleSuperAdminApi(ev(g.ownerAal2, "POST", bodies[1]), g.deps);
  assert.equal(failed.statusCode, 500);
  assert.ok(!failed.body.includes("internal upstream details"));
  assert.ok(g.audits.some(a => a.action === "admin.mutation_failed" && a.outcome === "error"));
});

test("audit outage blocks admin reads, mutations and login", async () => {
  process.env.SUPER_ADMIN_REQUIRE_MFA = "true";
  const f = fixture({ enrolled: false });
  f.failAudit = true;
  assert.equal((await api.handleSuperAdminApi(ev(f.token(f.owner)), f.deps)).statusCode, 403);
  f.owner.factors = [{ id: "factor-1", factor_type: "totp", status: "verified" }];
  assert.equal((await api.handleSuperAdminApi(ev(f.ownerAal2), f.deps)).statusCode, 503);
  const mutations = [
    { action: "change_subscription", workspace_id: WS, plan_id: "growth", reason: "test" },
    { action: "set_account_status", user_id: OTHER, status: "suspended", reason: "test" },
    { action: "record_expense", category: "other", provider: "test", amount_usd: 1 }
  ];
  for (const body of mutations) {
    assert.equal((await api.handleSuperAdminApi(ev(f.ownerAal2, "POST", body), f.deps)).statusCode, 503);
  }
  assert.equal(f.writes.length, 0);
  assert.equal((await login.handleSuperAdminAuth(ev(null, "POST", { action: "login", email: f.owner.email, password: "fixture-password" }), f.deps)).statusCode, 503);

  f.owner.factors = [];
  assert.equal((await login.handleSuperAdminAuth(ev(f.ownerAal1, "POST", { action: "mfa_enroll" }), f.deps)).statusCode, 503);
  assert.equal(f.mfaCalls.length, 0);
});

test("presence records only workspaces the user belongs to", async () => {
  const f = fixture();
  const deps = { authenticate: async () => ({ user: { id: OTHER } }), rest: f.deps.rest };
  assert.equal((await presence.handleUserPresence(ev(null, "POST", { workspace_id: FOREIGN_WS }), deps)).statusCode, 403);
  assert.equal(f.writes.length, 0);
  assert.equal((await presence.handleUserPresence(ev(null, "POST", { workspace_id: WS, user_id: OWNER }), deps)).statusCode, 200);
  assert.equal(f.writes[0].body.user_id, OTHER);
  assert.equal(f.writes[0].body.workspace_id, WS);
  assert.equal((await presence.handleUserPresence(ev(null, "POST", { workspace_id: null }), deps)).statusCode, 200);
});

test("exported handlers block preview requests from reaching production", async () => {
  const guard = require("../netlify/functions/_shared/runtime-supabase-guard");
  process.env.SUPABASE_URL = "https://" + guard.PROD_REF + ".supabase.co";
  for (const mod of [api, login, presence]) {
    const originalError = console.error;
    let r;
    try {
      console.error = () => {};
      r = await mod.handler(ev("irrelevant", "POST", {}, { headers: { host: "deploy-preview-324--aivanta-news.netlify.app" } }), {});
    } finally {
      console.error = originalError;
    }
    assert.equal(r.statusCode, 503);
    assert.equal(json(r).error, "preview_points_to_production_supabase");
  }
});

test("unset SUPER_ADMIN_EMAIL fails closed: no hardcoded owner email", async () => {
  const configured = process.env.SUPER_ADMIN_EMAIL;
  const owner = { id: OWNER, email: configured, email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: {} };
  assert.equal(auth.isAuthorizedSuperAdminUser(owner), true);
  delete process.env.SUPER_ADMIN_EMAIL;
  assert.equal(auth.getAuthorizedSuperAdminEmail(), "");
  assert.equal(auth.isAuthorizedSuperAdminUser(owner), false);
  assert.equal(auth.isAuthorizedSuperAdminUser({ ...owner, email: "" }), false);
  process.env.SUPER_ADMIN_EMAIL = "   ";
  assert.equal(auth.isAuthorizedSuperAdminUser(owner), false);
  process.env.SUPER_ADMIN_EMAIL = configured;
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../netlify/functions/_shared/super-admin-auth.js"), "utf8");
  assert.equal(/DEFAULT_AUTHORIZED_EMAIL/.test(src), false);
  assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/.test(src), false);
});
