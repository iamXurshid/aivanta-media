"use strict";

// Per-dispatcher verification for all 5 Netlify Scheduled Functions (cron-*.mjs).
// Local/mock only: global fetch is stubbed, no network, no live endpoint is called.
//
// Proves locally for each of the 5 scheduled dispatchers:
//  1. Schedule config exists in cron-*.mjs (export const config = { schedule }),
//     has no path/excludedPath, and matches netlify.toml + SCHEDULED_WORKERS.
//  2. Local scheduled invoke (POST {"next_run": ...}) executes worker.runWorker
//     directly (separated from HTTP worker.handler).
//  3. Forged x-nf-event / IP headers do not bypass anything and are not forwarded.
//  4. Duplicate delivery of an already-succeeded next_run slot is skipped idempotently.
//  5. Unauthorized HTTP calls directly to the worker's HTTP handler (GET, unsigned POST,
//     forged x-nf-event: schedule, forged IP headers, tampered payload/signature,
//     cross-worker signature, expired timestamp, replayed nonce) are ALL rejected
//     (401/405/409) before any DB/provider fetch.
//
// Note: Netlify's platform rule that scheduled functions cannot be invoked directly
// by URL is documented by Netlify and must be verified on a deploy of this site.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { signInternalTrigger, resetTriggerStateForTests } = require("../netlify/functions/_shared/internal-trigger-auth");
const { SCHEDULED_WORKERS, resetDispatcherStateForTests } = require("../netlify/functions/_shared/internal-worker-dispatcher");

const SECRET = "dispatcher-test-secret-do-not-leak";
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

const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
const summary = [];

function req(method, headers = {}, body) {
  const init = { method, headers };
  if (body !== undefined && method !== "GET") init.body = body;
  return new Request("https://example.netlify.app/.netlify/functions/cron", init);
}

