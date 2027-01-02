"use strict";
// Regression tests for AIVANTA observability: redaction (must fail if any secret
// or PII reaches a log line), handler wrapper, shared helpers, client error
// endpoint and health diagnostics. No network: fetch is mocked.
const assert = require("node:assert/strict");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const obs = require(path.join(ROOT, "netlify/functions/_shared/observability.js"));

let passed = 0;
const failures = [];
async function test(name, fn) {
  const lines = [];
  globalThis.__AIVANTA_LOG_SINK__ = (line) => lines.push(line);
  try { await fn(lines); passed++; console.log("PASS", name); }
  catch (error) { failures.push(name + ": " + (error && error.message)); console.log("FAIL", name, "-", error && error.message); }
}

// Fake secrets assembled at runtime so the repository never contains key-shaped literals.
const FAKE = {
  jwt: ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", "eyJyb2xlIjoic2VydmljZV9yb2xlIiwicmVmIjoiYWJjIn0", "c2lnbmF0dXJlMTIzNDU2Nzg5"].join("."),
  // Fake service-role JWT bound to the production project ref (test fixture, not a credential).
  serviceKey: ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", Buffer.from(JSON.stringify({ role: "service_role", ref: "jmeiqyktdzbrcbbrbdtl" })).toString("base64url"), "c2lnbmF0dXJlMTIzNDU2Nzg5"].join("."),
  sbSecret: "sb_" + "secret_" + "AbCdEf1234567890",
  stripe: "sk_" + "live_" + "51H8xYzAbCdEfGhIjKl",
  google: "AIza" + "SyA1234567890abcdefghijklmnopqrstuv",
  github: "ghp_" + "1234567890abcdefghijklmnopqrstuvwx",
  telegram: "123456789" + ":" + "AAH1234567890abcdefghijklmnopqrstuvwx",
  bearer: "Bearer " + "abcDEF123456.token-value",
  email: "dilnoza.karimova@example.com",
  phone: "+998 90 123 45 67",
  password: "Sup3rSecretPass!"
};
const LEAKS = Object.values(FAKE);

function assertNoLeaks(lines, extra = []) {
  const text = lines.join("\n");
  for (const leak of [...LEAKS, ...extra]) assert.ok(!text.includes(leak), "leaked value in log: " + leak.slice(0, 12) + "…");
}

