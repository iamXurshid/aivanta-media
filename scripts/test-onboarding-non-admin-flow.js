"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key-do-not-leak";
process.env.SUPABASE_ANON_KEY = "test-anon-key";

const ROOT = path.join(__dirname, "..");
const socialAccountManager = require("../netlify/functions/social-account-manager");
const agentManager = require("../netlify/functions/agent-manager");

async function main() {
  const userId = "00000000-0000-4000-8000-000000000001";
  const workspaces = [];
  const memberships = [];
  const clients = [];
  const clientRpcCalls = [];
  const starterAssets = [];
  let subscriptionStatus = "active";

  // Mock Supabase PostgREST + Auth for Netlify functions (zero network, zero production writes)
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    const method = (init.method || "GET").toUpperCase();
    const jsonRes = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

    if (url.startsWith("/.netlify/functions/social-account-manager")) {
      const parsed = new URL("https://local.test" + url);
      const q = Object.fromEntries(parsed.searchParams.entries());
      const res = await socialAccountManager.handler({
        httpMethod: method,
        headers: init.headers || {},
        queryStringParameters: q,
        body: init.body || ""
      }, {});
      return new Response(res.body, { status: res.statusCode, headers: res.headers || { "Content-Type": "application/json" } });
    }

    if (url.includes("/auth/v1/user")) {
      return jsonRes({ id: userId, email: "newuser@aivanta.test", role: "authenticated" });
    }
    const p = url.replace(process.env.SUPABASE_URL + "/rest/v1/", "");
    if (p.startsWith("admin_users?")) return jsonRes([]); // non-admin!
    if (p.startsWith("workspace_members?")) {
      const q = new URL(url).searchParams;
      return jsonRes(memberships.filter(m =>
        (!q.has("workspace_id") || q.get("workspace_id") === "eq." + m.workspace_id) &&
        (!q.has("user_id") || q.get("user_id") === "eq." + m.user_id)));
    }
    if (p.startsWith("workspace_clients?") && method === "GET") return jsonRes(clients);
    if (p === "workspace_clients" && method === "POST") {
      throw new Error("Client creation must use the atomic brand quota RPC");
    }
    // supabase/migrations/20261225130000_free_brand_logo_asset.sql
    if (p === "rpc/aivanta_create_workspace_client" && method === "POST") {
      assert.equal(init.headers.Authorization, "Bearer " + process.env.SUPABASE_SERVICE_ROLE_KEY);
      const b = JSON.parse(init.body);
      clientRpcCalls.push(b);
      assert.deepEqual(Object.keys(b).sort(), ["p_approval_required", "p_brand_profile", "p_created_by", "p_name", "p_slug", "p_timezone", "p_workspace_id"]);
      assert.equal(b.p_workspace_id, workspaces[0].id);
      assert.equal(b.p_created_by, userId);
      assert.deepEqual(b.p_brand_profile, {});
      assert.equal(b.p_approval_required, true);
      assert.ok(typeof b.p_timezone === "string" && b.p_timezone.length > 0);
      assert.match(b.p_slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
      if (subscriptionStatus !== "active") return jsonRes({ ok: false, reason: "subscription_inactive" });
      const used = clients.filter(c => c.workspace_id === b.p_workspace_id).length;
      if (used >= 1) return jsonRes({ ok: false, reason: "limit_exceeded", metric: "brands", used, limit: 1, remaining: 0 });
      const row = {
        id: "client-" + (clients.length + 1), status: "active",
        workspace_id: b.p_workspace_id, name: b.p_name, slug: b.p_slug,
        timezone: b.p_timezone, brand_profile: b.p_brand_profile,
        approval_required: b.p_approval_required, created_by: b.p_created_by
      };
      clients.push(row);
      starterAssets.push({ client_id: row.id, asset_type: "logo", provider: "local_svg" });
      return jsonRes({ ok: true, client: row, used: used + 1, limit: 1 });
    }
    if (p.startsWith("workspace_subscriptions?") && method === "GET") {
      assert.equal(new URL(url).searchParams.get("workspace_id"), "eq." + workspaces[0].id);
      return jsonRes([{ plan_id: "free", status: subscriptionStatus }]);
    }
    if (p.startsWith("social_accounts?")) return jsonRes([]);
    if (p.startsWith("audit_events") && method === "POST") return jsonRes([{ id: "aud-1" }], 201);
    throw new Error("Unexpected fetch: " + method + " " + url);
  };

  // Load marketing-onboarding.js into a sandboxed window
  const sandbox = { window: {}, fetch: globalThis.fetch, Intl, console, Math, String, Number, Array, Object, Error, encodeURIComponent };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "marketing-onboarding.js"), "utf8"), sandbox);
  const onboarding = sandbox.window.AIVANTA_MARKETING_ONBOARDING;
  assert.ok(onboarding, "AIVANTA_MARKETING_ONBOARDING exported");

  // Mock Supabase browser client for signup + workspace RPC
  const db = {
    auth: {
      signUp: async ({ email, password }) => {
        assert.equal(email, "newuser@aivanta.test");
        assert.ok(password.length >= 8);
        return { data: { user: { id: userId, email }, session: { access_token: "nonadmin-jwt", user: { id: userId, email } } }, error: null };
      }
    },
    from: (table) => ({
      select: () => ({
        eq: async (_col, val) => {
          if (table === "workspace_members" && val === userId) {
            return { data: memberships.map((m) => ({ workspace_id: m.workspace_id, workspaces: workspaces.find((w) => w.id === m.workspace_id) })), error: null };
          }
          return { data: [], error: null };
        }
      })
    }),
    rpc: async (name, args) => {
      assert.equal(name, "aivanta_create_personal_workspace");
      assert.equal(args.workspace_name, "Test Agency");
      const ws = { id: "00000000-0000-4000-8000-000000000002", name: args.workspace_name, slug: "my-agency" };
      workspaces.push(ws);
      memberships.push({ workspace_id: ws.id, user_id: userId, role: "owner" });
      return { data: ws.id, error: null };
    }
  };

  // 1. Non-admin sign up
  const signUpRes = await onboarding.signUp(db, "newuser@aivanta.test", "StrongPass123!");
  assert.ok(signUpRes.session && signUpRes.session.access_token === "nonadmin-jwt");

  // 2. Non-admin personal workspace creation + idempotency
  const ws1 = await onboarding.ensureWorkspace(db, signUpRes.session, "Test Agency");
  assert.equal(ws1.created, true);
  assert.equal(ws1.workspaces.length, 1);
  const ws2 = await onboarding.ensureWorkspace(db, signUpRes.session, "Test Agency");
  assert.equal(ws2.created, false);
  assert.equal(workspaces.length, 1);

  // 3. Non-admin first client creation via real social-account-manager handler + idempotency
  const cl1 = await onboarding.ensureFirstClient(signUpRes.session, ws1.workspaces[0].id, "Acme Brand");
  assert.equal(cl1.created, true);
  assert.equal(cl1.client.name, "Acme Brand");
  const cl2 = await onboarding.ensureFirstClient(signUpRes.session, ws1.workspaces[0].id, "Acme Brand");
  assert.equal(cl2.created, false);
  assert.equal(clients.length, 1);

  assert.equal(clientRpcCalls.length, 1, "repeated onboarding must not create another client");
  assert.equal(cl1.client.workspace_id, ws1.workspaces[0].id);
  assert.equal(cl1.client.created_by, userId);
  assert.equal(cl2.client.id, cl1.client.id);
  assert.equal(starterAssets.length, 1);

  // The Free plan permits only one brand; other workspaces and inactive plans are denied.
  const createClient = (workspaceId) => socialAccountManager.handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer nonadmin-jwt" },
    body: JSON.stringify({ action: "create_client", workspace_id: workspaceId, name: "Second Brand" })
  }, {});
  const overLimit = await createClient(ws1.workspaces[0].id);
  assert.equal(overLimit.statusCode, 429, overLimit.body);
  assert.equal(JSON.parse(overLimit.body).code, "PLAN_LIMIT_REACHED");
  subscriptionStatus = "cancelled";
  const inactive = await createClient(ws1.workspaces[0].id);
  assert.equal(inactive.statusCode, 402, inactive.body);
  subscriptionStatus = "active";
  const rpcCallsBefore = clientRpcCalls.length;
  const foreign = await createClient("00000000-0000-4000-8000-000000000003");
  assert.equal(foreign.statusCode, 403, foreign.body);
  assert.equal(clientRpcCalls.length, rpcCallsBefore);
  assert.equal(clients.length, 1);

  // 4. Non-admin user is strictly denied admin-only agent-manager endpoint (403)
  const rAdmin = await agentManager.handler({
    httpMethod: "GET",
    headers: { Authorization: "Bearer nonadmin-jwt" },
    queryStringParameters: { resource: "agents", workspace_id: ws1.workspaces[0].id }
  }, {});
  assert.equal(rAdmin.statusCode, 403);

  console.log("PASS: Non-admin onboarding (signup, workspace RPC, first client, idempotency, admin 403 guard) tests (6/6)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
