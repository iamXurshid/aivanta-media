"use strict";

// Local/mock diagnosis of video-batch-worker 503 responses.
// Separates missing ELEVENLABS_API_KEY from runtime-guard 503s and auth 401s.
// global fetch is stubbed; no network, no live endpoint, no database writes.

const assert = require("node:assert/strict");
const { signInternalTrigger, resetTriggerStateForTests } = require("../netlify/functions/_shared/internal-trigger-auth");

process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = "video-503-test-secret";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key-do-not-leak";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";

let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls++;
  return { ok: true, status: 200, headers: { get: () => "application/json" }, text: async () => "null", json: async () => null };
};
const logged = [];
console.error = (...a) => logged.push(a.map(String).join(" "));
console.log = (...a) => logged.push(a.map(String).join(" "));

const worker = require("../netlify/functions/video-batch-worker");

async function signed() {
  resetTriggerStateForTests();
  fetchCalls = 0;
  return worker.handler({ httpMethod: "POST", headers: signInternalTrigger("", { target: "video-batch-worker" }), body: "" }, {});
}

(async () => {
  // 1. Missing ELEVENLABS_API_KEY -> 503 plain text, before any DB/provider call
  delete process.env.ELEVENLABS_API_KEY;
  let r = await signed();
  assert.equal(r.statusCode, 503);
  assert.equal(r.body, "Video provider is not configured.");
  assert.equal(fetchCalls, 0);

  // 2. Key present, runtime OK -> 200 (mock DB returns no batches)
  process.env.ELEVENLABS_API_KEY = "test-elevenlabs-key";
  r = await signed();
  assert.equal(r.statusCode, 200);

  // 3. Runtime guard: missing AIVANTA_RUNTIME_CONTEXT -> 503 JSON runtime_context_missing
  delete process.env.AIVANTA_RUNTIME_CONTEXT;
  r = await signed();
  assert.equal(r.statusCode, 503);
  assert.equal(JSON.parse(r.body).error, "runtime_context_missing");
  assert.equal(fetchCalls, 0);

  // 4. Runtime guard: preview context pointing at production Supabase -> 503 JSON
  process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
  process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
  r = await signed();
  assert.equal(r.statusCode, 503);
  assert.equal(JSON.parse(r.body).error, "preview_points_to_production_supabase");
  assert.equal(fetchCalls, 0);
  process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";

  // 5. Unsigned POST is 401, not 503
  fetchCalls = 0;
  r = await worker.handler({ httpMethod: "POST", headers: {}, body: "" }, {});
  assert.equal(r.statusCode, 401);
  assert.equal(fetchCalls, 0);

  process.stdout.write("PASS: video-batch-worker 503 cause separation (5/5)\n");
})().catch((e) => { process.stderr.write(String(e && e.stack || e) + "\n"); process.exit(1); });