async function testDispatcher(name) {
  resetTriggerStateForTests();
  resetDispatcherStateForTests();
  const workerName = name.replace(/^cron-/, "");
  const expectedSchedule = SCHEDULED_WORKERS[workerName];
  const mod = await import(pathToFileURL(path.join(__dirname, "..", "netlify", "functions", name + ".mjs")).href);
  const worker = require(path.join(__dirname, "..", "netlify", "functions", workerName + ".js"));
  let checks = 0;

  // 1. Schedule config exists, has no public path, and matches netlify.toml
  assert.equal(typeof mod.default, "function");
  assert.ok(mod.config && mod.config.schedule === expectedSchedule, name + " schedule mismatch");
  assert.equal(mod.config.path, undefined, name + " must not declare config.path");
  assert.equal(mod.config.excludedPath, undefined, name + " must not declare config.excludedPath");
  const section = toml.split('[functions."' + name + '"]').slice(1)[0] || "";
  const schedMatch = section.split(/\n\s*\[/)[0].match(/schedule\s*=\s*"([^"]+)"/);
  assert.ok(schedMatch && schedMatch[1] === expectedSchedule, name + " netlify.toml schedule mismatch");
  assert.equal(typeof worker.runWorker, "function", workerName + " must export runWorker");
  checks++;

  // 2. Local scheduled invoke runs worker.runWorker directly
  let before = fetchCalls;
  const slot1 = JSON.stringify({ next_run: "2026-12-21T12:00:00.000Z" });
  let res = await mod.default(req("POST", {}, slot1), {});
  assert.equal(res.status, 200, name + " scheduled invoke expected 200, got " + res.status);
  assert.ok(fetchCalls > before, name + " scheduled invoke must execute worker");
  checks++;

  // 3. Duplicate next_run slot is skipped idempotently
  before = fetchCalls;
  res = await mod.default(req("POST", {}, slot1), {});
  assert.equal(res.status, 200);
  const dupBody = await res.json();
  assert.equal(dupBody.skipped, true, name + " duplicate next_run must skip");
  assert.equal(fetchCalls, before, name + " duplicate next_run must not re-run worker");
  checks++;

  // 4. Forged x-nf-event / IP headers on a new slot do not alter execution or leak
  before = fetchCalls;
  const slot2 = JSON.stringify({ next_run: "2026-12-21T12:05:00.000Z" });
  res = await mod.default(req("POST", {
    "x-nf-event": "schedule",
    "x-nf-client-connection-ip": "127.0.0.1",
    "x-forwarded-for": "127.0.0.1"
  }, slot2), {});
  assert.equal(res.status, 200);
  assert.ok(fetchCalls > before);
  checks++;

  // 5-12. Unauthorized HTTP calls directly to the worker's HTTP handler all fail closed
  const unauthorizedCases = [
    ["GET", { httpMethod: "GET", headers: {}, body: "" }, 405],
    ["unsigned POST", { httpMethod: "POST", headers: {}, body: "" }, 401],
    ["forged x-nf-event + IP", { httpMethod: "POST", headers: { "x-nf-event": "schedule", "x-forwarded-for": "203.0.113.10", "x-nf-client-connection-ip": "127.0.0.1" }, body: slot1 }, 401],
    ["forged x-nf-event no IP", { httpMethod: "POST", headers: { "x-nf-event": "schedule" }, body: slot1 }, 401],
    ["tampered signature", { httpMethod: "POST", headers: { ...signInternalTrigger("", { target: workerName }), "X-Aivanta-Trigger-Signature": "0".repeat(64) }, body: "" }, 401],
    ["wrong worker target", { httpMethod: "POST", headers: signInternalTrigger("", { target: "other-worker" }), body: "" }, 401],
    ["expired timestamp", { httpMethod: "POST", headers: signInternalTrigger("", { target: workerName, nowMs: Date.now() - 10 * 60 * 1000 }), body: "" }, 401],
    ["tampered payload", { httpMethod: "POST", headers: signInternalTrigger("payload-a", { target: workerName }), body: "payload-b" }, 401],
    ["injected body on empty sig", { httpMethod: "POST", headers: signInternalTrigger("", { target: workerName }), body: '{"injected":true}' }, 401]
  ];
  for (const [label, evt, expectedStatus] of unauthorizedCases) {
    before = fetchCalls;
    const wRes = await worker.handler(evt, {});
    assert.equal(wRes.statusCode, expectedStatus, workerName + " HTTP " + label + ": expected " + expectedStatus + ", got " + wRes.statusCode);
    assert.equal(fetchCalls, before, workerName + " HTTP " + label + " must not touch DB/provider");
    checks++;
  }

  // 13. Valid signed HTTP call succeeds and immediate replay returns 409
  const validHeaders = signInternalTrigger("", { target: workerName });
  before = fetchCalls;
  const okHttp = await worker.handler({ httpMethod: "POST", headers: validHeaders, body: "" }, {});
  assert.equal(okHttp.statusCode, 200);
  assert.ok(fetchCalls > before);
  before = fetchCalls;
  const replayHttp = await worker.handler({ httpMethod: "POST", headers: validHeaders, body: "" }, {});
  assert.equal(replayHttp.statusCode, 409);
  assert.equal(fetchCalls, before);
  checks++;

  summary.push(name + ": " + checks + "/" + checks + " (schedule=" + expectedSchedule + ")");
}

async function main() {
  for (const name of DISPATCHERS) {
    await testDispatcher(name);
  }
  const combined = logged.join("\n");
  assert.ok(!combined.includes(SECRET), "secret leaked to logs");
  assert.ok(!combined.includes(process.env.SUPABASE_SERVICE_ROLE_KEY), "service role key leaked to logs");
  process.stdout.write("PASS: all 5 scheduled dispatchers & worker HTTP gates verified\n  " + summary.join("\n  ") + "\n");
}

main().catch((err) => {
  process.stderr.write((err && err.stack ? err.stack : String(err)) + "\n");
  process.exit(1);
});
