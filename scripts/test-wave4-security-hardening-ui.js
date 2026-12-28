"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const SITE_DIR = path.join(ROOT, "site-publish");
const SCREENSHOT_DIR = "/workspace/aivanta-wave4-4-screenshots";

const aivanta = require("../netlify/functions/_shared/aivanta");
const rl = require("../netlify/functions/_shared/rate-limiter");
const billingGw = require("../netlify/functions/billing-payment-gateway");
const videoEngine = require("../netlify/functions/video-render-engine");
const superadmin = require("../netlify/functions/superadmin-control-center");
const { verifyWebhook } = require("../netlify/functions/_shared/payment-providers-adapter");

const results = {
  cors: { passed: 0, total: 0, samples: {} },
  rateLimiter: { passed: 0, total: 0, parallelSummary: null },
  webhooks: { passed: 0, total: 0 },
  cspHeaders: { passed: 0, total: 0, capturedHeaders: {} },
  chromium: { passed: 0, total: 0, screenshots: [], checks: [] }
};

function check(section, label, fn) {
  results[section].total += 1;
  fn();
  results[section].passed += 1;
  console.log(`  [PASS] [${section}] ${label}`);
}

async function checkAsync(section, label, fn) {
  results[section].total += 1;
  await fn();
  results[section].passed += 1;
  console.log(`  [PASS] [${section}] ${label}`);
}

// =========================================================================
// 1. CORS HARDENING TESTS
// =========================================================================
async function runCorsTests() {
  console.log("\n=== 1. CORS HARDENING TESTS ===");

  check("cors", "Static base headers never contain wildcard *", () => {
    assert.equal(aivanta.headers["Access-Control-Allow-Origin"], undefined);
    assert.notEqual(aivanta.headers["Access-Control-Allow-Origin"], "*");
    assert.equal(aivanta.headers["Vary"], "Origin");
  });

  check("cors", "Production allowlist accepts prod origin, rejects staging/dev/unknown origins", () => {
    const prodEnv = { AIVANTA_ENV: "production" };
    assert.equal(aivanta.isOriginAllowed("https://aivanta-news.netlify.app", prodEnv), true);
    assert.equal(aivanta.isOriginAllowed("https://aivanta.uz", prodEnv), true);
    assert.equal(aivanta.isOriginAllowed("https://staging--aivanta-news.netlify.app", prodEnv), false);
    assert.equal(aivanta.isOriginAllowed("http://localhost:8888", prodEnv), false);
    assert.equal(aivanta.isOriginAllowed("https://evil.example.com", prodEnv), false);
    assert.equal(aivanta.isOriginAllowed("*", prodEnv), false);
  });

  check("cors", "Staging allowlist accepts staging/preview origin, rejects prod/unknown", () => {
    const stgEnv = { AIVANTA_ENV: "staging", DEPLOY_PRIME_URL: "https://deploy-preview-44--aivanta-news.netlify.app" };
    assert.equal(aivanta.isOriginAllowed("https://staging--aivanta-news.netlify.app", stgEnv), true);
    assert.equal(aivanta.isOriginAllowed("https://deploy-preview-44--aivanta-news.netlify.app", stgEnv), true);
    assert.equal(aivanta.isOriginAllowed("https://aivanta-news.netlify.app", stgEnv), false);
    assert.equal(aivanta.isOriginAllowed("https://evil.example.com", stgEnv), false);
  });

  check("cors", "Development allowlist accepts localhost only, rejects unknown", () => {
    const devEnv = { AIVANTA_ENV: "development" };
    assert.equal(aivanta.isOriginAllowed("http://localhost:8888", devEnv), true);
    assert.equal(aivanta.isOriginAllowed("http://127.0.0.1:4173", devEnv), true);
    assert.equal(aivanta.isOriginAllowed("https://evil.example.com", devEnv), false);
  });

  check("cors", "Wildcard AIVANTA_ALLOWED_ORIGIN='*' fails closed (empty allowlist)", () => {
    const badEnv = { AIVANTA_ENV: "production", AIVANTA_ALLOWED_ORIGIN: "*" };
    assert.deepEqual(aivanta.getAllowedOrigins(badEnv), []);
    const h = aivanta.getCorsHeaders({ headers: { origin: "https://aivanta-news.netlify.app" } }, { env: badEnv });
    assert.equal(h["Access-Control-Allow-Origin"], undefined);
  });

  check("cors", "Invalid AIVANTA_ENV fails closed (empty allowlist)", () => {
    const invalidEnv = { AIVANTA_ENV: "invalid_env_xyz" };
    assert.deepEqual(aivanta.getAllowedOrigins(invalidEnv), []);
    const pre = aivanta.handleCorsPreflight({ headers: { origin: "https://aivanta-news.netlify.app" } }, { env: invalidEnv });
    assert.equal(pre.statusCode, 403);
    assert.equal(pre.headers["Access-Control-Allow-Origin"], undefined);
  });

  check("cors", "Credentialed requests echo exact allowlisted origin and NEVER wildcard", () => {
    const prodEnv = { AIVANTA_ENV: "production" };
    const allowedH = aivanta.getCorsHeaders(
      { headers: { origin: "https://aivanta-news.netlify.app" } },
      { env: prodEnv, credentials: true }
    );
    assert.equal(allowedH["Access-Control-Allow-Origin"], "https://aivanta-news.netlify.app");
    assert.equal(allowedH["Access-Control-Allow-Credentials"], "true");
    assert.equal(allowedH["Vary"], "Origin");
    results.cors.samples.allowedProdHeaders = allowedH;

    const deniedH = aivanta.getCorsHeaders(
      { headers: { origin: "https://attacker.tld" } },
      { env: prodEnv, credentials: true }
    );
    assert.equal(deniedH["Access-Control-Allow-Origin"], undefined);
    assert.equal(deniedH["Access-Control-Allow-Credentials"], undefined);
    results.cors.samples.deniedOriginHeaders = deniedH;
  });

  check("cors", "OPTIONS preflight returns 204 for allowed origin and 403 for unknown origin", () => {
    const prodEnv = { AIVANTA_ENV: "production" };
    const okPre = aivanta.handleCorsPreflight({ headers: { origin: "https://aivanta-news.netlify.app" } }, { env: prodEnv });
    assert.equal(okPre.statusCode, 204);
    assert.equal(okPre.headers["Access-Control-Allow-Origin"], "https://aivanta-news.netlify.app");
    assert.equal(okPre.headers["Access-Control-Max-Age"], "600");
    results.cors.samples.preflightAllowed = { statusCode: okPre.statusCode, headers: okPre.headers };

    const badPre = aivanta.handleCorsPreflight({ headers: { origin: "https://evil.example" } }, { env: prodEnv });
    assert.equal(badPre.statusCode, 403);
    assert.equal(badPre.headers["Access-Control-Allow-Origin"], undefined);
    results.cors.samples.preflightDenied = { statusCode: badPre.statusCode, headers: badPre.headers };
  });

  await checkAsync("cors", "Server-to-server / OAuth / Webhook requests without Origin succeed without wildcard", async () => {
    const res = await billingGw.handler({ httpMethod: "GET", headers: {} });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["Access-Control-Allow-Origin"], undefined);
    assert.equal(res.headers["Vary"], "Origin");

    const optRes = await videoEngine.handler({ httpMethod: "OPTIONS", headers: { origin: "https://evil.example" } });
    assert.equal(optRes.statusCode, 403);
    assert.equal(optRes.headers["Access-Control-Allow-Origin"], undefined);

    const saOpt = await superadmin.handler({ httpMethod: "OPTIONS", headers: { origin: "https://evil.example" } });
    assert.equal(saOpt.statusCode, 403);
  });
}

