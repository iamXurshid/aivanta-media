"use strict";

const { authenticate, rest, json } = require("./_shared/aivanta");
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");

async function handleUserPresence(event, deps = {}) {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });

  const authFn = deps.authenticate || authenticate;
  const auth = await authFn(event);
  if (auth.error) return auth.error;

  let body = {};
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    body = {};
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) body = {};

  const workspaceId = typeof body.workspace_id === "string" && /^[0-9a-f-]{36}$/i.test(body.workspace_id)
    ? body.workspace_id
    : null;
  const lastPath = String(body.path || "/").slice(0, 160);
  const clientKind = ["web", "mobile", "api"].includes(body.client_kind) ? body.client_kind : "web";
  const nowIso = new Date().toISOString();

  const restFn = deps.rest || rest;
  if (workspaceId) {
    try {
      const membership = await restFn(
        "workspace_members?select=workspace_id&workspace_id=eq." + encodeURIComponent(workspaceId)
        + "&user_id=eq." + encodeURIComponent(auth.user.id) + "&limit=1"
      );
      if (!Array.isArray(membership) || membership.length === 0) {
        return json(403, { error: "Access denied." });
      }
    } catch {
      return json(503, { error: "Workspace membership could not be verified." });
    }
  }

  try {
    await restFn("user_presence?on_conflict=user_id", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify({
        user_id: auth.user.id,
        workspace_id: workspaceId,
        last_seen_at: nowIso,
        last_path: lastPath,
        client_kind: clientKind,
        updated_at: nowIso
      })
    });
    return json(200, { ok: true, last_seen_at: nowIso });
  } catch {
    // Graceful no-op if user_presence migration has not yet been applied to the DB
    return json(200, { ok: true, skipped: true });
  }
}

exports.handler = withRuntimeGuard(async (event) => handleUserPresence(event));
exports.handleUserPresence = handleUserPresence;
