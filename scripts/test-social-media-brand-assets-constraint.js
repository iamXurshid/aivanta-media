"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.GEMINI_API_KEY = "gemini-test";
process.env.YOUTUBE_CLIENT_ID = "yt-client-id";
process.env.YOUTUBE_CLIENT_SECRET = "yt-client-secret";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");

function encryptTest(value) {
  const key = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY, "base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(".");
}

// In-memory multi-tenant mock state
const USER_A = { id: "user-edu-owner", email: "edu@test.local" };
const USER_B = { id: "user-other-tenant", email: "other@test.local" };
const WS_A = "00000000-0000-4000-8000-0000000000a1";
const WS_B = "00000000-0000-4000-8000-0000000000b1";
const CLIENT_EDU = "a0059d75-3abc-4dda-81c3-620e5fcd4394";
const CLIENT_OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ACC_YT = "eceedde7-d551-40cc-822b-efc64167ac3c";

const LIVE_ASSET_TYPES = new Set(["logo","logo_variant","brandbook","social_template","banner","product_image","ad_creative","font","other"]);
const LIVE_STATUSES = new Set(["brief","queued","generating","review","approved","rejected","failed","archived"]);
function checkViolation(body) {
  if (body.asset_type !== undefined && !LIVE_ASSET_TYPES.has(body.asset_type)) return 'new row violates check constraint "brand_assets_asset_type_check"';
  if (body.status !== undefined && !LIVE_STATUSES.has(body.status)) return 'new row violates check constraint "brand_assets_status_check"';
  return null;
}
let state;
let storageUploads;
let storageDeletes;
let dbPatches;
let dbDeletes;
let ytRefreshMode = "success";

function resetState() {
  storageUploads = [];
  storageDeletes = [];
  dbPatches = [];
  dbDeletes = [];
  ytRefreshMode = "success";
  state = {
    members: [
      { workspace_id: WS_A, user_id: USER_A.id, role: "owner" },
      { workspace_id: WS_B, user_id: USER_B.id, role: "owner" }
    ],
    clients: [
      {
        id: CLIENT_EDU,
        workspace_id: WS_A,
        name: "Edu",
        slug: "edu",
        status: "active",
        timezone: "Asia/Tashkent",
        approval_required: true,
        brand_profile: { business_name: "Niners", industry: "Education", language: "Uzbek", target_audience: "Teenagers and parents in Tashkent" }
      },
      {
        id: CLIENT_OTHER,
        workspace_id: WS_B,
        name: "Other Brand",
        slug: "other",
        status: "active",
        timezone: "UTC",
        approval_required: true,
        brand_profile: { business_name: "Other Corp" }
      }
    ],
    accounts: [
      {
        id: ACC_YT,
        client_id: CLIENT_EDU,
        platform: "youtube",
        external_account_id: "UCYK01QR8M7xwSrT2FOIkMpg",
        account_name: "AIVANTA",
        account_handle: null,
        account_url: "https://www.youtube.com/channel/UCYK01QR8M7xwSrT2FOIkMpg",
        avatar_url: null,
        scopes: ["https://www.googleapis.com/auth/youtube.upload"],
        status: "connected",
        auth_method: "oauth",
        credential_format: "oauth_bundle",
        credential_label: "Secure sign-in",
        access_token_ciphertext: encryptTest({ access_token: "expired-yt-token" }),
        refresh_token_ciphertext: encryptTest({ refresh_token: "valid-yt-refresh" }),
        token_expires_at: new Date(Date.now() - 3600_000).toISOString(),
        refresh_expires_at: null,
        last_verified_at: null,
        last_error_code: null,
        connected_at: "2026-12-20T11:47:02.540Z",
        updated_at: "2026-12-20T14:17:49.861Z"
      }
    ],
    posts: [
      {
        id: "post-draft-1",
        client_id: CLIENT_EDU,
        campaign_id: null,
        title: "Initial Edu Draft",
        content: "Original draft content",
        media: [],
        content_type: "post",
        status: "draft",
        approval_status: "pending",
        created_at: "2026-12-21T00:00:00.000Z",
        updated_at: "2026-12-21T00:00:00.000Z"
      },
      {
        id: "post-published-1",
        client_id: CLIENT_EDU,
        campaign_id: null,
        title: "Published Post",
        content: "Already published",
        media: [],
        content_type: "post",
        status: "published",
        approval_status: "approved",
        created_at: "2026-12-20T10:00:00.000Z",
        updated_at: "2026-12-20T10:00:00.000Z"
      }
    ],
    campaigns: [],
    assets: [],
    usage: [],
    costs: new Map(),
    releases: [],
    geminiCalls: 0,
    quotaMode: "ok"
  };
}