(async () => {
  await test("redaction: secrets and PII inside free text", (lines) => {
    obs.logger.error("test.text", {
      a: "Authorization: " + FAKE.bearer,
      b: "jwt=" + FAKE.jwt,
      c: "key " + FAKE.sbSecret,
      d: FAKE.stripe + " " + FAKE.google + " " + FAKE.github,
      e: "bot " + FAKE.telegram,
      f: "user " + FAKE.email + " phone " + FAKE.phone,
      g: "password=" + FAKE.password,
      h: "https://example.com/cb?access_token=tok_abcdef123&x=1",
      i: "refresh_token: rt_secret_value_123"
    });
    assert.equal(lines.length, 1);
    assertNoLeaks(lines, ["tok_abcdef123", "rt_secret_value_123", "abcDEF123456.token-value"]);
    JSON.parse(lines[0]);
  });

  await test("redaction: sensitive object keys, nested headers, arrays", (lines) => {
    obs.logger.warn("test.object", {
      headers: { authorization: FAKE.bearer, Authorization: FAKE.jwt, cookie: "sb-access=" + FAKE.jwt, "x-api-key": FAKE.google },
      password: FAKE.password,
      access_token: "plain-token-value",
      email: FAKE.email,
      phone: FAKE.phone,
      list: [{ refresh_token: "nested-refresh" }, "contact " + FAKE.email],
      user: { id_token: FAKE.jwt, profile: { apiKey: FAKE.stripe } }
    });
    assertNoLeaks(lines, ["plain-token-value", "nested-refresh", "sb-access="]);
  });

  await test("redaction: Error objects and causes", (lines) => {
    const err = new Error("login failed for " + FAKE.email + " with " + FAKE.bearer);
    err.code = "AUTH_FAIL";
    err.cause = new Error("upstream token " + FAKE.jwt);
    obs.logger.category("auth_failure", "test.error", { error: err, ...obs.errorFields(err) });
    assertNoLeaks(lines);
    const rec = JSON.parse(lines[0]);
    assert.equal(rec.category, "auth_failure");
    assert.equal(rec.error_code, "AUTH_FAIL");
  });

  await test("redaction: workspace and user ids are hashed, never raw", (lines) => {
    obs.logger.info("test.ids", { workspace_id: "11111111-2222-4333-8444-555555555555", user_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" });
    assert.ok(!lines[0].includes("11111111-2222-4333-8444-555555555555"));
    assert.ok(!lines[0].includes("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"));
    const rec = JSON.parse(lines[0]);
    assert.match(rec.workspace_hash, /^h_[0-9a-f]{16}$/);
    assert.match(rec.user_hash, /^h_[0-9a-f]{16}$/);
  });

  await test("redaction: circular objects and logger failures never throw", () => {
    const a = { name: "x" }; a.self = a;
    assert.doesNotThrow(() => obs.logger.info("test.circular", a));
    const bad = {}; Object.defineProperty(bad, "boom", { enumerable: true, get() { throw new Error("getter"); } });
    assert.doesNotThrow(() => obs.logger.info("test.getter", bad));
  });

  await test("categories: unknown category falls back to runtime_error; all seven exist", (lines) => {
    assert.deepEqual([...obs.CATEGORIES].sort(), ["ai_generation_failure", "api_failure", "auth_failure", "db_connection_failure", "publishing_failure", "runtime_error", "storage_failure"]);
    obs.logger.category("made_up", "test.cat", {});
    assert.equal(JSON.parse(lines[0]).category, "runtime_error");
  });

  await test("wrapper: passes successful responses through unchanged and adds request context", async (lines) => {
    const original = { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, items: [1, 2] }) };
    const handler = obs.withObservability("demo", async () => original);
    const res = await handler({ httpMethod: "GET", headers: { "x-nf-request-id": "01HZXREQUEST123" } }, {});
    assert.equal(res, original);
    assert.deepEqual(res, { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, items: [1, 2] }) });
  });

  await test("wrapper: uncaught error becomes safe 500 with correlation id, no error details", async (lines) => {
    const handler = obs.withObservability("demo", async () => { throw new Error("boom " + FAKE.jwt + " " + FAKE.email); });
    const res = await handler({ httpMethod: "POST", headers: { "X-NF-Request-Id": "01HZXREQUEST456" } }, {});
    assert.equal(res.statusCode, 500);
    const body = JSON.parse(res.body);
    assert.deepEqual(body, { error: "Internal server error.", correlation_id: "01HZXREQUEST456" });
    assert.equal(res.headers["X-Request-Id"], "01HZXREQUEST456");
    const rec = JSON.parse(lines.find((l) => l.includes("function.uncaught_error")));
    assert.equal(rec.request_id, "01HZXREQUEST456");
    assert.equal(rec.function, "demo");
    assert.equal(rec.category, "runtime_error");
    assert.equal(typeof rec.duration_ms, "number");
    assertNoLeaks(lines);
  });

  await test("wrapper: request id generated when header missing or malformed; context propagates to helpers", async (lines) => {
    const handler = obs.withObservability("inner", async () => { obs.logger.info("inner.event", {}); return { statusCode: 204 }; });
    await handler({ httpMethod: "GET", headers: { "x-nf-request-id": "bad id with spaces" }, queryStringParameters: { workspace_id: "ws-123" } }, { awsRequestId: "aws-req-789" });
    const rec = JSON.parse(lines[0]);
    assert.equal(rec.request_id, "aws-req-789");
    assert.equal(rec.function, "inner");
    assert.equal(rec.workspace_hash, obs.hashIdentifier("ws-123"));
    await handler({ httpMethod: "GET", headers: {} }, {});
    assert.match(JSON.parse(lines[1]).request_id, /^[0-9a-f-]{36}$/);
  });

  await test("wrapper: 5xx responses are logged as warnings without altering them", async (lines) => {
    const original = { statusCode: 503, body: "x" };
    const res = await obs.withObservability("demo", async () => original, { serverErrorCategory: "publishing_failure" })({ httpMethod: "GET", headers: {} }, {});
    assert.equal(res, original);
    const rec = JSON.parse(lines[0]);
    assert.equal(rec.event, "function.completed");
    assert.equal(rec.category, "publishing_failure");
  });

  // ---- shared aivanta helpers ----
  process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE.serviceKey;
  process.env.AIVANTA_RUNTIME_CONTEXT = "production";
  const aivanta = require(path.join(ROOT, "netlify/functions/_shared/aivanta.js"));

  await test("aivanta.rest: network failure logged as db_connection_failure and rethrown unchanged", async (lines) => {
    const netErr = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    globalThis.fetch = async () => { throw netErr; };
    await assert.rejects(() => aivanta.rest("workspaces?select=id"), (e) => e === netErr);
    const rec = JSON.parse(lines.find((l) => l.includes("db.request_unreachable")));
    assert.equal(rec.category, "db_connection_failure");
    assert.equal(rec.target, "workspaces");
    assert.ok(!lines.join("").includes(FAKE.jwt));
  });

  await test("aivanta.rest: rejected query logged with status and code, error contract unchanged", async (lines) => {
    globalThis.fetch = async () => new Response(JSON.stringify({ message: "relation missing", code: "42P01" }), { status: 404 });
    await assert.rejects(() => aivanta.rest("missing_table?select=id"), (e) => e.message === "Database request failed." && e.databaseMessage === "relation missing" && e.status === 404);
    const rec = JSON.parse(lines.find((l) => l.includes("db.request_rejected")));
    assert.equal(rec.error_status, 404);
    assert.equal(rec.error_code, "42P01");
    assert.equal(rec.error_message, "relation missing", "the log keeps the technical reason");
    assert.equal(rec.level, "warn");
  });

  await test("aivanta.authenticate: missing/invalid token logged as auth_failure, responses unchanged", async (lines) => {
    const missing = await aivanta.authenticate({ headers: {} });
    assert.deepEqual(missing.error, aivanta.json(401, { error: "Sign in is required." }));
    globalThis.fetch = async () => new Response("{}", { status: 401 });
    const invalid = await aivanta.authenticate({ headers: { authorization: "Bearer " + FAKE.jwt } });
    assert.deepEqual(invalid.error, aivanta.json(401, { error: "Your session is invalid or expired." }));
    const recs = lines.map((l) => JSON.parse(l)).filter((r) => r.category === "auth_failure");
    assert.deepEqual(recs.map((r) => r.event), ["auth.missing_token", "auth.invalid_session"]);
    assertNoLeaks(lines);
  });

  await test("aivanta.authorize: non-admin logged as auth_failure with hashed user id", async (lines) => {
    globalThis.fetch = async (url) => String(url).includes("/auth/v1/user")
      ? new Response(JSON.stringify({ id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", email: FAKE.email }), { status: 200 })
      : new Response("[]", { status: 200 });
    const res = await aivanta.authorize({ headers: { authorization: "Bearer x" } });
    assert.deepEqual(res.error, aivanta.json(403, { error: "Administrator access is required." }));
    const rec = JSON.parse(lines.find((l) => l.includes("auth.admin_required")));
    assert.equal(rec.user_hash, obs.hashIdentifier("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"));
    assert.ok(!lines.join("").includes("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"));
    assertNoLeaks(lines);
  });

  // ---- wired functions keep their contracts ----
  await test("wired functions export wrapped handlers and keep 401 contract", async (lines) => {
    for (const [file, method] of [["marketing-publisher", "GET"], ["creative-studio", "GET"], ["videos", "GET"]]) {
      const mod = require(path.join(ROOT, "netlify/functions", file + ".js"));
      const res = await mod.handler({ httpMethod: method, headers: { host: "aivanta-news.netlify.app" }, queryStringParameters: {} }, {});
      assert.equal(res.statusCode, 401, file);
      assert.equal(JSON.parse(res.body).error, "Sign in is required.", file);
    }
    const worker = require(path.join(ROOT, "netlify/functions/marketing-publish-worker.js"));
    assert.equal(typeof worker.handler, "function");
    assert.equal(typeof worker.__test.errorResult, "function");
  });

  // ---- client error endpoint ----
  const clientErrors = require(path.join(ROOT, "netlify/functions/client-errors.js"));
  const baseHeaders = { host: "aivanta-news.netlify.app", origin: "https://aivanta-news.netlify.app", "x-nf-client-connection-ip": "203.0.113.9" };

  await test("client-errors: stores redacted report, never logs IP", async (lines) => {
    clientErrors.__test.reset();
    const res = await clientErrors.handler({ httpMethod: "POST", headers: baseHeaders, body: JSON.stringify({
      kind: "error", message: "Failed for " + FAKE.email + " " + FAKE.bearer, page: "/social.html?access_token=leakme#x",
      source: "https://aivanta-news.netlify.app/social.js?v=1", line: 12, stack: "Error " + FAKE.jwt, password: FAKE.password }) });
    assert.equal(res.statusCode, 202);
    const rec = JSON.parse(lines.find((l) => l.includes("client.error")));
    assert.equal(rec.page, "/social.html");
    assert.equal(rec.category, "runtime_error");
    assert.equal(rec.script, "aivanta-news.netlify.app/social.js");
    assertNoLeaks(lines, ["leakme", "203.0.113.9"]);
  });

  await test("client-errors: rejects wrong method, cross-origin, oversized and invalid JSON", async () => {
    clientErrors.__test.reset();
    assert.equal((await clientErrors.handler({ httpMethod: "GET", headers: baseHeaders })).statusCode, 405);
    assert.equal((await clientErrors.handler({ httpMethod: "POST", headers: { ...baseHeaders, origin: "https://evil.example" }, body: "{}" })).statusCode, 403);
    assert.equal((await clientErrors.handler({ httpMethod: "POST", headers: { host: baseHeaders.host }, body: "{}" })).statusCode, 403);
    assert.equal((await clientErrors.handler({ httpMethod: "POST", headers: baseHeaders, body: JSON.stringify({ message: "x".repeat(5000) }) })).statusCode, 413);
    assert.equal((await clientErrors.handler({ httpMethod: "POST", headers: baseHeaders, body: "{nope" })).statusCode, 400);
  });

  await test("client-errors: per-client rate limit returns 429 after 10 reports/minute", async () => {
    clientErrors.__test.reset();
    const codes = [];
    for (let i = 0; i < 12; i++) codes.push((await clientErrors.handler({ httpMethod: "POST", headers: baseHeaders, body: JSON.stringify({ message: "e" + i }) })).statusCode);
    assert.deepEqual(codes.slice(0, 10), Array(10).fill(202));
    assert.deepEqual(codes.slice(10), [429, 429]);
    const other = await clientErrors.handler({ httpMethod: "POST", headers: { ...baseHeaders, "x-nf-client-connection-ip": "203.0.113.10" }, body: "{}" });
    assert.equal(other.statusCode, 202);
  });

  // ---- health diagnostics ----
  const health = require(path.join(ROOT, "netlify/functions/health.js"));
  const healthDeps = require(path.join(ROOT, "netlify/functions/health-dependencies.js"));
  await test("health: default response contract unchanged", async () => {
    const res = await health.handler({ httpMethod: "GET", headers: {} });
    const body = JSON.parse(res.body);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(Object.keys(body), ["ok", "service", "version", "status", "timestamp", "modules"]);
    assert.equal((await health.handler({ httpMethod: "POST", headers: {} })).statusCode, 405);
  });

  await test("health-dependencies: reports dependency status without secrets", async (lines) => {
    globalThis.fetch = async (url) => new Response("[]", { status: String(url).includes("/storage/") ? 503 : 200 });
    const res = await healthDeps.handler({ httpMethod: "GET", headers: { host: "aivanta-news.netlify.app" }, queryStringParameters: {} });
    const body = JSON.parse(res.body);
    assert.equal(res.statusCode, 503);
    assert.equal(body.dependencies.supabase_database.status, "ok");
    assert.equal(body.dependencies.supabase_storage.status, "unavailable");
    assert.ok(!res.body.includes(FAKE.jwt));
    assert.ok(!res.body.includes("jmeiqyktdzbrcbbrbdtl.supabase.co"));
    assert.ok(lines.some((l) => l.includes("health.dependencies_degraded") && l.includes("storage_failure")));
    globalThis.fetch = async () => new Response("[]", { status: 200 });
    const ok = await healthDeps.handler({ httpMethod: "GET", headers: { host: "aivanta-news.netlify.app" }, queryStringParameters: {} });
    assert.equal(ok.statusCode, 200);
  });

  await test("health-dependencies: guard mismatch is blocked and does not call Supabase", async () => {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response("[]", { status: 200 }); };
    const saved = process.env.AIVANTA_RUNTIME_CONTEXT;
    process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
    const res = await healthDeps.handler({ httpMethod: "GET", headers: {}, queryStringParameters: {} });
    process.env.AIVANTA_RUNTIME_CONTEXT = saved;
    const body = JSON.parse(res.body);
    assert.equal(res.statusCode, 503);
    assert.equal(body.ok, false);
    assert.ok(body.error || body.diagnosis, "guard block reason");
    assert.equal(calls, 0);
  });

  // ---- client script redaction ----
  await test("observability-client: browser redaction removes tokens, emails, phones", () => {
    const fs = require("node:fs");
    const vm = require("node:vm");
    const listeners = {};
    const sentBodies = [];
    const sandbox = {
      window: { innerWidth: 500, addEventListener: (n, f) => { listeners[n] = f; } },
      location: { protocol: "https:", pathname: "/social.html" },
      navigator: { sendBeacon: (url, blob) => { sentBodies.push(blob); return true; } },
      Blob: class { constructor(parts) { this.text = parts.join(""); } },
      URL
    };
    sandbox.window.location = sandbox.location;
    sandbox.window.AIVANTA_CLIENT_OBSERVABILITY = undefined;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(ROOT, "observability-client.js"), "utf8"), sandbox);
    const redact = sandbox.window.AIVANTA_CLIENT_OBSERVABILITY.redact;
    for (const v of [FAKE.jwt, FAKE.sbSecret, FAKE.email, FAKE.phone]) assert.ok(!redact("x " + v + " y").includes(v), "client leaked " + v.slice(0, 10));
    assert.ok(!redact("Bearer abc.def.ghi").includes("abc.def.ghi"));
    listeners.error({ message: "boom " + FAKE.email, filename: "https://aivanta-news.netlify.app/app.js", lineno: 3, error: new Error("boom " + FAKE.jwt) });
    listeners.unhandledrejection({ reason: new Error("rejected " + FAKE.bearer) });
    assert.equal(sentBodies.length, 2);
    const text = sentBodies.map((b) => b.text).join("\n");
    assertNoLeaks([text]);
    for (let i = 0; i < 10; i++) listeners.error({ message: "distinct " + i });
    assert.ok(sentBodies.length <= 5, "client must cap reports per page");
  });

  // ---- build injects client script on every published page ----
  await test("build: observability-client.js is published and injected into every HTML page", () => {
    const fs = require("node:fs");
    const { execFileSync } = require("node:child_process");
    execFileSync(process.execPath, [path.join(ROOT, "scripts/build-public-site.js")], { cwd: ROOT, stdio: "ignore" });
    const out = path.join(ROOT, "site-publish");
    assert.ok(fs.existsSync(path.join(out, "observability-client.js")));
    const pages = fs.readdirSync(out).filter((f) => f.endsWith(".html"));
    assert.ok(pages.length >= 20);
    for (const p of pages) {
      const html = fs.readFileSync(path.join(out, p), "utf8");
      assert.equal(html.split('src="/observability-client.js"').length - 1, 1, p);
    }
  });

  delete globalThis.__AIVANTA_LOG_SINK__;
  console.log("\nObservability tests: " + passed + " passed, " + failures.length + " failed.");
  if (failures.length) { for (const f of failures) console.log(" - " + f); process.exit(1); }
})();
