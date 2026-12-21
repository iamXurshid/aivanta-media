"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { signInternalTrigger, resetTriggerStateForTests } = require("../netlify/functions/_shared/internal-trigger-auth");

const SECRET = "test-internal-worker-secret-value-do-not-leak";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key-do-not-leak";
process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = SECRET;
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
process.env.ELEVENLABS_API_KEY = "test-elevenlabs-key";

const WORKER_NAME = "video-batch-worker";
const EXPECTED_SCHEDULE = "*/2 * * * *";
const worker = require("../netlify/functions/video-batch-worker");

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

  globalThis.fetch = async (url) => {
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

    // 2. Unsigned POST with no trigger headers is the platform scheduled path and
    //    must NOT be rejected by code (Netlify scheduled runs carry no signature).
    //    External HTTP is kept out by the registered netlify.toml schedule, which
    //    Netlify documents blocks URL invocation (not verified on this site).
    const rPost = await worker.handler({ httpMethod: "POST", headers: {}, body: "" }, {});
    assert.equal(rPost.statusCode, 200);
    assert.ok(fetchCalls >= 1);

    // 3. Schedule-shaped headers are forgeable and are not treated as proof either
    //    way: behaviour is identical to any unsigned POST (platform path).
    const rSpoof = await worker.handler({
      httpMethod: "POST",
      headers: { "x-nf-event": "schedule", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ next_run: "2026-12-21T12:00:00Z" })
    }, {});
    assert.equal(rSpoof.statusCode, 200);

    // 4. Tampered HMAC signature rejected (does not fall through to scheduled path)
    const callsBeforeBadSig = fetchCalls;
    const validSigned = signInternalTrigger("", { target: "video-batch-worker" });
    const rBadSig = await worker.handler({
      httpMethod: "POST",
      headers: { ...validSigned, "X-Aivanta-Trigger-Signature": "0".repeat(64) },
      body: ""
    }, {});
    assert.equal(rBadSig.statusCode, 401);
    assert.equal(fetchCalls, callsBeforeBadSig);

    // 5. Cross-worker domain-separated signature rejected
    const otherTarget = signInternalTrigger("", { target: "other-worker" });
    const rWrongTarget = await worker.handler({ httpMethod: "POST", headers: otherTarget, body: "" }, {});
    assert.equal(rWrongTarget.statusCode, 401);
    assert.equal(fetchCalls, callsBeforeBadSig);

    // 6. Expired timestamp rejected
    const expired = signInternalTrigger("", { target: "video-batch-worker", nowMs: Date.now() - 10 * 60 * 1000 });
    const rExpired = await worker.handler({ httpMethod: "POST", headers: expired, body: "" }, {});
    assert.equal(rExpired.statusCode, 401);
    assert.equal(fetchCalls, callsBeforeBadSig);

    // 7. Valid signed server-to-server POST succeeds
    const rSignedOk = await worker.handler({ httpMethod: "POST", headers: validSigned, body: "" }, {});
    assert.equal(rSignedOk.statusCode, 200);
    assert.ok(fetchCalls >= 1);

    // 8. Replay of the same signed request is rejected (409)
    const callsBeforeReplay = fetchCalls;
    const rReplay = await worker.handler({ httpMethod: "POST", headers: validSigned, body: "" }, {});
    assert.equal(rReplay.statusCode, 409);
    assert.equal(fetchCalls, callsBeforeReplay);

    // 9. Netlify scheduled invocation shape (POST, x-nf-event: schedule, next_run
    //    body, no client-IP headers, no signature) is accepted and runs the worker.
    const schedEvent = {
      httpMethod: "POST",
      headers: { "x-nf-event": "schedule" },
      body: JSON.stringify({ next_run: "2026-12-21T12:05:00Z" })
    };
    const callsBeforeSched = fetchCalls;
    const rSchedUnsigned = await worker.handler(schedEvent, {});
    assert.equal(rSchedUnsigned.statusCode, 200);
    assert.ok(fetchCalls > callsBeforeSched);

    // 10. The same schedule-shaped POST with an invalid signature is rejected
    const callsAfterSched = fetchCalls;
    const rSchedBadSig = await worker.handler({
      ...schedEvent,
      headers: {
        ...schedEvent.headers,
        ...signInternalTrigger("", { target: "video-batch-worker" }),
        "X-Aivanta-Trigger-Signature": "0".repeat(64)
      }
    }, {});
    assert.equal(rSchedBadSig.statusCode, 401);
    assert.equal(fetchCalls, callsAfterSched);

    // 10b. The same schedule-shaped POST WITH a valid internal signature succeeds
    const rSchedSigned = await worker.handler({
      ...schedEvent,
      headers: { ...schedEvent.headers, ...signInternalTrigger("", { target: "video-batch-worker" }) }
    }, {});
    assert.equal(rSchedSigned.statusCode, 200);
    assert.ok(fetchCalls > callsBeforeSched);

    // 10c. A request presenting only some/invalid internal trigger headers is
    //      rejected; it never falls through to the unsigned scheduled path.
    const callsBeforePartial = fetchCalls;
    const rPartial = await worker.handler({ httpMethod: "POST", headers: { "x-aivanta-trigger-timestamp": String(Date.now()) }, body: "" }, {});
    assert.equal(rPartial.statusCode, 401);
    assert.equal(fetchCalls, callsBeforePartial);

    // 11. Overlapping concurrent invocation is rejected (409)
    holdNextFetch = true;
    const p1 = worker.handler({
      httpMethod: "POST",
      headers: signInternalTrigger("", { target: "video-batch-worker" }),
      body: ""
    }, {});
    await new Promise((r) => setImmediate(r));
    const rConcurrent = await worker.handler({
      httpMethod: "POST",
      headers: signInternalTrigger("", { target: "video-batch-worker" }),
      body: ""
    }, {});
    assert.equal(rConcurrent.statusCode, 409);
    releaseHold();
    const r1 = await p1;
    assert.equal(r1.statusCode, 200);

    // 11b. netlify.toml registers this worker's schedule (platform-level URL block),
    //      and no redirect/rewrite exposes the worker under another path.
    const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
    const section = toml.split('[functions."' + WORKER_NAME + '"]').slice(1)[0] || "";
    const schedMatch = section.split(/\n\s*\[/)[0].match(/schedule\s*=\s*"([^"]+)"/);
    assert.ok(schedMatch, "netlify.toml must declare a schedule for " + WORKER_NAME);
    assert.equal(schedMatch[1], EXPECTED_SCHEDULE);
    assert.equal(worker.config && worker.config.schedule, EXPECTED_SCHEDULE);
    const redirectTargets = toml.split("\n").filter((line) => /^\s*(from|to)\s*=/.test(line));
    assert.ok(redirectTargets.length > 0);
    for (const line of redirectTargets) {
      assert.ok(!line.includes(WORKER_NAME), "no redirect may target " + WORKER_NAME + ": " + line.trim());
    }
    assert.ok(!/youtube-private-test-upload-background"?\]/.test(toml), "background upload must stay unscheduled");

    // 12. No secret or token leaked to logs or responses
    const combined = logged.join("\n") + "\n" + JSON.stringify([rGet, rPost, rSpoof, rBadSig, rReplay, rSchedSigned]);
    assert.ok(!combined.includes(SECRET), "signing secret must never be logged or returned");
    assert.ok(!combined.includes(process.env.SUPABASE_SERVICE_ROLE_KEY), "service role key must never be logged or returned");
  } finally {
    console.log = origLog;
    console.error = origErr;
  }

  console.log("PASS: video-batch-worker auth, schedule, replay & duplicate tests (14/14)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
