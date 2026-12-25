"use strict";
const { rest } = require("./aivanta");

function estimateInputTokensConservatively(prompt, systemOverheadTokens = 1024) {
  let serialized;
  if (typeof prompt === "string") serialized = prompt;
  else if (prompt == null) serialized = "";
  else {
    try {
      serialized = JSON.stringify(prompt);
    } catch (_) {
      serialized = String(prompt);
    }
  }
  const overhead = Number(systemOverheadTokens);
  if (!Number.isSafeInteger(overhead) || overhead < 0 || overhead > 1000000) {
    throw new TypeError("System token overhead must be a non-negative safe integer.");
  }
  // UTF-8 bytes are a conservative upper bound for text-token count. Include
  // reserved headroom for provider-side instructions/tool schemas not present
  // in the caller's prompt. estimateAiCostUsd applies its separate 25% margin.
  return Math.max(1, Buffer.byteLength(serialized, "utf8") + overhead);
}

function estimateAiCostUsd(inputTokens, maxOutputTokens, rates = {}) {
  const inputRate = Number(rates.input_cost_per_1m_usd);
  const outputRate = Number(rates.output_cost_per_1m_usd);
  const input = Number(inputTokens);
  const output = Number(maxOutputTokens);
  if (![inputRate, outputRate, input, output].every(Number.isFinite) ||
      inputRate <= 0 || outputRate <= 0 || input < 0 || output < 1) {
    const error = new Error("AI provider pricing and max output tokens must be configured before generation.");
    error.status = 503;
    error.code = "AI_COST_RATES_NOT_CONFIGURED";
    throw error;
  }
  // Reserve the full configured output ceiling plus a 25% safety margin.
  const estimate = (input * inputRate + output * outputRate) / 1000000;
  return Math.max(0.000001, Math.ceil(estimate * 1.25 * 100000000) / 100000000);
}

async function rpc(name, body) {
  const result = await rest("rpc/" + name, { method: "POST", body: JSON.stringify(body) });
  return Array.isArray(result) ? result[0] : result;
}

async function getAiProviderRate(provider, model) {
  const result = await rpc("aivanta_get_ai_provider_rate", {
    p_provider: provider, p_model: model
  });
  if (!result || !Number.isFinite(Number(result.input_cost_per_1m_usd)) ||
      !Number.isFinite(Number(result.output_cost_per_1m_usd)) ||
      Number(result.input_cost_per_1m_usd) <= 0 || Number(result.output_cost_per_1m_usd) <= 0 || !result.rate_id) {
    const error = new Error("This AI model has no active server-managed provider price. Generation was blocked for safety.");
    error.status = 503;
    error.code = "AI_MODEL_RATE_NOT_CONFIGURED";
    throw error;
  }
  return result;
}

async function getElevenLabsVideoRate(model, resolution, durationSecs, generateAudio) {
  const result = await rpc("aivanta_get_elevenlabs_video_rate", {
    p_model: model, p_resolution: resolution, p_duration_secs: durationSecs,
    p_generate_audio: Boolean(generateAudio)
  });
  const estimate = Number(result?.estimated_usd);
  if (!result || !result.rate_id || !Number.isFinite(estimate) || estimate <= 0 || estimate > 100) {
    const error = new Error("This ElevenLabs video configuration has no active administrator-verified USD estimate. Generation was blocked.");
    error.status = 503;
    error.code = "ELEVENLABS_VIDEO_RATE_NOT_CONFIGURED";
    throw error;
  }
  return result;
}

async function getElevenLabsTtsRate(model, outputFormat) {
  const result = await rpc("aivanta_get_elevenlabs_tts_rate", { p_model: model, p_output_format: outputFormat });
  const rate = Number(result?.usd_per_1000_characters);
  if (!result || !result.rate_id || !Number.isFinite(rate) || rate <= 0 || rate > 1000) {
    const error = new Error("This ElevenLabs TTS model/output format has no active administrator-verified USD rate. Voiceover generation was blocked.");
    error.status = 503; error.code = "ELEVENLABS_TTS_RATE_NOT_CONFIGURED"; throw error;
  }
  return result;
}
function estimateElevenLabsTtsCostUsd(characters, rate) {
  const count = Number(characters), perThousand = Number(rate?.usd_per_1000_characters);
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(perThousand) || perThousand <= 0) {
    const error = new Error("A verified ElevenLabs TTS character rate and positive character count are required.");
    error.status = 503; error.code = "ELEVENLABS_TTS_RATE_NOT_CONFIGURED"; throw error;
  }
  return Math.max(0.000001, Math.ceil((count * perThousand / 1000) * 1.25 * 100000000) / 100000000);
}
async function getVideoRenderRate(runnerLabel, renderMode) {
  const result = await rpc("aivanta_get_video_render_rate", { p_runner_label: runnerLabel, p_render_mode: renderMode });
  const rate = Number(result?.usd_per_runner_minute), multiplier = Number(result?.estimated_runner_minutes_per_output_minute);
  if (!result || !result.rate_id || !Number.isFinite(rate) || rate < 0 || rate > 100 || !Number.isFinite(multiplier) || multiplier <= 0 || multiplier > 120) {
    const error = new Error("This video render runner/mode has no active administrator-verified infrastructure rate. Final rendering was blocked.");
    error.status = 503; error.code = "VIDEO_RENDER_RATE_NOT_CONFIGURED"; throw error;
  }
  return result;
}
function estimateVideoRenderCostUsd(outputSeconds, rate) {
  const duration = Number(outputSeconds), usdPerMinute = Number(rate?.usd_per_runner_minute);
  const factor = Number(rate?.estimated_runner_minutes_per_output_minute);
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(usdPerMinute) || usdPerMinute < 0 || !Number.isFinite(factor) || factor <= 0) {
    const error = new Error("A verified render runtime estimate and runner-minute rate are required.");
    error.status = 503; error.code = "VIDEO_RENDER_RATE_NOT_CONFIGURED"; throw error;
  }
  if (usdPerMinute === 0) return 0;
  return Math.max(0.000001, Math.ceil((duration / 60 * factor * usdPerMinute * 1.25) * 100000000) / 100000000);
}