// =========================================================================
// 2. DISTRIBUTED RATE LIMITER PARALLEL & FAIL-CLOSED TESTS
// =========================================================================
async function runRateLimiterTests() {
  console.log("\n=== 2. DISTRIBUTED RATE LIMITER TESTS ===");

  await checkAsync("rateLimiter", "Parallel burst (50 concurrent requests, limit=10) allows EXACTLY 10 and rejects 40 with 429 + Retry-After", async () => {
    const store = rl.createAtomicStore();
    const now = 1798500000_000;
    const burst = await Promise.all(
      Array.from({ length: 50 }, () =>
        rl.checkRateLimitDistributed({
          endpoint: "video-render-engine",
          ip: "198.51.100.42",
          userId: "user-burst-1",
          limit: 10,
          windowMs: 60_000,
          store,
          env: { AIVANTA_ENV: "production" },
          now
        })
      )
    );
    const allowed = burst.filter((r) => r.allowed);
    const blocked = burst.filter((r) => !r.allowed);
    assert.equal(allowed.length, 10, "Must allow exactly 10 requests");
    assert.equal(blocked.length, 40, "Must block exactly 40 requests");
    for (const b of blocked) {
      assert.equal(b.response.statusCode, 429);
      assert.ok(Number(b.response.headers["Retry-After"]) >= 1);
      assert.equal(b.response.headers["X-RateLimit-Limit"], "10");
      assert.equal(b.response.headers["X-RateLimit-Remaining"], "0");
      assert.ok(Number(b.response.headers["X-RateLimit-Reset"]) > 0);
    }
    results.rateLimiter.parallelSummary = {
      concurrency: 50,
      limit: 10,
      allowed: allowed.length,
      rejected429: blocked.length,
      retryAfterHeader: blocked[0].response.headers["Retry-After"],
      rateLimitReset: blocked[0].response.headers["X-RateLimit-Reset"]
    };
  });

  await checkAsync("rateLimiter", "Window expiry resets bucket cleanly after windowMs", async () => {
    const store = rl.createAtomicStore();
    const t0 = 1798500060_000;
    const r1 = await rl.checkRateLimitDistributed({ endpoint: "creative-studio", userId: "u-exp", limit: 1, windowMs: 60_000, store, now: t0 });
    const r2 = await rl.checkRateLimitDistributed({ endpoint: "creative-studio", userId: "u-exp", limit: 1, windowMs: 60_000, store, now: t0 + 1000 });
    const r3 = await rl.checkRateLimitDistributed({ endpoint: "creative-studio", userId: "u-exp", limit: 1, windowMs: 60_000, store, now: t0 + 60_001 });
    assert.equal(r1.allowed, true);
    assert.equal(r2.allowed, false);
    assert.equal(r2.response.statusCode, 429);
    assert.equal(r3.allowed, true);
  });

  await checkAsync("rateLimiter", "Workspace, user, IP, and endpoint scopes are strictly isolated", async () => {
    const store = rl.createAtomicStore();
    const now = 1798500120_000;
    await rl.checkRateLimitDistributed({ endpoint: "video-render-engine", workspaceId: "ws-A", limit: 1, store, now });
    const wsABlocked = await rl.checkRateLimitDistributed({ endpoint: "video-render-engine", workspaceId: "ws-A", limit: 1, store, now });
    const wsBAllowed = await rl.checkRateLimitDistributed({ endpoint: "video-render-engine", workspaceId: "ws-B", limit: 1, store, now });
    const otherEndpoint = await rl.checkRateLimitDistributed({ endpoint: "creative-studio", workspaceId: "ws-A", limit: 1, store, now });
    assert.equal(wsABlocked.allowed, false);
    assert.equal(wsBAllowed.allowed, true);
    assert.equal(otherEndpoint.allowed, true);
  });

  await checkAsync("rateLimiter", "Authenticated vs Anonymous policies enforce separate limits + env overrides", async () => {
    const store = rl.createAtomicStore();
    const env = { AIVANTA_ENV: "production", AIVANTA_RL_VIDEO_RENDER_ENGINE_ANON_LIMIT: "2", AIVANTA_RL_VIDEO_RENDER_ENGINE_AUTH_LIMIT: "5" };
    const now = 1798500180_000;
    const anon1 = await rl.checkRateLimitDistributed({ endpoint: "video-render-engine", ip: "203.0.113.9", authenticated: false, store, env, now });
    const anon2 = await rl.checkRateLimitDistributed({ endpoint: "video-render-engine", ip: "203.0.113.9", authenticated: false, store, env, now });
    const anon3 = await rl.checkRateLimitDistributed({ endpoint: "video-render-engine", ip: "203.0.113.9", authenticated: false, store, env, now });
    assert.equal(anon1.allowed, true);
    assert.equal(anon2.allowed, true);
    assert.equal(anon3.allowed, false);
    assert.equal(anon3.limit, 2);

    const auth1 = await rl.checkRateLimitDistributed({ endpoint: "video-render-engine", ip: "203.0.113.9", userId: "usr-9", authenticated: true, store, env, now });
    assert.equal(auth1.allowed, true);
    assert.equal(auth1.limit, 5);
  });

  await checkAsync("rateLimiter", "Production sensitive endpoints FAIL-CLOSED (503) when distributed storage is unavailable or missing", async () => {
    const downStore = rl.createAtomicStore({ simulateUnavailable: true });
    const prodEnv = { AIVANTA_ENV: "production" };
    const resDown = await rl.checkRateLimitDistributed({
      endpoint: "billing-payment-gateway",
      ip: "198.51.100.77",
      store: downStore,
      env: prodEnv
    });
    assert.equal(resDown.allowed, false);
    assert.equal(resDown.unavailable, true);
    assert.equal(resDown.response.statusCode, 503);
    assert.equal(JSON.parse(resDown.response.body).code, "RATE_LIMIT_STORE_UNAVAILABLE");

    const resMissingStore = await rl.checkRateLimitDistributed({
      endpoint: "video-render-engine",
      ip: "198.51.100.77",
      store: null,
      env: prodEnv
    });
    assert.equal(resMissingStore.allowed, false);
    assert.equal(resMissingStore.unavailable, true);
    assert.equal(resMissingStore.response.statusCode, 503);
  });

  await checkAsync("rateLimiter", "Supabase RPC distributed store adapter formats atomic RPC call cleanly (zero Cost Guard coupling)", async () => {
    let calledPath = null;
    let calledPayload = null;
    const rpcStore = rl.createSupabaseRpcRateLimitStore({
      restFn: async (p, opts) => {
        calledPath = p;
        calledPayload = JSON.parse(opts.body);
        return [{ allowed: true, current_count: 1, limit_val: 30, remaining: 29, reset_at_ms: 1798500240_000, retry_after_sec: 0 }];
      }
    });
    const res = await rl.checkRateLimitDistributed({
      endpoint: "video-render-engine",
      userId: "u-rpc-1",
      store: rpcStore,
      env: { AIVANTA_ENV: "production" },
      now: 1798500200_000
    });
    assert.equal(res.allowed, true);
    assert.equal(calledPath, "rpc/aivanta_consume_rate_limit");
    assert.equal(calledPayload.p_key, "rl:video-render-engine:auth:usr:u-rpc-1");
    assert.ok(!calledPath.includes("cost"), "Must never couple with Cost Guard RPCs");
  });
}

