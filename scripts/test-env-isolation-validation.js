"use strict";
// Regression tests for environment isolation (Phase 2).
// Synthetic unsigned JWTs and placeholder strings only. No real keys, no network
// (the preview key check uses an injected fetch).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const FN_DIR = path.join(ROOT, "netlify", "functions");
const guard = require(path.join(FN_DIR, "_shared", "runtime-supabase-guard.js"));
const previewCfg = require(path.join(__dirname, "write-supabase-preview-config.js"));

const PROD_REF = "jmeiqyktdzbrcbbrbdtl";
const TEST_REF = "avzwtwbwzbzsbaknpoxm";
const PROD = "https://" + PROD_REF + ".supabase.co";
const TEST = "https://" + TEST_REF + ".supabase.co";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (ref, role) => b64({ alg: "HS256", typ: "JWT" }) + "." + b64({ iss: "supabase", ref, role, iat: 1, exp: 2 }) + ".c2ln";
const ev = (h) => ({ headers: { host: h } });

let pass = 0, fail = 0;
function check(ok, label) { if (ok) pass++; else { fail++; console.log("FAIL " + label); } }
function noSecret(obj, secrets, label) {
  const t = JSON.stringify(obj);
  for (const s of secrets) if (s) check(!t.includes(s), label + " (no secret echoed)");
}