async function reserveAiCost(workspaceId, referenceKey, estimatedUsd, provider, model, rateCatalog, rateVersionId) {
  if (!rateCatalog || !rateVersionId) {
    const error = new Error("An immutable provider rate version is required before reserving AI cost.");
    error.status = 503; error.code = "AI_COST_RATE_VERSION_REQUIRED"; throw error;
  }
  const result = await rpc("aivanta_reserve_ai_cost", {
    p_workspace_id: workspaceId, p_reference_key: referenceKey,
    p_provider: provider, p_model: model, p_estimated_usd: estimatedUsd,
    p_rate_catalog: rateCatalog, p_rate_version_id: rateVersionId
  });
  if (result?.ok === true && result.duplicate === true) {
    const error = new Error("This agent attempt already has a cost reservation and will not be sent to the provider again.");
    error.status = 409;
    error.code = "COST_RESERVATION_DUPLICATE";
    throw error;
  }
  if (!result || result.ok !== true) {
    const reason = result?.reason || "cost_reservation_failed";
    const error = new Error(reason === "cost_budget_exceeded"
      ? "This workspace has reached its monthly AI provider cost budget."
      : reason === "budget_not_configured"
        ? "AI generation is temporarily unavailable until an administrator configures this workspace's monthly AI cost budget."
        : reason === "rate_version_not_active"
          ? "The selected provider price version is no longer active. Refresh pricing before retrying."
          : "Could not reserve AI provider cost. Generation was blocked for safety.");
    error.status = reason === "cost_budget_exceeded" ? 429 : 503;
    error.code = reason.toUpperCase();
    error.details = result || null;
    throw error;
  }
  return result;
}

async function settleAiCost(workspaceId, referenceKey, actualUsd, inputTokens, outputTokens) {
  const result = await rpc("aivanta_settle_ai_cost", {
    p_workspace_id: workspaceId, p_reference_key: referenceKey,
    p_actual_usd: actualUsd, p_input_tokens: inputTokens, p_output_tokens: outputTokens
  });
  if (!result?.ok) {
    const error = new Error("Provider usage was returned, but cost settlement failed; the reservation remains held for reconciliation.");
    error.code = "AI_COST_SETTLEMENT_FAILED";
    error.status = 503;
    throw error;
  }
  return result;
}

async function releaseAiCost(workspaceId, referenceKey, errorCode) {
  return rpc("aivanta_release_ai_cost", {
    p_workspace_id: workspaceId, p_reference_key: referenceKey, p_error_code: errorCode
  });
}

async function releaseConfirmedVideoCost(workspaceId, referenceKey) {
  const result = await rpc("aivanta_release_confirmed_elevenlabs_video_cost", {
    p_workspace_id: workspaceId, p_reference_key: referenceKey
  });
  if (!result?.ok) {
    const error = new Error("Provider confirmed a terminal video failure, but the cost reservation could not be released.");
    error.code = "ELEVENLABS_VIDEO_COST_RELEASE_FAILED";
    error.status = 503;
    throw error;
  }
  return result;
}

async function markAiCostUncertain(workspaceId, referenceKey, errorCode) {
  const result = await rpc("aivanta_mark_ai_cost_uncertain", {
    p_workspace_id: workspaceId, p_reference_key: referenceKey, p_error_code: errorCode
  });
  if (!result?.ok) {
    const error = new Error("The provider outcome could not be marked uncertain; keep the reservation held and reconcile before retrying.");
    error.code = "AI_COST_UNCERTAIN_MARK_FAILED"; error.status = 503; throw error;
  }
  return result;
}

