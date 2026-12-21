"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { signInternalTrigger, resetTriggerStateForTests } = require("../netlify/functions/_shared/internal-trigger-auth");

const SECRET = "test-internal-worker-secret-value-do-not-leak";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key-do-not-leak";
process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = SECRET;
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
process.env.ELEVENLABS_API_KEY = "test-elevenlabs-key";

const WORKER_NAME = "video-batch-worker";
const CRON_NAME = "cron-" + WORKER_NAME;
const EXPECTED_SCHEDULE = "*/10 * * * *";
const worker = require("../netlify/functions/" + WORKER_NAME);

async function main() {
  resetTriggerStateForTests();
  let fetchCalls = 0;
  let releaseHold = null;
  let holdNextFetch = false;
  const logged = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...args) => { logged.push(args.map(String).join(" ")); };
  console.error = (...args) => { logged.push(args.map(String).join(" ")); };

  globalThis.fetch = async () => {
    fetchCalls++;
    if (holdNextFetch) {
      holdNextFetch = false;
      await new Promise((resolve) => { releaseHold = resolve; });
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      text: async () => "[]",
      json: async () => JSON.parse("[]")
    };
  };

  try {
    // 1. Unauthenticated GET rejected before DB access
    const rGet = await worker.handler({ httpMethod: "GET", headers: {}, body: "" }, {});
    assert.equal(rGet.statusCode, 405);
    assert.equal(fetchCalls, 0);

    // 2. Unsigned POST rejected before DB access (zero unsigned HTTP bypass)
    const rPost = await worker.handler({ httpMethod: "POST", headers: {}, body: "" }, {});
    assert.equal(rPost.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 3. Forged x-nf-event: schedule with client IP rejected
    const rSpoofWithIp = await worker.handler({
      httpMethod: "POST",
      headers: { "x-nf-event": "schedule", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ next_run: "2026-12-21T12:00:00Z" })
    }, {});
    assert.equal(rSpoofWithIp.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 4. Forged x-nf-event: schedule WITHOUT client IP headers also rejected
    const rSpoofNoIp = await worker.handler({
      httpMethod: "POST",
      headers: { "x-nf-event": "schedule" },
      body: JSON.stringify({ next_run: "2026-12-21T12:05:00Z" })
    }, {});
    assert.equal(rSpoofNoIp.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 5. Partial trigger headers rejected
    const rPartial = await worker.handler({
      httpMethod: "POST",
      headers: { "x-aivanta-trigger-timestamp": String(Date.now()) },
      body: ""
    }, {});
    assert.equal(rPartial.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 6. Tampered HMAC signature rejected
    const validSigned = signInternalTrigger("", { target: WORKER_NAME });
    const rBadSig = await worker.handler({
      httpMethod: "POST",
      headers: { ...validSigned, "X-Aivanta-Trigger-Signature": "0".repeat(64) },
      body: ""
    }, {});
    assert.equal(rBadSig.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 7. Cross-worker domain-separated signature rejected
    const otherTarget = signInternalTrigger("", { target: "other-worker" });
    const rWrongTarget = await worker.handler({ httpMethod: "POST", headers: otherTarget, body: "" }, {});
    assert.equal(rWrongTarget.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 8. Expired timestamp rejected
    const expired = signInternalTrigger("", { target: WORKER_NAME, nowMs: Date.now() - 10 * 60 * 1000 });
    const rExpired = await worker.handler({ httpMethod: "POST", headers: expired, body: "" }, {});
    assert.equal(rExpired.statusCode, 401);
    assert.equal(fetchCalls, 0);

    // 9. Valid signed server-to-server POST succeeds
    const rSignedOk = await worker.handler({ httpMethod: "POST", headers: validSigned, body: "" }, {});
    assert.equal(rSignedOk.statusCode, 200);
    assert.ok(fetchCalls >= 1);

    // 10. Replay of the same signed request is rejected (409)
    const callsBeforeReplay = fetchCalls;
    const rReplay = await worker.handler({ httpMethod: "POST", headers: validSigned, body: "" }, {});
    assert.equal(rReplay.statusCode, 409);
    assert.equal(fetchCalls, callsBeforeReplay);

    // 11. Dedicated Netlify Scheduled Function (cron-*.mjs) declares config.schedule,
    //     calls worker.runWorker directly (separated from HTTP handler), and enforces
    //     next_run idempotency. External URL access is blocked by Netlify per Scheduled
    //     Functions docs (must be verified on a deploy).
    const cronPath = path.join(__dirname, "..", "netlify", "functions", CRON_NAME + ".mjs");
    const cronMod = await import(pathToFileURL(cronPath).href);
    assert.equal(cronMod.config && cronMod.config.schedule, EXPECTED_SCHEDULE);
    assert.equal(cronMod.config.path, undefined, CRON_NAME + " must not set config.path");
    assert.equal(typeof cronMod.default, "function");
    assert.equal(typeof worker.runWorker, "function", WORKER_NAME + " must export shared runWorker");
    const callsBeforeCron = fetchCalls;
    const slotBody = JSON.stringify({ next_run: "2026-12-21T12:00:00.000Z" });
    const rCron = await cronMod.default(new Request("https://internal.netlify/schedule", {
      method: "POST",
      body: slotBody
    }), {});
    assert.equal(rCron.status, 200);
    assert.ok(fetchCalls > callsBeforeCron);
    // Duplicate delivery of the same succeeded next_run slot is skipped idempotently.
    const callsAfterCron = fetchCalls;
    const rCronDup = await cronMod.default(new Request("https://internal.netlify/schedule", {
      method: "POST",
      body: slotBody
    }), {});
    assert.equal(rCronDup.status, 200);
    assert.equal(fetchCalls, callsAfterCron, "duplicate next_run slot must not re-run worker");

    // 12. Overlapping concurrent invocation is rejected (409)
    holdNextFetch = true;
    const p1 = worker.handler({
      httpMethod: "POST",
      headers: signInternalTrigger("", { target: WORKER_NAME }),
      body: ""
    }, {});
    await new Promise((r) => setImmediate(r));
    const rConcurrent = await worker.handler({
      httpMethod: "POST",
      headers: signInternalTrigger("", { target: WORKER_NAME }),
      body: ""
    }, {});
    assert.equal(rConcurrent.statusCode, 409);
    releaseHold();
    const r1 = await p1;
    assert.equal(r1.statusCode, 200);

    // 13. netlify.toml registers cron-<worker> schedule, worker itself has no duplicate
    //     exports.config schedule, no redirect exposes worker or cron dispatcher,
    //     and background upload stays unscheduled.
    const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
    const section = toml.split('[functions."' + CRON_NAME + '"]').slice(1)[0] || "";
    const schedMatch = section.split(/\n\s*\[/)[0].match(/schedule\s*=\s*"([^"]+)"/);
    assert.ok(schedMatch, "netlify.toml must declare a schedule for " + CRON_NAME);
    assert.equal(schedMatch[1], EXPECTED_SCHEDULE);
    assert.equal(worker.config, undefined, WORKER_NAME + " should not declare duplicate v1 exports.config schedule");
    const redirectTargets = toml.split("\n").filter((line) => /^\s*(from|to)\s*=/.test(line));
    assert.ok(redirectTargets.length > 0);
    for (const line of redirectTargets) {
      assert.ok(!line.includes(WORKER_NAME), "no redirect may target " + WORKER_NAME + ": " + line.trim());
      assert.ok(!line.includes(CRON_NAME), "no redirect may target " + CRON_NAME + ": " + line.trim());
    }
    assert.ok(!/youtube-private-test-upload-background"?\]/.test(toml), "background upload must stay unscheduled");

    // 14. No secret or token leaked to logs or responses
    const combined = logged.join("\n") + "\n" + JSON.stringify([rGet, rPost, rSpoofWithIp, rSpoofNoIp, rBadSig, rReplay]);
    assert.ok(!combined.includes(SECRET), "signing secret must never be logged or returned");
    assert.ok(!combined.includes(process.env.SUPABASE_SERVICE_ROLE_KEY), "service role key must never be logged or returned");
  } finally {
    console.log = origLog;
    console.error = origErr;
  }

  console.log("PASS: " + WORKER_NAME + " strict HMAC auth, signed cron dispatcher, replay & lock tests (14/14)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