(async () => {
  // ---- A. Runtime guard: project binding per context -----------------------
  const runtimeCases = [
    ["production + prod URL ok", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD }, undefined, true, "ok"],
    ["production + staging URL refused", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST }, undefined, false, "production_points_to_test_supabase"],
    ["production + staging service key refused", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF, "service_role") }, undefined, false, "production_service_key_is_staging"],
    ["production + staging anon key refused", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_ANON_KEY: jwt(TEST_REF, "anon") }, undefined, false, "production_anon_key_is_staging"],
    ["production + prod anon key ok", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_ANON_KEY: jwt(PROD_REF, "anon") }, undefined, true, "ok"],
    ["deploy-preview + production anon key refused", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_ANON_KEY: jwt(PROD_REF, "anon") }, undefined, false, "nonproduction_anon_key_is_production"],
    ["branch-deploy + production anon key refused", { AIVANTA_RUNTIME_CONTEXT: "branch-deploy", SUPABASE_URL: TEST, SUPABASE_ANON_KEY: jwt(PROD_REF, "anon") }, undefined, false, "nonproduction_anon_key_is_production"],
    ["deploy-preview + staging anon key ok", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_ANON_KEY: jwt(TEST_REF, "anon") }, undefined, true, "ok"],
    ["anon var holding service_role JWT refused", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_ANON_KEY: jwt(PROD_REF, "service_role") }, undefined, false, "anon_key_wrong_role"],
    ["anon var holding sb_secret refused", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_ANON_KEY: "sb_secret_synthetic_placeholder" }, undefined, false, "anon_key_is_secret"],
    ["development + staging URL ok", { AIVANTA_RUNTIME_CONTEXT: "development", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF, "service_role") }, undefined, true, "ok"],
    ["development + production URL refused", { AIVANTA_RUNTIME_CONTEXT: "development", SUPABASE_URL: PROD }, undefined, false, "preview_points_to_production_supabase"],
    ["development + staging URL + production service key refused", { AIVANTA_RUNTIME_CONTEXT: "development", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF, "service_role") }, undefined, false, "preview_service_key_is_production"],
    ["local + local stack URL ok", { AIVANTA_RUNTIME_CONTEXT: "local", SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "local-demo-placeholder" }, undefined, true, "ok"],
    ["local stack + production service key refused", { AIVANTA_RUNTIME_CONTEXT: "local", SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF, "service_role") }, undefined, false, "local_supabase_with_hosted_service_key"],
    ["local stack + staging service key refused", { AIVANTA_RUNTIME_CONTEXT: "development", SUPABASE_URL: "http://localhost:54321", SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF, "service_role") }, undefined, false, "local_supabase_with_hosted_service_key"],
    ["production context + local stack URL refused", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: "http://127.0.0.1:54321" }, undefined, false, "supabase_url_invalid"],
    ["deploy-preview + local stack URL refused", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: "http://localhost:54321" }, undefined, false, "supabase_url_invalid"],
    ["localhost request + dev context production + prod URL refused", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD }, ev("localhost:8888"), false, "preview_points_to_production_supabase"],
    ["localhost request + staging URL runs as development", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST }, ev("localhost:8888"), true, "ok"],
    ["production host + production stays production", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD }, ev("aivanta-news.netlify.app"), true, "ok"],
  ];
  for (const [label, env, event, ok, code] of runtimeCases) {
    const r = guard.checkRuntimeSupabase(env, event);
    check(r.ok === ok && r.code === code && (ok || r.status === 503), label + " -> " + JSON.stringify([r.ok, r.code, r.context]));
    noSecret(r, [env.SUPABASE_SERVICE_ROLE_KEY, env.SUPABASE_ANON_KEY], label);
  }
  {
    const r = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST }, ev("localhost:8888"));
    check(r.context === "development", "localhost request reports development, not production");
  }

  // ---- B. Missing environment variables: clear, named errors ---------------
  {
    const r = guard.checkRuntimeSupabase({ SUPABASE_URL: PROD }, undefined);
    check(!r.ok && r.missing_env === "AIVANTA_RUNTIME_CONTEXT" && /AIVANTA_RUNTIME_CONTEXT is not set/.test(r.detail), "missing context names AIVANTA_RUNTIME_CONTEXT");
    const u = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production" }, undefined);
    check(!u.ok && u.code === "supabase_url_missing" && u.missing_env === "SUPABASE_URL" && /SUPABASE_URL is not set|SUPABASE_URL is missing/.test(u.detail), "missing URL names SUPABASE_URL");
    const k = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: PROD }, undefined, { requireServiceKey: true });
    check(!k.ok && k.status === 503 && k.code === "missing_env: SUPABASE_SERVICE_ROLE_KEY" && k.missing_env === "SUPABASE_SERVICE_ROLE_KEY", "missing service key -> missing_env: SUPABASE_SERVICE_ROLE_KEY " + JSON.stringify([k.code]));
    const e = guard.checkRuntimeSupabase({ AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: "  " }, undefined, { requireServiceKey: true });
    check(!e.ok && e.code === "missing_env: SUPABASE_SERVICE_ROLE_KEY", "blank service key counts as missing");
    const b = guard.blockedResponse(k);
    const body = JSON.parse(b.body);
    check(b.statusCode === 503 && body.error === "missing_env: SUPABASE_SERVICE_ROLE_KEY" && body.missing_env === "SUPABASE_SERVICE_ROLE_KEY", "blocked response carries missing_env");
  }
  // withRuntimeGuard: preview without service key (current Netlify preview state) -> clear 503, handler not called.
  {
    const saved = { ...process.env };
    for (const k of ["SUPABASE_SERVICE_ROLE_KEY"]) delete process.env[k];
    Object.assign(process.env, { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST });
    let called = 0;
    const h = guard.withRuntimeGuard(async () => { called++; return { statusCode: 200, body: "{}" }; });
    const res = await h(ev("deploy-preview-1--aivanta-news.netlify.app"), {});
    const body = JSON.parse(res.body);
    check(res.statusCode === 503 && body.error === "missing_env: SUPABASE_SERVICE_ROLE_KEY" && called === 0, "guarded handler without service key returns missing_env 503");
    let err = null;
    try { guard.assertRuntimeSupabase(); } catch (x) { err = x; }
    check(err && err.code === "missing_env: SUPABASE_SERVICE_ROLE_KEY", "assertRuntimeSupabase throws missing_env for missing service key");
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }

  // ---- C. Every function entrypoint goes through the guard -----------------
  const NO_SUPABASE_ALLOWLIST = new Set([
    "health.js", "robots.js", "sitemap.js", // static responses, no Supabase
    "client-errors.js", // browser error reports, logged only, no Supabase
    "article-view.js", "articles.js", "rss-monitor.js", "submit-news.js", "telegram-moderation.js", // paused newsroom, 410
  ]);
  const DIRECT_GUARD = new Set(["status.js"]);
  const files = fs.readdirSync(FN_DIR).filter((f) => f.endsWith(".js")).sort();
  let wrapped = 0;
  for (const f of files) {
    const src = fs.readFileSync(path.join(FN_DIR, f), "utf8");
    const usesSupabase = /SUPABASE_(URL|SERVICE_ROLE_KEY|ANON_KEY)|_shared\/aivanta|supabase\.co|\/rest\/v1|\/auth\/v1|\/storage\/v1/.test(src);
    if (NO_SUPABASE_ALLOWLIST.has(f)) {
      check(!usesSupabase, "allowlisted non-Supabase function does not touch Supabase: " + f);
      continue;
    }
    if (DIRECT_GUARD.has(f)) {
      check(/checkRuntimeSupabase\(process\.env,\s*event\)/.test(src), "status.js calls the guard with the request event");
      continue;
    }
    const assigns = [...src.matchAll(/exports\.handler\s*=\s*([^;\n]+)/g)].map((m) => m[1].trim());
    const last = assigns[assigns.length - 1] || "";
    const ok = /require\(["']\.\/_shared\/runtime-supabase-guard["']\)/.test(src) && /^(?:withObservability\([^,]+,\s*)?withRuntimeGuard\(/.test(last);
    check(ok, "entrypoint wrapped by withRuntimeGuard: " + f + " (last assignment: " + last.slice(0, 60) + ")");
    if (ok) wrapped++;
  }
  check(files.length >= 60 && wrapped >= 50, "scanned " + files.length + " functions, " + wrapped + " wrapped");
  // Shared DB helper asserts the guard (with service key requirement) before every call.
  const shared = fs.readFileSync(path.join(FN_DIR, "_shared", "aivanta.js"), "utf8");
  check((shared.match(/assertRuntimeSupabase\(\)/g) || []).length >= 3, "_shared/aivanta.js asserts the runtime guard");

  // ---- D. Build-time environment isolation ---------------------------------
  const buildCases = [
    ["production build + prod URL ok", { CONTEXT: "production", SUPABASE_URL: PROD }, true],
    ["no CONTEXT (CI) ok", {}, true],
    ["production build + staging URL refused", { CONTEXT: "production", SUPABASE_URL: TEST }, false],
    ["production build + staging anon key refused", { CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_ANON_KEY: jwt(TEST_REF, "anon") }, false],
    ["production build + staging service key refused", { CONTEXT: "production", SUPABASE_URL: PROD, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF, "service_role") }, false],
    ["deploy-preview build + staging URL ok", { CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_ANON_KEY: jwt(TEST_REF, "anon") }, true],
    ["deploy-preview build + production URL refused", { CONTEXT: "deploy-preview", SUPABASE_URL: PROD }, false],
    ["branch-deploy build + production URL refused", { CONTEXT: "branch-deploy", SUPABASE_URL: PROD }, false],
    ["deploy-preview build + production anon key refused", { CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_ANON_KEY: jwt(PROD_REF, "anon") }, false],
    ["deploy-preview build + production service key refused", { CONTEXT: "deploy-preview", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF, "service_role") }, false],
    ["branch-deploy build + production service key refused", { CONTEXT: "branch-deploy", SUPABASE_URL: TEST, SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF, "service_role") }, false],
    ["dev build + production URL refused (current Netlify dev context)", { CONTEXT: "dev", SUPABASE_URL: PROD }, false],
    ["dev build + staging URL ok", { CONTEXT: "dev", SUPABASE_URL: TEST }, true],
    ["dev build + local stack URL ok", { CONTEXT: "dev", SUPABASE_URL: "http://127.0.0.1:54321" }, true],
    ["preview override pointing at production refused", { CONTEXT: "deploy-preview", AIVANTA_TEST_SUPABASE_URL: PROD }, false],
    ["preview override with service_role key refused", { CONTEXT: "deploy-preview", AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY: jwt(TEST_REF, "service_role") }, false],
    ["unknown CONTEXT refused", { CONTEXT: "staging-x" }, false],
  ];
  for (const [label, env, ok] of buildCases) {
    const r = previewCfg.checkBuildEnvironment(env);
    check(r.ok === ok, label + " -> " + JSON.stringify(r.problems));
    noSecret(r, [env.SUPABASE_ANON_KEY, env.SUPABASE_SERVICE_ROLE_KEY, env.AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY], label);
  }
  {
    const g = await previewCfg.generateChecked({ CONTEXT: "deploy-preview", SUPABASE_URL: PROD }, async () => ({ status: 200 }));
    check(g.failBuild === true && /environment isolation/.test(g.reason), "generateChecked fails a preview build pointing at production");
    const l = previewCfg.generate({ CONTEXT: "dev", SUPABASE_URL: TEST, SUPABASE_ANON_KEY: jwt(TEST_REF, "anon") });
    check(l.local && l.valid && /AIVANTA_BUILD_CONTEXT = "development"/.test(l.body) && !l.body.includes(PROD_REF), "dev build writes a development browser config for Staging");
    const l2 = previewCfg.generate({ CONTEXT: "dev" });
    check(l2.local && !l2.valid && /"development"/.test(l2.body), "dev build without Staging config fails closed in the browser");
  }

  // ---- E. Published client config per build context ------------------------
  const prodKey = (fs.readFileSync(path.join(ROOT, "supabase-config.js"), "utf8").match(/sb_publishable_[A-Za-z0-9_-]+/) || [])[0];
  function build(ctx, extra) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "aivanta-env-"));
    const env = Object.assign({}, process.env, { CONTEXT: ctx }, extra || {});
    for (const k of ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "AIVANTA_TEST_SUPABASE_URL", "AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY"]) if (!(extra && k in extra)) delete env[k];
    const r = spawnSync(process.execPath, [path.join(__dirname, "build-public-site.js")], { cwd: ROOT, env, encoding: "utf8" });
    const dest = path.join(out, "site");
    if (fs.existsSync(path.join(ROOT, "site-publish"))) fs.cpSync(path.join(ROOT, "site-publish"), dest, { recursive: true });
    return { status: r.status, dir: dest, log: (r.stdout || "") + (r.stderr || "") };
  }
  function scan(dir, needle) {
    let n = 0;
    for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isFile() && fs.readFileSync(p, "utf8").includes(needle)) n++; }
    return n;
  }
  {
    const p = build("production");
    check(p.status === 0 && scan(p.dir, prodKey) === 1 && scan(p.dir, TEST_REF + ".supabase.co") === 0, "production build embeds production publishable key and no Staging URL");
    for (const ctx of ["deploy-preview", "branch-deploy", "dev"]) {
      const b = build(ctx);
      check(b.status === 0, ctx + " build succeeds " + b.log.slice(-200));
      check(scan(b.dir, prodKey) === 0 && scan(b.dir, PROD_REF + ".supabase.co") === 0, ctx + " build does not embed production URL/key");
      check(scan(b.dir, "sb_secret_") === 0 || !/sb_secret_[A-Za-z0-9_-]{8,}/.test(fs.readdirSync(b.dir).map((f) => fs.readFileSync(path.join(b.dir, f), "utf8")).join("")), ctx + " build has no secret key");
    }
    const bad = build("deploy-preview", { SUPABASE_URL: PROD });
    check(bad.status !== 0 && /environment isolation/.test(bad.log), "preview build with production SUPABASE_URL fails");
    const bad2 = build("production", { SUPABASE_URL: TEST });
    check(bad2.status !== 0 && /environment isolation/.test(bad2.log), "production build with Staging SUPABASE_URL fails");
    const bad3 = build("branch-deploy", { SUPABASE_SERVICE_ROLE_KEY: jwt(PROD_REF, "service_role") });
    check(bad3.status !== 0, "branch build with production service key fails");
    const devBad = build("dev", { SUPABASE_URL: PROD });
    check(devBad.status !== 0, "dev build with production SUPABASE_URL fails");
  }

  // ---- F. Browser config: localhost never uses production ------------------
  function browser(hostname, globals) {
    const vm = require("node:vm");
    const window = Object.assign({ location: { hostname }, console: { error() {} }, addEventListener() {} }, globals || {});
    window.window = window;
    const ctx = vm.createContext({ window, document: { body: null, addEventListener() {}, getElementById() {} }, atob });
    vm.runInContext(fs.readFileSync(path.join(ROOT, "supabase-config.js"), "utf8"), ctx);
    return window;
  }
  {
    const w = browser("localhost");
    check(!w.AIVANTA_SUPABASE_URL && Boolean(w.AIVANTA_SUPABASE_BLOCKED), "localhost without dev config is blocked, not production");
    const w2 = browser("127.0.0.1", { AIVANTA_BUILD_CONTEXT: "production" });
    check(!w2.AIVANTA_SUPABASE_URL, "127.0.0.1 never falls back to production");
    const w3 = browser("localhost", { AIVANTA_BUILD_CONTEXT: "development", AIVANTA_SUPABASE_OVERRIDE: { url: TEST, key: jwt(TEST_REF, "anon"), projectRef: TEST_REF } });
    check(w3.AIVANTA_SUPABASE_URL === TEST, "localhost dev build with Staging override uses Staging");
    const w4 = browser("localhost", { AIVANTA_BUILD_CONTEXT: "development", AIVANTA_SUPABASE_OVERRIDE: { url: PROD, key: jwt(PROD_REF, "anon"), projectRef: TEST_REF } });
    check(!w4.AIVANTA_SUPABASE_URL, "localhost dev build refuses production override");
    const w5 = browser("localhost", { AIVANTA_BUILD_CONTEXT: "development", AIVANTA_SUPABASE_OVERRIDE: { url: "http://127.0.0.1:54321", key: jwt("local", "anon"), projectRef: TEST_REF, local: true } });
    check(w5.AIVANTA_SUPABASE_URL === "http://127.0.0.1:54321", "localhost dev build accepts local Supabase stack");
    const w6 = browser("aivanta-news.netlify.app", { AIVANTA_BUILD_CONTEXT: "production" });
    check(w6.AIVANTA_SUPABASE_URL === PROD && w6.AIVANTA_SUPABASE_KEY === prodKey, "production host still uses production");
    const w7 = browser("deploy-preview-5--aivanta-news.netlify.app", { AIVANTA_BUILD_CONTEXT: "deploy-preview" });
    check(!w7.AIVANTA_SUPABASE_URL, "preview host without test config fails closed");
  }

  console.log("environment isolation tests: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