function actualAiCostUsd(inputTokens, outputTokens, rates = {}) {
  const inputRate = Number(rates.input_cost_per_1m_usd);
  const outputRate = Number(rates.output_cost_per_1m_usd);
  if (![inputRate, outputRate, inputTokens, outputTokens].every(Number.isFinite) ||
      inputRate <= 0 || outputRate <= 0 || inputTokens < 0 || outputTokens < 0) {
    const error = new Error("Actual AI usage cannot be priced with the configured provider rates.");
    error.code = "AI_COST_RATES_NOT_CONFIGURED";
    throw error;
  }
  return (inputTokens * inputRate + outputTokens * outputRate) / 1000000;
}


async function requestAiProviderWithCostGuard({ workspaceId, provider = "gemini", model, prompt, maxOutputTokens = 8192, request }) {
  if (typeof request !== "function") throw new TypeError("A provider request callback is required.");
  const rate = await getAiProviderRate(provider, model);
  const outputLimit = Math.max(1, Math.min(Number(rate.max_output_tokens || maxOutputTokens), maxOutputTokens));
  const estimatedInputTokens = estimateInputTokensConservatively(prompt);
  const rates = {
    input_cost_per_1m_usd: rate.input_cost_per_1m_usd,
    output_cost_per_1m_usd: rate.output_cost_per_1m_usd
  };
  const estimatedUsd = estimateAiCostUsd(estimatedInputTokens, outputLimit, rates);
  const referenceKey = "provider-request:" + require("node:crypto").randomUUID();
  await reserveAiCost(workspaceId, referenceKey, estimatedUsd, provider, model, "ai_provider_model_rates", rate.rate_id);
  let response, payload;
  try {
    response = await request(outputLimit);
  } catch (error) {
    try {
      await markAiCostUncertain(workspaceId, referenceKey, error.name === "AbortError" ? "PROVIDER_TIMEOUT" : "PROVIDER_NETWORK_OUTCOME_UNKNOWN");
    } catch (stateError) {
      error.code = "AI_COST_STATE_UPDATE_FAILED";
      error.status = 503;
      error.message = "Provider outcome and cost reservation could not be safely recorded; manual reconciliation is required.";
      throw error;
    }
    error.code = "AI_COST_OUTCOME_UNCERTAIN";
    error.status = error.name === "AbortError" ? 504 : 503;
    throw error;
  }
  try {
    payload = await response.json();
  } catch (error) {
    try { await markAiCostUncertain(workspaceId, referenceKey, "PROVIDER_RESPONSE_INVALID"); }
    catch (stateError) {
      error.code = "AI_COST_STATE_UPDATE_FAILED";
      error.status = 503;
      error.message = "Provider response was invalid and the reservation could not be marked uncertain.";
      throw error;
    }
    error.code = "AI_COST_OUTCOME_UNCERTAIN";
    error.status = 503;
    throw error;
  }
  if (!response.ok) {
    const status = Number(response.status || 0);
    if (status === 408 || status >= 500) {
      try { await markAiCostUncertain(workspaceId, referenceKey, "PROVIDER_HTTP_" + status); }
      catch (error) {
        error.code = "AI_COST_STATE_UPDATE_FAILED";
        error.status = 503;
        throw error;
      }
      const error = new Error("AI provider returned an ambiguous HTTP " + status + " outcome; reservation held for reconciliation.");
      error.code = "AI_COST_OUTCOME_UNCERTAIN";
      error.status = 503;
      throw error;
    }
    try { await releaseAiCost(workspaceId, referenceKey, "PROVIDER_HTTP_" + status); }
    catch (error) {
      error.code = "AI_COST_STATE_UPDATE_FAILED";
      error.status = 503;
      error.message = "Provider rejected the request but the reservation could not be released.";
      throw error;
    }
    return { response, payload, usage: null, referenceKey, outputLimit };
  }
  const usage = payload?.usageMetadata || {};
  const inputTokens = Number(usage.promptTokenCount);
  const outputTokens = Number(usage.candidatesTokenCount) + Number(usage.thoughtsTokenCount || 0);
  if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens) || inputTokens <= 0 || outputTokens < 0) {
    try { await markAiCostUncertain(workspaceId, referenceKey, "PROVIDER_USAGE_MISSING"); }
    catch (error) {
      error.code = "AI_COST_STATE_UPDATE_FAILED";
      error.status = 503;
      throw error;
    }
    const error = new Error("AI provider did not return billable token usage; reservation held for reconciliation.");
    error.code = "AI_COST_OUTCOME_UNCERTAIN";
    error.status = 503;
    throw error;
  }
  const actualUsd = actualAiCostUsd(inputTokens, outputTokens, rates);
  await settleAiCost(workspaceId, referenceKey, actualUsd, inputTokens, outputTokens);
  return { response, payload, usage: { inputTokens, outputTokens }, actualUsd, referenceKey, outputLimit };
}

module.exports = {
  estimateAiCostUsd, estimateInputTokensConservatively, actualAiCostUsd, getAiProviderRate, getElevenLabsVideoRate, reserveAiCost, settleAiCost,
  releaseAiCost, releaseConfirmedVideoCost, markAiCostUncertain, requestAiProviderWithCostGuard,
  getElevenLabsTtsRate, estimateElevenLabsTtsCostUsd, getVideoRenderRate, estimateVideoRenderCostUsd
};
