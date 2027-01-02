"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest } = require("./_shared/aivanta");
const { requireSuperAdmin, writeSuperAdminAudit } = require("./_shared/super-admin-auth");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MODEL_ID = /^[A-Za-z0-9._:-]{1,160}$/;

function noStoreJson(statusCode, payload) {
  const response = json(statusCode, payload);
  response.headers = { ...(response.headers || {}), "Cache-Control": "no-store, max-age=0" };
  return response;
}

function numberIn(value, min, max) {
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

async function auditCostAdmin(auth, action, targetType, targetId, metadata = {}) {
  return writeSuperAdminAudit({
    actor_user_id: auth.user.id,
    actor_email: auth.user.email,
    action,
    target_type: targetType,
    target_id: targetId,
    outcome: "success",
    ip_hash: auth.ipHash,
    user_agent: auth.userAgent,
    metadata
  });
}

async function fetchAllRows(path, order, pageSize = 500, maxPages = 100, fetchRows = rest) {
  const rows = [];
  const separator = path.includes("?") ? "&" : "?";
  for (let page = 0; page < maxPages; page++) {
    const query = path + separator + "order=" + encodeURIComponent(order) +
      "&limit=" + pageSize + "&offset=" + (page * pageSize);
    const batch = await fetchRows(query);
    if (!Array.isArray(batch)) {
      const error = new Error("AI cost management query returned an invalid page; refusing partial totals.");
      error.status = 503;
      throw error;
    }
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
  }
  const error = new Error("AI cost management query exceeded the safe pagination ceiling; refusing partial totals.");
  error.status = 503;
  throw error;
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return noStoreJson(200, { ok: true });
  if (!["GET", "POST"].includes(event.httpMethod)) return noStoreJson(405, { error: "Method not allowed." });
  try {
    const auth = await requireSuperAdmin(event);
    if (auth.error) return auth.error;

    if (event.httpMethod === "GET") {
      const periodStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
      const [workspaces, budgets, rates, videoRates, ttsRates, renderRates, allEvents] = await Promise.all([
        fetchAllRows("workspaces?select=id,name,slug", "name.asc,id.asc"),
        fetchAllRows("workspace_ai_cost_budgets?select=workspace_id,monthly_budget_usd,currency,enabled,updated_at", "updated_at.desc,workspace_id.asc"),
        fetchAllRows("ai_provider_model_rates?select=provider,model,input_cost_per_1m_usd,output_cost_per_1m_usd,max_output_tokens,enabled,updated_at,id,effective_from,effective_until", "id.asc"),
        fetchAllRows("elevenlabs_video_cost_rates?select=model,resolution,duration_secs,generate_audio,estimated_usd,billing_basis,source_reference,enabled,updated_at,id,effective_from,effective_until", "id.asc"),
        fetchAllRows("elevenlabs_tts_cost_rates?select=model,output_format,usd_per_1000_characters,billing_basis,source_reference,enabled,updated_at,id,effective_from,effective_until", "id.asc"),
        fetchAllRows("video_render_cost_rates?select=runner_label,render_mode,usd_per_runner_minute,estimated_runner_minutes_per_output_minute,billing_basis,source_reference,enabled,updated_at,id,effective_from,effective_until", "id.asc"),
        fetchAllRows("workspace_ai_cost_events?select=id,workspace_id,reference_key,provider,model,reserved_usd,actual_usd,input_tokens,output_tokens,status,error_code,rate_catalog,rate_version_id,created_at,updated_at&period_start=gte." + encodeURIComponent(periodStart), "created_at.desc,id.asc")
      ]);
      const events = allEvents.slice(0, 1000);
      const totals = {};
      for (const row of allEvents) {
        const item = totals[row.workspace_id] || (totals[row.workspace_id] = { committed_usd: 0, settled_usd: 0, uncertain_count: 0, open_count: 0 });
        if (row.status === "reserved" || row.status === "uncertain") item.committed_usd += Number(row.reserved_usd || 0);
        else if (row.status === "settled") item.committed_usd += Number(row.actual_usd ?? row.reserved_usd ?? 0);
        if (row.status === "settled") item.settled_usd += Number(row.actual_usd || 0);
        if (row.status === "uncertain") item.uncertain_count += 1;
        if (row.status === "reserved" || row.status === "uncertain") item.open_count += 1;
      }
      return noStoreJson(200, { ok: true, workspaces, budgets, rates, video_rates: videoRates, tts_rates: ttsRates, render_rates: renderRates, events, totals, period_start: periodStart, events_truncated: allEvents.length > events.length });
    }

    let body;
    try { body = JSON.parse(event.body || "{}"); }
    catch { return noStoreJson(400, { error: "Request body must be valid JSON." }); }

    if (body.action === "settle_event") {
      const workspaceId = String(body.workspace_id || "");
      const referenceKey = String(body.reference_key || "");
      const actualUsd = numberIn(body.actual_usd, 0, 1000);
      const inputTokens = numberIn(body.input_tokens, 0, 10000000000);
      const outputTokens = numberIn(body.output_tokens, 0, 10000000000);
      if (!UUID.test(workspaceId) || referenceKey.length < 8 || referenceKey.length > 200 ||
          actualUsd === null || inputTokens === null || outputTokens === null ||
          !Number.isSafeInteger(inputTokens) || !Number.isSafeInteger(outputTokens)) {
        return noStoreJson(400, { error: "A valid workspace/event reference, provider-reported USD cost, and integer token counts are required." });
      }
      const matches = await rest("workspace_ai_cost_events?workspace_id=eq." + encodeURIComponent(workspaceId) +
        "&reference_key=eq." + encodeURIComponent(referenceKey) + "&select=status&limit=1");
      if (!matches?.length || matches[0].status !== "uncertain") {
        return noStoreJson(409, { error: "Only an event marked uncertain can be reconciled from the admin panel." });
      }
      const settled = await rest("rpc/aivanta_settle_ai_cost", {
        method: "POST",
        body: JSON.stringify({
          p_workspace_id: workspaceId, p_reference_key: referenceKey,
          p_actual_usd: actualUsd, p_input_tokens: inputTokens, p_output_tokens: outputTokens
        })
      });
      const result = Array.isArray(settled) ? settled[0] : settled;
      if (!result?.ok) return noStoreJson(409, { error: "The provider charge could not be reconciled; the reservation remains held." });
      await auditCostAdmin(auth, "ai_cost.uncertain_event_reconciled", "workspace_ai_cost_event", referenceKey, {
        workspace_id: workspaceId, actual_usd: actualUsd, input_tokens: inputTokens, output_tokens: outputTokens
      });
      return noStoreJson(200, { ok: true, actual_usd: actualUsd });
    }

    if (body.action === "save_budget") {
      const workspaceId = String(body.workspace_id || "");
      const amount = numberIn(body.monthly_budget_usd, 0.01, 1000000);
      if (!UUID.test(workspaceId) || amount === null || typeof body.enabled !== "boolean") {
        return noStoreJson(400, { error: "Choose a workspace, a monthly USD budget between 0.01 and 1,000,000, and an enabled state." });
      }
      const rows = await rest("workspace_ai_cost_budgets?on_conflict=workspace_id", {
        method: "POST", prefer: "resolution=merge-duplicates,return=representation",
        body: JSON.stringify({ workspace_id: workspaceId, monthly_budget_usd: amount, currency: "USD", enabled: body.enabled, updated_at: new Date().toISOString() })
      });
      await auditCostAdmin(auth, "ai_cost.budget_updated", "workspace", workspaceId, { monthly_budget_usd: amount, enabled: body.enabled });
      return noStoreJson(200, { ok: true, budget: rows?.[0] || null });
    }

    if (body.action === "save_rate") {
      const provider = String(body.provider || "").trim().toLowerCase();
      const model = String(body.model || "").trim();
      const inputRate = numberIn(body.input_cost_per_1m_usd, 0.00000001, 100000);
      const outputRate = numberIn(body.output_cost_per_1m_usd, 0.00000001, 100000);
      const maxOutput = numberIn(body.max_output_tokens, 1, 8192);
      if (!/^[a-z0-9_-]{2,40}$/.test(provider) || !MODEL_ID.test(model) || inputRate === null || outputRate === null || maxOutput === null || !Number.isInteger(maxOutput) || typeof body.enabled !== "boolean") {
        return noStoreJson(400, { error: "Provider, model, positive USD-per-million-token rates, output cap (1–8192), and enabled state are required." });
      }
      const effectiveFrom = body.effective_from ? new Date(body.effective_from) : new Date();
      if (!Number.isFinite(effectiveFrom.getTime())) return noStoreJson(400, { error: "A valid UTC effective-from timestamp is required." });
      const saved = await rest("rpc/aivanta_save_ai_provider_rate", { method: "POST", body: JSON.stringify({
        p_provider: provider, p_model: model, p_input: inputRate, p_output: outputRate,
        p_max_output: maxOutput, p_enabled: body.enabled, p_effective_from: effectiveFrom.toISOString()
      }) });
      const rate = Array.isArray(saved) ? saved[0] : saved;
      await auditCostAdmin(auth, "ai_cost.model_rate_version_created", "ai_provider_model_rate", provider + ":" + model,
        { input_cost_per_1m_usd: inputRate, output_cost_per_1m_usd: outputRate, max_output_tokens: maxOutput, enabled: body.enabled, effective_from: effectiveFrom.toISOString() });
      return noStoreJson(200, { ok: true, rate });
    }

    if (body.action === "save_video_rate") {
      const model = String(body.model || "").trim();
      const resolution = String(body.resolution || "").trim().toLowerCase();
      const duration = numberIn(body.duration_secs, 1, 60);
      const estimatedUsd = numberIn(body.estimated_usd, 0.000001, 100);
      const billingBasis = String(body.billing_basis || "").trim().slice(0, 240);
      const sourceReference = String(body.source_reference || "").trim().slice(0, 500);
      if (!MODEL_ID.test(model) || !["480p","720p","1080p","4k"].includes(resolution) ||
          duration === null || !Number.isInteger(duration) || estimatedUsd === null ||
          typeof body.generate_audio !== "boolean" || billingBasis.length < 5 ||
          (sourceReference && !/^https:\/\//i.test(sourceReference)) || typeof body.enabled !== "boolean") {
        return noStoreJson(400, { error: "Model, supported resolution, integer duration (1–60s), audio flag, verified USD estimate, billing basis and enabled state are required." });
      }
      const effectiveFrom = body.effective_from ? new Date(body.effective_from) : new Date();
      if (!Number.isFinite(effectiveFrom.getTime())) return noStoreJson(400, { error: "A valid UTC effective-from timestamp is required." });
      const saved = await rest("rpc/aivanta_save_elevenlabs_video_rate", { method: "POST", body: JSON.stringify({
        p_model: model, p_resolution: resolution, p_duration: duration, p_audio: body.generate_audio,
        p_estimated_usd: estimatedUsd, p_basis: billingBasis, p_source: sourceReference || null,
        p_enabled: body.enabled, p_effective_from: effectiveFrom.toISOString()
      }) });
      const videoRate = Array.isArray(saved) ? saved[0] : saved;
      await auditCostAdmin(auth, "ai_cost.elevenlabs_video_rate_version_created", "elevenlabs_video_cost_rate",
        model + ":" + resolution + ":" + duration + ":" + body.generate_audio,
        { estimated_usd: estimatedUsd, billing_basis: billingBasis, source_reference: sourceReference || null, enabled: body.enabled, effective_from: effectiveFrom.toISOString() });
      return noStoreJson(200, { ok: true, video_rate: videoRate });
    }

    if (body.action === "settle_video_event") {
      const workspaceId = String(body.workspace_id || "");
      const referenceKey = String(body.reference_key || "");
      const actualUsd = numberIn(body.actual_usd, 0, 1000);
      if (!UUID.test(workspaceId) || referenceKey.length < 8 || referenceKey.length > 200 || actualUsd === null) {
        return noStoreJson(400, { error: "A valid workspace/event reference and provider-verified actual USD charge are required." });
      }
      const matches = await rest("workspace_ai_cost_events?workspace_id=eq." + encodeURIComponent(workspaceId) +
        "&reference_key=eq." + encodeURIComponent(referenceKey) + "&select=status,provider&limit=1");
      if (!matches?.length || matches[0].status !== "uncertain" || matches[0].provider !== "elevenlabs") {
        return noStoreJson(409, { error: "Only an uncertain ElevenLabs video event can be reconciled here." });
      }
      const settled = await rest("rpc/aivanta_settle_ai_cost", { method: "POST",
        body: JSON.stringify({ p_workspace_id: workspaceId, p_reference_key: referenceKey,
          p_actual_usd: actualUsd, p_input_tokens: 0, p_output_tokens: 0 }) });
      const result = Array.isArray(settled) ? settled[0] : settled;
      if (!result?.ok) return noStoreJson(409, { error: "The provider charge could not be reconciled; the reservation remains held." });
      await auditCostAdmin(auth, "ai_cost.elevenlabs_video_event_reconciled", "workspace_ai_cost_event", referenceKey,
        { workspace_id: workspaceId, actual_usd: actualUsd });
      return noStoreJson(200, { ok: true, actual_usd: actualUsd });
    }


    if (body.action === "save_tts_rate") {
      const model = String(body.model || "").trim();
      const outputFormat = String(body.output_format || "").trim();
      const rate = numberIn(body.usd_per_1000_characters, 0.000001, 1000);
      const billingBasis = String(body.billing_basis || "").trim().slice(0, 240);
      const sourceReference = String(body.source_reference || "").trim().slice(0, 500);
      if (!MODEL_ID.test(model) || !/^[A-Za-z0-9_:-]{3,80}$/.test(outputFormat) ||
          rate === null || billingBasis.length < 5 ||
          (sourceReference && !/^https:\/\//i.test(sourceReference)) || typeof body.enabled !== "boolean") {
        return noStoreJson(400, { error: "Exact TTS model, output format, verified USD per 1,000 characters, billing basis and enabled state are required." });
      }
      const effectiveFrom = body.effective_from ? new Date(body.effective_from) : new Date();
      if (!Number.isFinite(effectiveFrom.getTime())) return noStoreJson(400, { error: "A valid UTC effective-from timestamp is required." });
      const saved = await rest("rpc/aivanta_save_elevenlabs_tts_rate", { method: "POST", body: JSON.stringify({
        p_model: model, p_format: outputFormat, p_rate: rate, p_basis: billingBasis,
        p_source: sourceReference || null, p_enabled: body.enabled, p_effective_from: effectiveFrom.toISOString()
      }) });
      const ttsRate = Array.isArray(saved) ? saved[0] : saved;
      await auditCostAdmin(auth, "ai_cost.elevenlabs_tts_rate_version_created", "elevenlabs_tts_cost_rate",
        model + ":" + outputFormat, { usd_per_1000_characters: rate, billing_basis: billingBasis, enabled: body.enabled, effective_from: effectiveFrom.toISOString() });
      return noStoreJson(200, { ok: true, tts_rate: ttsRate });
    }

    if (body.action === "save_render_rate") {
      const runnerLabel = String(body.runner_label || "").trim();
      const renderMode = String(body.render_mode || "").trim();
      const usdPerMinute = numberIn(body.usd_per_runner_minute, 0, 100);
      const runtimeFactor = numberIn(body.estimated_runner_minutes_per_output_minute, 0.01, 120);
      const billingBasis = String(body.billing_basis || "").trim().slice(0, 240);
      const sourceReference = String(body.source_reference || "").trim().slice(0, 500);
      if (!/^[A-Za-z0-9._-]{2,80}$/.test(runnerLabel) || !["preview", "final"].includes(renderMode) ||
          usdPerMinute === null || runtimeFactor === null || billingBasis.length < 5 ||
          (sourceReference && !/^https:\/\//i.test(sourceReference)) || typeof body.enabled !== "boolean") {
        return noStoreJson(400, { error: "Runner label, preview/final mode, verified runner-minute price (zero is allowed for included minutes), measured runtime factor, billing basis and enabled state are required." });
      }
      const effectiveFrom = body.effective_from ? new Date(body.effective_from) : new Date();
      if (!Number.isFinite(effectiveFrom.getTime())) return noStoreJson(400, { error: "A valid UTC effective-from timestamp is required." });
      const saved = await rest("rpc/aivanta_save_video_render_rate", { method: "POST", body: JSON.stringify({
        p_runner: runnerLabel, p_mode: renderMode, p_usd: usdPerMinute, p_factor: runtimeFactor,
        p_basis: billingBasis, p_source: sourceReference || null, p_enabled: body.enabled,
        p_effective_from: effectiveFrom.toISOString()
      }) });
      const renderRate = Array.isArray(saved) ? saved[0] : saved;
      await auditCostAdmin(auth, "ai_cost.video_render_rate_version_created", "video_render_cost_rate",
        runnerLabel + ":" + renderMode, { usd_per_runner_minute: usdPerMinute,
          estimated_runner_minutes_per_output_minute: runtimeFactor, billing_basis: billingBasis, enabled: body.enabled, effective_from: effectiveFrom.toISOString() });
      return noStoreJson(200, { ok: true, render_rate: renderRate });
    }

    return noStoreJson(400, { error: "Unsupported AI cost management action." });
  } catch (error) {
    console.error("AIVANTA AI cost management error:", error.message);
    return noStoreJson(error.status ? error.status : 500, { error: error.status && error.status < 500 ? error.message : "AI cost management request failed." });
  }
};

exports.__test = { fetchAllRows };
exports.handler = withRuntimeGuard(exports.handler);
