"use strict";

const { signInternalTrigger, authErrorResponse } = require("./internal-trigger-auth");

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

function createScheduledDispatcher(workerName, workerModule) {
  return async function scheduledDispatcherHandler(_req, context) {
    const res = await dispatchSignedWorker(workerName, workerModule, { context });
    const status = Number(res && res.statusCode) || 200;
    const body = typeof (res && res.body) === "string" ? res.body : JSON.stringify({ ok: status < 400 });
    return new Response(body, {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      }
    });
  };
}

module.exports = {
  SCHEDULED_WORKERS,
  dispatchSignedWorker,
  createScheduledDispatcher
};
