"use strict";
const { json, rest, authenticate } = require("./_shared/aivanta");
const { checkRateLimit } = require("./_shared/rate-limiter");
const { evaluateIncomingComment } = require("./_shared/ai-community-manager");
const { executeWithFailClosedCostGuard } = require("./_shared/fail-closed-cost-guard");

async function assertWorkspaceMember(workspaceId, userId) {
  const rows = await rest(`workspace_members?workspace_id=eq.${encodeURIComponent(workspaceId)}&user_id=eq.${encodeURIComponent(userId)}&select=workspace_id,role&limit=1`);
  return rows?.length ? rows[0] : null;
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  const ipLimit = checkRateLimit({ endpoint: "community-manager", event, limit: 60, windowMs: 60_000 });
  if (!ipLimit.allowed) return ipLimit.response;
  try {

  const auth = await authenticate(event);
  if (auth.error) return auth.error;

    if (event.httpMethod === "GET") {
      const workspaceId = String(event.queryStringParameters?.workspace_id || "").trim();
      if (!workspaceId) return json(400, { error: "workspace_id is required." });
      if (!(await assertWorkspaceMember(workspaceId, auth.user.id))) return json(403, { error: "Workspace access denied." });
      const items = await rest(`community_inbox_items?workspace_id=eq.${encodeURIComponent(workspaceId)}&order=created_at.desc&limit=50`);
      return json(200, { ok: true, items: items || [] });
    }

    if (event.httpMethod === "POST") {
      const body = JSON.parse(event.body || "{}");
      const workspaceId = String(body.workspace_id || "").trim();
      if (!workspaceId) return json(400, { error: "workspace_id is required." });
      if (!(await assertWorkspaceMember(workspaceId, auth.user.id))) return json(403, { error: "Workspace access denied." });

      const action = String(body.action || "ingest");
      if (action === "ingest") {
        const guarded = await executeWithFailClosedCostGuard({
          workspaceId,
          userId: auth.user.id,
          endpoint: "community-manager:ingest",
          metric: "monthly_ai_requests",
          units: 1,
          provider: String(body.provider || "openai"),
          model: String(body.model || "gpt-4o-mini"),
          estimatedUsd: Number(body.estimated_cost_usd || 0.005),
          referenceKey: body.idempotency_key || null,
          dryRun: body.dry_run === true,
          operation: async () => {
            const evaluated = evaluateIncomingComment({
              platform: body.platform,
              authorHandle: body.author_handle,
              messageText: body.message_text,
              brandName: body.brand_name || "AIVANTA",
              workspaceAutoReplyEnabled: Boolean(body.auto_reply_enabled)
            });
            const created = await rest("community_inbox_items", {
              method: "POST",
              body: JSON.stringify({
                workspace_id: workspaceId,
                social_account_id: body.social_account_id || null,
                platform: evaluated.platform,
                external_comment_id: body.external_comment_id || null,
                author_handle: String(body.author_handle || "unknown").slice(0, 120),
                message_text: String(body.message_text || "").slice(0, 4000),
                language: evaluated.language,
                sentiment: evaluated.sentiment,
                spam_score: evaluated.spam_score,
                is_spam: evaluated.is_spam,
                escalated: evaluated.escalated,
                escalation_reason: evaluated.escalation_reason,
                ai_draft_reply: evaluated.ai_draft_reply,
                approval_status: evaluated.approval_status,
                auto_reply_allowed: evaluated.auto_reply_allowed,
                history_json: [evaluated.history_entry]
              })
            });
            return { item: Array.isArray(created) ? created[0] : created, actual_cost_usd: 0.005 };
          }
        });
        if (guarded.dry_run) return json(200, guarded);
        return json(201, { ok: true, item: guarded.result.item, cost_guard: { reference_key: guarded.reference_key, actual_cost_usd: guarded.actual_cost_usd } });
      }

      if (action === "approve" || action === "reject") {
        const itemId = String(body.item_id || "").trim();
        if (!itemId) return json(400, { error: "item_id is required." });
        const patch = action === "approve"
          ? { approval_status: "approved", reply_text: body.reply_text || undefined }
          : { approval_status: "rejected" };
        const updated = await rest(
          `community_inbox_items?id=eq.${encodeURIComponent(itemId)}&workspace_id=eq.${encodeURIComponent(workspaceId)}`,
          { method: "PATCH", body: JSON.stringify(patch) }
        );
        return json(200, { ok: true, item: Array.isArray(updated) ? updated[0] : updated });
      }

      return json(400, { error: `Unsupported action: ${action}` });
    }

    return json(405, { error: "Method not allowed." });
  } catch (err) {
    return json(err.status || err.guard?.status || 500, { error: err.message || "Community manager error.", code: err.code || null, upgrade: err.upgrade || null });
  }
};
