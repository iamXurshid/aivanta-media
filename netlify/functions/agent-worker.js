const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { rest } = require("./_shared/aivanta");
const { reserveAiRequest, releaseUsage } = require("./_shared/usage-limits");
const {
  estimateAiCostUsd, actualAiCostUsd, getAiProviderRate, reserveAiCost, settleAiCost,
  releaseAiCost, markAiCostUncertain
} = require("./_shared/ai-cost-guard");

exports.config = { schedule: "*/5 * * * *" };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function logWorkerEvent(event, fields = {}) {
  // Keep logs machine-readable and avoid prompts, generated output, credentials,
  // or provider response bodies.
  console.log(JSON.stringify({
    service: "aivanta-agent-worker",
    event,
    timestamp: new Date().toISOString(),
    ...fields
  }));
}

async function updateRun(id, startedAt, patch) {
  if (!id || !startedAt) throw new Error("Agent run attempt token is required for state updates.");
  const rows = await rest(`agent_runs?id=eq.${encodeURIComponent(id)}&status=eq.running&started_at=eq.${encodeURIComponent(startedAt)}&select=id,status`, {
    method: "PATCH", body: JSON.stringify(patch),
    prefer: "return=representation"
  });
  return Array.isArray(rows) && rows.length === 1;
}

