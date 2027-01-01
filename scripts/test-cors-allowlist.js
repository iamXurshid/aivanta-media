"use strict";
// Main-based variant (fix/cors-allowlist-main): Super Admin endpoints exist only on PR #324 and are not part of main.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const PROD = "https://aivanta-news.netlify.app";
const PREVIEW = "https://deploy-preview-335--aivanta-news.netlify.app";
for (const k of Object.keys(process.env)) {
  if (/SUPABASE|AIVANTA|NETLIFY|AWS_LAMBDA|STRIPE|SUPER_ADMIN/.test(k)) delete process.env[k];
}
process.env.AIVANTA_RUNTIME_CONTEXT = "production";
process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "local-test-only";
process.env.AIVANTA_ALLOWED_ORIGIN = "*";
process.env.URL = PROD;
global.fetch = async () => { throw new Error("Network access is forbidden in this test."); };

const cors = require("../netlify/functions/_shared/cors");
const shared = require("../netlify/functions/_shared/aivanta");
const { withRuntimeGuard } = require("../netlify/functions/_shared/runtime-supabase-guard");

function production() {
  process.env.AIVANTA_RUNTIME_CONTEXT = "production";
  process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
}
function preview() {
  process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
  process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
}
const handler = withRuntimeGuard(async event => {
  await new Promise(r => setTimeout(r, Number(event.delay || 0)));
  return shared.json(200, { ok: true });
});
const ev = (origin, extra = {}) => ({
  httpMethod: "POST",
  headers: origin === undefined ? {} : { Origin: origin },
  ...extra
});

test("production origin is echoed exactly without credentialed CORS", async () => {
  production();
  for (const adminFlag of [false]) {
    const r = await handler(ev(PROD, { admin: adminFlag }));
    assert.equal(r.headers["Access-Control-Allow-Origin"], PROD);
    assert.match(r.headers.Vary, /Origin/);
    assert.equal(r.headers["Access-Control-Allow-Credentials"], undefined);
  }
});

test("untrusted, malformed, suffix and absent origins receive no CORS permission", async () => {
  preview();
  for (const origin of [undefined, "", "null", "*", "https://evil.example",
    "http://aivanta-news.netlify.app", PROD + ".evil.example", PROD + "/",
    "https://deploy-preview-1--aivanta-news.netlify.app.evil.example",
    "https://deploy-preview-x--aivanta-news.netlify.app",
    "https://deploy-preview-1--other-site.netlify.app",
    "http://localhost.evil.example:8888", "http://localhost:99999"]) {
    const r = await handler(ev(origin));
    assert.equal(r.headers["Access-Control-Allow-Origin"], undefined, String(origin));
    assert.equal(r.statusCode, 200);
  }
});

test("deploy previews are allowed only on preview runtime", async () => {
  preview();
  assert.equal((await handler(ev(PREVIEW))).headers["Access-Control-Allow-Origin"], PREVIEW);
  production();
  assert.equal((await handler(ev(PREVIEW))).headers["Access-Control-Allow-Origin"], undefined);
  const sharedProductionConfig = ev(PREVIEW);
  sharedProductionConfig.headers.host = "deploy-preview-335--aivanta-news.netlify.app";
  process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
  assert.equal((await handler(sharedProductionConfig)).headers["Access-Control-Allow-Origin"], PREVIEW);
});

test("localhost origins are allowed only for local development", async () => {
  production();
  assert.equal((await handler(ev("http://localhost:8888"))).headers["Access-Control-Allow-Origin"], undefined);
  preview();
  assert.equal((await handler(ev("http://localhost:8888"))).headers["Access-Control-Allow-Origin"], undefined);
  for (const origin of ["http://localhost:8888", "http://localhost", "http://127.0.0.1:3000"]) {
    const e = ev(origin);
    e.headers.host = "localhost:8888";
    assert.equal((await handler(e)).headers["Access-Control-Allow-Origin"], origin);
  }
});

test("concurrent requests keep separate origins", async () => {
  preview();
  const origins = [PROD, PREVIEW, "https://evil.example", PROD, PREVIEW];
  const results = await Promise.all(origins.map((o, i) => handler(ev(o, { delay: (5 - i) * 3 }))));
  results.forEach((r, i) => assert.equal(r.headers["Access-Control-Allow-Origin"],
    origins[i] === "https://evil.example" ? undefined : origins[i]));
  assert.equal(shared.json(200, {}).headers["Access-Control-Allow-Origin"], undefined);
});

