"use strict";

const crypto = require("node:crypto");

const MAX_SKEW_MS = 5 * 60 * 1000;
const SCHEDULE_REPLAY_TTL_MS = 10 * 60 * 1000;
const MAX_REPLAY_ENTRIES = 2000;
const NONCE_RE = /^[A-Za-z0-9._-]{16,128}$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const EXTERNAL_CLIENT_HEADERS = [
  "x-nf-client-connection-ip",
  "x-forwarded-for",
  "client-ip",
  "cf-connecting-ip",
  "origin",
  "referer",
  "cookie",
  "authorization"
];

const seenTriggers = new Map();
const inFlightWorkers = new Set();

function deriveTriggerKey() {
  const secret = process.env.AIVANTA_INTERNAL_TRIGGER_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Internal trigger signing secret is not configured.");
  return crypto.createHmac("sha256", secret).update("aivanta-internal-trigger-v1").digest();
}

function getHeader(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return String(v || "");
  }
  return "";
}

function hasAnyTriggerHeader(headers) {
  return Boolean(
    getHeader(headers, "x-aivanta-trigger-timestamp") ||
    getHeader(headers, "x-aivanta-trigger-nonce") ||
    getHeader(headers, "x-aivanta-trigger-signature")
  );
}

function hasExternalClientHeader(headers) {
  return EXTERNAL_CLIENT_HEADERS.some((name) => Boolean(getHeader(headers, name).trim()));
}

function pruneReplayCache(nowMs) {
  for (const [key, expiresAt] of seenTriggers.entries()) {
    if (expiresAt <= nowMs) seenTriggers.delete(key);
  }
  while (seenTriggers.size >= MAX_REPLAY_ENTRIES) {
    const oldestKey = seenTriggers.keys().next().value;
    if (oldestKey === undefined) break;
    seenTriggers.delete(oldestKey);
  }
}

function checkAndRecordReplay(key, ttlMs, nowMs) {
  pruneReplayCache(nowMs);
  const existing = seenTriggers.get(key);
  if (existing && existing > nowMs) return false;
  seenTriggers.set(key, nowMs + ttlMs);
  return true;
}

function normalizeOptions(optionsOrNowMs) {
  if (typeof optionsOrNowMs === "number") {
    return { target: "", nowMs: optionsOrNowMs, nonce: undefined, checkReplay: true };
  }
  const opts = optionsOrNowMs && typeof optionsOrNowMs === "object" ? optionsOrNowMs : {};
  return {
    target: String(opts.target || ""),
    nowMs: typeof opts.nowMs === "number" ? opts.nowMs : Date.now(),
    nonce: opts.nonce ? String(opts.nonce) : undefined,
    checkReplay: opts.checkReplay !== false
  };
}

function canonicalMessage(target, ts, nonce, payload) {
  return `v1\n${target}\n${ts}\n${nonce}\n${payload}`;
}

function signInternalTrigger(payload = "", optionsOrNowMs) {
  const { target, nowMs, nonce: providedNonce } = normalizeOptions(optionsOrNowMs);
  const ts = String(Math.floor(nowMs));
  const nonce = providedNonce || crypto.randomUUID();
  const sig = crypto
    .createHmac("sha256", deriveTriggerKey())
    .update(canonicalMessage(target, ts, nonce, String(payload ?? "")))
    .digest("hex");
  return {
    "X-Aivanta-Trigger-Timestamp": ts,
    "X-Aivanta-Trigger-Nonce": nonce,
    "X-Aivanta-Trigger-Signature": sig
  };
}

