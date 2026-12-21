"use strict";

const assert = require("node:assert/strict");
const { dispatchSignedWorker, SCHEDULED_WORKERS } = require("../netlify/functions/_shared/internal-worker-dispatcher");
const { withWorkerAuth, resetTriggerStateForTests } = require("../netlify/functions/_shared/internal-trigger-auth");

process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = "dispatcher-test-secret-do-not-leak";

async function main() {
  resetTriggerStateForTests();

  // 1. Unknown worker rejected with 400
  const rUnknown = await dispatchSignedWorker("non-existent-worker", { handler: async () => ({ statusCode: 200 }) });
  assert.equal(rUnknown.statusCode, 400);

  // 2. Missing handler rejected with 500
  const rNoHandler = await dispatchSignedWorker("agent-worker", {});
  assert.equal(rNoHandler.statusCode, 500);

  // 3. Valid dispatch signs with fresh nonce and passes strict withWorkerAuth gate
  let runs = 0;
  const fakeWorker = {
    handler: withWorkerAuth("agent-worker", async () => {
      runs++;
      return { statusCode: 200, body: JSON.stringify({ ok: true, runs }) };
    })
  };
  const r1 = await dispatchSignedWorker("agent-worker", fakeWorker);
  assert.equal(r1.statusCode, 200);
  const r2 = await dispatchSignedWorker("agent-worker", fakeWorker);
  assert.equal(r2.statusCode, 200);
  assert.equal(runs, 2);

  // 4. Reusing same nonce is rejected with 409 by worker replay cache
  const fixedNonce = "fixed-nonce-for-replay-test-1234";
  const r3 = await dispatchSignedWorker("agent-worker", fakeWorker, { nonce: fixedNonce });
  assert.equal(r3.statusCode, 200);
  const r4 = await dispatchSignedWorker("agent-worker", fakeWorker, { nonce: fixedNonce });
  assert.equal(r4.statusCode, 409);

  // 5. Missing secret fails closed with 503
  const prevSecret = process.env.AIVANTA_INTERNAL_TRIGGER_SECRET;
  const prevSrv = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.AIVANTA_INTERNAL_TRIGGER_SECRET;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const rNoSecret = await dispatchSignedWorker("agent-worker", fakeWorker);
  assert.equal(rNoSecret.statusCode, 503);
  process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = prevSecret;
  if (prevSrv) process.env.SUPABASE_SERVICE_ROLE_KEY = prevSrv;

  // 6. All 5 scheduled workers registered
  assert.equal(Object.keys(SCHEDULED_WORKERS).length, 5);

  console.log("PASS: internal-worker-dispatcher tests (6/6)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
