"use strict";

// Per-dispatcher unauthorized tests for the 5 Netlify v2 cron dispatchers.
// Local/mock only: global fetch is stubbed, no network, no live endpoint is called.

const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { signInternalTrigger, resetTriggerStateForTests } = require("../netlify/functions/_shared/internal-trigger-auth");

const SECRET = "dispatcher-unauth-test-secret-do-not-leak";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key-do-not-leak";
process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = SECRET;
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
process.env.ELEVENLABS_API_KEY = "test-elevenlabs-key";

const DISPATCHERS = [
  "cron-agent-worker",
  "cron-marketing-publish-worker",
  "cron-meta-token-refresh",
  "cron-social-token-refresh",
  "cron-video-batch-worker"
];

let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls++;
  return { ok: true, status: 200, headers: { get: () => "application/json" }, text: async () => "null", json: async () => null };
};
const logged = [];
console.log = (...a) => logged.push(a.map(String).join(" "));
console.error = (...a) => logged.push(a.map(String).join(" "));
console.warn = (...a) => logged.push(a.map(String).join(" "));

function req(method, headers = {}, body) {
  const init = { method, headers };
  if (body !== undefined && method !== "GET") init.body = body;
  return new Request("https://example.netlify.app/.netlify/functions/cron", init);
}

async function expectRejected(handler, request, status, label) {
  const before = fetchCalls;
  const res = await handler(request, {});
  assert.equal(res.status, status, label + ": expected " + status + ", got " + res.status);
  assert.equal(fetchCalls, before, label + ": worker must not touch the network/DB");
}

const summary = [];

async function testDispatcher(name) {
  resetTriggerStateForTests();
  const mod = await import(pathToFileURL(path.join(__dirname, "..", "netlify", "functions", name + ".mjs")).href);
  const h = mod.default;
  assert.equal(typeof h, "function");
  let n = 0;

  await expectRejected(h, req("POST"), 401, name + " unsigned POST"); n++;
  await expectRejected(h, req("GET"), 405, name + " GET"); n++;
  await expectRejected(h, req("POST", { "x-nf-event": "schedule" }, JSON.stringify({ next_run: "2026-12-21T12:00:00.000Z" })), 401, name + " forged x-nf-event"); n++;
  await expectRejected(h, req("POST", { "x-nf-event": "schedule", "x-nf-client-connection-ip": "127.0.0.1", "x-forwarded-for": "127.0.0.1", "client-ip": "::1" }, JSON.stringify({ next_run: "2026-12-21T12:00:00.000Z" })), 401, name + " forged schedule + spoofed internal IP"); n++;
  await expectRejected(h, req("POST", { "x-aivanta-trigger-timestamp": String(Date.now()), "x-aivanta-trigger-nonce": "partial-nonce-1234567890" }), 401, name + " partial signature headers"); n++;

  const good = signInternalTrigger("", { target: name });
  await expectRejected(h, req("POST", { ...good, "x-aivanta-trigger-signature": "0".repeat(64) }), 401, name + " tampered HMAC"); n++;

  const wrongKey = (() => {
    const prev = process.env.AIVANTA_INTERNAL_TRIGGER_SECRET;
    process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = "attacker-guessed-secret";
    const hdr = signInternalTrigger("", { target: name });
    process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = prev;
    return hdr;
  })();
  await expectRejected(h, req("POST", wrongKey), 401, name + " signature with wrong secret"); n++;

  const workerTarget = signInternalTrigger("", { target: name.replace(/^cron-/, "") });
  await expectRejected(h, req("POST", workerTarget), 401, name + " signature bound to worker, not dispatcher"); n++;
  const otherDispatcher = signInternalTrigger("", { target: DISPATCHERS.find((d) => d !== name) });
  await expectRejected(h, req("POST", otherDispatcher), 401, name + " signature bound to another dispatcher"); n++;

  const stale = signInternalTrigger("", { target: name, nowMs: Date.now() - 10 * 60 * 1000 });
  await expectRejected(h, req("POST", stale), 401, name + " expired timestamp"); n++;
  const future = signInternalTrigger("", { target: name, nowMs: Date.now() + 10 * 60 * 1000 });
  await expectRejected(h, req("POST", future), 401, name + " future timestamp"); n++;
  const badNonce = signInternalTrigger("", { target: name, nonce: "short" });
  await expectRejected(h, req("POST", badNonce), 401, name + " malformed nonce"); n++;

  // Body tampering: signature computed over empty body, request carries a different body.
  const bodySigned = signInternalTrigger("", { target: name });
  await expectRejected(h, req("POST", bodySigned, JSON.stringify({ tampered: true })), 401, name + " tampered payload"); n++;

  // Missing signing secret fails closed.
  const prevSecret = process.env.AIVANTA_INTERNAL_TRIGGER_SECRET;
  const prevSrv = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const signedBeforeRemoval = signInternalTrigger("", { target: name });
  delete process.env.AIVANTA_INTERNAL_TRIGGER_SECRET;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  await expectRejected(h, req("POST", signedBeforeRemoval), 503, name + " no signing secret"); n++;
  await expectRejected(h, req("POST"), 401, name + " unsigned with no secret"); n++;
  process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = prevSecret;
  process.env.SUPABASE_SERVICE_ROLE_KEY = prevSrv;

  // Authorized: valid signature bound to this dispatcher reaches the worker.
  const okHeaders = signInternalTrigger("", { target: name });
  const ok = await h(req("POST", okHeaders), {});
  assert.ok(ok.status < 500, name + " signed dispatcher call should not fail with 5xx, got " + ok.status);
  const okStatus = ok.status;
  n++;

  // Replay of the same signed dispatcher request.
  await expectRejected(h, req("POST", okHeaders), 409, name + " replayed nonce"); n++;

  summary.push(name + ": " + n + "/" + n + " checks passed (signed call -> " + okStatus + ")");
}

(async () => {
  for (const d of DISPATCHERS) await testDispatcher(d);
  const all = logged.join("\n");
  assert.ok(!all.includes(SECRET), "secret leaked to logs");
  assert.ok(!all.includes(process.env.SUPABASE_SERVICE_ROLE_KEY), "service key leaked to logs");
  for (const line of summary) process.stdout.write(line + "\n");
  process.stdout.write("PASS: cron dispatcher unauthorized tests for " + DISPATCHERS.length + " dispatchers\n");
})().catch((err) => {
  process.stderr.write(String(err && err.stack || err) + "\n");
  process.exit(1);
});