function verifyInternalTrigger(event, payload = "", optionsOrNowMs) {
  if (!event || event.httpMethod !== "POST") {
    return { ok: false, statusCode: 405, reason: "Method not allowed." };
  }
  const { target, nowMs, checkReplay } = normalizeOptions(optionsOrNowMs);
  const tsRaw = getHeader(event.headers, "x-aivanta-trigger-timestamp").trim();
  const nonce = getHeader(event.headers, "x-aivanta-trigger-nonce").trim();
  const sigHex = getHeader(event.headers, "x-aivanta-trigger-signature").trim();
  if (!/^\d{10,16}$/.test(tsRaw) || !NONCE_RE.test(nonce) || !/^[0-9a-f]{64}$/i.test(sigHex)) {
    return { ok: false, statusCode: 401, reason: "Unauthorized." };
  }
  const ts = Number(tsRaw);
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > MAX_SKEW_MS) {
    return { ok: false, statusCode: 401, reason: "Unauthorized." };
  }
  let expectedHex;
  try {
    expectedHex = crypto
      .createHmac("sha256", deriveTriggerKey())
      .update(canonicalMessage(target, tsRaw, nonce, String(payload ?? "")))
      .digest("hex");
  } catch {
    return { ok: false, statusCode: 503, reason: "Internal trigger signing secret is not configured." };
  }
  const a = Buffer.from(sigHex.toLowerCase(), "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, statusCode: 401, reason: "Unauthorized." };
  }
  if (checkReplay) {
    const replayKey = `signed:${target}:${nonce}:${expectedHex}`;
    if (!checkAndRecordReplay(replayKey, MAX_SKEW_MS, nowMs)) {
      return { ok: false, statusCode: 409, reason: "Replay detected." };
    }
  }
  return { ok: true, mode: "signed", nonce };
}

function parseScheduledNextRun(body) {
  if (typeof body !== "string" || !body.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== "next_run") return null;
  const nextRun = parsed.next_run;
  if (typeof nextRun !== "string" || !ISO_TS_RE.test(nextRun)) return null;
  if (Number.isNaN(Date.parse(nextRun))) return null;
  return nextRun;
}

function authorizeScheduledOrSignedWorker(workerName, event, options = {}) {
  const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
  const allowDirectCall = options.allowDirectCall !== false;
  const payload = String(options.payload ?? "");

  if (event === undefined || event === null) {
    if (allowDirectCall) return { ok: true, mode: "direct" };
    return { ok: false, statusCode: 401, reason: "Unauthorized." };
  }
  if (typeof event !== "object" || !event.httpMethod) {
    return { ok: false, statusCode: 401, reason: "Unauthorized." };
  }
  if (event.httpMethod !== "POST") {
    return { ok: false, statusCode: 405, reason: "Method not allowed." };
  }

  if (hasAnyTriggerHeader(event.headers)) {
    return verifyInternalTrigger(event, payload, { target: workerName, nowMs });
  }

  const nfEvent = getHeader(event.headers, "x-nf-event").trim().toLowerCase();
  if (nfEvent === "schedule" && !hasExternalClientHeader(event.headers)) {
    const nextRun = parseScheduledNextRun(event.body);
    if (nextRun) {
      const replayKey = `schedule:${workerName}:${nextRun}`;
      if (!checkAndRecordReplay(replayKey, SCHEDULE_REPLAY_TTL_MS, nowMs)) {
        return { ok: false, statusCode: 409, reason: "Duplicate scheduled invocation." };
      }
      return { ok: true, mode: "schedule", next_run: nextRun };
    }
  }

  return { ok: false, statusCode: 401, reason: "Unauthorized." };
}

function acquireInFlightLock(key) {
  if (inFlightWorkers.has(key)) return false;
  inFlightWorkers.add(key);
  return true;
}

function releaseInFlightLock(key) {
  inFlightWorkers.delete(key);
}

function authErrorResponse(statusCode, reason) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify({ ok: false, error: reason })
  };
}

function withWorkerAuth(workerName, handler, options = {}) {
  return async function workerAuthWrapper(event, context) {
    const auth = authorizeScheduledOrSignedWorker(workerName, event, options);
    if (!auth.ok) {
      return authErrorResponse(auth.statusCode, auth.reason);
    }
    const lockKey = `worker:${workerName}`;
    if (!acquireInFlightLock(lockKey)) {
      return authErrorResponse(409, "Worker invocation already in progress.");
    }
    try {
      return await handler(event, context);
    } finally {
      releaseInFlightLock(lockKey);
    }
  };
}

function resetTriggerStateForTests() {
  seenTriggers.clear();
  inFlightWorkers.clear();
}

module.exports = {
  signInternalTrigger,
  verifyInternalTrigger,
  authorizeScheduledOrSignedWorker,
  withWorkerAuth,
  acquireInFlightLock,
  releaseInFlightLock,
  hasAnyTriggerHeader,
  authErrorResponse,
  resetTriggerStateForTests
};
