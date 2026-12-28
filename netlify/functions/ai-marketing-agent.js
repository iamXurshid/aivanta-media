"use strict";
// Autonomous AI Marketing Agent API Endpoint (/.netlify/functions/ai-marketing-agent)
// Enforces Supabase JWT authentication + workspace_members tenant isolation.

const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const { getProviderCapabilities } = require("./_shared/ai-provider-abstraction");
const { createOrchestrator } = require("./_shared/ai-agent-orchestrator");
const { executeWithFailClosedCostGuard } = require("./_shared/fail-closed-cost-guard");

async function assertWorkspaceMember(workspaceId, userId) {
  if (!workspaceId) return null;
  const rows = await rest(
    "workspace_members?workspace_id=eq." + encodeURIComponent(workspaceId) +
    "&user_id=eq." + encodeURIComponent(userId) +
    "&select=workspace_id,role&limit=1"
  );
  return rows && rows[0] ? rows[0] : null;
}

function createSupabaseStore() {
  return {
    async loadBrandProfile(workspaceId, clientId) {
      const query = clientId
        ? "workspace_clients?id=eq." + encodeURIComponent(clientId) + "&workspace_id=eq." + encodeURIComponent(workspaceId) + "&select=id,name,brand_profile&limit=1"
        : "workspace_clients?workspace_id=eq." + encodeURIComponent(workspaceId) + "&select=id,name,brand_profile&order=created_at.desc&limit=1";
      const rows = await rest(query);
      const client = rows && rows[0] ? rows[0] : null;
      return client ? { client_id: client.id, name: client.name, ...(client.brand_profile || {}) } : {};
    },
    async createRun(payload) {
      const rows = await rest("ai_agent_runs", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(payload) });
      return rows[0];
    },
    async getRun(workspaceId, runId) {
      const rows = await rest("ai_agent_runs?id=eq." + encodeURIComponent(runId) + "&workspace_id=eq." + encodeURIComponent(workspaceId) + "&limit=1");
      return rows && rows[0] ? rows[0] : null;
    },
    async listRuns(workspaceId, limit) {
      return (await rest("ai_agent_runs?workspace_id=eq." + encodeURIComponent(workspaceId) + "&order=created_at.desc&limit=" + limit)) || [];
    },
    async updateRun(workspaceId, runId, patch) {
      const rows = await rest("ai_agent_runs?id=eq." + encodeURIComponent(runId) + "&workspace_id=eq." + encodeURIComponent(workspaceId), {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(patch)
      });
      return rows[0];
    },
    async createTasks(items) {
      return (await rest("ai_agent_tasks", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(items) })) || [];
    },
    async listTasks(workspaceId, runId) {
      return (await rest("ai_agent_tasks?run_id=eq." + encodeURIComponent(runId) + "&workspace_id=eq." + encodeURIComponent(workspaceId) + "&order=step_order.asc")) || [];
    },
    async updateTask(workspaceId, taskId, patch) {
      const rows = await rest("ai_agent_tasks?id=eq." + encodeURIComponent(taskId) + "&workspace_id=eq." + encodeURIComponent(workspaceId), {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(patch)
      });
      return rows && rows[0] ? rows[0] : null;
    },
    async insertAuditLog(entry) {
      await rest("ai_agent_audit_logs", { method: "POST", body: JSON.stringify(entry) });
    },
    async listAuditLogs(workspaceId, runId) {
      return (await rest("ai_agent_audit_logs?run_id=eq." + encodeURIComponent(runId) + "&workspace_id=eq." + encodeURIComponent(workspaceId) + "&order=created_at.desc&limit=50")) || [];
    },
    async createScheduledDraft({ client_id, user_id, platform, title, content, deliverables, timeframe_days }) {
      const now = Date.now();
      const slots = [];
      const total = Math.max(1, Object.values(deliverables || {}).reduce((a, b) => a + Number(b || 0), 0));
      for (let i = 0; i < Math.min(total, 14); i++) {
        const dt = new Date(now + (i + 1) * Math.max(1, Math.floor((timeframe_days || 7) / Math.min(total, 7))) * 86400000);
        slots.push({ slot_index: i + 1, platform, scheduled_at: dt.toISOString(), status: "scheduled_draft" });
      }
      if (!client_id) {
        return { mode: "draft_schedule_without_client", post_id: null, slots };
      }
      try {
        const rows = await rest("marketing_posts", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            client_id,
            title: String(title || "AI Agent Campaign Draft").slice(0, 180),
            content: String(content || ""),
            content_type: "post",
            status: "scheduled",
            approval_status: "approved",
            created_by: user_id
          })
        });
        return { mode: "marketing_post_created", post_id: rows && rows[0] ? rows[0].id : null, slots };
      } catch (e) {
        return { mode: "draft_schedule_fallback", post_id: null, slots, note: e.message };
      }
    }
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });

  const auth = await authenticate(event);
  if (auth.error) return auth.error;

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch (_) {
    return json(400, { error: "Invalid JSON body." });
  }

  const action = String(body.action || "").trim();
  if (action === "provider_capabilities") {
    return json(200, { ok: true, capabilities: getProviderCapabilities(process.env) });
  }

  const workspaceId = String(body.workspace_id || "").trim();
  const membership = await assertWorkspaceMember(workspaceId, auth.user.id);
  if (!membership) {
    return json(403, { error: "Workspace membership is required." });
  }

  const orchestrator = createOrchestrator({ store: createSupabaseStore(), env: process.env });

  try {
    if (action === "plan_run") {
      const guarded = await executeWithFailClosedCostGuard({
        workspaceId,
        userId: auth.user.id,
        endpoint: "ai-marketing-agent:plan_run",
        metric: "monthly_ai_requests",
        units: 1,
        provider: String(body.provider || "openai"),
        model: String(body.model || "gpt-4o-mini"),
        estimatedUsd: Number(body.estimated_cost_usd || 0.02),
        referenceKey: body.idempotency_key || null,
        dryRun: body.dry_run === true,
        operation: async () => {
          const res = await orchestrator.planRun({
            workspaceId,
            clientId: body.client_id || null,
            userId: auth.user.id,
            instruction: body.instruction
          });
          await audit(auth.user.id, "ai_agent_plan_run", "ai_agent_runs", res.run.id, { workspace_id: workspaceId });
          return { ...res, actual_cost_usd: Number(res.run?.actual_cost_usd || 0.01) };
        }
      });
      if (guarded.dry_run) return json(200, guarded);
      return json(200, { ok: true, cost_guard: { reference_key: guarded.reference_key, actual_cost_usd: guarded.actual_cost_usd }, ...guarded.result });
    }
    if (action === "approve_run") {
      const res = await orchestrator.approveRun({
        workspaceId,
        runId: body.run_id,
        userId: auth.user.id,
        decision: body.decision === "rejected" ? "rejected" : "approved"
      });
      return json(200, { ok: true, ...res });
    }
    if (action === "execute_next_tasks") {
      const maxSteps = Math.min(20, Math.max(1, Number(body.max_steps || 10)));
      const guarded = await executeWithFailClosedCostGuard({
        workspaceId,
        userId: auth.user.id,
        endpoint: "ai-marketing-agent:execute_next_tasks",
        metric: "monthly_ai_requests",
        units: 1,
        provider: String(body.provider || "openai"),
        model: String(body.model || "gpt-4o-mini"),
        estimatedUsd: Number(body.estimated_cost_usd || (0.01 * maxSteps)),
        referenceKey: body.idempotency_key || null,
        dryRun: body.dry_run === true,
        operation: async () => {
          const res = await orchestrator.executeNextTasks({
            workspaceId,
            runId: body.run_id,
            userId: auth.user.id,
            maxSteps,
            allowLivePaidCalls: false
          });
          return { ...res, actual_cost_usd: Number(res.run?.actual_cost_usd || 0) };
        }
      });
      if (guarded.dry_run) return json(200, guarded);
      return json(200, { ok: true, cost_guard: { reference_key: guarded.reference_key, actual_cost_usd: guarded.actual_cost_usd }, ...guarded.result });
    }
    if (action === "retry_failed_task") {
      const guarded = await executeWithFailClosedCostGuard({
        workspaceId,
        userId: auth.user.id,
        endpoint: "ai-marketing-agent:retry_failed_task",
        metric: "monthly_ai_requests",
        units: 1,
        provider: String(body.provider || "openai"),
        model: String(body.model || "gpt-4o-mini"),
        estimatedUsd: Number(body.estimated_cost_usd || 0.01),
        referenceKey: body.idempotency_key || null,
        dryRun: body.dry_run === true,
        operation: async () => orchestrator.retryFailedTask({
          workspaceId,
          runId: body.run_id,
          taskId: body.task_id,
          userId: auth.user.id
        })
      });
      if (guarded.dry_run) return json(200, guarded);
      return json(200, { ok: true, cost_guard: { reference_key: guarded.reference_key, actual_cost_usd: guarded.actual_cost_usd }, ...guarded.result });
    }
    if (action === "get_run_status") {
      const res = await orchestrator.getRunStatus({ workspaceId, runId: body.run_id });
      return json(200, { ok: true, ...res });
    }
    if (action === "list_runs") {
      const runs = await orchestrator.listRuns({ workspaceId, limit: body.limit });
      return json(200, { ok: true, runs });
    }
    return json(400, { error: "Unknown action: " + action });
  } catch (err) {
    return json(err.status || err.statusCode || 500, { error: err.message || "AI agent orchestration error.", code: err.code || null, upgrade: err.upgrade || null, details: err.details || null });
  }
};
