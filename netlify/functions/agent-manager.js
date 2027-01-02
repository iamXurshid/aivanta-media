const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize, audit } = require("./_shared/aivanta");
const { requireFeatureAccess } = require("./_shared/usage-limits");

const MODULES = new Set(["newsroom", "studio", "distribution", "analytics", "trust", "earn"]);
const STATUSES = new Set(["draft", "active", "paused", "retired"]);
async function requireWorkspaceAdmin(workspaceId, userId) {
  const memberships = await rest("workspace_members?workspace_id=eq." +
    encodeURIComponent(workspaceId) + "&user_id=eq." + encodeURIComponent(userId) +
    "&select=role&limit=1");
  return ["owner", "admin"].includes(memberships?.[0]?.role);
}


exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (!["GET", "POST", "PATCH"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });

  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const user = auth.user;

    if (event.httpMethod === "GET") {
      const params = event.queryStringParameters || {};
      const resource = params.resource || "agents";
      const workspaceId = params.workspace_id;
      if (!workspaceId) return json(400, { error: "workspace_id is required." });
      const membership = await rest("workspace_members?user_id=eq." + encodeURIComponent(user.id) +
        "&workspace_id=eq." + encodeURIComponent(workspaceId) + "&select=role&limit=1");
      if (!membership?.length) return json(403, { error: "You do not have access to this workspace." });
      if (resource === "agents") {
        const agents = await rest(`ai_agents?workspace_id=eq.${encodeURIComponent(workspaceId)}&select=id,workspace_id,agent_key,name,module,description,provider,model,config,status,max_retries,timeout_seconds,created_at,updated_at&order=created_at.desc`);
        return json(200, { agents });
      }
      if (resource === "runs") {
        const runs = await rest(`agent_runs?workspace_id=eq.${encodeURIComponent(workspaceId)}&select=id,agent_id,status,trigger_type,provider,model,input_summary,output_summary,error_message,attempts,max_attempts,input_tokens,output_tokens,total_tokens,cost_usd,created_at,started_at,finished_at&order=created_at.desc&limit=30`);
        return json(200, { runs });
      }
      return json(400, { error: "Unknown resource." });
    }

    let body;
    try { body = JSON.parse(event.body || "{}"); }
    catch { return json(400, { error: "Request body must be valid JSON." }); }

    if (event.httpMethod === "POST" && body.action === "create_agent") {
      const required = ["workspace_id", "name", "agent_key", "module"];
      if (required.some((key) => !String(body[key] || "").trim())) return json(400, { error: "Workspace, name, key and module are required." });
      if (!(await requireWorkspaceAdmin(String(body.workspace_id), user.id))) {
        return json(403, { error: "Workspace owner or admin access is required." });
      }
      await requireFeatureAccess(String(body.workspace_id), "custom_ai_agents");
      if (!MODULES.has(body.module)) return json(400, { error: "Invalid agent module." });
      const name = String(body.name).trim().slice(0, 100);
      const agentKey = String(body.agent_key).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 80);
      const config = {
        system_prompt: String(body.system_prompt || "").slice(0, 12000),
        temperature: Math.min(1, Math.max(0, Number(body.temperature ?? 0.4))),
        input_cost_per_1m_usd: Math.max(0, Number(body.config?.input_cost_per_1m_usd || 0)),
        output_cost_per_1m_usd: Math.max(0, Number(body.config?.output_cost_per_1m_usd || 0))
      };
      const rows = await rest("ai_agents", {
        method: "POST",
        body: JSON.stringify({
          workspace_id: body.workspace_id, name, agent_key: agentKey,
          module: body.module, description: String(body.description || "").slice(0, 500),
          provider: "gemini", model: String(body.model || "gemini-2.5-flash"),
          config, status: "active", max_retries: Math.min(5, Math.max(0, Number(body.max_retries ?? 2))),
          timeout_seconds: Math.min(300, Math.max(10, Number(body.timeout_seconds ?? 90))),
          created_by: user.id
        })
      });
      const created = rows?.[0];
      if (!created) return json(503, { error: "Agent creation could not be confirmed. Please retry safely." });
      await audit(user.id, "agent.created", "ai_agent", created.id, { module: body.module });
      return json(201, { agent: created });
    }

    if (event.httpMethod === "PATCH" && body.action === "update_agent") {
      if (!body.id) return json(400, { error: "Agent id is required." });
      const patch = {};
      if (body.status !== undefined) {
        if (!STATUSES.has(body.status)) return json(400, { error: "Invalid agent status." });
        patch.status = body.status;
      }
      if (body.name !== undefined) patch.name = String(body.name).trim().slice(0, 100);
      if (body.description !== undefined) patch.description = String(body.description).slice(0, 500);
      if (body.module !== undefined) {
        if (!MODULES.has(body.module)) return json(400, { error: "Invalid agent module." });
        patch.module = body.module;
      }
      if (body.model !== undefined) patch.model = String(body.model).trim().slice(0, 100);
      if (body.config !== undefined && body.config && typeof body.config === "object" && !Array.isArray(body.config)) {
        patch.config = {
          system_prompt: String(body.config.system_prompt || "").slice(0, 12000),
          temperature: Math.min(1, Math.max(0, Number(body.config.temperature ?? 0.4))),
          input_cost_per_1m_usd: Math.max(0, Number(body.config.input_cost_per_1m_usd || 0)),
          output_cost_per_1m_usd: Math.max(0, Number(body.config.output_cost_per_1m_usd || 0))
        };
      }
      if (body.max_retries !== undefined) patch.max_retries = Math.min(5, Math.max(0, Number(body.max_retries)));
      if (body.timeout_seconds !== undefined) patch.timeout_seconds = Math.min(300, Math.max(10, Number(body.timeout_seconds)));
      patch.updated_at = new Date().toISOString();
      const existingRows = await rest("ai_agents?id=eq." + encodeURIComponent(body.id) +
        "&select=id,workspace_id&limit=1");
      const existing = existingRows?.[0];
      if (!existing) return json(404, { error: "Agent not found." });
      if (!(await requireWorkspaceAdmin(existing.workspace_id, user.id))) {
        return json(403, { error: "Workspace owner or admin access is required." });
      }
      await requireFeatureAccess(existing.workspace_id, "custom_ai_agents");
      const rows = await rest(`ai_agents?id=eq.${encodeURIComponent(body.id)}&workspace_id=eq.${encodeURIComponent(existing.workspace_id)}&select=id,workspace_id,name,agent_key,module,description,provider,model,config,status,max_retries,timeout_seconds,updated_at`, {
        method: "PATCH", body: JSON.stringify(patch)
      });
      if (!rows?.length) return json(404, { error: "Agent not found." });
      await audit(user.id, "agent.updated", "ai_agent", body.id, { changed_fields: Object.keys(patch) });
      return json(200, { agent: rows[0] });
    }

    if (event.httpMethod === "POST" && body.action === "enqueue_run") {
      if (!body.agent_id) return json(400, { error: "Agent id is required." });
      const prompt = String(body.prompt || "").trim();
      if (!prompt || prompt.length > 12000) return json(400, { error: "Task prompt must contain 1–12,000 characters." });
      const agents = await rest(`ai_agents?id=eq.${encodeURIComponent(body.agent_id)}&select=id,workspace_id,status,provider,model,max_retries&limit=1`);
      const agent = agents?.[0];
      if (!agent) return json(404, { error: "Agent not found." });
      if (!(await requireWorkspaceAdmin(agent.workspace_id, user.id))) {
        return json(403, { error: "Workspace owner or admin access is required." });
      }
      await requireFeatureAccess(agent.workspace_id, "custom_ai_agents");
      if (agent.status !== "active") return json(409, { error: "Activate this agent before queuing a task." });
      if (String(agent.provider || "").toLowerCase() !== "gemini") {
        return json(409, {
          error: "This provider is not supported by the scheduled AI Agent worker yet.",
          code: "AGENT_PROVIDER_NOT_SUPPORTED",
          supported_provider: "gemini"
        });
      }
      const runs = await rest("agent_runs", {
        method: "POST",
        body: JSON.stringify({
          workspace_id: agent.workspace_id, agent_id: agent.id,
          trigger_type: "manual", status: "queued",
          provider: agent.provider || "gemini", model: agent.model,
          input_summary: { prompt }, created_by: user.id,
          max_attempts: Math.max(1, Math.min(6, Number(agent.max_retries ?? 2) + 1))
        })
      });
      const queuedRun = runs?.[0];
      if (!queuedRun) return json(503, { error: "Agent task queueing could not be confirmed. Check the run list before retrying." });
      await audit(user.id, "agent.run_queued", "agent_run", queuedRun.id, { agent_id: agent.id });
      return json(202, { run: queuedRun, message: "Task added to the agent queue." });
    }

    if (event.httpMethod === "PATCH" && body.action === "cancel_run") {
      if (!body.run_id) return json(400, { error: "Run id is required." });
      const runs = await rest(`agent_runs?id=eq.${encodeURIComponent(body.run_id)}&select=id,workspace_id,agent_id,status&limit=1`);
      const run = runs?.[0];
      if (!run) return json(404, { error: "Agent run not found." });
      if (!(await requireWorkspaceAdmin(run.workspace_id, user.id))) {
        return json(403, { error: "Workspace owner or admin access is required." });
      }
      if (!["queued", "running"].includes(run.status)) {
        return json(409, { error: "Only queued or running tasks can be cancelled." });
      }
      const now = new Date().toISOString();
      const updated = await rest(`agent_runs?id=eq.${encodeURIComponent(run.id)}&status=in.(queued,running)&select=id,workspace_id,agent_id,status,error_message,finished_at`, {
        method: "PATCH",
        body: JSON.stringify({ status: "cancelled", error_message: "Cancelled by user.", finished_at: now })
      });
      if (!updated?.length) return json(409, { error: "Task already finished or was cancelled." });
      await audit(user.id, "agent.run_cancelled", "agent_run", run.id, { agent_id: run.agent_id, previous_status: run.status });
      return json(200, { run: updated[0], message: "Agent task cancelled." });
    }

    return json(400, { error: "Unsupported action." });
  } catch (error) {
    console.error("AIVANTA agent-manager error:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, { error: error.status && error.status < 500 ? error.message : "Agent Manager request failed.", code: error.code || undefined, upgrade: error.upgrade || undefined });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
