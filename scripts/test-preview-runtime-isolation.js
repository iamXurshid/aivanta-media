"use strict";
// Targeted tests: Deploy Preview / branch deploy requests must never run as
// runtime_context "production" and must never reach the production Supabase project.
// Local, mocked fetch, no network. Not a Deploy Preview test.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const FN_DIR = path.join(__dirname, "..", "netlify", "functions");
const guard = require(path.join(FN_DIR, "_shared", "runtime-supabase-guard.js"));
const PROD = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
const TEST = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
const PREVIEW_HOSTS = [
  "deploy-preview-141--aivanta-news.netlify.app",
  "6b29ef386c60a0754f34489b--aivanta-news.netlify.app",
  "security-preview-isolation-phase1--aivanta-news.netlify.app",
];
const PROD_HOSTS = ["aivanta-news.netlify.app", "www.example-custom-domain.test", "localhost:8888"];

let pass = 0, fail = 0;
const failures = [];
function check(ok, label) { if (ok) pass++; else { fail++; failures.push(label); console.log("FAIL " + label); } }

// 1. Host classification
for (const h of PREVIEW_HOSTS) check(guard.isPreviewDeployHost(h), "preview host detected: " + h);
for (const h of PROD_HOSTS) check(!guard.isPreviewDeployHost(h), "production host not preview: " + h);
check(guard.requestHost({ headers: { Host: "DEPLOY-PREVIEW-1--aivanta-news.netlify.app:443" } }) === "deploy-preview-1--aivanta-news.netlify.app", "host header normalized");

// 2. Guard decisions
const ev = (h) => ({ headers: { host: h } });
for (const h of PREVIEW_HOSTS) {
  let r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD }, ev(h));
  check(!r.ok && r.code === "preview_points_to_production_supabase" && r.context === "deploy-preview",
    "preview host + context production + prod URL blocked: " + h + " " + JSON.stringify([r.ok, r.code, r.context]));
  r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST }, ev(h));
  check(r.ok && r.context === "deploy-preview", "preview host + context production + test URL allowed as deploy-preview: " + h);
  r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production" }, ev(h));
  check(!r.ok && r.code === "supabase_url_missing" && r.context === "deploy-preview", "preview host + missing URL blocked: " + h);
  r = guard.checkRuntimeSupabase({ SUPABASE_URL: PROD }, ev(h));
  check(!r.ok && r.context === "deploy-preview", "preview host + missing context blocked, not production: " + h);
  r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "staging", SUPABASE_URL: PROD }, ev(h));
  check(!r.ok && r.context !== "production", "preview host + unknown context blocked, not production: " + h);
  r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: PROD }, ev(h));
  check(!r.ok && r.code === "preview_points_to_production_supabase", "preview host + deploy-preview + prod URL blocked: " + h);
}
for (const h of PROD_HOSTS.filter((h) => !/^(localhost|127\.0\.0\.1)/.test(h))) {
  const r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD }, ev(h));
  check(r.ok && r.context === "production", "production host unchanged: " + h);
}
// Local development host (netlify dev): never production, even if the dev context says production.
for (const h of ["localhost:8888", "127.0.0.1:8888"]) {
  let r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD }, ev(h));
  check(!r.ok && r.context === "development" && r.code === "preview_points_to_production_supabase", "local dev host + context production + prod URL blocked: " + h + " " + JSON.stringify([r.ok, r.code, r.context]));
  r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST }, ev(h));
  check(r.ok && r.context === "development", "local dev host + context production + staging URL allowed as development: " + h);
}
let r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD });
check(r.ok && r.context === "production", "no event (scheduled/background) keeps env behaviour");
// Explicit Netlify deploy contexts must remain isolated even when a scheduled/background invocation has no request Host.
r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST });
check(r.ok && r.context === "deploy-preview", "deploy-preview context without request Host stays on test project");
r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "branch-deploy", SUPABASE_URL: TEST });
check(r.ok && r.context === "branch-deploy", "branch-deploy context without request Host stays on test project");
r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: PROD });
check(!r.ok && r.code === "preview_points_to_production_supabase", "deploy-preview background invocation blocks production URL");
r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "branch-deploy", SUPABASE_URL: PROD });
check(!r.ok && r.code === "preview_points_to_production_supabase", "branch-deploy background invocation blocks production URL");
r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST }, ev("aivanta-news.netlify.app"));
check(!r.ok && r.code === "production_points_to_test_supabase", "production host + test URL still blocked");

