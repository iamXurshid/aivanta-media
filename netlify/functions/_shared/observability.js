"use strict";
// AIVANTA shared structured observability logger.
//
// Writes one JSON object per line to the Netlify Function logs (stdout/stderr).
// No external or paid monitoring service is used, and nothing is written to the
// database. Every value passes through redaction before it is written, so
// secrets, tokens, JWTs, emails, phone numbers and authorization headers never
// reach the logs.
//
// Logging is fail-open: a bug in the logger must never change a function's
// response. The handler wrapper only converts *uncaught* exceptions into a safe
// 500 with a correlation id; responses that handlers already return are passed
// through byte-for-byte unchanged.

const crypto = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");

const CATEGORIES = Object.freeze([
  "runtime_error",
  "api_failure",
  "publishing_failure",
  "ai_generation_failure",
  "db_connection_failure",
  "storage_failure",
  "auth_failure"
]);
const LEVELS = Object.freeze(["debug", "info", "warn", "error"]);
const REDACTED = "[REDACTED]";
const MAX_STRING = 500;
const MAX_DEPTH = 5;
const MAX_KEYS = 40;
const MAX_ARRAY = 20;
const MAX_LINE = 8000;

const requestStore = new AsyncLocalStorage();

// Keys whose values are always removed, whatever they contain.
const SENSITIVE_KEY = /(?:^|[_.-])(?:authorization|proxy-authorization|cookie|set-cookie|password|passwd|pwd|pass|secret|client_secret|token|access_token|refresh_token|id_token|api_?key|apikey|key|service_role(?:_key)?|private_key|signature|sig|otp|totp|code_verifier|session|credential|credentials|email|e_mail|phone|phone_number|mobile|ip|client_ip|x-forwarded-for|x-nf-client-connection-ip)s?$/i;
// Keys that hold identifiers which are hashed instead of logged.
const IDENTIFIER_KEY = /^(?:workspace_id|workspaceId|user_id|userId|actor_user_id|client_id|clientId)$/;

