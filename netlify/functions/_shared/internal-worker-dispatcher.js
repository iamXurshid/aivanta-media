"use strict";

const {
  signInternalTrigger,
  acquireInFlightLock,
  releaseInFlightLock,
  authErrorResponse
} = require("./internal-trigger-auth");

const SCHEDULED_WORKERS = Object.freeze({
  "agent-worker": "*/5 * * * *",
  "marketing-publish-worker": "*/5 * * * *",
  "meta-token-refresh": "17 4 * * *",
  "social-token-refresh": "31 5 * * *",
  "video-batch-worker": "*/10 * * * *"
});

// Netlify Scheduled Functions have a hard 30-second execution limit.
// Use a 22-second cooperative budget so workers finish DB updates cleanly
// before the platform kills the invocation.
const SCHEDULED_TIME_BUDGET_MS = 22 * 1000;
const SLOT_TTL_MS = 10 * 60 * 1000;
const MAX_SLOT_ENTRIES = 500;

const completedScheduleSlots = new Map();

function pruneCompletedSlots(nowMs) {
  for (const [key, expiresAt] of completedScheduleSlots.entries()) {
    if (expiresAt <= nowMs) completedScheduleSlots.delete(key);
  }
  while (completedScheduleSlots.size >= MAX_SLOT_ENTRIES) {
    const oldest = completedScheduleSlots.keys().next().value;
    if (oldest === undefined) break;
    completedScheduleSlots.delete(oldest);
  }
}

function parseNextRun(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

async function validateScheduledRequest(req) {
  if (!req || typeof req !== "object") {
    return { ok: false, status: 400, error: "Invalid scheduled invocation request." };
  }
  const method = String(req.method || "").toUpperCase();
  if (method !== "POST") {
    return { ok: false, status: 405, error: "Method not allowed." };
  }
  if (typeof req.url === "string" && req.url) {
    try {
      const parsedUrl = new URL(req.url);
      if (parsedUrl.search && parsedUrl.search.length > 0) {
        return { ok: false, status: 400, error: "Scheduled functions do not accept query parameters." };
      }
    } catch {
      return { ok: false, status: 400, error: "Invalid request URL." };
    }
  }
  if (typeof req.text !== "function") {
    return { ok: false, status: 400, error: "Scheduled payload missing." };
  }
  let text = "";
  try {
    text = await req.text();
  } catch {
    return { ok: false, status: 400, error: "Unreadable scheduled payload." };
  }
  if (!text || !text.trim()) {
    return { ok: false, status: 400, error: "Scheduled payload must include next_run." };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, status: 400, error: "Scheduled payload must be valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: "Scheduled payload must be a JSON object." };
  }
  const keys = Object.keys(parsed);
  if (keys.some((k) => k !== "next_run")) {
    return { ok: false, status: 400, error: "Unexpected scheduled payload fields." };
  }
  const nextRun = parseNextRun(parsed.next_run);
  if (!nextRun) {
    return { ok: false, status: 400, error: "Valid ISO-8601 next_run is required." };
  }
  return { ok: true, nextRun };
}

// Primary scheduled execution path: calls the worker's shared, runtime-guarded
// business logic (workerModule.runWorker) directly in-process with a 22s budget
// (under Netlify's 30s Scheduled Function limit), shared in-flight lock, and
// next_run slot idempotency. No inbound HTTP headers or IPs are trusted or forwarded.
async function dispatchScheduledWorker(workerName, workerModule, options = {}) {
  if (!Object.prototype.hasOwnProperty.call(SCHEDULED_WORKERS, workerName)) {
    return authErrorResponse(400, "Unknown scheduled worker.");
  }
  if (!workerModule || typeof workerModule.runWorker !== "function") {
    return authErrorResponse(500, "Worker business logic unavailable.");
  }
  const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
  const nextRun = parseNextRun(options.nextRun);
  const slotKey = nextRun ? `${workerName}:${nextRun}` : null;

  pruneCompletedSlots(nowMs);
  if (slotKey) {
    const expiresAt = completedScheduleSlots.get(slotKey);
    if (expiresAt && expiresAt > nowMs) {
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
        body: JSON.stringify({
          ok: true,
          skipped: true,
          reason: "duplicate_schedule_slot",
          worker: workerName,
          next_run: nextRun
        })
      };
    }
  }

  // Shared lock key with HTTP withWorkerAuth prevents overlapping scheduled + HTTP runs.
  const lockKey = `worker:${workerName}`;
  if (!acquireInFlightLock(lockKey)) {
    return authErrorResponse(409, "Worker invocation already in progress.");
  }

  const timeBudgetMs = Math.max(
    1000,
    Math.min(SCHEDULED_TIME_BUDGET_MS, Number(options.timeBudgetMs || SCHEDULED_TIME_BUDGET_MS))
  );

  try {
    const res = await workerModule.runWorker({
      trigger: "scheduled",
      timeBudgetMs,
      nextRun,
      context: options.context || {}
    });
    const statusCode = Number(res && res.statusCode) || 200;
    if (slotKey && statusCode < 400) {
      completedScheduleSlots.set(slotKey, nowMs + SLOT_TTL_MS);
    }
    return res;
  } finally {
    releaseInFlightLock(lockKey);
  }
}

