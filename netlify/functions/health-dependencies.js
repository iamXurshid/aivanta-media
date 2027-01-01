"use strict";
// Read-only dependency diagnostics: GET /.netlify/functions/health-dependencies
// Reports dependency status words only (ok / unavailable / unreachable /
// unauthorized / not_configured / blocked). Never returns keys, tokens,
// Supabase hosts or upstream response bodies.
//
// Kept separate from health.js on purpose: health.js is an unguarded liveness
// endpoint, while this endpoint touches Supabase and therefore runs behind the
// runtime context guard (preview must never reach the production project).
const { withRuntimeGuard, checkRuntimeSupabase } = require("./_shared/runtime-supabase-guard");
const { logger, requestIdFrom, withObservability } = require("./_shared/observability");

const PROBE_TIMEOUT_MS = 5000;

const reply = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  body: JSON.stringify(body)
});

async function probe(url, headers) {
  const started = Date.now();
  try {
    const response = await fetch(url, { method: "GET", headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    const latency = Date.now() - started;
    if (response.status >= 500) return { status: "unavailable", http_status: response.status, latency_ms: latency };
    if (response.status === 401 || response.status === 403) return { status: "unauthorized", http_status: response.status, latency_ms: latency };
    return { status: "ok", http_status: response.status, latency_ms: latency };
  } catch (error) {
    const timeout = error && (error.name === "TimeoutError" || error.name === "AbortError");
    return { status: "unreachable", reason: timeout ? "timeout" : "network_error", latency_ms: Date.now() - started };
  }
}

async function handler(event) {
  if (!event || event.httpMethod !== "GET") return { ...reply(405, { ok: false, error: "method_not_allowed" }), headers: { ...reply(405).headers, Allow: "GET" } };
  const requestId = requestIdFrom(event, null);
  const env = process.env;
  const guard = checkRuntimeSupabase(env, event);
  const base = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const dependencies = {
    runtime_guard: { status: guard.ok ? "ok" : "blocked", code: guard.code, context: guard.context || null },
    supabase_database: { status: "not_configured" },
    supabase_auth: { status: "not_configured" },
    supabase_storage: { status: "not_configured" }
  };

  if (base && env.SUPABASE_SERVICE_ROLE_KEY) {
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    const auth = { apikey: key, Authorization: "Bearer " + key };
    const [db, authHealth, storage] = await Promise.all([
      probe(base + "/rest/v1/", auth),
      probe(base + "/auth/v1/health", { apikey: key }),
      probe(base + "/storage/v1/bucket", auth)
    ]);
    dependencies.supabase_database = db;
    dependencies.supabase_auth = authHealth;
    dependencies.supabase_storage = storage;
  } else {
    const missing = [!base && "SUPABASE_URL", !env.SUPABASE_SERVICE_ROLE_KEY && "SUPABASE_SERVICE_ROLE_KEY"].filter(Boolean);
    for (const name of ["supabase_database", "supabase_auth", "supabase_storage"]) dependencies[name] = { status: "not_configured", missing };
  }

  const aiConfigured = ["GEMINI_API_KEY", "ELEVENLABS_API_KEY"].filter((name) => Boolean(env[name])).length;
  dependencies.ai_providers = { status: aiConfigured ? "configured" : "not_configured", configured_count: aiConfigured, checked: "configuration_only" };

  // AI provider keys are informational; optional providers do not mark the service degraded.
  const failed = Object.entries(dependencies)
    .filter(([name, d]) => name !== "ai_providers" && d.status !== "ok")
    .map(([name, d]) => ({ name, status: d.status }));
  const healthy = failed.length === 0;
  if (!healthy) {
    const category = failed.some((f) => f.name === "supabase_database" || f.name === "runtime_guard") ? "db_connection_failure"
      : failed.some((f) => f.name === "supabase_storage") ? "storage_failure"
      : failed.some((f) => f.name === "supabase_auth") ? "auth_failure" : "runtime_error";
    logger.category(category, "health.dependencies_degraded", { request_id: requestId, failed }, "warn");
  }
  return reply(healthy ? 200 : 503, {
    ok: healthy,
    service: "aivanta-core",
    check: "dependencies",
    status: healthy ? "operational" : "degraded",
    timestamp: new Date().toISOString(),
    correlation_id: requestId,
    dependencies
  });
}

exports.handler = withObservability("health-dependencies", withRuntimeGuard(handler));
