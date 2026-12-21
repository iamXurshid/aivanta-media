const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { withWorkerAuth } = require("./_shared/internal-trigger-auth");
const { rest } = require("./_shared/aivanta");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function updateRun(id, patch) {
  await rest(`agent_runs?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH", body: JSON.stringify(patch)
  });
}

async function executeClaim(claim, maxTimeoutMs) {
  const { run, agent } = claim;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured on the server.");
  const model = String(agent.model || "gemini-2.5-flash");
  const prompt = String(run.input_summary?.prompt || "");
  if (!prompt) throw new Error("Queued task has no prompt.");

  const configuredMs = Math.max(10, Math.min(300, Number(agent.timeout_seconds || 90))) * 1000;
  const effectiveMs = typeof maxTimeoutMs === "number" && maxTimeoutMs > 0
    ? Math.max(1000, Math.min(configuredMs, maxTimeoutMs))
    : configuredMs;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), effectiveMs);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: String(agent.config?.system_prompt || "You are an AIVANTA AI agent. Follow the user's task carefully and return a useful result.") }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: Number(agent.config?.temperature ?? 0.4) }
      })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || `Gemini API returned HTTP ${response.status}.`);
    const output = (payload.candidates?.[0]?.content?.parts || []).map((part) => part.text || "").join("").trim();
    if (!output) throw new Error("Gemini returned an empty response.");
    const usage = payload.usageMetadata || {};
    const inputTokens = Number(usage.promptTokenCount || 0);
    const outputTokens = Number(usage.candidatesTokenCount || 0);
    const config = agent.config || {};
    const inputRate = Number(config.input_cost_per_1m_usd || 0);
    const outputRate = Number(config.output_cost_per_1m_usd || 0);
    const hasRates = inputRate > 0 || outputRate > 0;
    const cost = hasRates ? (inputTokens * inputRate + outputTokens * outputRate) / 1000000 : null;
    await updateRun(run.id, {
      status: "succeeded", output_summary: { text: output },
      input_tokens: inputTokens, output_tokens: outputTokens,
      total_tokens: Number(usage.totalTokenCount || inputTokens + outputTokens),
      cost_usd: cost, finished_at: new Date().toISOString(),
      error_code: null, error_message: null
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function runAgentWorker(options = {}) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("AIVANTA agent worker missing Supabase server credentials.");
    return { statusCode: 503, body: "Agent worker is not configured." };
  }
  const timeBudgetMs = typeof options?.timeBudgetMs === "number" && options.timeBudgetMs > 0 ? options.timeBudgetMs : null;
  const deadline = timeBudgetMs ? Date.now() + timeBudgetMs : null;
  const maxClaims = options?.trigger === "scheduled" ? 2 : 3;
  let processed = 0;
  let deferred = false;
  for (let i = 0; i < maxClaims; i++) {
    if (deadline && (deadline - Date.now()) < 5000) {
      deferred = true;
      break;
    }
    const claims = await rest("rpc/aivanta_claim_agent_run", { method: "POST", body: "{}" });
    const claim = claims;
    if (!claim) break;
    try {
      const remainingMs = deadline ? Math.max(2000, deadline - Date.now() - 2000) : null;
      await executeClaim(claim, remainingMs);
    } catch (error) {
      const attempts = Number(claim.run.attempts || 1);
      const maxAttempts = Number(claim.run.max_attempts || 1);
      const retry = attempts < maxAttempts;
      await updateRun(claim.run.id, {
        status: retry ? "queued" : "failed",
        error_code: error.name === "AbortError" ? "TIMEOUT" : "AGENT_EXECUTION_FAILED",
        error_message: String(error.message || "Agent execution failed.").slice(0, 1000),
        next_run_at: retry ? new Date(Date.now() + Math.min(30, attempts * 5) * 60000).toISOString() : new Date().toISOString(),
        finished_at: retry ? null : new Date().toISOString()
      });
    }
    processed++;
    await sleep(150);
  }
  return { statusCode: 200, body: JSON.stringify({ processed, deferred }) };
}

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.runWorker = withRuntimeGuard(runAgentWorker);
exports.handler = withRuntimeGuard(withWorkerAuth("agent-worker", runAgentWorker));
