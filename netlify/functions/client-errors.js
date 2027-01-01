"use strict";
// Receives redacted browser error reports (window "error" / "unhandledrejection")
// and writes them as structured JSON lines to the Netlify Function logs.
//
// Safety properties:
// - no database access, no secrets, no external services;
// - same-origin only (Origin/Referer must match the request host);
// - body limited to 4 KB, only an allowlist of fields is kept;
// - every kept field is redacted server-side again (defence in depth);
// - per-instance rate limit per client IP hash and a global cap, so a broken
//   page or an abusive client cannot flood the logs;
// - client IP, cookies, authorization headers and user agents are never logged.
const crypto = require("node:crypto");
const { logger, redactString, hashIdentifier, requestIdFrom } = require("./_shared/observability");

const MAX_BODY_BYTES = 4096;
const WINDOW_MS = 60 * 1000;
const PER_CLIENT_LIMIT = 10;
const GLOBAL_LIMIT = 300;
const KINDS = new Set(["error", "unhandledrejection", "resource_error"]);

const buckets = new Map();
let globalBucket = { start: 0, count: 0 };

function header(event, name) {
  const headers = (event && event.headers) || {};
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) if (key.toLowerCase() === lower) return String(value || "");
  return "";
}

function reply(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    body: body === undefined ? "" : JSON.stringify(body)
  };
}

function hostOf(value) {
  try { return new URL(value).host.toLowerCase(); } catch { return ""; }
}

function sameOrigin(event) {
  const host = (header(event, "x-forwarded-host") || header(event, "host")).toLowerCase();
  if (!host) return false;
  const origin = header(event, "origin");
  if (origin) return hostOf(origin) === host;
  const referer = header(event, "referer");
  if (referer) return hostOf(referer) === host;
  return false;
}

function allow(clientKey, now = Date.now()) {
  if (now - globalBucket.start >= WINDOW_MS) globalBucket = { start: now, count: 0 };
  if (globalBucket.count >= GLOBAL_LIMIT) return false;
  for (const [key, bucket] of buckets) if (now - bucket.start >= WINDOW_MS) buckets.delete(key);
  let bucket = buckets.get(clientKey);
  if (!bucket) { bucket = { start: now, count: 0 }; buckets.set(clientKey, bucket); }
  if (bucket.count >= PER_CLIENT_LIMIT) return false;
  bucket.count += 1;
  globalBucket.count += 1;
  return true;
}

function safePath(value) {
  // Keep only the path: query strings and fragments can carry tokens or emails.
  let text = String(value || "").slice(0, 300);
  text = text.split("#")[0].split("?")[0];
  if (!text.startsWith("/")) return "/";
  return redactString(text, 200);
}

function safeSource(value) {
  const text = String(value || "");
  if (!text) return undefined;
  try {
    const url = new URL(text);
    return redactString(url.host + url.pathname, 200);
  } catch {
    return redactString(text.split("?")[0], 200);
  }
}

function intOrUndefined(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n < 10000000 ? n : undefined;
}

exports.handler = async (event) => {
  const method = event && event.httpMethod;
  if (method === "OPTIONS") return reply(204);
  if (method !== "POST") return { ...reply(405, { ok: false, error: "method_not_allowed" }), headers: { ...reply(405).headers, Allow: "POST" } };
  if (!sameOrigin(event)) return reply(403, { ok: false, error: "forbidden_origin" });

  let raw = String((event && event.body) || "");
  if (event && event.isBase64Encoded) raw = Buffer.from(raw, "base64").toString("utf8");
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return reply(413, { ok: false, error: "payload_too_large" });

  const ip = header(event, "x-nf-client-connection-ip") || header(event, "x-forwarded-for").split(",")[0].trim() || "unknown";
  const clientKey = crypto.createHash("sha256").update("client-errors:" + ip).digest("hex").slice(0, 16);
  if (!allow(clientKey)) return reply(429, { ok: false, error: "rate_limited" });

  let body;
  try { body = JSON.parse(raw || "{}"); } catch { return reply(400, { ok: false, error: "invalid_json" }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply(400, { ok: false, error: "invalid_payload" });

  const kind = KINDS.has(body.kind) ? body.kind : "error";
  const requestId = requestIdFrom(event, null);
  logger.category("runtime_error", "client." + kind, {
    source_channel: "browser",
    client_request_id: requestId,
    page: safePath(body.page),
    message: redactString(String(body.message || "Unknown client error"), 300),
    error_name: body.name ? redactString(String(body.name), 60) : undefined,
    script: safeSource(body.source),
    line: intOrUndefined(body.line),
    column: intOrUndefined(body.column),
    stack: body.stack ? redactString(String(body.stack), 1200) : undefined,
    release: body.release ? redactString(String(body.release), 40) : undefined,
    viewport: typeof body.viewport === "string" && /^(mobile|tablet|desktop)$/.test(body.viewport) ? body.viewport : undefined,
    client_hash: hashIdentifier(clientKey)
  }, "warn");
  return reply(202, { ok: true });
};

exports.__test = { allow, sameOrigin, safePath, reset() { buckets.clear(); globalBucket = { start: 0, count: 0 }; } };
