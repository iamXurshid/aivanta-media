"use strict";

const assert = require("node:assert/strict");
const { signInternalTrigger, resetTriggerStateForTests } = require("../netlify/functions/_shared/internal-trigger-auth");

const SECRET = "test-yt-internal-secret-do-not-leak";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key-for-hmac";
process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = SECRET;

const bg = require("../netlify/functions/youtube-private-test-upload-background");

async function main() {
  resetTriggerStateForTests();
  let fetchCalls = 0;
  let holdNextFetch = false;
  let releaseHold = null;
  const logged = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...args) => { logged.push(args.map(String).join(" ")); };
  console.error = (...args) => { logged.push(args.map(String).join(" ")); };

  globalThis.fetch = async (url) => {
    fetchCalls++;
    if (holdNextFetch) {
      holdNextFetch = false;
      await new Promise((resolve) => { releaseHold = resolve; });
    }
    if (String(url).includes("youtube_private_test_uploads")) {
      return { ok: true, status: 200, text: async () => "[]", json: async () => [] };
    }
    throw new Error("Unexpected fetch: " + url);
  };

  const uploadId = "33333333-3333-4333-8333-333333333333";

  try {
    // 1. Unauthenticated GET rejected before DB access
    const rGet = await bg.handler({ httpMethod: "GET", headers: {}, body: "" }, {});
    assert.equal(rGet.statusCode, 405);
    assert.equal(fetchCalls, 0);

    // 2. Unauthenticated POST rejected before DB access
    const rNoAuth = await bg.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ upload_id: uploadId }) }, {});
    assert.equal(rNoAuth.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 3. Unauthenticated POST with invalid JSON still returns 401 (auth before JSON parse)
    const rBadJsonNoAuth = await bg.handler({ httpMethod: "POST", headers: {}, body: "{not-json" }, {});
    assert.equal(rBadJsonNoAuth.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 4. Tampered signature rejected before DB access
    const validHeaders = signInternalTrigger(uploadId, { target: "youtube-private-test-upload-background" });
    const badHeaders = { ...validHeaders, "X-Aivanta-Trigger-Signature": "0".repeat(64) };
    const rBad = await bg.handler({ httpMethod: "POST", headers: badHeaders, body: JSON.stringify({ upload_id: uploadId }) }, {});
    assert.equal(rBad.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 5. Cross-worker signature rejected
    const wrongTargetHeaders = signInternalTrigger(uploadId, { target: "agent-worker" });
    const rWrongTarget = await bg.handler({ httpMethod: "POST", headers: wrongTargetHeaders, body: JSON.stringify({ upload_id: uploadId }) }, {});
    assert.equal(rWrongTarget.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 6. Expired timestamp rejected before DB access
    const expiredHeaders = signInternalTrigger(uploadId, { target: "youtube-private-test-upload-background", nowMs: Date.now() - 10 * 60 * 1000 });
    const rExp = await bg.handler({ httpMethod: "POST", headers: expiredHeaders, body: JSON.stringify({ upload_id: uploadId }) }, {});
    assert.equal(rExp.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 7. Valid HMAC signature proceeds to claim upload
    const rOk = await bg.handler({ httpMethod: "POST", headers: validHeaders, body: JSON.stringify({ upload_id: uploadId }) }, {});
    assert.equal(rOk, undefined);
    assert.equal(fetchCalls, 1);

    // 8. Replaying the exact same signed request is rejected (409)
    const rReplay = await bg.handler({ httpMethod: "POST", headers: validHeaders, body: JSON.stringify({ upload_id: uploadId }) }, {});
    assert.equal(rReplay.statusCode, 409);
    assert.equal(fetchCalls, 1);

    // 9. Concurrent duplicate invocation for same upload_id is rejected (409)
    holdNextFetch = true;
    const p1 = bg.handler({
      httpMethod: "POST",
      headers: signInternalTrigger(uploadId, { target: "youtube-private-test-upload-background" }),
      body: JSON.stringify({ upload_id: uploadId })
    }, {});
    await new Promise((r) => setImmediate(r));
    const rDup = await bg.handler({
      httpMethod: "POST",
      headers: signInternalTrigger(uploadId, { target: "youtube-private-test-upload-background" }),
      body: JSON.stringify({ upload_id: uploadId })
    }, {});
    assert.equal(rDup.statusCode, 409);
    releaseHold();
    await p1;

    // 10. No secrets leaked to logs or responses
    const combined = logged.join("\n") + "\n" + JSON.stringify([rGet, rNoAuth, rBad, rReplay, rDup]);
    assert.ok(!combined.includes(SECRET));
    assert.ok(!combined.includes(process.env.SUPABASE_SERVICE_ROLE_KEY));
  } finally {
    console.log = origLog;
    console.error = origErr;
  }

  console.log("PASS: youtube-private-test-upload-background HMAC, replay & duplicate tests (10/10)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