// Secondary server-to-server internal dispatch path: creates an HMAC-SHA256
// internal trigger signature strictly inside the server and invokes the worker's
// HTTP handler through its withWorkerAuth gate.
async function dispatchSignedWorker(workerName, workerModule, options = {}) {
  if (!Object.prototype.hasOwnProperty.call(SCHEDULED_WORKERS, workerName)) {
    return authErrorResponse(400, "Unknown scheduled worker.");
  }
  if (!workerModule || typeof workerModule.handler !== "function") {
    return authErrorResponse(500, "Worker handler unavailable.");
  }
  const payload = String(options.payload ?? "");
  let headers;
  try {
    headers = signInternalTrigger(payload, {
      target: workerName,
      nowMs: typeof options.nowMs === "number" ? options.nowMs : Date.now(),
      nonce: options.nonce
    });
  } catch {
    return authErrorResponse(503, "Internal trigger signing secret is not configured.");
  }
  // Fresh event: nothing from any inbound request (headers, body, IP) is forwarded.
  const signedEvent = {
    httpMethod: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json"
    },
    body: payload
  };
  return workerModule.handler(signedEvent, options.context || {});
}

function dispatcherResponse(status, payload) {
  return new Response(typeof payload === "string" ? payload : JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

// Netlify Scheduled Function dispatcher (cron-*.mjs).
//
// Security & execution model (per Netlify Scheduled Functions docs):
//  1. Each cron-*.mjs declares `export const config = { schedule }` (and matches
//     netlify.toml). Netlify documents that scheduled functions cannot be invoked
//     directly by URL; that platform rule must be verified on a deploy of this site.
//  2. The dispatcher NEVER trusts or forwards inbound HTTP headers (x-nf-event,
//     x-forwarded-for, x-nf-client-connection-ip). It reads only optional next_run
//     for idempotency and invokes the worker's shared business logic (runWorker)
//     directly in-process with a 22s budget (under Netlify's 30s limit).
//  3. All 6 HTTP worker endpoints remain strictly HMAC-protected via withWorkerAuth
//     (HMAC-SHA256, timestamp, nonce, replay protection, worker name & payload binding).
// Code-level checks below are defense-in-depth ONLY (rejecting GET/PUT/DELETE,
// query strings, empty or non-schedule bodies), NOT authentication. External URL
// blocking relies on Netlify Scheduled Functions platform behavior, which must be
// verified on a deploy of this site.
function createScheduledDispatcher(workerName, workerModule) {
  return async function scheduledDispatcherHandler(req, context) {
    const check = await validateScheduledRequest(req);
    if (!check.ok) {
      return dispatcherResponse(check.status, { ok: false, error: check.error });
    }
    const res = await dispatchScheduledWorker(workerName, workerModule, { nextRun: check.nextRun, context });
    const status = Number(res && res.statusCode) || 200;
    const body = typeof (res && res.body) === "string" ? res.body : JSON.stringify({ ok: status < 400 });
    return dispatcherResponse(status, body);
  };
}

function resetDispatcherStateForTests() {
  completedScheduleSlots.clear();
}

module.exports = {
  SCHEDULED_WORKERS,
  SCHEDULED_TIME_BUDGET_MS,
  dispatchScheduledWorker,
  dispatchSignedWorker,
  createScheduledDispatcher,
  resetDispatcherStateForTests
};