async function executeClaim(claim) {
  const { run, agent } = claim;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured on the server.");
  const model = String(agent.model || "gemini-2.5-flash");
  const prompt = String(run.input_summary?.prompt || "");
  if (!prompt) throw new Error("Queued task has no prompt.");

  const config = agent.config || {};
  const systemPrompt = String(config.system_prompt || "You are an AIVANTA AI agent. Follow the user's task carefully and return a useful result.");
  const providerRate = await getAiProviderRate("gemini", model);
  const maxOutputTokens = Math.max(1, Math.min(8192, Number(providerRate.max_output_tokens || 2048)));
  const estimatedInputTokens = Math.ceil((prompt.length + systemPrompt.length) / 2);
  const rates = {
    input_cost_per_1m_usd: providerRate.input_cost_per_1m_usd,
    output_cost_per_1m_usd: providerRate.output_cost_per_1m_usd
  };
  const estimateUsd = estimateAiCostUsd(estimatedInputTokens, maxOutputTokens, rates);
  const attempt = Math.max(1, Number(run.attempts || 1));
  const costReference = "agent-run:" + run.id + ":attempt:" + String(attempt);

  // Reserve USD first. If the separate monthly request quota blocks the run,
  // no provider request has been sent and the USD reservation can be released.
  await reserveAiCost(run.workspace_id, costReference, estimateUsd, "gemini", model, "ai_provider_model_rates", providerRate.rate_id);
  try {
    await reserveAiRequest(run.workspace_id, "agent-run:" + run.id);
  } catch (error) {
    try {
      await releaseAiCost(run.workspace_id, costReference, "AI_REQUEST_QUOTA_REJECTED");
    } catch (releaseError) {
      error.code = "AI_COST_STATE_UPDATE_FAILED";
      error.message = "AI request quota was rejected and the cost reservation could not be released; manual reconciliation is required.";
    }
    throw error;
  }

  const controller = new AbortController();
  // Netlify scheduled functions have a 30-second execution ceiling. Keep the
  // provider request below that ceiling so settlement and state persistence
  // still have time to complete.
  const timeout = setTimeout(() => controller.abort(), Math.max(10, Math.min(18, Number(agent.timeout_seconds || 18))) * 1000);
  let response;
  let payload;
  let output;
  let inputTokens;
  let outputTokens;
  let actualCost;

  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: Number(config.temperature ?? 0.4),
          maxOutputTokens
        }
      })
    });
    payload = await response.json();
    if (!response.ok) {
      const providerError = new Error(payload.error?.message || `Gemini API returned HTTP ${response.status}.`);
      providerError.providerHttpStatus = response.status;
      throw providerError;
    }

    output = (payload.candidates?.[0]?.content?.parts || []).map((part) => part.text || "").join("").trim();
    if (!output) throw new Error("Gemini returned an empty response; provider usage may be uncertain.");
    const usage = payload.usageMetadata || {};
    if (!Number.isFinite(Number(usage.promptTokenCount)) ||
        !Number.isFinite(Number(usage.candidatesTokenCount)) ||
        Number(usage.promptTokenCount) <= 0 || Number(usage.candidatesTokenCount) <= 0) {
      throw new Error("Gemini response did not include billable token usage; provider cost remains reserved for reconciliation.");
    }
    inputTokens = Number(usage.promptTokenCount);
    outputTokens = Number(usage.candidatesTokenCount) + Number(usage.thoughtsTokenCount || 0);
    actualCost = actualAiCostUsd(inputTokens, outputTokens, rates);
  } catch (error) {
    const status = Number(error.providerHttpStatus || 0);
    // 408 is ambiguous: the provider may have started work before timing out.
    // Other 4xx responses are definitive rejections; network/5xx/invalid-success
    // outcomes stay reserved for later reconciliation.
    try {
      if (status >= 400 && status < 500 && status !== 408) {
        await releaseAiCost(run.workspace_id, costReference, "GEMINI_HTTP_" + status);
        const usageRelease = await releaseUsage(run.workspace_id, "monthly_ai_requests", "agent-run:" + run.id);
        if (!usageRelease?.ok) {
          const releaseError = new Error("Gemini definitively rejected the request, but its monthly AI request quota could not be released; manual reconciliation is required.");
          releaseError.code = "AI_USAGE_STATE_UPDATE_FAILED";
          throw releaseError;
        }
        if (status !== 429) error.code = "GEMINI_PROVIDER_REJECTED";
      } else {
        await markAiCostUncertain(run.workspace_id, costReference,
          error.name === "AbortError" || status === 408 ? "GEMINI_TIMEOUT" : "GEMINI_OUTCOME_UNKNOWN");
        error.code = "AI_COST_OUTCOME_UNCERTAIN";
      }
    } catch (stateError) {
      error.code = stateError.code || "AI_COST_STATE_UPDATE_FAILED";
      error.message = stateError.code === "AI_USAGE_STATE_UPDATE_FAILED"
        ? stateError.message
        : "Provider outcome could not be safely recorded; the cost reservation remains held for reconciliation.";
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  // Settlement is outside the provider catch. If it fails after a successful
  // generation, the worker must not retry the provider request automatically.
  try {
    await settleAiCost(run.workspace_id, costReference, actualCost, inputTokens, outputTokens);
  } catch (error) {
    error.code = "AI_COST_SETTLEMENT_FAILED";
    throw error;
  }

  try {
    const usage = payload.usageMetadata || {};
    const persisted = await updateRun(run.id, run.started_at, {
      status: "succeeded", output_summary: { text: output },
      input_tokens: inputTokens, output_tokens: outputTokens,
      total_tokens: Number(usage.totalTokenCount || inputTokens + outputTokens),
      cost_usd: actualCost, finished_at: new Date().toISOString(),
      error_code: null, error_message: null
    });
    // A user may cancel a running task while Gemini is responding. Keep the
    // cancelled state; the provider cost has already been settled above. 
    if (!persisted) return "state_changed";
    return "succeeded";
  } catch (error) {
    // Cost is already settled; do not send this same logical attempt to Gemini again.
    error.code = "AI_COST_ALREADY_SETTLED";
    throw error;
  }
}

exports.handler = async () => {
  const invocationStartedAt = Date.now();
  const stats = { processed: 0, succeeded: 0, stateChanged: 0, failed: 0, requeued: 0, stateUpdateFailed: 0 };
  logWorkerEvent("invocation_started");

  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    logWorkerEvent("invocation_rejected", { reason: "missing_supabase_server_credentials" });
    return { statusCode: 503, body: "Agent worker is not configured." };
  }

  for (let i = 0; i < 3; i++) {
    // Only start another task while there is enough time for one bounded
    // provider call plus cost settlement and run-state persistence.
    if (i > 0 && Date.now() - invocationStartedAt >= 8000) break;
    let claim;
    try {
      claim = await rest("rpc/aivanta_claim_agent_run", { method: "POST", body: "{}" });
    } catch (error) {
      logWorkerEvent("claim_failed", {
        error_code: error.code || "CLAIM_REQUEST_FAILED",
        duration_ms: Date.now() - invocationStartedAt
      });
      return { statusCode: 503, body: "Agent worker could not claim a run." };
    }
    if (!claim) break;

    const runId = claim.run?.id || null;
    const runStartedAt = Date.now();
    logWorkerEvent("run_claimed", {
      run_id: runId,
      attempt: Number(claim.run?.attempts || 1),
      max_attempts: Number(claim.run?.max_attempts || 1),
      model: String(claim.agent?.model || "gemini-2.5-flash")
    });

    try {
      const outcome = await executeClaim(claim);
      if (outcome === "succeeded") stats.succeeded++;
      else stats.stateChanged++;
      logWorkerEvent("run_execution_finished", {
        run_id: runId,
        outcome,
        duration_ms: Date.now() - runStartedAt
      });
    } catch (error) {
      const attempts = Number(claim.run.attempts || 1);
      const maxAttempts = Number(claim.run.max_attempts || 1);
      const quotaBlocked = ["limit_exceeded", "subscription_inactive"].includes(error.code);
      const costGuardBlocked = [
        "COST_BUDGET_EXCEEDED", "BUDGET_NOT_CONFIGURED", "COST_RESERVATION_DUPLICATE",
        "AI_COST_RATES_NOT_CONFIGURED", "AI_MODEL_RATE_NOT_CONFIGURED", "COST_RESERVATION_FAILED",
        "AI_COST_SETTLEMENT_FAILED", "AI_COST_STATE_UPDATE_FAILED", "AI_COST_ALREADY_SETTLED",
        "AI_COST_OUTCOME_UNCERTAIN", "AI_COST_UNCERTAIN_MARK_FAILED", "AI_USAGE_STATE_UPDATE_FAILED", "GEMINI_PROVIDER_REJECTED"
      ].includes(error.code);
      const retry = !quotaBlocked && !costGuardBlocked && attempts < maxAttempts;
      const errorCode = error.code || (error.name === "AbortError" ? "TIMEOUT" : "AGENT_EXECUTION_FAILED");

      try {
        const persisted = await updateRun(claim.run.id, claim.run.started_at, {
          status: retry ? "queued" : "failed",
          error_code: errorCode,
          error_message: String(error.message || "Agent execution failed.").slice(0, 1000),
          next_run_at: retry ? new Date(Date.now() + Math.min(30, attempts * 5) * 60000).toISOString() : null,
          finished_at: retry ? null : new Date().toISOString()
        });
        if (!persisted) {
          stats.stateUpdateFailed++;
          logWorkerEvent("run_state_update_not_applied", {
            run_id: runId,
            intended_status: retry ? "queued" : "failed",
            error_code: errorCode,
            duration_ms: Date.now() - runStartedAt
          });
        } else if (retry) {
          stats.requeued++;
        } else {
          stats.failed++;
        }
      } catch (persistError) {
        stats.stateUpdateFailed++;
        logWorkerEvent("run_state_persist_failed", {
          run_id: runId,
          intended_status: retry ? "queued" : "failed",
          error_code: errorCode,
          persistence_error_code: persistError.code || "STATE_PERSIST_FAILED",
          duration_ms: Date.now() - runStartedAt
        });
      }

      logWorkerEvent("run_execution_failed", {
        run_id: runId,
        error_code: errorCode,
        retry_scheduled: retry,
        duration_ms: Date.now() - runStartedAt
      });
    }

    stats.processed++;
    await sleep(150);
  }

  const durationMs = Date.now() - invocationStartedAt;
  logWorkerEvent("invocation_finished", { ...stats, duration_ms: durationMs });
  return {
    statusCode: stats.stateUpdateFailed > 0 ? 500 : 200,
    body: JSON.stringify({ ...stats, duration_ms: durationMs })
  };
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
