"use strict";

const { signInternalTrigger, verifyInternalTrigger, authErrorResponse } = require("./internal-trigger-auth");

const SCHEDULED_WORKERS = Object.freeze({
  "agent-worker": "*/5 * * * *",
  "marketing-publish-worker": "* * * * *",
  "meta-token-refresh": "17 4 * * *",
  "social-token-refresh": "31 5 * * *",
  "video-batch-worker": "*/2 * * * *"
});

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

// Convert a Netlify Functions v2 web Request (or a v1-style event) into the
// { httpMethod, headers, body } shape verified by verifyInternalTrigger.
async function toLambdaLikeEvent(req) {
  if (!req || typeof req !== "object") return { httpMethod: "", headers: {}, body: "" };
  if (typeof req.httpMethod === "string") {
    return { httpMethod: req.httpMethod, headers: req.headers || {}, body: typeof req.body === "string" ? req.body : "" };
  }
  const headers = {};
  if (req.headers && typeof req.headers.forEach === "function") {
    req.headers.forEach((value, key) => { headers[String(key).toLowerCase()] = String(value); });
  } else if (req.headers && typeof req.headers === "object") {
    for (const [key, value] of Object.entries(req.headers)) headers[String(key).toLowerCase()] = String(value);
  }
  let body = "";
  if (typeof req.text === "function") {
    try { body = await req.text(); } catch { body = ""; }
  }
  return { httpMethod: String(req.method || "").toUpperCase(), headers, body };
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

// Fail-closed dispatcher gate.
//
// A cron-*.mjs dispatcher signs an internal HMAC and runs its worker in process,
// so whoever can invoke the dispatcher can start the worker. Netlify documents
// that scheduled functions cannot be invoked by URL, but that platform behaviour
// is not verified for this site and cannot be verified without a deploy.
// Therefore the dispatcher itself requires a valid HMAC-SHA256 internal trigger
// (bound to "cron-<worker>", timestamp within 5 minutes, fresh nonce, payload)
// on EVERY invocation. Unsigned POST, forged x-nf-event / IP headers, bad or
// cross-target signatures and stale timestamps are rejected with 401/405 before
// the worker runs; a replayed nonce is rejected with 409.
//
// Consequence: Netlify's scheduler does not attach these signature headers, so a
// platform scheduled invocation is also rejected (401) and will NOT run the
// worker. Scheduled work must instead be driven by an authenticated internal
// caller (for example a GitHub Actions cron holding the signing secret) that
// POSTs a signed request to the worker endpoint or to the dispatcher.
function createScheduledDispatcher(workerName, workerModule) {
  const dispatcherTarget = "cron-" + workerName;
  return async function scheduledDispatcherHandler(req, context) {
    const event = await toLambdaLikeEvent(req);
    const auth = verifyInternalTrigger(event, event.body, { target: dispatcherTarget });
    if (!auth.ok) {
      return dispatcherResponse(auth.statusCode, { ok: false, error: auth.reason });
    }
    const res = await dispatchSignedWorker(workerName, workerModule, { context });
    const status = Number(res && res.statusCode) || 200;
    const body = typeof (res && res.body) === "string" ? res.body : JSON.stringify({ ok: status < 400 });
    return dispatcherResponse(status, body);
  };
}

module.exports = {
  SCHEDULED_WORKERS,
  dispatchSignedWorker,
  createScheduledDispatcher,
  toLambdaLikeEvent
};
