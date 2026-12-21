"use strict";
// Internal OAuth refresh recovery markers must not be returned to the account owner.
// Handler-level tests with mocked Supabase REST/auth. No network.
const assert = require("node:assert/strict");
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";

const { publicAccountErrorView, publicPublicationErrorCode } = require("../netlify/functions/_shared/oauth-token-refresh");

const INTERNAL = [
  "OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_tqegdj",
  "OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT",
  "OAUTH_REFRESH_OUTCOME_UNKNOWN_RESET",
  "OAUTH_REFRESH_OUTCOME_UNKNOWN_5XX",
  "OAUTH_REFRESH_OUTCOME_UNKNOWN_PARSE",
  "OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED",
  "OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED_RA_tqegdj_p0",
  "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED"
];
const PUBLIC_CODES = [null, "OAUTH_REAUTH_REQUIRED", "OAUTH_REAUTH_REQUIRED_AFTER_UNKNOWN_OUTCOME", "PROVIDER_HTTP_401"];

let accounts = [];
let publications = [];
const ok = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data, headers: new Headers() });
global.fetch = async (input, options = {}) => {
  const url = String(input);
  const method = options.method || "GET";
  if (url.includes("/auth/v1/user")) return ok({ id: "user-a" });
  if (url.includes("/rest/v1/workspace_members?")) return ok([{ role: "owner" }]);
  if (url.includes("/rest/v1/workspace_clients")) return ok([{ id: "client-a", workspace_id: "ws-a", name: "A", status: "active", approval_required: true, brand_profile: {} }]);
  if (url.includes("/rest/v1/social_accounts")) {
    if (method === "PATCH") {
      const patch = JSON.parse(options.body || "{}");
      const updated = accounts.map((a) => ({ ...a, ...patch }));
      return ok(updated);
    }
    return ok(accounts);
  }
  if (url.includes("/rest/v1/marketing_posts")) return ok([{ id: "post-1", client_id: "client-a", title: "t", status: "scheduled" }]);
  if (url.includes("/rest/v1/marketing_publications")) return ok(publications);
  if (url.includes("/rest/v1/")) return ok([]);
  throw new Error("Unexpected host in test: " + url);
};

function makeAccounts() {
  return [...INTERNAL, ...PUBLIC_CODES].map((code, i) => ({
    id: "acc-" + i, client_id: "client-a", platform: i % 2 ? "tiktok" : "x", status: "connected",
    auth_method: "oauth", last_error_code: code, token_expires_at: null, updated_at: "2026-12-21T10:00:00.000Z"
  }));
}
function assertNoInternal(body, label) {
  assert.doesNotMatch(body, /OAUTH_REFRESH_OUTCOME_UNKNOWN/, label + " leaked an unknown-outcome marker");
  assert.doesNotMatch(body, /OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED/, label + " leaked exhausted marker");
}

const results = [];
async function check(name, fn) {
  try { await fn(); results.push("PASS"); console.log("PASS", name); }
  catch (e) { results.push("FAIL"); console.log("FAIL", name, "-", String(e.message).split("\n").slice(0, 3).join(" | ")); }
}

