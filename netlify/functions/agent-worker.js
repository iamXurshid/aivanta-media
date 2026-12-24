const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { rest } = require("./_shared/aivanta");
const { reserveAiRequest } = require("./_shared/usage-limits");

exports.config = { schedule: "*/5 * * * *" };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function updateRun(id, patch) {
  await rest(`agent_runs?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH", body: JSON.stringify(patch)
  });
}

async function executeClaim(claim) {
  const { run, agent } = claim;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured on the server.");
  const model = String(agent.model || "gemini-2.5-flash");
  const prompt = String(run.input_summary?.prompt || "");
  if (!prompt) throw new Error("Queued task has no prompt.");
  // Count one logical agent run once; retries reuse the same idempotency key.
  await reserveAiRequest(run.workspace_id, "agent-run:" + run.id);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(10, Math.min(300, Number(agent.timeout_seconds || 90))) * 1000);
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

exports.handler = async () => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("AIVANTA agent worker missing Supabase server credentials.");
    return { statusCode: 503, body: "Agent worker is not configured." };
  }
  let processed = 0;
  for (let i = 0; i < 3; i++) {
    const claims = await rest("rpc/aivanta_claim_agent_run", { method: "POST", body: "{}" });
    const claim = claims;
    if (!claim) break;
    try {
      await executeClaim(claim);
    } catch (error) {
      const attempts = Number(claim.run.attempts || 1);
      const maxAttempts = Number(claim.run.max_attempts || 1);
      const quotaBlocked = ["limit_exceeded", "subscription_inactive"].includes(error.code);
      const retry = !quotaBlocked && attempts < maxAttempts;
      await updateRun(claim.run.id, {
        status: retry ? "queued" : "failed",
        error_code: error.code || (error.name === "AbortError" ? "TIMEOUT" : "AGENT_EXECUTION_FAILED"),
        error_message: String(error.message || "Agent execution failed.").slice(0, 1000),
        next_run_at: retry ? new Date(Date.now() + Math.min(30, attempts * 5) * 60000).toISOString() : null,
        finished_at: retry ? null : new Date().toISOString()
      });
    }
    processed++;
    await sleep(150);
  }
  return { statusCode: 200, body: JSON.stringify({ processed }) };
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