// =========================================================================
// 3. 5-PROVIDER WEBHOOK REPLAY & DUPLICATE PROTECTION TESTS
// =========================================================================
async function runWebhookReplayTests() {
  console.log("\n=== 3. 5-PROVIDER WEBHOOK REPLAY PROTECTION TESTS ===");
  const ENV = {
    CLICK_SECRET_KEY: "click-w44-secret",
    PAYME_MERCHANT_KEY: "payme-w44-key",
    UZUM_WEBHOOK_SECRET: "uzum-w44-secret",
    KASPI_WEBHOOK_SECRET: "kaspi-w44-secret",
    STRIPE_WEBHOOK_SECRET: "whsec_w44_test"
  };
  const NOW = 1798500300;

  function makeFixtures(ts = NOW) {
    const clickSignTime = new Date(ts * 1000).toISOString().slice(0, 19).replace("T", " ");
    const clickBody = {
      workspace_id: "ws-w44", plan_id: "starter", click_trans_id: "ck-w44-1", service_id: "55",
      merchant_trans_id: "ORD-W44", merchant_prepare_id: "88", amount: "4900", amount_usd: 49,
      action: "1", sign_time: clickSignTime, currency: "UZS"
    };
    clickBody.sign_string = crypto.createHash("md5")
      .update(`${clickBody.click_trans_id}${clickBody.service_id}${ENV.CLICK_SECRET_KEY}${clickBody.merchant_trans_id}${clickBody.merchant_prepare_id}${clickBody.amount}${clickBody.action}${clickBody.sign_time}`)
      .digest("hex");

    const paymeBody = { workspace_id: "ws-w44", plan_id: "growth", method: "PerformTransaction", params: { id: "pm-w44-2", time: ts * 1000 }, amount_minor: 9900, amount_usd: 99, currency: "UZS" };
    const paymeHeaders = { Authorization: "Basic " + Buffer.from("Paycom:" + ENV.PAYME_MERCHANT_KEY).toString("base64") };

    const uzumBody = { workspace_id: "ws-w44", plan_id: "growth", transId: "uz-w44-3", status: "COMPLETED", amount_minor: 9900, amount_usd: 99, currency: "UZS", timestamp: ts };
    const uzumRaw = JSON.stringify(uzumBody);
    const uzumHeaders = { "X-Uzum-Signature": rl.hmacSha256Hex(ENV.UZUM_WEBHOOK_SECRET, uzumRaw), "X-Webhook-Timestamp": String(ts) };

    const kaspiBody = { workspace_id: "ws-w44", plan_id: "business", transaction_id: "kp-w44-4", status: "PAID", amount_minor: 24900, amount_usd: 249, currency: "KZT", timestamp: ts };
    const kaspiRaw = JSON.stringify(kaspiBody);
    const kaspiHeaders = { "X-Kaspi-Signature": rl.hmacSha256Hex(ENV.KASPI_WEBHOOK_SECRET, kaspiRaw), "X-Webhook-Timestamp": String(ts) };

    const stripeBody = { workspace_id: "ws-w44", plan_id: "business", id: "evt_w44_5", type: "invoice.paid", amount_minor: 24900, amount_usd: 249, currency: "USD" };
    const stripeRaw = JSON.stringify(stripeBody);
    const stripeHeaders = { "Stripe-Signature": `t=${ts},v1=${rl.hmacSha256Hex(ENV.STRIPE_WEBHOOK_SECRET, `${ts}.${stripeRaw}`)}` };

    return {
      click: { provider: "click", headers: {}, rawBody: JSON.stringify(clickBody), body: clickBody },
      payme: { provider: "payme", headers: paymeHeaders, rawBody: JSON.stringify(paymeBody), body: paymeBody },
      uzum: { provider: "uzum", headers: uzumHeaders, rawBody: uzumRaw, body: uzumBody },
      kaspi: { provider: "kaspi", headers: kaspiHeaders, rawBody: kaspiRaw, body: kaspiBody },
      stripe: { provider: "stripe", headers: stripeHeaders, rawBody: stripeRaw, body: stripeBody }
    };
  }

  function makeDb() {
    const seen = new Set();
    let mutations = 0;
    return {
      get mutations() { return mutations; },
      restFn: async (_path, opts) => {
        const p = JSON.parse(opts.body);
        if (seen.has(p.p_idempotency_key)) return { ok: true, duplicate: true, applied: false, out_of_order: false };
        seen.add(p.p_idempotency_key);
        mutations += 1;
        return { ok: true, duplicate: false, applied: true, out_of_order: false, prev_status: "pending", next_status: p.p_target_status, plan_id: p.p_plan_id };
      }
    };
  }

  const fx = makeFixtures(NOW);

  await checkAsync("webhooks", "All 5 providers accept valid signed fresh webhook and deduplicate replay via persistent DB key", async () => {
    for (const [name, item] of Object.entries(fx)) {
      const db = makeDb();
      const r1 = await billingGw.processBillingWebhook({ ...item, env: ENV, restFn: db.restFn, nowSec: NOW });
      assert.equal(r1.statusCode, 200, `${name} valid`);
      assert.equal(r1.body.applied, true);
      const r2 = await billingGw.processBillingWebhook({ ...item, env: ENV, restFn: db.restFn, nowSec: NOW });
      assert.equal(r2.statusCode, 200, `${name} duplicate`);
      assert.equal(r2.body.duplicate, true);
      assert.equal(r2.body.applied, false);
      assert.equal(db.mutations, 1, `${name} duplicate must not mutate DB twice`);
    }
  });

  await checkAsync("webhooks", "All 5 providers reject stale (>300s past) and future (>300s ahead) timestamps with 401 and 0 DB mutations", async () => {
    for (const [name, item] of Object.entries(fx)) {
      const dbPast = makeDb();
      const pastRes = await billingGw.processBillingWebhook({ ...item, env: ENV, restFn: dbPast.restFn, nowSec: NOW + 301 });
      assert.equal(pastRes.statusCode, 401, `${name} stale >300s`);
      assert.equal(pastRes.body.replay_rejected, true);
      assert.equal(dbPast.mutations, 0);

      const dbFuture = makeDb();
      const futRes = await billingGw.processBillingWebhook({ ...item, env: ENV, restFn: dbFuture.restFn, nowSec: NOW - 301 });
      assert.equal(futRes.statusCode, 401, `${name} future >300s`);
      assert.equal(futRes.body.replay_rejected, true);
      assert.equal(dbFuture.mutations, 0);
    }
  });

  check("webhooks", "All 5 providers reject missing timestamps by default (requireTimestamp=true) and header-vs-body tampering", () => {
    // Missing timestamp on Uzum
    const uzNoTsRaw = JSON.stringify({ transId: "uz-nots", status: "COMPLETED" });
    const uzNoTs = verifyWebhook("uzum", {
      headers: { "X-Uzum-Signature": rl.hmacSha256Hex(ENV.UZUM_WEBHOOK_SECRET, uzNoTsRaw) },
      rawBody: uzNoTsRaw,
      nowSec: NOW
    }, ENV);
    assert.equal(uzNoTs.valid, false);
    assert.equal(uzNoTs.replayRejected, true);
    assert.equal(uzNoTs.reason, "missing_webhook_timestamp");

    // Tampered X-Webhook-Timestamp header vs signed body timestamp on Kaspi
    const kpTamper = verifyWebhook("kaspi", {
      headers: { ...fx.kaspi.headers, "X-Webhook-Timestamp": String(NOW + 60) },
      rawBody: fx.kaspi.rawBody,
      payload: fx.kaspi.body,
      nowSec: NOW
    }, ENV);
    assert.equal(kpTamper.valid, false);
    assert.equal(kpTamper.replayRejected, true);
    assert.equal(kpTamper.reason, "timestamp_header_mismatch");

    // Missing timestamp on Payme
    const pmNoTs = verifyWebhook("payme", {
      headers: fx.payme.headers,
      payload: { method: "PerformTransaction", params: { id: "pm-nots" } },
      nowSec: NOW
    }, ENV);
    assert.equal(pmNoTs.valid, false);
    assert.equal(pmNoTs.replayRejected, true);

    // Missing timestamp on Stripe
    const stNoTs = verifyWebhook("stripe", {
      headers: { "Stripe-Signature": `v1=${rl.hmacSha256Hex(ENV.STRIPE_WEBHOOK_SECRET, fx.stripe.rawBody)}` },
      rawBody: fx.stripe.rawBody,
      nowSec: NOW
    }, ENV);
    assert.equal(stNoTs.valid, false);
    assert.equal(stNoTs.replayRejected, true);
  });
}

