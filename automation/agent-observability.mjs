import { isProductionSupabaseUrl } from "./production-supabase-origin.mjs";
// Shared execution tracking for AIVANTA's scheduled content workflows.
// Fail-open by design: observability must never block newsroom publishing.
const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function request(path, options = {}) {
  if (!base || !key) return null;
  // Fail-open: never write tracking to a non-production Supabase project, and never block the caller.
  if (!isProductionSupabaseUrl(process.env.SUPABASE_URL)) return null;
  const response = await fetch(`${base}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: options.prefer || "return=representation",
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(12000)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Agent observability HTTP ${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

export async function startAgentRun({ agentKey, name, module, model, input = {} }) {
  try {
    const workspaces = await request("workspaces?slug=eq.aivanta&select=id&limit=1");
    const workspaceId = workspaces?.[0]?.id;
    if (!workspaceId) return null;

    let agents = await request(`ai_agents?workspace_id=eq.${workspaceId}&agent_key=eq.${encodeURIComponent(agentKey)}&select=id,status&limit=1`);
    let agentId = agents?.[0]?.id;
    if (agentId && agents[0].status !== "active") {
      console.log(`Managed agent ${agentKey} is ${agents[0].status}; scheduled workflow paused.`);
      return { workspaceId, agentId, disabled: true };
    }
    if (!agentId) {
      const created = await request("ai_agents", {
        method: "POST",
        body: JSON.stringify({
          workspace_id: workspaceId,
          agent_key: agentKey,
          name,
          module,
          description: "System-managed workflow agent. Execution is orchestrated by the AIVANTA scheduled pipeline.",
          provider: "gemini",
          model: model || "gemini-3.8-flash",
          config: { managed_workflow: true },
          status: "active"
        })
      });
      agentId = created?.[0]?.id;
    }
    if (!agentId) return null;
    const runs = await request("agent_runs", {
      method: "POST",
      body: JSON.stringify({
        workspace_id: workspaceId,
        agent_id: agentId,
        trigger_type: "schedule",
        status: "running",
        started_at: new Date().toISOString(),
        worker_id: "github-actions:" + String(module || "managed-workflow").slice(0, 80),
        provider: "gemini",
        model: model || "gemini-3.8-flash",
        input_summary: input
      })
    });
    return { workspaceId, agentId, runId: runs?.[0]?.id };
  } catch (error) {
    console.warn("Agent run tracking unavailable:", error.message);
    return null;
  }
}

export async function finishAgentRun(context, { status = "succeeded", output = {}, error = null } = {}) {
  if (!context?.runId) return;
  try {
    await request(`agent_runs?id=eq.${context.runId}`, {
      method: "PATCH",
      body: JSON.stringify({
        status,
        output_summary: output,
        error_code: error ? "WORKFLOW_FAILED" : null,
        error_message: error ? String(error).slice(0, 1000) : null,
        finished_at: new Date().toISOString()
      })
    });
  } catch (trackingError) {
    console.warn("Agent run completion tracking unavailable:", trackingError.message);
  }
}

export async function recordArticleAsset(context, article) {
  if (!context?.workspaceId || !article?.title) return;
  try {
    await request("content_assets", {
      method: "POST",
      body: JSON.stringify({
        workspace_id: context.workspaceId,
        asset_type: "article",
        title: String(article.title).slice(0, 300),
        status: "published",
        source_url: article.source_urls?.[0] || null,
        metadata: {
          article_slug: article.slug || null,
          category: article.category || null,
          source_urls: article.source_urls || [],
          origin: "newsroom-scheduled-workflow"
        }
      })
    });
  } catch (error) {
    console.warn("Article asset tracking unavailable:", error.message);
  }
}

export async function recordVideoAsset(context, article, uploaded, script) {
  if (!context?.workspaceId || !article?.title || !uploaded?.storagePath) return;
  try {
    await request("content_assets", {
      method: "POST",
      body: JSON.stringify({
        workspace_id: context.workspaceId,
        asset_type: "video",
        title: `15-second short: ${String(article.title).slice(0, 260)}`,
        status: "approved",
        storage_path: uploaded.storagePath || null,
        source_url: article.source_urls?.[0] || null,
        metadata: {
          article_id: article.id,
          article_title: article.title,
          narration: script?.narration || null,
          origin: "video-pipeline"
        }
      })
    });
  } catch (error) {
    console.warn("Video asset tracking unavailable:", error.message);
  }
}
