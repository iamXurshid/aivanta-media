"use strict";
// Local mock tests: meta-token-refresh checks the result of unknown-outcome /
// temporary-failure marker writes. No network, no Supabase.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
const meta = require("../netlify/functions/meta-token-refresh");
const { resetRefreshLeaseStateForTests } = require("../netlify/functions/_shared/oauth-token-refresh");

function encrypt(value) {
  const key = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY, "base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function scenario({ provider, markerWrite, leaseRpc = true }) {
  resetRefreshLeaseStateForTests();
  const row = {
    id: "ig-1", client_id: "c1", external_account_id: "e1", platform: "instagram", status: "connected", auth_method: "oauth",
    access_token_ciphertext: encrypt({ access_token: "ig-old", login_type: "instagram_login" }),
    token_expires_at: new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString(),
    last_error_code: null, updated_at: "2026-12-21T10:00:00.000Z", refresh_lease_token: null, refresh_lease_expires_at: null
  };
  const patches = [];
  let providerCalls = 0;
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    const method = String(options.method || "GET").toUpperCase();
    if (url.includes("/rpc/aivanta_claim_account_refresh")) {
      if (!leaseRpc) return reply({ code: "PGRST202", message: "Could not find the function" }, 404);
      row.refresh_lease_token = crypto.randomUUID();
      return reply(row.refresh_lease_token);
    }
    if (url.includes("/rpc/aivanta_release_account_refresh")) { row.refresh_lease_token = null; return reply(true); }
    if (url.includes("/rest/v1/social_accounts?") && method === "GET") return reply([{ ...row }]);
    if (url.includes("/rest/v1/social_accounts?") && method === "PATCH") {
      const body = JSON.parse(options.body);
      patches.push(body);
      if (body.last_error_code && body.status === undefined) {
        if (markerWrite === "http500") return reply({ message: "db error" }, 500);
        if (markerWrite === "zero") return reply([]);
        if (markerWrite === "network") throw new TypeError("fetch failed");
      }
      Object.assign(row, body);
      return reply([{ ...row }]);
    }
    if (url.startsWith("https://graph.instagram.com/refresh_access_token")) {
      providerCalls++;
      return provider();
    }
    throw new Error("Unexpected " + url);
  };
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a.join(" "));
  let res;
  try { res = await meta.runWorker({ retryDelayMs: 0 }); } finally { console.error = orig; }
  return { body: JSON.parse(res.body), patches, providerCalls, errors, row };
}

const timeout = () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); };
const s503 = () => reply({ error: { message: "unavailable" } }, 503);
const ok200 = () => reply({ access_token: "ig-new", expires_in: 5184000 }, 200);
const results = [];
async function check(name, fn) {
  try { await fn(); results.push(true); console.log("PASS", name); }
  catch (e) { results.push(false); console.log("FAIL", name, "-", String(e.message).split("\n").slice(0, 3).join(" | ")); }
}

(async () => {
  await check("M1 Instagram timeout (unknown outcome), marker write ok -> recorded, no not-recorded flag", async () => {
    const r = await scenario({ provider: timeout, markerWrite: "ok" });
    assert.equal(r.body.failed, 1);
    assert.equal(r.body.unknown_outcome_not_recorded, undefined);
    assert.ok(r.patches.some((p) => String(p.last_error_code || "").startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN")));
    assert.equal(r.row.status, "connected");
  });
  for (const mode of ["http500", "zero", "network"]) {
    await check(`M2 Instagram timeout, marker write ${mode} -> unknown_outcome_not_recorded counted and logged`, async () => {
      const r = await scenario({ provider: timeout, markerWrite: mode });
      assert.equal(r.body.unknown_outcome_not_recorded, 1, JSON.stringify(r.body));
      assert.ok(r.errors.some((e) => e.includes("NOT recorded in DB")), r.errors.join(" || "));
      assert.equal(r.row.status, "connected");
    });
  }
  await check("M3 Instagram timeout fallback CAS (no lease RPC), marker write fails -> detected", async () => {
    const r = await scenario({ provider: timeout, markerWrite: "http500", leaseRpc: false });
    assert.equal(r.body.unknown_outcome_not_recorded, 1, JSON.stringify(r.body));
  });
  await check("M4 Instagram success unchanged -> refreshed, marker cleared", async () => {
    const r = await scenario({ provider: ok200, markerWrite: "ok" });
    assert.equal(r.body.refreshed, 1, JSON.stringify(r.body));
    assert.equal(r.row.last_error_code, null);
  });
  await check("M5 Instagram permanent invalid token (190) still marks reauthorization_required", async () => {
    const r = await scenario({ provider: () => reply({ error: { code: 190, type: "OAuthException", message: "Invalid OAuth access token." } }, 400), markerWrite: "ok" });
    assert.equal(r.row.status, "reauthorization_required", JSON.stringify(r.body));
  });
  const pass = results.filter(Boolean).length;
  console.log(`\nMETA MARKER WRITE CHECK: ${pass}/${results.length} passed`);
  process.exit(pass === results.length ? 0 : 1);
})();