const TEXT_RULES = [
  // PEM blocks
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[REDACTED_PRIVATE_KEY]"],
  // Authorization schemes
  [/\b(Bearer|Basic|Token|Digest)\s+[A-Za-z0-9._~+/=:-]+/gi, "$1 " + REDACTED],
  // JWTs (three base64url segments starting with eyJ)
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?/g, "[REDACTED_JWT]"],
  // Supabase new-style keys
  [/\bsb_secret_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]"],
  [/\bsb_publishable_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]"],
  // Common provider key prefixes
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/g, "[REDACTED_KEY]"],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, "[REDACTED_KEY]"],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, "[REDACTED_KEY]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, "[REDACTED_KEY]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "[REDACTED_KEY]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "[REDACTED_KEY]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_KEY]"],
  // Telegram bot tokens
  [/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, "[REDACTED_BOT_TOKEN]"],
  // key=value / "key": "value" pairs
  [/((?:["']?)(?:authorization|password|passwd|pwd|secret|client_secret|access_token|refresh_token|id_token|api[_-]?key|apikey|service_role(?:_key)?|token|signature|sig|otp|totp)(?:["']?)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^"'&,;\s}]+)/gi, "$1" + REDACTED],
  // Sensitive query-string parameters inside URLs
  [/([?&#](?:access_token|refresh_token|id_token|token|apikey|api_key|key|signature|sig|code|password|secret|X-Amz-Signature|X-Amz-Credential)=)[^&#\s"']+/gi, "$1" + REDACTED],
  // Emails
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]"],
  // Phone numbers: international +XXXXXXXX, or separated groups like (998) 90 123-45-67
  [/(^|[^\w.])\+\d[\d\s().-]{6,}\d/g, "$1[REDACTED_PHONE]"],
  [/(^|[^\w.])\(?\d{2,4}\)?[\s.-]\d{2,4}[\s.-]\d{2,4}(?:[\s.-]\d{2,4})?(?![\w])/g, "$1[REDACTED_PHONE]"]
];

function redactString(value, maxLength = MAX_STRING) {
  let text = String(value);
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ");
  for (const [pattern, replacement] of TEXT_RULES) text = text.replace(pattern, replacement);
  if (text.length > maxLength) text = text.slice(0, maxLength) + "…[truncated]";
  return text;
}

function hashIdentifier(value) {
  if (value === undefined || value === null || value === "") return null;
  return "h_" + crypto.createHash("sha256").update("aivanta-observability:" + String(value)).digest("hex").slice(0, 16);
}

function redactValue(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) return value === undefined ? undefined : null;
  const type = typeof value;
  if (type === "string") return redactString(value);
  if (type === "number") return Number.isFinite(value) ? value : String(value);
  if (type === "boolean") return value;
  if (type === "bigint") return String(value);
  if (type === "function" || type === "symbol") return undefined;
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return "[depth_limit]";
  if (typeof value === "object") {
    if (seen.has(value)) return "[circular]";
    seen.add(value);
    if (value instanceof Error) {
      const out = { name: redactString(value.name || "Error", 80), message: redactString(value.message || "") };
      if (value.code !== undefined) out.code = redactString(String(value.code), 80);
      if (value.status !== undefined) out.status = Number(value.status) || undefined;
      if (value.cause) out.cause = redactValue(value.cause, depth + 1, seen);
      return out;
    }
    if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map((item) => redactValue(item, depth + 1, seen));
    if (value instanceof Map) return redactValue(Object.fromEntries(value), depth + 1, seen);
    if (value instanceof Set) return redactValue([...value], depth + 1, seen);
    const out = {};
    let count = 0;
    for (const [key, item] of Object.entries(value)) {
      if (count++ >= MAX_KEYS) { out._truncated = true; break; }
      const safeKey = redactString(key, 80);
      if (SENSITIVE_KEY.test(key)) { out[safeKey] = REDACTED; continue; }
      if (IDENTIFIER_KEY.test(key)) { out[safeKey.replace(/_?id$/i, "") + "_hash"] = hashIdentifier(item); continue; }
      const redacted = redactValue(item, depth + 1, seen);
      if (redacted !== undefined) out[safeKey] = redacted;
    }
    return out;
  }
  return redactString(String(value));
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return typeof value === "string" ? value : "";
  }
  return "";
}

function safeRequestId(value) {
  const text = String(value || "").trim();
  return /^[A-Za-z0-9._:-]{6,128}$/.test(text) ? text : "";
}

function requestIdFrom(event, context) {
  const headers = event && event.headers;
  return safeRequestId(headerValue(headers, "x-nf-request-id"))
    || safeRequestId(context && context.awsRequestId)
    || safeRequestId(headerValue(headers, "x-request-id"))
    || crypto.randomUUID();
}

function currentContext() {
  return requestStore.getStore() || null;
}

function normalizeCategory(category) {
  return CATEGORIES.includes(category) ? category : "runtime_error";
}

function emit(level, eventName, fields = {}) {
  try {
    const lvl = LEVELS.includes(level) ? level : "info";
    const ctx = currentContext();
    const safeFields = redactValue(fields && typeof fields === "object" ? fields : { detail: fields }) || {};
    const record = {
      ts: new Date().toISOString(),
      level: lvl,
      event: redactString(String(eventName || "event"), 120),
      function: safeFields.function || (ctx && ctx.functionName) || undefined,
      request_id: safeFields.request_id || (ctx && ctx.requestId) || undefined,
      ...safeFields
    };
    if (record.category !== undefined) record.category = normalizeCategory(record.category);
    if (ctx && ctx.workspaceHash && record.workspace_hash === undefined) record.workspace_hash = ctx.workspaceHash;
    if (ctx && ctx.startedAt && record.duration_ms === undefined) record.duration_ms = Date.now() - ctx.startedAt;
    let line = JSON.stringify(record);
    if (line.length > MAX_LINE) {
      line = JSON.stringify({ ts: record.ts, level: lvl, event: record.event, function: record.function,
        request_id: record.request_id, category: record.category, truncated: true });
    }
    const sink = globalThis.__AIVANTA_LOG_SINK__;
    if (typeof sink === "function") { sink(line, record); return record; }
    if (lvl === "error") console.error(line);
    else if (lvl === "warn") console.warn(line);
    else console.log(line);
    return record;
  } catch {
    // Never let logging break a request.
    return null;
  }
}

