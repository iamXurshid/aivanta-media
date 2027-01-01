"use strict";
// Tests for the service key binding in runtime-supabase-guard.js.
// Uses synthetic, unsigned JWTs built here; no real keys, no network.
const assert = require("node:assert/strict");
const path = require("node:path");
const guard = require(path.join(__dirname, "..", "netlify", "functions", "_shared", "runtime-supabase-guard.js"));

const PROD_REF = "jmeiqyktdzbrcbbrbdtl";
const TEST_REF = "avzwtwbwzbzsbaknpoxm";
const PROD = "https://" + PROD_REF + ".supabase.co";
const TEST = "https://" + TEST_REF + ".supabase.co";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (ref, role = "service_role") => b64({ alg: "HS256", typ: "JWT" }) + "." + b64({ iss: "supabase", ref, role, iat: 1, exp: 2 }) + ".c2lnbmF0dXJl";

let pass = 0, fail = 0;
function check(ok, label) { if (ok) { pass++; } else { fail++; console.log("FAIL " + label); } }
function run(env, event) { return guard.checkRuntimeSupabase(env, event); }
const previewHost = { headers: { host: "deploy-preview-335--aivanta-news.netlify.app" } };

const cases = [
  // [label, env, event, expectOk, expectCode]
  ["production + prod URL + prod service key allowed", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF) }, undefined, true],
  ["production + prod URL + staging service key refused (staging key in production)", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF) }, undefined, false, "production_service_key_is_staging"],
  ["deploy-preview + staging URL + staging service key allowed", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF) }, undefined, true],
  ["deploy-preview + staging URL + PRODUCTION service key refused", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF) }, undefined, false, "preview_service_key_is_production"],
  ["branch-deploy + staging URL + PRODUCTION service key refused", { AIVANTA_RUNTIME_CONTEXT: "branch-deploy", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF) }, undefined, false, "preview_service_key_is_production"],
  ["preview host + context production + staging URL + PRODUCTION service key refused", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF) }, previewHost, false, "preview_service_key_is_production"],
  ["preview host + context production + staging URL + staging key allowed", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF) }, previewHost, true],
  ["deploy-preview + staging URL + key of a third project refused (mismatch)", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt("aaaaaaaaaaaaaaaaaaaa") }, undefined, false, "service_key_project_mismatch"],
  ["deploy-preview + staging URL + legacy anon JWT refused (wrong role)", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF, "anon") }, undefined, false, "service_key_wrong_role"],
  ["deploy-preview + staging URL + sb_secret_ key refused (unverifiable)", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_synthetic_placeholder" }, undefined, false, "preview_service_key_unverifiable"],
  ["production + prod URL + sb_secret_ key allowed", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_synthetic_placeholder" }, undefined, true],
  ["deploy-preview + staging URL + missing key: key check skipped (existing missing-config handling)", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST }, undefined, true],
  ["deploy-preview + staging URL + local test placeholder allowed", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: "dummy-service-key" }, undefined, true],
  ["deploy-preview + PRODUCTION URL still refused by URL check first", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: PROD, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF) }, undefined, false, "preview_points_to_production_supabase"],
];
for (const [label, env, event, ok, code] of cases) {
  const r = run(env, event);
  const good = r.ok === ok && (code === undefined || r.code === code) && (!ok || r.code === "ok") && (ok || r.status === 503);
  check(good, label + " -> " + JSON.stringify({ ok: r.ok, code: r.code, status: r.status }));
  const text = JSON.stringify(r);
  if (env.SUPABASE_SERVICE_ROLE_KEY) check(!text.includes(env.SUPABASE_SERVICE_ROLE_KEY), "result does not echo key: " + label);
}

// assertRuntimeSupabase throws RuntimeGuardError with the key code.
{
  const saved = { ...process.env };
  Object.assign(process.env, { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF) });
  let err = null;
  try { guard.assertRuntimeSupabase(); } catch (e) { err = e; }
  check(err && err.name === "RuntimeGuardError" && err.code === "preview_service_key_is_production", "assertRuntimeSupabase throws preview_service_key_is_production");
  for (const k of ["AIVANTA_RUNTIME_CONTEXT", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
}

// withRuntimeGuard blocks the handler and makes no handler call.
(async () => {
  let called = 0;
  const saved = { ...process.env };
  Object.assign(process.env, { AIVANTA_RUNTIME_CONTEXT: "branch-deploy", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF) });
  const h = guard.withRuntimeGuard(async () => { called++; return { statusCode: 200, body: "{}" }; });
  const res = await h({ headers: { host: "feat-x--aivanta-news.netlify.app" } }, {});
  const body = JSON.parse(res.body);
  check(res.statusCode === 503 && body.error === "preview_service_key_is_production" && called === 0, "withRuntimeGuard returns 503 and never calls handler");
  check(!res.body.includes(jwt(PROD_REF)), "blocked response does not contain the key");
  for (const k of ["AIVANTA_RUNTIME_CONTEXT", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  console.log("service key guard tests: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})();
