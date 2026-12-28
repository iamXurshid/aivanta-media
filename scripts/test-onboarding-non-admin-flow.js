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
  const userId = "user-nonadmin-1";
  const workspaces = [];
  const memberships = [];
  const clients = [];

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
    if (p.startsWith("workspace_members?")) return jsonRes(memberships);
    if (p.startsWith("workspace_clients?") && method === "GET") return jsonRes(clients);
    if (p === "rpc/aivanta_create_workspace_client" && method === "POST") {
      const b = JSON.parse(init.body);
      const row = { id: "client-" + (clients.length + 1), workspace_id: b.p_workspace_id, name: b.p_name, slug: b.p_slug, timezone: b.p_timezone || "UTC", status: "active", brand_profile: b.p_brand_profile || {} };
      clients.push(row);
      return jsonRes([{ ok: true, client: row }]);
    }
    if (p === "workspace_clients" && method === "POST") {
      const b = JSON.parse(init.body);
      const row = { id: "client-" + (clients.length + 1), status: "active", ...b };
      clients.push(row);
      return jsonRes([row], 201);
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
      const ws = { id: "ws-personal-1", name: args.workspace_name, slug: "my-agency" };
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
