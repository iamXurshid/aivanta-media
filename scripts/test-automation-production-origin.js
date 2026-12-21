// Targeted test (P3 + YouTube upload trigger). All network is mocked; no real Supabase, Telegram, X or YouTube calls.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROD = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
const TEST = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log("PASS", name); } catch (e) { fail++; console.log("FAIL", name, "-", e.message); } }

const { isProductionSupabaseUrl } = await import(path.join(root, "automation/production-supabase-origin.mjs"));

await t("helper accepts exact production origin and one trailing slash", () => {
  assert.equal(isProductionSupabaseUrl(PROD), true);
  assert.equal(isProductionSupabaseUrl(PROD + "/"), true);
});
await t("helper rejects test project, other hosts, whitespace, port, path, query, fragment, double slash, empty", () => {
  for (const v of [TEST, TEST + "/", "https://example.supabase.co", " " + PROD, PROD + " ", PROD + "\n",
    PROD + ":443", PROD + "/rest", PROD + "?", PROD + "#", PROD + "//", "http://jmeiqyktdzbrcbbrbdtl.supabase.co",
    "https://jmeiqyktdzbrcbbrbdtl.supabase.co.evil.com", "", undefined, null]) {
    assert.equal(isProductionSupabaseUrl(v), false, String(v));
  }
});

// Preload blocks every fetch/urllib call and records it, so a script that passes the guard cannot reach the network.
const blockJs = path.join(root, "scripts/.aivanta-block-fetch.mjs");
const fs = await import("node:fs");
fs.writeFileSync(blockJs, 'const log=(u)=>process.stderr.write("NET " + String(u) + "\\n");\nglobalThis.fetch = async (u) => { log(u && u.url || u); throw new Error("network disabled in test"); };\n');
const blockPy = path.join(root, "scripts/.aivanta-block-net");
fs.mkdirSync(blockPy, { recursive: true });
fs.writeFileSync(path.join(blockPy, "sitecustomize.py"), 'import sys, urllib.request\ndef _blocked(*a, **k):\n    sys.stderr.write("NET blocked\\n"); raise RuntimeError("network disabled in test")\nurllib.request.urlopen = _blocked\nurllib.request.OpenerDirector.open = _blocked\n');

const baseEnv = { PATH: process.env.PATH, HOME: process.env.HOME, SUPABASE_SERVICE_ROLE_KEY: "dummy-service", GEMINI_API_KEY: "dummy",
  TELEGRAM_BOT_TOKEN: "dummy", TELEGRAM_CHAT_ID: "dummy", X_CLIENT_ID: "dummy", X_REFRESH_TOKEN: "dummy" };
function runNode(script, url) {
  return spawnSync(process.execPath, ["--import", blockJs, path.join(root, script)], { env: { ...baseEnv, SUPABASE_URL: url }, encoding: "utf8", timeout: 30000 });
}
function runPy(url) {
  return spawnSync("python3", [path.join(root, "automation/telegram-support-report.py")], { env: { ...baseEnv, SUPABASE_URL: url, PYTHONPATH: blockPy }, encoding: "utf8", timeout: 30000 });
}
const guardMsg = /SUPABASE_URL is not the production Supabase project/;

for (const script of ["automation/telegram-news-publisher.mjs", "automation/social-publish.mjs", "automation/x-news-publisher.mjs"]) {
  await t(script + ": test project URL stops before any network call", () => {
    const r = runNode(script, TEST);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, guardMsg);
    assert.doesNotMatch(r.stderr, /^NET /m);
  });
  await t(script + ": look-alike URL with path/query stops before any network call", () => {
    for (const u of [PROD + "/rest", PROD + "?x=1", " " + PROD, "https://jmeiqyktdzbrcbbrbdtl.supabase.co.evil.com"]) {
      const r = runNode(script, u);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, guardMsg, u);
      assert.doesNotMatch(r.stderr, /^NET /m);
    }
  });
  await t(script + ": exact production origin (and trailing slash) passes the guard", () => {
    for (const u of [PROD, PROD + "/"]) {
      const r = runNode(script, u);
      assert.doesNotMatch(r.stderr, guardMsg, u);
      assert.match(r.stderr, /^NET /m, "expected the script to continue to its first request: " + r.stderr.slice(0, 300));
    }
  });
}