function parseEq(url, field) {
  const m = url.match(new RegExp("[?&]" + field + "=eq\\.([^&]+)"));
  return m ? decodeURIComponent(m[1]) : null;
}

global.fetch = async (input, options = {}) => {
  const url = String(input);
  const method = String(options.method || "GET").toUpperCase();

  // Supabase Auth
  if (url.includes("/auth/v1/user")) {
    const authHeader = options.headers?.Authorization || options.headers?.authorization || "";
    if (authHeader === "Bearer token-user-a") return new Response(JSON.stringify(USER_A), { status: 200 });
    if (authHeader === "Bearer token-user-b") return new Response(JSON.stringify(USER_B), { status: 200 });
    return new Response(JSON.stringify({ error: "Invalid JWT" }), { status: 401 });
  }

  // Google OAuth token refresh
  if (url === "https://oauth2.googleapis.com/token") {
    if (ytRefreshMode === "permanent_fail") {
      return new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token revoked" }), { status: 400 });
    }
    return new Response(JSON.stringify({ access_token: "fresh-yt-token", expires_in: 3600, token_type: "Bearer" }), { status: 200 });
  }

  // YouTube channels verify
  if (url.startsWith("https://www.googleapis.com/youtube/v3/channels")) {
    const auth = options.headers?.Authorization || "";
    if (auth !== "Bearer fresh-yt-token") return new Response(JSON.stringify({ error: { message: "Token expired" } }), { status: 401 });
    return new Response(JSON.stringify({ items: [{ id: "UCYK01QR8M7xwSrT2FOIkMpg", snippet: { title: "AIVANTA Edu" } }] }), { status: 200 });
  }

  // Gemini mock
  if (url.includes("generativelanguage.googleapis.com")) {
    assert.ok(state.usage.length > 0, "AI usage must be reserved before calling Gemini");
    assert.ok([...state.costs.values()].some(c => c.status === "reserved"), "AI cost must be reserved before calling Gemini");
    state.geminiCalls++;
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    let payload;
    if (prompt.includes("safe display-setting updates")) {
      payload = { account_name: "Niners Edu YouTube", account_handle: "@niners_edu", credential_label: "Edu primary YouTube" };
    } else if (prompt.includes("Update this existing social media draft")) {
      payload = { title: "Updated Edu Draft", content: "Refined Uzbek caption for Niners Edu." };
    } else if (prompt.includes("accessible alt_text")) {
      payload = { title: "Niners Speaking Club Poster", alt_text: "Students practicing English in Tashkent", caption: "Join our weekend club!" };
    } else if (prompt.includes("Update the title, alt_text, and caption")) {
      payload = { title: "Improved Poster", alt_text: "Updated alt text", caption: "Updated engaging caption" };
    } else {
      payload = { title: "Niners Weekend Club", caption: "Practice speaking English with confidence.", cta: "DM us today!", hashtags: ["Niners", "Tashkent", "English"] };
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 0, totalTokenCount: 150 } }), { status: 200 });
  }

  // Supabase Storage
  if (url.includes("/storage/v1/object/sign/")) {
    return new Response(JSON.stringify({ signedURL: "/object/sign/aivanta-creative-assets/signed?token=abc" }), { status: 200 });
  }
  if (url.includes("/storage/v1/object/aivanta-creative-assets/")) {
    if (method === "POST") {
      storageUploads.push({ url, bytes: options.body?.length || 0 });
      return new Response(JSON.stringify({ Key: url }), { status: 200 });
    }
    if (method === "DELETE") {
      storageDeletes.push(url);
      return new Response(JSON.stringify({ message: "Deleted" }), { status: 200 });
    }
  }

  // Supabase REST: plan usage and AI cost guards defined in supabase/migrations.
  if (url.startsWith(process.env.SUPABASE_URL + "/rest/v1/rpc/")) {
    assert.equal(method, "POST");
    assert.equal(options.headers.Authorization, "Bearer " + process.env.SUPABASE_SERVICE_ROLE_KEY);
    const name = url.slice((process.env.SUPABASE_URL + "/rest/v1/rpc/").length);
    const b = JSON.parse(options.body);
    const reply = data => new Response(JSON.stringify(data), { status: 200 });
    const keys = (...expected) => assert.deepEqual(Object.keys(b).sort(), expected.sort());
    const ws = (...expected) => {
      keys("p_workspace_id", ...expected);
      assert.equal(b.p_workspace_id, WS_A, "AI quota belongs to the requesting tenant");
    };
    const rateId = "11111111-1111-4111-8111-111111111111";
    if (name === "aivanta_reserve_usage") {
      ws("p_metric", "p_units", "p_reference_key");
      assert.equal(b.p_metric, "monthly_ai_requests");
      assert.equal(b.p_units, 1);
      assert.match(b.p_reference_key, /^social-ai:ai_[a-z_]+:[0-9a-f-]{36}$/);
      assert.ok(!state.usage.some(u => u.p_reference_key === b.p_reference_key));
      if (state.quotaMode === "limit") return reply({ ok: false, reason: "limit_exceeded", metric: b.p_metric, used: 400, requested: 1, limit: 400, remaining: 0 });
      if (state.quotaMode === "free") return reply({ ok: false, reason: "limit_exceeded", metric: b.p_metric, used: 0, requested: 1, limit: 0, remaining: 0 });
      state.usage.push(b);
      return reply({ ok: true, plan: "growth", used: state.usage.length, limit: 400, status: "active", grace_period_end: null });
    }
    if (name === "aivanta_release_usage") {
      ws("p_metric", "p_reference_key");
      state.releases.push(b);
      // supabase/migrations/202612220006_release_confirmed_failed_usage.sql
      if (!["monthly_videos", "monthly_images", "monthly_stories", "brands"].includes(b.p_metric)) {
        return reply({ ok: false, reason: "invalid_request" });
      }
      const index = state.usage.findIndex(u => u.p_reference_key === b.p_reference_key && u.p_metric === b.p_metric);
      if (index < 0) return reply({ ok: true, released: false, reason: "reservation_not_found" });
      const [removed] = state.usage.splice(index, 1);
      return reply({ ok: true, released: true, units: removed.p_units });
    }
    if (name === "aivanta_get_ai_provider_rate") {
      keys("p_provider", "p_model");
      assert.equal(b.p_provider, "gemini");
      assert.match(b.p_model, /^gemini-/);
      if (state.quotaMode === "no_rate") return reply(null);
      return reply({ provider: b.p_provider, model: b.p_model, input_cost_per_1m_usd: 0.15, output_cost_per_1m_usd: 0.6, max_output_tokens: 2048, rate_id: rateId, effective_from: "2026-01-01T00:00:00Z", effective_until: null });
    }
    if (name === "aivanta_reserve_ai_cost") {
      ws("p_reference_key", "p_provider", "p_model", "p_estimated_usd", "p_rate_catalog", "p_rate_version_id");
      assert.match(b.p_reference_key, /^provider-request:[0-9a-f-]{36}$/);
      assert.equal(b.p_provider, "gemini");
      assert.equal(b.p_rate_catalog, "ai_provider_model_rates");
      assert.equal(b.p_rate_version_id, rateId);
      assert.ok(b.p_estimated_usd > 0 && b.p_estimated_usd <= 100);
      assert.ok(!state.costs.has(b.p_reference_key));
      state.costs.set(b.p_reference_key, { status: "reserved" });
      return reply({ ok: true, event_id: "cost-" + state.costs.size, reserved_usd: b.p_estimated_usd, budget_usd: 10, committed_usd: b.p_estimated_usd, rate_catalog: b.p_rate_catalog, rate_version_id: rateId });
    }
    if (name === "aivanta_settle_ai_cost") {
      ws("p_reference_key", "p_actual_usd", "p_input_tokens", "p_output_tokens");
      const cost = state.costs.get(b.p_reference_key);
      assert.equal(cost?.status, "reserved");
      assert.equal(b.p_input_tokens, 100);
      assert.equal(b.p_output_tokens, 50);
      assert.equal(b.p_actual_usd, (100 * 0.15 + 50 * 0.6) / 1000000);
      cost.status = "settled";
      return reply({ ok: true, actual_usd: b.p_actual_usd, committed_usd: b.p_actual_usd, budget_usd: 10, budget_exceeded_after_settlement: false });
    }
  }

  if (url.startsWith(process.env.SUPABASE_URL + "/rest/v1/workspace_subscriptions?")) {
    assert.equal(method, "GET");
    assert.equal(parseEq(url, "workspace_id"), WS_A);
    return new Response(JSON.stringify([{ plan_id: state.quotaMode === "free" ? "free" : "growth", status: "active" }]), { status: 200 });
  }

  // Supabase REST: audit logs
  if (url.includes("/rest/v1/audit_events") || url.includes("/rest/v1/audit_logs")) {
    return new Response(JSON.stringify([{ id: "audit-1" }]), { status: 201 });
  }

  // Supabase REST: workspace_members
  if (url.includes("/rest/v1/workspace_members")) {
    const ws = parseEq(url, "workspace_id");
    const uid = parseEq(url, "user_id");
    const rows = state.members.filter(m => (!ws || m.workspace_id === ws) && (!uid || m.user_id === uid));
    return new Response(JSON.stringify(rows), { status: 200 });
  }

  // Supabase REST: workspace_clients
  if (url.includes("/rest/v1/workspace_clients")) {
    const id = parseEq(url, "id");
    const ws = parseEq(url, "workspace_id");
    if (method === "GET") {
      const rows = state.clients.filter(c => (!id || c.id === id) && (!ws || c.workspace_id === ws));
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (method === "PATCH") {
      const body = JSON.parse(options.body);
      dbPatches.push({ table: "workspace_clients", id, body });
      const target = state.clients.find(c => c.id === id);
      if (target) Object.assign(target, body);
      return new Response(JSON.stringify(target ? [target] : []), { status: 200 });
    }
  }

  // Supabase REST: social_accounts
  if (url.includes("/rest/v1/social_accounts")) {
    const id = parseEq(url, "id");
    const cid = parseEq(url, "client_id");
    if (method === "GET") {
      const rows = state.accounts.filter(a => (!id || a.id === id) && (!cid || a.client_id === cid));
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (method === "PATCH") {
      const body = JSON.parse(options.body);
      dbPatches.push({ table: "social_accounts", id, body });
      const target = state.accounts.find(a => a.id === id && (!cid || a.client_id === cid));
      if (target) Object.assign(target, body);
      return new Response(JSON.stringify(target ? [target] : []), { status: 200 });
    }
    if (method === "DELETE") {
      dbDeletes.push({ table: "social_accounts", id });
      const deleted = state.accounts.filter(a => a.id === id && (!cid || a.client_id === cid));
      state.accounts = state.accounts.filter(a => !(a.id === id && (!cid || a.client_id === cid)));
      return options.headers?.Prefer?.includes("return=representation")
        ? new Response(JSON.stringify(deleted), { status: 200 })
        : new Response(null, { status: 204 });
    }
  }

  // Supabase REST: marketing_posts
  if (url.includes("/rest/v1/marketing_posts")) {
    const id = parseEq(url, "id");
    const cid = parseEq(url, "client_id");
    if (method === "GET") {
      const rows = state.posts.filter(p => (!id || p.id === id) && (!cid || p.client_id === cid));
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (method === "POST") {
      const body = JSON.parse(options.body);
      const row = { id: "post-" + (state.posts.length + 1), ...body };
      state.posts.unshift(row);
      return new Response(JSON.stringify([row]), { status: 201 });
    }
    if (method === "PATCH") {
      const body = JSON.parse(options.body);
      dbPatches.push({ table: "marketing_posts", id, body });
      const target = state.posts.find(p => p.id === id && (!cid || p.client_id === cid));
      if (target) Object.assign(target, body);
      return new Response(JSON.stringify(target ? [target] : []), { status: 200 });
    }
    if (method === "DELETE") {
      dbDeletes.push({ table: "marketing_posts", id });
      const deleted = state.posts.filter(p => p.id === id && (!cid || p.client_id === cid));
      state.posts = state.posts.filter(p => !(p.id === id && (!cid || p.client_id === cid)));
      return options.headers?.Prefer?.includes("return=representation")
        ? new Response(JSON.stringify(deleted), { status: 200 })
        : new Response(null, { status: 204 });
    }
  }

  // Supabase REST: marketing_campaigns
  if (url.includes("/rest/v1/marketing_campaigns")) {
    return new Response(JSON.stringify(state.campaigns), { status: 200 });
  }

  // Supabase REST: brand_assets
  if (url.includes("/rest/v1/brand_assets")) {
    const id = parseEq(url, "id");
    const cid = parseEq(url, "client_id");
    if (method === "GET") {
      const rows = state.assets.filter(a => (!id || a.id === id) && (!cid || a.client_id === cid));
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (method === "POST") {
      const body = JSON.parse(options.body);
      const bad = checkViolation(body);
      if (bad) return new Response(JSON.stringify({ code: "23514", message: bad }), { status: 400 });
      const row = { id: "asset-" + (state.assets.length + 1), ...body };
      state.assets.unshift(row);
      return new Response(JSON.stringify([row]), { status: 201 });
    }
    if (method === "PATCH") {
      const body = JSON.parse(options.body);
      const bad = checkViolation(body);
      if (bad) return new Response(JSON.stringify({ code: "23514", message: bad }), { status: 400 });
      dbPatches.push({ table: "brand_assets", id, body });
      const target = state.assets.find(a => a.id === id && (!cid || a.client_id === cid));
      if (target) Object.assign(target, body);
      return new Response(JSON.stringify(target ? [target] : []), { status: 200 });
    }
    if (method === "DELETE") {
      dbDeletes.push({ table: "brand_assets", id });
      const deleted = state.assets.filter(a => a.id === id && (!cid || a.client_id === cid));
      state.assets = state.assets.filter(a => !(a.id === id && (!cid || a.client_id === cid)));
      return options.headers?.Prefer?.includes("return=representation")
        ? new Response(JSON.stringify(deleted), { status: 200 })
        : new Response(null, { status: 204 });
    }
  }

  throw new Error("Unhandled mock fetch: " + method + " " + url);
};

const accountManager = require("../netlify/functions/social-account-manager").handler;
const aiCrud = require("../netlify/functions/social-ai-crud").handler;
const mediaManager = require("../netlify/functions/social-media-manager").handler;

function req(method, token, body = null, query = {}) {
  return {
    httpMethod: method,
    headers: token ? { Authorization: "Bearer " + token } : {},
    queryStringParameters: query,
    body: body ? JSON.stringify(body) : null
  };
}

async function run() {
  let passed = 0;
  async function test(name, fn) {
    resetState();
    await fn();
    assert.ok([...state.costs.values()].every(c => c.status === "settled"), "successful AI requests must settle their costs");
    assert.equal(state.releases.length, 0, "successful AI requests retain usage");
    passed++;
    console.log("  ok - " + name);
  }

  // 1. Account CRUD & Tenant Isolation
  await test("GET social-account-manager returns safe fields with token_expired flag and no ciphertext", async () => {
    const res = await accountManager(req("GET", "token-user-a", null, { workspace_id: WS_A }));
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.accounts.length, 1);
    assert.equal(data.accounts[0].token_expired, true);
    assert.equal(data.accounts[0].access_token_ciphertext, undefined);
    assert.equal(data.accounts[0].refresh_token_ciphertext, undefined);
  });

  await test("PATCH social-account-manager updates safe display settings and rejects javascript: URL", async () => {
    const bad = await accountManager(req("PATCH", "token-user-a", { id: ACC_YT, account_url: "javascript:alert(1)" }));
    assert.equal(bad.statusCode, 400);

    const res = await accountManager(req("PATCH", "token-user-a", {
      id: ACC_YT,
      account_name: "Edu YouTube Channel",
      account_handle: "@edu_channel",
      account_url: "https://www.youtube.com/@edu_channel",
      credential_label: "Edu OAuth",
      access_token_ciphertext: "FORGED"
    }));
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.account.account_name, "Edu YouTube Channel");
    assert.equal(data.account.account_handle, "@edu_channel");
    assert.equal(data.account.credential_label, "Edu OAuth");
    // Ensure forged token field was NOT written
    const patch = dbPatches.find(p => p.table === "social_accounts");
    assert.equal(patch.body.access_token_ciphertext, undefined);
  });

  await test("Tenant isolation: User B cannot GET, PATCH, verify, refresh, or DELETE Edu accounts", async () => {
    const g = await accountManager(req("GET", "token-user-b", null, { workspace_id: WS_A }));
    assert.equal(g.statusCode, 403);
    const p = await accountManager(req("PATCH", "token-user-b", { id: ACC_YT, account_name: "Hacked" }));
    assert.equal(p.statusCode, 404);
    const v = await accountManager(req("POST", "token-user-b", { action: "verify_account", account_id: ACC_YT }));
    assert.equal(v.statusCode, 404);
    const r = await accountManager(req("POST", "token-user-b", { action: "refresh_account", account_id: ACC_YT }));
    assert.equal(r.statusCode, 404);
    const d = await accountManager(req("DELETE", "token-user-b", { id: ACC_YT }));
    assert.equal(d.statusCode, 404);
    assert.equal(state.accounts.length, 1);
  });

  await test("verify_account auto-refreshes expired YouTube OAuth token before verifying", async () => {
    const res = await accountManager(req("POST", "token-user-a", { action: "verify_account", account_id: ACC_YT }));
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.ok, true);
    assert.equal(data.token_refreshed, true);
    assert.equal(data.verified.account_name, "AIVANTA Edu");
  });

  await test("refresh_account marks reauthorization_required on permanent invalid_grant", async () => {
    ytRefreshMode = "permanent_fail";
    const res = await accountManager(req("POST", "token-user-a", { action: "refresh_account", account_id: ACC_YT }));
    assert.equal(res.statusCode, 401);
    assert.equal(state.accounts[0].status, "reauthorization_required");
  });

  await test("update_client saves personalized brand_profile for tenant and blocks other tenant", async () => {
    const denied = await accountManager(req("POST", "token-user-b", { action: "update_client", client_id: CLIENT_EDU, name: "Hijack" }));
    assert.equal(denied.statusCode, 404);
    const ok = await accountManager(req("POST", "token-user-a", {
      action: "update_client", client_id: CLIENT_EDU, timezone: "Asia/Tashkent",
      brand_profile: { brand_voice: "Energetic Uzbek educator" }
    }));
    assert.equal(ok.statusCode, 200);
    assert.equal(state.clients[0].brand_profile.brand_voice, "Energetic Uzbek educator");
  });

  // 2. AI Social Media CRUD & Approval Controls
  await test("AI CRUD read_overview is tenant-isolated and returns safe accounts", async () => {
    const denied = await aiCrud(req("GET", "token-user-b", null, { client_id: CLIENT_EDU }));
    assert.equal(denied.statusCode, 404);
    const ok = await aiCrud(req("GET", "token-user-a", null, { client_id: CLIENT_EDU }));
    assert.equal(ok.statusCode, 200);
    const data = JSON.parse(ok.body);
    assert.equal(data.accounts[0].access_token_ciphertext, undefined);
    assert.equal(data.approval_controls.publishing_requires_approval, true);
  });

  await test("AI CRUD ai_create_draft saves pending draft without publishing", async () => {
    const res = await aiCrud(req("POST", "token-user-a", {
      action: "ai_create_draft", client_id: CLIENT_EDU, brief: "Promote weekend speaking club"
    }));
    assert.equal(res.statusCode, 201);
    const data = JSON.parse(res.body);
    assert.equal(data.published, false);
    assert.equal(data.post.status, "draft");
    assert.equal(data.post.approval_status, "pending");
    assert.equal(state.usage.length, 1);
    assert.equal(state.geminiCalls, 1);
    assert.deepEqual([...state.costs.values()], [{ status: "settled" }]);
  });

  await test("AI CRUD quota and tenant checks block generation without writing drafts", async () => {
    const before = JSON.stringify(state.posts);
    const foreign = await aiCrud(req("POST", "token-user-b", {
      action: "ai_create_draft", client_id: CLIENT_EDU, brief: "Promote weekend speaking club"
    }));
    assert.equal(foreign.statusCode, 404);
    assert.equal(state.usage.length, 0);
    for (const [mode, status, code] of [["limit", 429, "PLAN_LIMIT_REACHED"], ["free", 402, "PLAN_UPGRADE_REQUIRED"]]) {
      state.quotaMode = mode;
      const denied = await aiCrud(req("POST", "token-user-a", {
        action: "ai_create_draft", client_id: CLIENT_EDU, brief: "Promote weekend speaking club"
      }));
      assert.equal(denied.statusCode, status, denied.body);
      assert.equal(JSON.parse(denied.body).code, code);
    }
    assert.equal(state.geminiCalls, 0);
    assert.equal(state.costs.size, 0);
    assert.equal(JSON.stringify(state.posts), before);
  });

  await test("AI CRUD ai_update_draft updates pending draft and refuses published posts", async () => {
    const blocked = await aiCrud(req("POST", "token-user-a", {
      action: "ai_update_draft", client_id: CLIENT_EDU, post_id: "post-published-1", instruction: "Rewrite"
    }));
    assert.equal(blocked.statusCode, 404);

    const ok = await aiCrud(req("POST", "token-user-a", {
      action: "ai_update_draft", client_id: CLIENT_EDU, post_id: "post-draft-1", instruction: "Make it punchy in Uzbek"
    }));
    assert.equal(ok.statusCode, 200);
    assert.equal(JSON.parse(ok.body).post.title, "Updated Edu Draft");
  });

  await test("AI CRUD ai_manage_account is approval-gated (preview before confirm, safe apply on confirm)", async () => {
    const preview = await aiCrud(req("POST", "token-user-a", {
      action: "ai_manage_account", client_id: CLIENT_EDU, account_id: ACC_YT,
      instruction: "Standardize display name for Niners Edu", confirmed: false
    }));
    assert.equal(preview.statusCode, 200);
    const pData = JSON.parse(preview.body);
    assert.equal(pData.requires_approval, true);
    assert.equal(pData.applied, false);
    assert.equal(dbPatches.length, 0);

    const applied = await aiCrud(req("POST", "token-user-a", {
      action: "ai_manage_account", client_id: CLIENT_EDU, account_id: ACC_YT,
      changes: pData.proposed_changes, confirmed: true
    }));
    assert.equal(applied.statusCode, 200);
    const aData = JSON.parse(applied.body);
    assert.equal(aData.applied, true);
    assert.equal(aData.account.account_name, "Niners Edu YouTube");
  });

  await test("AI CRUD sensitive actions block direct publish & disconnect, and gate draft delete", async () => {
    const pub = await aiCrud(req("POST", "token-user-a", {
      action: "ai_request_sensitive_action", client_id: CLIENT_EDU, operation: "publish_draft"
    }));
    assert.equal(JSON.parse(pub.body).blocked_by_approval_gate, true);

    const disc = await aiCrud(req("POST", "token-user-a", {
      action: "ai_request_sensitive_action", client_id: CLIENT_EDU, operation: "disconnect_account"
    }));
    assert.equal(JSON.parse(disc.body).blocked_by_approval_gate, true);

    const delPreview = await aiCrud(req("POST", "token-user-a", {
      action: "ai_request_sensitive_action", client_id: CLIENT_EDU, operation: "delete_draft", post_id: "post-draft-1", confirmed: false
    }));
    assert.equal(JSON.parse(delPreview.body).requires_approval, true);
    assert.equal(dbDeletes.length, 0);

    const delConfirm = await aiCrud(req("POST", "token-user-a", {
      action: "ai_request_sensitive_action", client_id: CLIENT_EDU, operation: "delete_draft", post_id: "post-draft-1", confirmed: true
    }));
    assert.equal(JSON.parse(delConfirm.body).deleted, true);
  });

  // 3. User & AI Media CRUD with Tenant Isolation & Approval Gate
  await test("User Media CRUD: upload base64 PNG, attach to draft, list, update, delete & tenant isolate", async () => {
    const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG0sAAAAASUVORK5CYII=";
    const created = await mediaManager(req("POST", "token-user-a", {
      client_id: CLIENT_EDU,
      social_account_id: ACC_YT,
      post_id: "post-draft-1",
      title: "Edu Thumbnail",
      mime_type: "image/png",
      file_base64: pngBase64,
      alt_text: "Thumbnail image"
    }));
    assert.equal(created.statusCode, 201);
    const cData = JSON.parse(created.body);
    assert.equal(storageUploads.length, 1);
    assert.ok(cData.media.storage_path.startsWith(CLIENT_EDU + "/social-media/"));
    assert.equal(state.posts[0].media.length, 1);

    const mismatched = await mediaManager(req("POST", "token-user-a", {
      client_id: CLIENT_EDU, title: "Invalid image", mime_type: "image/png",
      file_base64: Buffer.from("this is not a PNG image").toString("base64")
    }));
    assert.equal(mismatched.statusCode, 400);
    assert.equal(storageUploads.length, 1, "invalid content must not be uploaded");

    // Tenant B cannot read or delete Edu's media
    const deniedGet = await mediaManager(req("GET", "token-user-b", null, { client_id: CLIENT_EDU }));
    assert.equal(deniedGet.statusCode, 404);
    const deniedDel = await mediaManager(req("DELETE", "token-user-b", { client_id: CLIENT_EDU, id: cData.media.id }));
    assert.equal(deniedDel.statusCode, 404);

    // List filtered by social_account_id
    const listed = await mediaManager(req("GET", "token-user-a", null, { client_id: CLIENT_EDU, social_account_id: ACC_YT }));
    assert.equal(listed.statusCode, 200);
    assert.equal(JSON.parse(listed.body).media.length, 1);

    // Update media metadata
    const patched = await mediaManager(req("PATCH", "token-user-a", {
      client_id: CLIENT_EDU, id: cData.media.id, title: "Updated Thumbnail", caption: "New caption"
    }));
    assert.equal(patched.statusCode, 200);
    assert.equal(JSON.parse(patched.body).media.title, "Updated Thumbnail");

    // Delete media cleans storage, DB, and draft reference
    const del = await mediaManager(req("DELETE", "token-user-a", { client_id: CLIENT_EDU, id: cData.media.id }));
    assert.equal(del.statusCode, 200);
    assert.equal(storageDeletes.length, 1);
    assert.equal(state.assets.length, 0);
    assert.equal(state.posts[0].media.length, 0);
  });

  await test("AI Media CRUD: create, list, update, and approval-gated delete", async () => {
    const created = await aiCrud(req("POST", "token-user-a", {
      action: "ai_create_media", client_id: CLIENT_EDU, social_account_id: ACC_YT,
      media_url: "https://cdn.example.com/poster.jpg", brief: "Weekend speaking club poster"
    }));
    assert.equal(created.statusCode, 201);
    const assetId = JSON.parse(created.body).media.id;

    const listed = await aiCrud(req("POST", "token-user-a", {
      action: "ai_list_media", client_id: CLIENT_EDU, social_account_id: ACC_YT
    }));
    assert.equal(JSON.parse(listed.body).media.length, 1);

    const updated = await aiCrud(req("POST", "token-user-a", {
      action: "ai_update_media", client_id: CLIENT_EDU, asset_id: assetId, instruction: "Polish caption"
    }));
    assert.equal(updated.statusCode, 200);
    assert.equal(JSON.parse(updated.body).media.title, "Improved Poster");

    // Approval-gated AI delete
    const delUnconfirmed = await aiCrud(req("POST", "token-user-a", {
      action: "ai_delete_media", client_id: CLIENT_EDU, asset_id: assetId, confirmed: false
    }));
    assert.equal(JSON.parse(delUnconfirmed.body).requires_approval, true);
    assert.equal(JSON.parse(delUnconfirmed.body).deleted, false);
    assert.equal(state.assets.length, 1);

    const delConfirmed = await aiCrud(req("POST", "token-user-a", {
      action: "ai_delete_media", client_id: CLIENT_EDU, asset_id: assetId, confirmed: true
    }));
    assert.equal(JSON.parse(delConfirmed.body).deleted, true);
    assert.equal(state.assets.length, 0);
  });

  await test("Constraint: social media create stores allowed asset_type and keeps image/video in metadata", async () => {
    resetState();
    const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG0sAAAAASUVORK5CYII=";
    const img = await mediaManager(req("POST", "token-user-a", { client_id: CLIENT_EDU, title: "Img", mime_type: "image/png", file_base64: pngBase64 }));
    assert.equal(img.statusCode, 201);
    const vid = await mediaManager(req("POST", "token-user-a", { client_id: CLIENT_EDU, title: "Vid", media_url: "https://cdn.example.com/clip.mp4", media_type: "video" }));
    assert.equal(vid.statusCode, 201);
    const ai = await aiCrud(req("POST", "token-user-a", { action: "ai_create_media", client_id: CLIENT_EDU, media_url: "https://cdn.example.com/ai.mp4", media_type: "video", brief: "AI clip" }));
    assert.equal(ai.statusCode, 201);
    const byTitle = t => state.assets.find(a => a.title === t);
    for (const a of state.assets) assert.ok(LIVE_ASSET_TYPES.has(a.asset_type), "asset_type " + a.asset_type);
    assert.equal(byTitle("Img").metadata.social_asset_type, "social_image");
    assert.equal(byTitle("Img").metadata.media_type, "image");
    assert.equal(byTitle("Vid").metadata.social_asset_type, "social_video");
    assert.equal(byTitle("Vid").metadata.media_type, "video");
    const aiRow = state.assets.find(a => a.provider === "ai_media_crud");
    assert.equal(aiRow.asset_type, "other");
    assert.equal(aiRow.metadata.social_asset_type, "social_video");
  });

  await test("Constraint: media update rejects status draft with 400 and accepts archived", async () => {
    resetState();
    const c = await mediaManager(req("POST", "token-user-a", { client_id: CLIENT_EDU, title: "S", media_url: "https://cdn.example.com/a.jpg" }));
    const id = JSON.parse(c.body).media.id;
    const d = await mediaManager(req("PATCH", "token-user-a", { client_id: CLIENT_EDU, id, status: "draft" }));
    assert.equal(d.statusCode, 400);
    assert.equal(state.assets.find(a => a.id === id).status, "approved");
    const ok = await mediaManager(req("PATCH", "token-user-a", { client_id: CLIENT_EDU, id, status: "archived" }));
    assert.equal(ok.statusCode, 200);
    assert.equal(state.assets.find(a => a.id === id).status, "archived");
  });

  await test("Scope: social media endpoints do not list, edit or delete Brand OS logo assets", async () => {
    resetState();
    state.assets.push({ id: "logo-1", client_id: CLIENT_EDU, asset_type: "logo", title: "Logo", status: "brief", storage_path: CLIENT_EDU + "/logo.png", metadata: {} });
    await mediaManager(req("POST", "token-user-a", { client_id: CLIENT_EDU, title: "Social", media_url: "https://cdn.example.com/s.jpg" }));
    const listed = JSON.parse((await mediaManager(req("GET", "token-user-a", null, { client_id: CLIENT_EDU }))).body).media;
    assert.deepEqual(listed.map(m => m.title), ["Social"]);
    const aiListed = JSON.parse((await aiCrud(req("POST", "token-user-a", { action: "ai_list_media", client_id: CLIENT_EDU }))).body).media;
    assert.deepEqual(aiListed.map(m => m.title), ["Social"]);
    assert.equal((await mediaManager(req("DELETE", "token-user-a", { client_id: CLIENT_EDU, id: "logo-1" }))).statusCode, 404);
    assert.equal((await mediaManager(req("PATCH", "token-user-a", { client_id: CLIENT_EDU, id: "logo-1", title: "x" }))).statusCode, 404);
    assert.equal((await aiCrud(req("POST", "token-user-a", { action: "ai_delete_media", client_id: CLIENT_EDU, asset_id: "logo-1", confirmed: true }))).statusCode, 404);
    assert.equal((await aiCrud(req("POST", "token-user-a", { action: "ai_update_media", client_id: CLIENT_EDU, asset_id: "logo-1", instruction: "change it" }))).statusCode, 404);
    assert.ok(state.assets.some(a => a.id === "logo-1"));
    assert.equal(storageDeletes.length, 0);
  });

  console.log("Social Account, Media & AI CRUD executed tests passed: " + passed);
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