test("wildcard overrides and credential headers cannot escape the wrapper", async () => {
  production();
  const original = { "access-control-allow-origin": "*", "Access-Control-Allow-Credentials": "true", Vary: "Accept-Encoding" };
  const h = withRuntimeGuard(async () => ({ statusCode: 200, headers: original,
    multiValueHeaders: { "Access-Control-Allow-Origin": ["*"] }, body: "" }));
  const r = await h(ev(PROD));
  assert.equal(r.headers["Access-Control-Allow-Origin"], PROD);
  assert.equal(r.headers["Access-Control-Allow-Credentials"], undefined);
  assert.equal(r.headers.Vary, "Accept-Encoding, Origin");
  assert.deepEqual(r.multiValueHeaders, {});
  assert.equal(original["access-control-allow-origin"], "*");
});

test("server webhooks still verify signatures and succeed without an Origin", async () => {
  production();
  process.env.STRIPE_WEBHOOK_SECRET = "local-webhook-test";
  const stripe = require("../netlify/functions/stripe-webhook").handler;
  const body = JSON.stringify({ type: "test.ignored" });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET).update(t + "." + body).digest("hex");
  for (const origin of [undefined, "https://provider.example"]) {
    const e = ev(origin, { body });
    e.headers["stripe-signature"] = "t=" + t + ",v1=" + sig;
    const r = await stripe(e);
    assert.equal(r.statusCode, 200);
    assert.equal(JSON.parse(r.body).received, true);
    const bad = await stripe(ev(origin, { body }));
    assert.equal(bad.statusCode, 400);
  }
});

test("OAuth callback redirects remain unchanged", async () => {
  production();
  const callback = require("../netlify/functions/social-oauth-callback").handler;
  const r = await callback({ httpMethod: "GET", headers: {}, queryStringParameters: { error: "access_denied" } });
  assert.equal(r.statusCode, 302);
  assert.equal(r.headers.Location, PROD + "/marketing-connections.html?social=denied");
});

test("exported admin and user endpoints use the allowlist for preflight", async () => {
  production();
  for (const name of ["admin-subscription-management", "click-payment", "social-account-manager", "marketing-publisher"]) {
    const h = require("../netlify/functions/" + name).handler;
    const ok = await h({ httpMethod: "OPTIONS", headers: { origin: PROD } });
    const bad = await h({ httpMethod: "OPTIONS", headers: { origin: "https://evil.example" } });
    assert.ok(ok.statusCode < 300, name + " " + ok.statusCode);
    assert.equal(ok.headers["Access-Control-Allow-Origin"], PROD, name);
    assert.equal(bad.headers["Access-Control-Allow-Origin"], undefined, name);
  }
});

test("runtime guard errors include CORS only for allowed origins", async () => {
  production();
  const original = console.error;
  console.error = () => {};
  try {
    const e = ev(PREVIEW);
    e.headers.host = "deploy-preview-335--aivanta-news.netlify.app";
    const r = await handler(e);
    assert.equal(r.statusCode, 503);
    assert.equal(r.headers["Access-Control-Allow-Origin"], PREVIEW);
    const bad = await handler({ httpMethod: "GET", headers: { origin: "https://evil.example", host: e.headers.host } });
    assert.equal(bad.statusCode, 503);
    assert.equal(bad.headers["Access-Control-Allow-Origin"], undefined);
  } finally { console.error = original; }
});

test("all CORS-emitting function modules are wrapped by the runtime guard", () => {
  const dir = path.join(__dirname, "../netlify/functions");
  const cache = new Map();
  function source(file) {
    if (!cache.has(file)) cache.set(file, fs.readFileSync(file, "utf8"));
    return cache.get(file);
  }
  function emits(file, seen = new Set()) {
    if (seen.has(file)) return false;
    seen.add(file);
    const s = source(file);
    if (path.basename(file) === "cors.js") return false;
    if (file === path.join(dir, "_shared/aivanta.js")) return true;
    for (const m of s.matchAll(/require\(["'](\.[^"']+)["']\)/g)) {
      const base = path.resolve(path.dirname(file), m[1]);
      const found = [base, base + ".js"].find(p => fs.existsSync(p) && fs.statSync(p).isFile());
      if (found && emits(found, seen)) return true;
    }
    return false;
  }
  let count = 0;
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith(".js"))) {
    const file = path.join(dir, name);
    if (!emits(file)) continue;
    count++;
    assert.match(source(file), /exports\.handler\s*=\s*(?:withObservability\([^,]+,\s*)?withRuntimeGuard\(/, name);
  }
  assert.ok(count >= 55);
  production();
  assert.equal(cors.isAllowedOrigin("*"), false);
});
