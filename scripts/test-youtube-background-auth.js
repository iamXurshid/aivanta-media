"use strict";

const assert = require("node:assert/strict");
const { signInternalTrigger } = require("../netlify/functions/_shared/internal-trigger-auth");

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key-for-hmac";

const bg = require("../netlify/functions/youtube-private-test-upload-background");

async function main() {
  let fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls++;
    if (String(url).includes("youtube_private_test_uploads")) {
      return { ok: true, status: 200, text: async () => "[]", json: async () => [] };
    }
    throw new Error("Unexpected fetch: " + url);
  };

  const uploadId = "33333333-3333-4333-8333-333333333333";

  // 1. Unauthenticated GET rejected before DB access
  const rGet = await bg.handler({ httpMethod: "GET", headers: {}, body: "" }, {});
  assert.equal(rGet.statusCode, 405);
  assert.equal(fetchCalls, 0);

  // 2. Unauthenticated POST rejected before DB access
  const rNoAuth = await bg.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ upload_id: uploadId }) }, {});
  assert.equal(rNoAuth.statusCode, 401);
  assert.equal(fetchCalls, 0);

  // 3. Tampered signature rejected before DB access
  const validHeaders = signInternalTrigger(uploadId);
  const badHeaders = { ...validHeaders, "X-Aivanta-Trigger-Signature": "0".repeat(64) };
  const rBad = await bg.handler({ httpMethod: "POST", headers: badHeaders, body: JSON.stringify({ upload_id: uploadId }) }, {});
  assert.equal(rBad.statusCode, 401);
  assert.equal(fetchCalls, 0);

  // 4. Expired timestamp rejected before DB access
  const expiredHeaders = signInternalTrigger(uploadId, Date.now() - 10 * 60 * 1000);
  const rExp = await bg.handler({ httpMethod: "POST", headers: expiredHeaders, body: JSON.stringify({ upload_id: uploadId }) }, {});
  assert.equal(rExp.statusCode, 401);
  assert.equal(fetchCalls, 0);

  // 5. Valid HMAC signature proceeds to claim upload
  const rOk = await bg.handler({ httpMethod: "POST", headers: validHeaders, body: JSON.stringify({ upload_id: uploadId }) }, {});
  assert.equal(rOk, undefined);
  assert.equal(fetchCalls, 1);

  console.log("PASS: youtube-private-test-upload-background HMAC auth tests (5/5)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