await t("telegram-support-report.py: test project URL stops before any network call", () => {
  const r = runPy(TEST);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, guardMsg);
  assert.doesNotMatch(r.stderr, /NET blocked/);
});
await t("telegram-support-report.py: production origin (and trailing slash) passes the guard", () => {
  for (const u of [PROD, PROD + "/"]) {
    const r = runPy(u);
    assert.doesNotMatch(r.stderr, guardMsg);
    assert.match(r.stderr, /NET blocked/, r.stderr.slice(0, 300));
  }
});

// youtube-private-test-start: Host header must not choose the background trigger target.
const require = createRequire(import.meta.url);
await t("youtube-private-test-start uses process.env.URL, ignores Host header", async () => {
  process.env.AIVANTA_RUNTIME_CONTEXT = "production";
  process.env.SUPABASE_URL = PROD;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "dummy-service";
  process.env.URL = "https://aivanta-news.netlify.app";
  const calls = [];
  globalThis.fetch = async (u, o = {}) => {
    const url = String(u && u.url || u); calls.push(url);
    const ok = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (url.includes("/auth/v1/user")) return ok({ id: "11111111-1111-4111-8111-111111111111" });
    if (url.includes("/rest/v1/admin_users")) return ok([{ user_id: "11111111-1111-4111-8111-111111111111" }]);
    if (url.includes("/rest/v1/video_jobs")) return ok([{ id: "22222222-2222-4222-8222-222222222222", video_url: PROD + "/storage/v1/object/x.mp4" }]);
    if (url.includes("/rest/v1/youtube_private_test_uploads")) return ok([{}], 201);
    if (url.includes("youtube-private-test-upload-background")) return ok({}, 202);
    throw new Error("unexpected fetch " + url);
  };
  const fn = require(path.join(root, "netlify/functions/youtube-private-test-start.js"));
  const ev = { httpMethod: "POST", headers: { authorization: "Bearer x", host: "evil.example" }, body: JSON.stringify({ video_job_id: "22222222-2222-4222-8222-222222222222" }) };
  const res = await fn.handler(ev, {});
  assert.equal(res.statusCode, 202, res.body);
  const trig = calls.filter(c => c.includes("youtube-private-test-upload-background"));
  assert.deepEqual(trig, ["https://aivanta-news.netlify.app/.netlify/functions/youtube-private-test-upload-background"]);
});
await t("youtube-private-test-start without URL does not call the Host header target", async () => {
  delete process.env.URL;
  const calls = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (u, o) => { const url = String(u && u.url || u); calls.push(url); return prev(u, o); };
  const fn = require(path.join(root, "netlify/functions/youtube-private-test-start.js"));
  const ev = { httpMethod: "POST", headers: { authorization: "Bearer x", host: "evil.example" }, body: JSON.stringify({ video_job_id: "22222222-2222-4222-8222-222222222222" }) };
  const res = await fn.handler(ev, {});
  assert.equal(res.statusCode, 500);
  assert.equal(calls.filter(c => c.includes("evil.example") || c.includes("youtube-private-test-upload-background")).length, 0);
});

// Remaining Supabase automation scripts: a test project URL must stop the job before any network call.
for (const script of ["automation/newsroom.mjs", "automation/video-pipeline.mjs", "automation/cleanup-published-videos.mjs", "automation/backfill-images.mjs", "automation/video-render-worker.mjs", "automation/platform-health.mjs"]) {
  await t(script + " stops on the test project before any network call", () => {
    const r = runNode(script, TEST);
    const out = (r.stderr || "") + (r.stdout || "");
    assert.notEqual(r.status, 0);
    assert.match(out, /not the production Supabase project/);
    assert.doesNotMatch(out, /NET /);
  });
}
await t("agent-observability skips a non-production project without any network call", () => {
  const code = "const m = await import(" + JSON.stringify(path.join(root, "automation/agent-observability.mjs")) + "); const r = await m.startAgentRun({ agentKey: 'k', name: 'n', module: 'm' }); console.log('OBS', JSON.stringify(r ?? null));";
  const r = spawnSync(process.execPath, ["--import", blockJs, "--input-type=module", "-e", code], { env: { ...baseEnv, SUPABASE_URL: TEST }, encoding: "utf8", timeout: 30000 });
  const out = (r.stderr || "") + (r.stdout || "");
  assert.equal(r.status, 0, out);
  assert.match(out, /OBS null/);
  assert.doesNotMatch(out, /NET /);
});

fs.rmSync(blockJs, { force: true });
fs.rmSync(blockPy, { recursive: true, force: true });
console.log("RESULT", pass + "/" + (pass + fail));
process.exitCode = fail ? 1 : 0;