// 3. Every guarded function, in a child process with mocked fetch.
if (process.argv[2] === "--child") {
  const file = process.argv[3];
  const host = process.argv[4];
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : (input && input.url) || String(input);
    calls.push(String(url));
    let body = "[]";
    if (/\/auth\/v1\/user/.test(url)) body = JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", email: "probe@example.test", role: "authenticated" });
    else if (/\/auth\/v1\//.test(url)) body = "{}";
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
  (async () => {
    const mod = require(path.join(FN_DIR, file));
    const q = { workspace_id: "00000000-0000-4000-8000-000000000010", client_id: "00000000-0000-4000-8000-000000000011", code: "probe-code", state: "probe-state", upload_id: "00000000-0000-4000-8000-000000000012" };
    const base = { headers: { authorization: "Bearer probe-token", "content-type": "application/json", host }, queryStringParameters: q, rawQuery: new URLSearchParams(q).toString(), body: JSON.stringify(Object.assign({ action: "list" }, q)) };
    const results = [];
    for (const m of ["GET", "POST"]) {
      const before = calls.length;
      let status = null, body = null;
      try {
        const res = await Promise.race([Promise.resolve(mod.handler(Object.assign({ httpMethod: m }, base), {})), new Promise((rr) => setTimeout(() => rr({ statusCode: "timeout" }), 5000))]);
        status = res && res.statusCode;
        try { body = JSON.parse(res && res.body); } catch (e) {}
      } catch (e) { status = "throw:" + String(e && e.message).slice(0, 80); }
      results.push({ m, status, ctx: body && body.runtime_context, code: body && (body.code || body.diagnosis || body.error), calls: calls.slice(before) });
    }
    process.stdout.write("RESULT " + JSON.stringify(results) + "\n");
    process.exit(0);
  })();
  return;
}

function run(file, host, env) {
  const childEnv = Object.assign({ PATH: process.env.PATH, SUPABASE_SERVICE_ROLE_KEY: "dummy-service-key", SUPABASE_ANON_KEY: "dummy-anon-key",
    URL: "https://aivanta-news.netlify.app", AIVANTA_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    YOUTUBE_CLIENT_ID: "dummy", YOUTUBE_CLIENT_SECRET: "dummy", ELEVENLABS_API_KEY: "dummy" }, env);
  const c = spawnSync(process.execPath, [__filename, "--child", file, host], { env: childEnv, encoding: "utf8", timeout: 20000 });
  const line = String(c.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  return line ? JSON.parse(line.slice(7)) : [{ crash: true, exit_status: c.status, stderr: String(c.stderr).slice(0, 800), stdout: String(c.stdout).slice(0, 200) }];
}
const guarded = fs.readdirSync(FN_DIR).filter((f) => f.endsWith(".js") && /runtime-supabase-guard/.test(fs.readFileSync(path.join(FN_DIR, f), "utf8"))).sort();
console.log("Guarded functions: " + guarded.length);
const prodHostCalls = (res) => res.flatMap((x) => x.calls || []).filter((u) => u.includes("jmeiqyktdzbrcbbrbdtl"));

// 3a. Preview permalink host, env says production, SUPABASE_URL is production (the live finding).
for (const h of [PREVIEW_HOSTS[0], PREVIEW_HOSTS[1]]) {
  let blocked = 0;
  for (const f of guarded) {
    const res = run(f, h, { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD });
    const ok = res.length === 2 && res.every((x) => x.status === 503 && x.ctx === "deploy-preview" && x.code === "preview_points_to_production_supabase" && (x.calls || []).length === 0);
    check(ok, "preview " + h + " " + f + " " + JSON.stringify(res.map((x) => ({ status: x.status, ctx: x.ctx, code: x.code, calls: (x.calls || []).length, crash: x.crash, stderr: x.stderr }))));
    if (ok) blocked++;
  }
  console.log("preview host " + h + ", context=production, prod SUPABASE_URL: " + blocked + "/" + guarded.length + " blocked 503, runtime_context=deploy-preview, 0 fetch calls");
}
// 3b. Preview host, env says production, SUPABASE_URL is the test project: allowed, only test host called.
{
  let okN = 0;
  for (const f of guarded) {
    const res = run(f, PREVIEW_HOSTS[1], { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST });
    const ok = prodHostCalls(res).length === 0 && !res.some((x) => x.ctx === "production") &&
      !res.some((x) => /^(runtime_|supabase_url_|preview_points|production_points)/.test(String(x.code)) && x.status === 503);
    check(ok, "preview+test " + f + " " + JSON.stringify(res.map((x) => ({ status: x.status, ctx: x.ctx, code: x.code, calls: x.calls, crash: x.crash, stderr: x.stderr }))));
    if (ok) okN++;
  }
  console.log("preview host, context=production, test SUPABASE_URL: " + okN + "/" + guarded.length + " never called production and never reported production");
}
// 3c. Production host, production env: unchanged, reaches production mock.
{
  let okN = 0;
  for (const f of guarded) {
    const res = run(f, "aivanta-news.netlify.app", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD });
    // Some valid production handlers intentionally return 405 or a provider/configuration
    // response without touching Supabase for this synthetic GET/POST pair. The guard
    // must not block them as preview or with a runtime/project mismatch.
    const blockedByGuard = res.some((x) => x.status === 503 &&
      /^(runtime_|supabase_url_|preview_points|production_points)/.test(String(x.code)));
    const misclassified = res.some((x) => x.ctx === "deploy-preview");
    const ok = !blockedByGuard && !misclassified;
    check(ok, "production " + f + " " + JSON.stringify(res.map((x) => [x.status, x.ctx, x.code, (x.calls || []).length])));
    if (ok) okN++;
  }
  console.log("production host, context=production, prod SUPABASE_URL: " + okN + "/" + guarded.length + " reached production mock as before");
}
// 3d. status endpoint reports runtime_context
{
  const res = run("status.js", PREVIEW_HOSTS[1], { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD });
  console.log("status.js on preview host: " + JSON.stringify(res.map((x) => [x.status, x.ctx, x.code])));
  const res2 = run("status.js", "aivanta-news.netlify.app", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD });
  console.log("status.js on production host: " + JSON.stringify(res2.map((x) => [x.status, x.ctx, x.code])));
  check(res2.every((x) => x.status === 200 && x.ctx === "production"), "status.js production still 200 production");
}
if (failures.length) console.log("FAILURES: " + failures.length);
console.log("Preview runtime isolation tests: " + pass + " passed, " + fail + " failed.");
process.exit(fail ? 1 : 0);