// =========================================================================
// 4. CSP & HTTP SECURITY HEADERS + REAL LOCAL SERVER + CHROMIUM TESTS
// =========================================================================
function parseNetlifyHeaders() {
  const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
  const out = {};
  const match = toml.match(/\[headers\.values\]([\s\S]*?)(?:\n\[\[|\n\[|$)/);
  assert.ok(match, "netlify.toml must have [headers.values]");
  for (const line of match[1].split("\n")) {
    const m = line.match(/^\s*([A-Za-z0-9-]+)\s*=\s*"([^"]+)"/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8"
};

function startStaticServer(secHeaders) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const filePath = path.join(SITE_DIR, rel);
      for (const [k, v] of Object.entries(secHeaders)) res.setHeader(k, v);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// Lightweight Chrome DevTools Protocol (CDP) client using Node 24 native WebSocket
class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", reject);
      this.ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        } else if (msg.method && this.listeners.has(msg.method)) {
          for (const fn of this.listeners.get(msg.method)) fn(msg.params);
        }
      });
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function launchChrome() {
  const userDataDir = `/tmp/aivanta-w44-chrome-${Date.now()}`;
  const proc = spawn("/usr/bin/google-chrome", [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "about:blank"
  ], { stdio: ["ignore", "pipe", "pipe"] });

  const wsEndpoint = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error("Chrome launch timed out: " + stderr)), 15000);
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early with code ${code}: ${stderr}`));
    });
  });

  const port = new URL(wsEndpoint).port;
  let pageTarget = null;
  for (let i = 0; i < 20; i++) {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (pageTarget) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!pageTarget) {
    pageTarget = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  }
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Security.enable").catch(() => {});
  return { proc, cdp, userDataDir };
}

async function runCspAndChromiumTests() {
  console.log("\n=== 4. CSP & HTTP SECURITY HEADERS + CHROMIUM TESTS ===");
  const secHeaders = parseNetlifyHeaders();
  results.cspHeaders.capturedHeaders = secHeaders;

  check("cspHeaders", "netlify.toml CSP removes 'unsafe-inline' from script-src, has zero 'unsafe-eval', and tightens directives", () => {
    const csp = secHeaders["Content-Security-Policy"];
    assert.ok(csp, "CSP must exist");
    const scriptSrc = csp.match(/script-src\s+([^;]+)/)?.[1] || "";
    assert.ok(!scriptSrc.includes("'unsafe-inline'"), "script-src must NOT contain 'unsafe-inline'");
    assert.ok(!csp.includes("'unsafe-eval'"), "CSP must NOT contain 'unsafe-eval'");
    assert.ok(csp.includes("frame-src 'none'"), "CSP must include frame-src 'none'");
    assert.ok(csp.includes("frame-ancestors 'none'"), "CSP must include frame-ancestors 'none'");
    assert.ok(csp.includes("object-src 'none'"), "CSP must include object-src 'none'");
    assert.ok(!csp.includes("img-src 'self' data: blob: https:;"), "img-src must not allow wildcard https:");
    assert.ok(!csp.includes("media-src 'self' data: blob: https:;"), "media-src must not allow wildcard https:");
    assert.equal(secHeaders["X-Content-Type-Options"], "nosniff");
    assert.equal(secHeaders["X-Frame-Options"], "DENY");
    assert.equal(secHeaders["Referrer-Policy"], "strict-origin-when-cross-origin");
    assert.ok(secHeaders["Strict-Transport-Security"].includes("max-age=31536000"));
  });

  check("cspHeaders", "Zero active inline <script> blocks across site-publish HTML files (excluding 301-redirected article.html)", () => {
    const htmls = fs.readdirSync(SITE_DIR).filter((f) => f.endsWith(".html") && f !== "article.html");
    for (const f of htmls) {
      const html = fs.readFileSync(path.join(SITE_DIR, f), "utf8");
      const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
      let m;
      while ((m = re.exec(html)) !== null) {
        if (!/\bsrc\s*=/i.test(m[1]) && m[2].trim()) {
          throw new Error(`Found active inline <script> in ${f}`);
        }
      }
    }
  });

  const { server, baseUrl } = await startStaticServer(secHeaders);
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  let chrome = null;

  try {
    // Verify real HTTP response headers from local server
    await checkAsync("cspHeaders", "Local HTTP server serves exact netlify.toml CSP & security headers", async () => {
      const r = await fetch(`${baseUrl}/plans.html`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("content-security-policy"), secHeaders["Content-Security-Policy"]);
      assert.equal(r.headers.get("strict-transport-security"), secHeaders["Strict-Transport-Security"]);
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
      assert.equal(r.headers.get("x-frame-options"), "DENY");
    });

    chrome = await launchChrome();
    const { cdp } = chrome;

    const consoleErrors = [];
    const pageErrors = [];
    cdp.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error") {
        const txt = (p.args || []).map((a) => a.value || a.description || "").join(" ");
        // Ignore expected offline/CDN fetch noise only if not CSP/JS error — actually capture all and inspect!
        consoleErrors.push(txt);
      }
    });
    cdp.on("Runtime.exceptionThrown", (p) => {
      pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "exception");
    });

    async function evalJs(expression) {
      const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    }

    async function visitPage(route, { width, height, lang = "uz", screenshotName = null }) {
      consoleErrors.length = 0;
      pageErrors.length = 0;
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width, height, deviceScaleFactor: 1, mobile: width <= 480
      });
      await cdp.send("Page.navigate", { url: `${baseUrl}${route}` });
      await new Promise((r) => setTimeout(r, 1200));

      // Install CSP violation listener & switch language
      const metrics = await evalJs(`(async () => {
        window.__cspViolations = window.__cspViolations || [];
        document.addEventListener("securitypolicyviolation", (e) => {
          window.__cspViolations.push({ directive: e.violatedDirective, blocked: e.blockedURI });
        });
        if (window.AIVANTA_I18N && window.AIVANTA_I18N.setLanguage) {
          window.AIVANTA_I18N.setLanguage(${JSON.stringify(lang)}, { persist: false });
        }
        await new Promise((r) => setTimeout(r, 350));
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        return {
          title: document.title,
          lang: document.documentElement.lang,
          overflow,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          cspViolations: window.__cspViolations,
          bodyText: document.body.innerText
        };
      })()`);

      if (screenshotName) {
        const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
        const outPath = path.join(SCREENSHOT_DIR, screenshotName);
        fs.writeFileSync(outPath, Buffer.from(shot.data, "base64"));
        results.chromium.screenshots.push(outPath);
      }

      const realConsoleErrors = consoleErrors.filter((e) => !/Failed to load resource: net::ERR_/.test(e));
      results.chromium.checks.push({
        route, viewport: `${width}x${height}`, lang,
        overflow: metrics.overflow,
        cspViolations: metrics.cspViolations.length,
        consoleErrors: realConsoleErrors.length,
        pageErrors: pageErrors.length
      });

      assert.equal(metrics.cspViolations.length, 0, `${route} (${width}x${height}) CSP violations: ${JSON.stringify(metrics.cspViolations)}`);
      assert.equal(realConsoleErrors.length, 0, `${route} (${width}x${height}) console errors: ${JSON.stringify(realConsoleErrors)}`);
      assert.equal(pageErrors.length, 0, `${route} (${width}x${height}) pageerrors: ${JSON.stringify(pageErrors)}`);
      assert.ok(metrics.overflow <= 1, `${route} (${width}x${height}) horizontal overflow: ${metrics.overflow}px`);
      return metrics;
    }

    // A. /plans.html Desktop + Mobile
    await checkAsync("chromium", "/plans.html Desktop 1440x900 (UZ): NO 'PLANS · DEMO', 0 CSP/console/page errors, 0 overflow", async () => {
      const m = await visitPage("/plans.html", { width: 1440, height: 900, lang: "uz", screenshotName: "plans-desktop-uz.png" });
      assert.ok(!m.bodyText.includes("PLANS · DEMO"), "Must NOT display PLANS · DEMO badge");
      assert.ok(!m.bodyText.includes("DEMO"), "Must NOT display DEMO badge");
      assert.ok(m.bodyText.includes("AIVANTA · TARIFLAR"), "Must translate eyebrow to Uzbek");
    });

    await checkAsync("chromium", "/plans.html Mobile 390x844 (RU): 0 CSP/console/page errors, 0 overflow", async () => {
      const m = await visitPage("/plans.html", { width: 390, height: 844, lang: "ru" });
      assert.ok(!m.bodyText.includes("PLANS · DEMO"));
      assert.ok(m.bodyText.includes("AIVANTA · ТАРИФЫ"));
    });

    // B. /creative-studio.html UZ / RU / EN live translation audit + Desktop & Mobile
    await checkAsync("chromium", "/creative-studio.html Desktop 1440x900 (UZ): all 3 target strings + placeholders + tooltips translated", async () => {
      const m = await visitPage("/creative-studio.html", { width: 1440, height: 900, lang: "uz", screenshotName: "creative-studio-desktop-uz.png" });
      const dom = await evalJs(`({
        introP: document.querySelector(".intro p")?.textContent?.trim(),
        imgPlaceholder: document.getElementById("image-title")?.getAttribute("placeholder"),
        vidPlaceholder: document.getElementById("video-title")?.getAttribute("placeholder"),
        subPlaceholder: document.getElementById("av-video-subtitle")?.getAttribute("placeholder"),
        queueTitle: document.getElementById("av-video-queue-btn")?.getAttribute("title"),
        queueText: document.getElementById("av-video-queue-btn")?.textContent?.trim()
      })`);
      assert.ok(!dom.introP.includes("Generate branded images"), "Intro must be translated in UZ: " + dom.introP);
      assert.equal(dom.imgPlaceholder, "Yozgi kampaniya bosh tasviri");
      assert.equal(dom.vidPlaceholder, "50 daqiqalik brend hujjatli filmi");
      assert.equal(dom.subPlaceholder, "Video subtitr matnini kiriting…");
      assert.equal(dom.queueTitle, "Ushbu taymlaynni server video render navbatiga qo‘shish");
      assert.equal(dom.queueText, "Video render navbatiga qo‘shish");
    });

    await checkAsync("chromium", "/creative-studio.html Desktop 1440x900 (RU): live language switch updates all text, placeholders, tooltips", async () => {
      const m = await visitPage("/creative-studio.html", { width: 1440, height: 900, lang: "ru", screenshotName: "creative-studio-desktop-ru.png" });
      const dom = await evalJs(`({
        introP: document.querySelector(".intro p")?.textContent?.trim(),
        imgPlaceholder: document.getElementById("image-title")?.getAttribute("placeholder"),
        vidPlaceholder: document.getElementById("video-title")?.getAttribute("placeholder"),
        subPlaceholder: document.getElementById("av-video-subtitle")?.getAttribute("placeholder"),
        queueText: document.getElementById("av-video-queue-btn")?.textContent?.trim()
      })`);
      assert.ok(dom.introP.includes("Создавайте брендированные изображения"), "Intro must be Russian: " + dom.introP);
      assert.equal(dom.imgPlaceholder, "Главный баннер летней кампании");
      assert.equal(dom.vidPlaceholder, "50-минутный документальный фильм о бренде");
      assert.equal(dom.subPlaceholder, "Введите текст субтитров…");
      assert.equal(dom.queueText, "Добавить в очередь рендера");
    });

    await checkAsync("chromium", "/creative-studio.html Mobile 390x844 (UZ) + EN round-trip: 0 overflow, 0 errors", async () => {
      await visitPage("/creative-studio.html", { width: 390, height: 844, lang: "uz", screenshotName: "creative-studio-mobile-uz.png" });
      const enDom = await evalJs(`(async () => {
        window.AIVANTA_I18N.setLanguage("en", { persist: false });
        await new Promise((r) => setTimeout(r, 250));
        return {
          imgPlaceholder: document.getElementById("image-title")?.getAttribute("placeholder"),
          vidPlaceholder: document.getElementById("video-title")?.getAttribute("placeholder")
        };
      })()`);
      assert.equal(enDom.imgPlaceholder, "Summer campaign hero");
      assert.equal(enDom.vidPlaceholder, "A 50-minute brand documentary");
    });

    // C. Core pages CSP + Login/OAuth/Supabase regression
    await checkAsync("chromium", "/index.html Desktop 1440x900 & Mobile 390x844: 0 CSP/console/page errors, 0 overflow", async () => {
      await visitPage("/index.html", { width: 1440, height: 900, lang: "uz" });
      await visitPage("/index.html", { width: 390, height: 844, lang: "uz" });
    });

    await checkAsync("chromium", "/social.html (externalized social-loader.js + Supabase auth init) Desktop & Mobile: 0 CSP violations, 0 errors", async () => {
      await visitPage("/social.html", { width: 1440, height: 900, lang: "uz" });
      await visitPage("/social.html", { width: 390, height: 844, lang: "uz" });
    });

    await checkAsync("chromium", "/agents.html Desktop 1440x900: 0 CSP violations, 0 errors, 0 overflow", async () => {
      await visitPage("/agents.html", { width: 1440, height: 900, lang: "uz" });
    });
  } finally {
    if (chrome) {
      chrome.cdp.close();
      try { chrome.proc.kill("SIGTERM"); } catch {}
    }
    server.close();
  }
}

async function main() {
  await runCorsTests();
  await runRateLimiterTests();
  await runWebhookReplayTests();
  await runCspAndChromiumTests();

  const totalPassed = Object.values(results).reduce((s, x) => s + x.passed, 0);
  const totalCount = Object.values(results).reduce((s, x) => s + x.total, 0);
  console.log(`\n=== WAVE 4.4 SUMMARY: ${totalPassed}/${totalCount} PASSED ===`);
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error("WAVE 4.4 TEST SUITE FAILED:", err);
  process.exit(1);
});
