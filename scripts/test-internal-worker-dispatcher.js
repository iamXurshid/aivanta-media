"use strict";

const assert = require("node:assert/strict");
const {
  dispatchScheduledWorker,
  dispatchSignedWorker,
  SCHEDULED_WORKERS,
  SCHEDULED_TIME_BUDGET_MS,
  resetDispatcherStateForTests
} = require("../netlify/functions/_shared/internal-worker-dispatcher");
const { withWorkerAuth, resetTriggerStateForTests } = require("../netlify/functions/_shared/internal-trigger-auth");

process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = "dispatcher-test-secret-do-not-leak";

async function main() {
  resetTriggerStateForTests();
  resetDispatcherStateForTests();

  // 1. Unknown worker rejected with 400 on both scheduled and signed paths
  assert.equal((await dispatchScheduledWorker("non-existent-worker", { runWorker: async () => ({ statusCode: 200 }) })).statusCode, 400);
  assert.equal((await dispatchSignedWorker("non-existent-worker", { handler: async () => ({ statusCode: 200 }) })).statusCode, 400);

  // 2. Missing runWorker / handler rejected with 500
  assert.equal((await dispatchScheduledWorker("agent-worker", {})).statusCode, 500);
  assert.equal((await dispatchSignedWorker("agent-worker", {})).statusCode, 500);

  // 3. Scheduled path calls runWorker directly with timeBudgetMs <= 22s (under 30s Netlify limit)
  let observedOpts = null;
  let scheduledRuns = 0;
  let shouldFail = false;
  const fakeWorker = {
    runWorker: async (opts) => {
      observedOpts = opts;
      scheduledRuns++;
      if (shouldFail) return { statusCode: 503, body: JSON.stringify({ ok: false }) };
      return { statusCode: 200, body: JSON.stringify({ ok: true, scheduledRuns }) };
    },
    handler: withWorkerAuth("agent-worker", async () => {
      scheduledRuns++;
      return { statusCode: 200, body: JSON.stringify({ ok: true, scheduledRuns }) };
    })
  };
  const s1 = await dispatchScheduledWorker("agent-worker", fakeWorker, { nextRun: "2026-12-21T12:05:00.000Z" });
  assert.equal(s1.statusCode, 200);
  assert.equal(observedOpts.trigger, "scheduled");
  assert.ok(observedOpts.timeBudgetMs > 0 && observedOpts.timeBudgetMs <= 22000 && SCHEDULED_TIME_BUDGET_MS <= 22000);
  assert.equal(scheduledRuns, 1);

  // 4. Duplicate next_run slot is skipped idempotently after success
  const sDup = await dispatchScheduledWorker("agent-worker", fakeWorker, { nextRun: "2026-12-21T12:05:00.000Z" });
  assert.equal(sDup.statusCode, 200);
  assert.equal(JSON.parse(sDup.body).skipped, true);
  assert.equal(scheduledRuns, 1);

  // 5. Failed scheduled run does NOT poison next_run slot (retry allowed)
  shouldFail = true;
  const sFail = await dispatchScheduledWorker("agent-worker", fakeWorker, { nextRun: "2026-12-21T12:10:00.000Z" });
  assert.equal(sFail.statusCode, 503);
  shouldFail = false;
  const sRetry = await dispatchScheduledWorker("agent-worker", fakeWorker, { nextRun: "2026-12-21T12:10:00.000Z" });
  assert.equal(sRetry.statusCode, 200);
  assert.equal(JSON.parse(sRetry.body).skipped, undefined);

  // 6. Shared in-flight lock blocks overlapping scheduled + signed HTTP execution (409)
  let release = null;
  const slowWorker = {
    runWorker: async () => {
      await new Promise((r) => { release = r; });
      return { statusCode: 200, body: "{}" };
    },
    handler: withWorkerAuth("agent-worker", async () => ({ statusCode: 200, body: "{}" }))
  };
  const pSlow = dispatchScheduledWorker("agent-worker", slowWorker, { nextRun: "2026-12-21T12:15:00.000Z" });
  await new Promise((r) => setImmediate(r));
  const rOverlapHttp = await dispatchSignedWorker("agent-worker", slowWorker);
  assert.equal(rOverlapHttp.statusCode, 409);
  const rOverlapSched = await dispatchScheduledWorker("agent-worker", slowWorker, { nextRun: "2026-12-21T12:20:00.000Z" });
  assert.equal(rOverlapSched.statusCode, 409);
  release();
  assert.equal((await pSlow).statusCode, 200);

  // 7. Signed server-to-server path signs with fresh nonce and enforces replay protection (409)
  const r1 = await dispatchSignedWorker("agent-worker", fakeWorker);
  assert.equal(r1.statusCode, 200);
  const fixedNonce = "fixed-nonce-for-replay-test-1234";
  assert.equal((await dispatchSignedWorker("agent-worker", fakeWorker, { nonce: fixedNonce })).statusCode, 200);
  assert.equal((await dispatchSignedWorker("agent-worker", fakeWorker, { nonce: fixedNonce })).statusCode, 409);

  // 8. Missing secret fails closed with 503 on signed server-to-server path
  const prevSecret = process.env.AIVANTA_INTERNAL_TRIGGER_SECRET;
  const prevSrv = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.AIVANTA_INTERNAL_TRIGGER_SECRET;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const rNoSecret = await dispatchSignedWorker("agent-worker", fakeWorker);
  assert.equal(rNoSecret.statusCode, 503);
  if (prevSecret) process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = prevSecret;
  if (prevSrv) process.env.SUPABASE_SERVICE_ROLE_KEY = prevSrv;

  // 9. All 5 scheduled workers registered with valid cron expressions
  assert.equal(Object.keys(SCHEDULED_WORKERS).length, 5);
  for (const [name, cron] of Object.entries(SCHEDULED_WORKERS)) {
    assert.ok(typeof cron === "string" && cron.trim().split(/\s+/).length === 5, name + " invalid cron: " + cron);
  }

  console.log("PASS: internal-worker-dispatcher scheduled direct-import, idempotency, lock & signed tests (9/9)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