const logger = {
  debug: (event, fields) => emit("debug", event, fields),
  info: (event, fields) => emit("info", event, fields),
  warn: (event, fields) => emit("warn", event, fields),
  error: (event, fields) => emit("error", event, fields),
  category: (category, event, fields = {}, level = "error") => emit(level, event, { ...fields, category: normalizeCategory(category) })
};

function setWorkspace(workspaceId) {
  const ctx = currentContext();
  if (ctx && workspaceId) ctx.workspaceHash = hashIdentifier(workspaceId);
}

function errorFields(error) {
  const fields = {
    error_name: error && error.name ? String(error.name) : "Error",
    error_message: error && error.message ? String(error.message) : String(error || "")
  };
  if (error && error.code !== undefined) fields.error_code = String(error.code);
  if (error && error.status !== undefined) fields.error_status = Number(error.status) || undefined;
  const cause = error && error.cause;
  if (cause && (cause.code || cause.message)) fields.cause_code = String(cause.code || cause.message).slice(0, 80);
  return fields;
}

function classifyError(error) {
  const code = String((error && (error.code || (error.cause && error.cause.code))) || "");
  const message = String((error && error.message) || "");
  if (/^(ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)$/.test(code)
    || /database configuration is missing|fetch failed|Database request failed/i.test(message)
    || (error && error.name === "RuntimeGuardError")) return "db_connection_failure";
  if (/storage|signed|bucket/i.test(message)) return "storage_failure";
  return "runtime_error";
}

function safeServerError(requestId) {
  return {
    statusCode: 500,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Request-Id": requestId },
    body: JSON.stringify({ error: "Internal server error.", correlation_id: requestId })
  };
}

// Wrap a Netlify handler (v1 signature: (event, context)).
// - establishes request id / function name / timing context
// - logs completion at debug level (warn for 5xx)
// - converts uncaught exceptions into a safe 500 carrying the correlation id
function withObservability(functionName, handler, options = {}) {
  const wrapped = async function (event, context) {
    const requestId = requestIdFrom(event, context);
    const store = { requestId, functionName, startedAt: Date.now(), workspaceHash: null };
    const query = (event && event.queryStringParameters) || {};
    if (query.workspace_id) store.workspaceHash = hashIdentifier(query.workspace_id);
    return requestStore.run(store, async () => {
      try {
        const response = await handler(event, context);
        const status = response && Number(response.statusCode);
        if (Number.isFinite(status) && status >= 500) {
          logger.warn("function.completed", { status, method: event && event.httpMethod, category: options.serverErrorCategory || "runtime_error" });
        } else if (process.env.AIVANTA_LOG_REQUESTS === "1") {
          logger.info("function.completed", { status: Number.isFinite(status) ? status : null, method: event && event.httpMethod });
        }
        return response;
      } catch (error) {
        logger.error("function.uncaught_error", { ...errorFields(error), category: classifyError(error), method: event && event.httpMethod });
        return safeServerError(requestId);
      }
    });
  };
  return wrapped;
}

module.exports = {
  logger,
  emit,
  withObservability,
  redactString,
  redactValue,
  hashIdentifier,
  requestIdFrom,
  currentContext,
  setWorkspace,
  errorFields,
  classifyError,
  CATEGORIES,
  REDACTED
};
