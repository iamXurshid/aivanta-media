"use strict";
// Positive and negative runtime-guard tests for all Supabase-backed Netlify Functions.
// Each function runs in its own child process with a mocked global fetch, dummy keys,
// and no network (run under: unshare -rn node scripts/test-function-runtime-positive.js).
// Positive: production+production URL, deploy-preview+test URL, branch-deploy+test URL
//   must pass the real guard and reach the mocked Supabase host of that context.
// Negative: missing/unknown context, wrong project, malformed URL, missing URL must
//   return 503 from the guard with zero fetch calls.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const FN_DIR = path.join(__dirname, "..", "netlify", "functions");
const PROD = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
const TEST = "https://avzwtwbwzbzsbaknpoxm.supabase.co";

function isGuarded(file) {
  return /runtime-supabase-guard/.test(fs.readFileSync(path.join(FN_DIR, file), "utf8"));
}
const all = fs.readdirSync(FN_DIR).filter((f) => f.endsWith(".js")).sort();
const guarded = all.filter(isGuarded);

// Runs one function in a child with mocked fetch. Prints JSON result line.
if (process.argv[2] === "--child") {
  const file = process.argv[3];
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : (input && input.url) || String(input);
    calls.push(String(url));
    let body = "[]";
    if (/\/auth\/v1\/user/.test(url)) body = JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", email: "probe@example.test", role: "authenticated" });
    else if (/\/auth\/v1\//.test(url)) body = "{}";
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
  (async () => {
    const mod = require(path.join(FN_DIR, file));
    const q = { workspace_id: "00000000-0000-4000-8000-000000000010", client_id: "00000000-0000-4000-8000-000000000011", code: "probe-code", state: "probe-state", upload_id: "00000000-0000-4000-8000-000000000012", post_id: "00000000-0000-4000-8000-000000000013" };
    const base = {
      headers: { authorization: "Bearer probe-token", "content-type": "application/json", host: "aivanta-news.netlify.app",
        // Account connections finish only in the browser that started them.
        cookie: ["meta", "social", "youtube"].map(flow => "__Secure-aivanta_oauth_" + flow + "=" + "b".repeat(43)).join("; ") },
      queryStringParameters: q,
      rawQuery: new URLSearchParams(q).toString(),
      body: JSON.stringify(Object.assign({ action: "list" }, q)),
    };
    const results = [];
    for (const m of ["GET", "POST"]) {
      const before = calls.length;
      let status = null, guardCode = null, err = null;
      try {
        const res = await Promise.race([Promise.resolve(mod.handler(Object.assign({ httpMethod: m }, base), {})), new Promise((r) => setTimeout(() => r({ statusCode: "timeout" }), 5000))]);
        status = res && res.statusCode;
        try { const b = JSON.parse(res && res.body); guardCode = b && (b.code || b.diagnosis || b.error) || null; } catch (e) {}
      } catch (e) { err = String(e && e.message).slice(0, 120); }
      results.push({ m, status, guardCode, err, calls: calls.slice(before) });
    }
    process.stdout.write("RESULT " + JSON.stringify(results) + "\n");
    process.exit(0);
  })().catch((e) => { process.stdout.write("RESULT " + JSON.stringify({ loadError: String(e.message).slice(0, 200) }) + "\n"); process.exit(0); });
  return;
}

function run(file, env) {
  const childEnv = Object.assign({
    PATH: process.env.PATH,
    SUPABASE_SERVICE_ROLE_KEY: "dummy-service-key",
    SUPABASE_ANON_KEY: "dummy-anon-key",
    URL: "https://aivanta-news.netlify.app",
    AIVANTA_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    YOUTUBE_CLIENT_ID: "dummy", YOUTUBE_CLIENT_SECRET: "dummy",
    ELEVENLABS_API_KEY: "dummy",
  }, env);
  for (const k of Object.keys(childEnv)) if (childEnv[k] === undefined) delete childEnv[k];
  const r = spawnSync(process.execPath, [__filename, "--child", file], { env: childEnv, encoding: "utf8", timeout: 20000 });
  const line = String(r.stdout || "").split("\n").find((l) => l.startsWith("RESULT "));
  if (!line) return { crash: true, results: [] };
  const parsed = JSON.parse(line.slice(7));
  if (parsed.loadError) return { crash: true, loadError: parsed.loadError, results: [] };
  return { results: parsed };
}

const POSITIVE = [
  ["production", PROD],
  ["deploy-preview", TEST],
  ["branch-deploy", TEST],
];
const NEGATIVE = [
  ["missing context", { SUPABASE_URL: PROD }, "runtime_context_missing"],
  ["unknown context", { AIVANTA_RUNTIME_CONTEXT: "staging", SUPABASE_URL: PROD }, "runtime_context_unknown"],
  ["preview -> production project", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: PROD }, "preview_points_to_production_supabase"],
  ["branch -> production project", { AIVANTA_RUNTIME_CONTEXT: "branch-deploy", SUPABASE_URL: PROD }, "preview_points_to_production_supabase"],
  ["production -> test project", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: TEST }, "production_points_to_test_supabase"],
  ["other project", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co" }, "supabase_url_wrong_project"],
  ["malformed URL", { AIVANTA_RUNTIME_CONTEXT: "production", SUPABASE_URL: "not a url" }, "supabase_url_invalid"],
  ["URL with path", { AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: TEST + "/rest/v1" }, "supabase_url_invalid"],
  ["http URL", { AIVANTA_RUNTIME_CONTEXT: "branch-deploy", SUPABASE_URL: TEST.replace("https", "http") }, "supabase_url_invalid"],
  ["missing URL", { AIVANTA_RUNTIME_CONTEXT: "production" }, "supabase_url_missing"],
];

