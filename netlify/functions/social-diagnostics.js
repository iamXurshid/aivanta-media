"use strict";
const { json, rest, authenticate } = require("./_shared/aivanta");
const { checkRateLimit } = require("./_shared/rate-limiter");
const {
  getAllPlatformSpecs,
  validateMediaForPlatform,
  evaluateAccountHealth
} = require("./_shared/social-connectors-registry");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  const ipLimit = checkRateLimit({ endpoint: "social-diagnostics", event, limit: 60, windowMs: 60_000 });
  if (!ipLimit.allowed) return ipLimit.response;
  try {

  const auth = await authenticate(event);
  if (auth.error) return auth.error;

    if (event.httpMethod === "GET") {
      const qs = event.queryStringParameters || {};
      const workspaceId = String(qs.workspace_id || "").trim();
      const platforms = getAllPlatformSpecs(process.env);
      let accounts = [];
      if (workspaceId) {
        const mem = await rest(`workspace_members?workspace_id=eq.${encodeURIComponent(workspaceId)}&user_id=eq.${encodeURIComponent(auth.user.id)}&select=workspace_id&limit=1`);
        if (!mem?.length) return json(403, { error: "Workspace access denied." });
        const rows = await rest(`social_accounts?select=id,platform,status,token_expires_at,last_error,updated_at&limit=50`).catch(() => []);
        accounts = (rows || []).map((acc) => ({ ...acc, health: evaluateAccountHealth(acc) }));
      }
      return json(200, { ok: true, platform_count: platforms.length, platforms, accounts });
    }

    if (event.httpMethod === "POST") {
      const body = JSON.parse(event.body || "{}");
      if (body.action === "validate_media") {
        return json(200, { ok: true, validation: validateMediaForPlatform(body.platform, body.media || {}) });
      }
      return json(400, { error: "Unsupported action." });
    }

    return json(405, { error: "Method not allowed." });
  } catch (err) {
    return json(err.status || err.guard?.status || 500, { error: err.message || "Social diagnostics failed." });
  }
};