(async () => {
  await check("U1 publicAccountErrorView maps every internal marker to null + safe refresh_status", async () => {
    for (const c of INTERNAL) {
      const v = publicAccountErrorView(c);
      assert.equal(v.last_error_code, null, c);
      assert.ok(["refresh_in_progress", "refresh_pending", "refresh_unconfirmed"].includes(v.refresh_status), c);
    }
    assert.equal(publicAccountErrorView(INTERNAL[0]).refresh_status, "refresh_in_progress");
    assert.equal(publicAccountErrorView("OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED").refresh_status, "refresh_unconfirmed");
    for (const c of PUBLIC_CODES) assert.deepEqual(publicAccountErrorView(c), { last_error_code: c, refresh_status: null });
  });

  await check("U2 social-account-manager GET hides internal markers and returns refresh_status", async () => {
    accounts = makeAccounts();
    const { handler } = require("../netlify/functions/social-account-manager.js");
    const res = await handler({ httpMethod: "GET", headers: { authorization: "Bearer token-a" }, queryStringParameters: { workspace_id: "ws-a" } });
    assert.equal(res.statusCode, 200, res.body);
    assertNoInternal(res.body, "social-account-manager GET");
    const body = JSON.parse(res.body);
    assert.equal(body.accounts.length, accounts.length);
    assert.equal(body.accounts[0].refresh_status, "refresh_in_progress");
    const reauth = body.accounts.find((a) => a.id === "acc-" + (INTERNAL.length + 1));
    assert.equal(reauth.last_error_code, "OAUTH_REAUTH_REQUIRED", "user-relevant codes unchanged");
  });

  await check("U3 social-account-manager PATCH response hides internal markers", async () => {
    accounts = makeAccounts();
    const { handler } = require("../netlify/functions/social-account-manager.js");
    const res = await handler({ httpMethod: "PATCH", headers: { authorization: "Bearer token-a" }, body: JSON.stringify({ id: "acc-0", account_name: "New name" }) });
    assert.equal(res.statusCode, 200, res.body);
    assertNoInternal(res.body, "social-account-manager PATCH");
  });

  await check("U4 social-ai-crud tenant context hides internal markers (also sent to AI prompt)", async () => {
    accounts = makeAccounts();
    const mod = require("../netlify/functions/social-ai-crud.js");
    const handler = mod.handler;
    const res = await handler({ httpMethod: "GET", headers: { authorization: "Bearer token-a" }, queryStringParameters: { client_id: "client-a" } });
    if (res.statusCode !== 200) {
      // Try POST context action if GET is not supported.
      const res2 = await handler({ httpMethod: "POST", headers: { authorization: "Bearer token-a" }, body: JSON.stringify({ action: "context", client_id: "client-a" }) });
      assert.equal(res2.statusCode, 200, "GET " + res.statusCode + " " + res.body + " / POST " + res2.statusCode + " " + res2.body);
      assertNoInternal(res2.body, "social-ai-crud");
      return;
    }
    assertNoInternal(res.body, "social-ai-crud GET");
  });

  await check("U5 marketing-publisher GET hides internal refresh codes on publications", async () => {
    publications = [
      { id: "pub-1", post_id: "post-1", last_error_code: "OAUTH_REFRESH_OUTCOME_UNKNOWN_RESET" },
      { id: "pub-2", post_id: "post-1", last_error_code: "OAUTH_REFRESH_IN_PROGRESS" },
      { id: "pub-3", post_id: "post-1", last_error_code: "OAUTH_REFRESH_INTENT_NOT_RECORDED" },
      { id: "pub-4", post_id: "post-1", last_error_code: "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED" },
      { id: "pub-5", post_id: "post-1", last_error_code: "PROVIDER_HTTP_500" },
      { id: "pub-6", post_id: "post-1", last_error_code: null }
    ];
    const { handler } = require("../netlify/functions/marketing-publisher.js");
    const res = await handler({ httpMethod: "GET", headers: { authorization: "Bearer token-a" }, queryStringParameters: { client_id: "client-a" } });
    assert.equal(res.statusCode, 200, res.body);
    const pubs = JSON.parse(res.body).publications;
    assert.doesNotMatch(res.body, /OAUTH_REFRESH_OUTCOME_UNKNOWN|ROTATION_AMBIGUOUS|OAUTH_REFRESH_IN_PROGRESS|INTENT_NOT_RECORDED/, "publisher leaked internal code");
    assert.equal(pubs.find((p) => p.id === "pub-5").last_error_code, "PROVIDER_HTTP_500");
    assert.equal(pubs.find((p) => p.id === "pub-6").last_error_code, null);
    assert.equal(publicPublicationErrorCode("CLIENT_APPROVAL_REQUIRED"), "CLIENT_APPROVAL_REQUIRED");
  });

  const pass = results.filter((r) => r === "PASS").length;
  console.log(`\nINTERNAL MARKER HIDDEN: ${pass}/${results.length} passed`);
  process.exit(pass === results.length ? 0 : 1);
})();