let pass = 0, fail = 0;
const failures = [];
function check(ok, label) { if (ok) pass++; else { fail++; failures.push(label); } }

console.log("Functions: " + all.length + " total, " + guarded.length + " guarded.");
// OAuth callbacks are intentionally unavailable outside production (oauth-site-url.js).
// These answer a bare GET, or a POST without valid data, before they need the database.
const EARLY_ANSWER = ["click-payment.js", "payme-payment.js", "stripe-webhook.js", "plan-waitlist.js"];
const OAUTH_PROD_ONLY = new Set(["meta-oauth-callback.js", "youtube-oauth-callback.js"]);
const reached = {};
for (const [ctx, url] of POSITIVE) {
  const host = new URL(url).host;
  let n = 0;
  for (const f of guarded) {
    const r = run(f, { AIVANTA_RUNTIME_CONTEXT: ctx, SUPABASE_URL: url });
    const blocked = r.results.some((x) => x.status === 503 && /^runtime_|^supabase_url_|^preview_points|^production_points/.test(String(x.guardCode)));
    const hosts = new Set(r.results.flatMap((x) => x.calls).map((c) => { try { return new URL(c).host; } catch (e) { return c; } }));
    const earlyRefusal = !r.crash && r.results.length === 2 &&
      r.results.every((x) => x.calls.length === 0 && x.status !== "timeout" && !x.err &&
        !/^runtime_|^supabase_url_|^preview_points|^production_points/.test(String(x.guardCode || "")));
    let ok = !r.crash && !blocked &&
      (hosts.has(host) && [...hosts].every((h) => h === host || !/supabase\.co$/.test(h)) ||
       (EARLY_ANSWER.includes(f) && earlyRefusal));
    if (!ok && ctx !== "production" && OAUTH_PROD_ONLY.has(f)) {
      const closed = !r.crash && r.results.length === 2 && r.results.every((x) => x.calls.length === 0) && r.results.some((x) => x.status === 503 && x.guardCode === "oauth_not_available_outside_production");
      if (closed) { ok = true; console.log("  note: " + ctx + " " + f + " passed the guard, then refused by design (oauth_not_available_outside_production), 0 fetch calls"); }
    }
    if (ok && !hosts.has(host) && EARLY_ANSWER.includes(f)) console.log("  note: " + ctx + " " + f + " passed the runtime guard and returned an intentional early payment/config response before any Supabase call");
    check(ok, ctx + " " + f + " crash=" + !!r.crash + " blocked=" + blocked + " hosts=" + [...hosts].join(","));
    if (ok) n++;
  }
  reached[ctx] = n;
  console.log("positive " + ctx + " + " + host + ": " + n + "/" + guarded.length + " reached the mocked Supabase host (or OAuth callback refused by design outside production)");
}
for (const [label, env, code] of NEGATIVE) {
  let n = 0;
  for (const f of guarded) {
    const r = run(f, env);
    const ok = !r.crash && r.results.length === 2 && r.results.every((x) => x.status === 503 && x.guardCode === code && x.calls.length === 0);
    check(ok, "negative " + label + " " + f + " " + JSON.stringify(r.results.map((x) => [x.status, x.guardCode, x.calls.length])));
    if (ok) n++;
  }
  console.log("negative " + label + " (" + code + "): " + n + "/" + guarded.length + " blocked with 503 and 0 fetch calls");
}
if (failures.length) { console.log("FAILURES:"); for (const f of failures) console.log("  " + f); }
console.log("Runtime function tests: " + pass + " passed, " + fail + " failed.");
process.exit(fail ? 1 : 0);
