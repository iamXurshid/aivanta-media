"use strict";
const assert = require("node:assert/strict");

process.env.AIVANTA_RUNTIME_CONTEXT = "branch-deploy";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";

const originalFetch = global.fetch;
const calls = [];
let isAdmin = true;
let eventStatus = "uncertain";
global.fetch = async (url, options = {}) => {
  const target = String(url);
  calls.push({ url: target, options });
  if (target.endsWith("/auth/v1/user")) {
    if (options.headers?.Authorization !== "Bearer valid-session") return new Response("{}", { status: 401 });
    return new Response(JSON.stringify({ id: "11111111-1111-4111-8111-111111111111" }), { status: 200 });
  }
  if (target.includes("/rest/v1/admin_users?")) {
    return new Response(JSON.stringify(isAdmin ? [{ user_id: "11111111-1111-4111-8111-111111111111" }] : []), { status: 200 });
  }
  if (target.includes("/rest/v1/workspaces?")) return new Response(JSON.stringify([{ id: "22222222-2222-4222-8222-222222222222", name: "Test workspace", slug: "test" }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_budgets?")) return new Response(JSON.stringify([{ workspace_id: "22222222-2222-4222-8222-222222222222", monthly_budget_usd: 25, enabled: true }]), { status: 200 });
  if (target.includes("/rest/v1/ai_provider_model_rates?")) return new Response(JSON.stringify([{ provider: "gemini", model: "gemini-test", input_cost_per_1m_usd: 1, output_cost_per_1m_usd: 2, max_output_tokens: 2048, enabled: true }]), { status: 200 });
  if (target.includes("/rest/v1/elevenlabs_video_cost_rates?")) return new Response(JSON.stringify([{ model: "veo-3.1-fast-generate-001", resolution: "720p", duration_secs: 8, generate_audio: true, estimated_usd: 0.2, billing_basis: "Pro plan verified" }]), { status: 200 });
  if (target.includes("/rest/v1/elevenlabs_tts_cost_rates?")) return new Response(JSON.stringify([{ model: "eleven_multilingual_v2", output_format: "mp3_44100_128", usd_per_1000_characters: 0.02, billing_basis: "TTS account plan verified" }]), { status: 200 });
  if (target.includes("/rest/v1/video_render_cost_rates?")) return new Response(JSON.stringify([{ runner_label: "ubuntu-latest", render_mode: "final", usd_per_runner_minute: 0, estimated_runner_minutes_per_output_minute: 2, billing_basis: "Included minutes verified" }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_events?") && target.includes("select=status,provider")) return new Response(JSON.stringify([{ status: eventStatus, provider: "elevenlabs" }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_events?") && target.includes("select=status")) return new Response(JSON.stringify([{ status: eventStatus }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_events?")) return new Response(JSON.stringify([{ id: "event-1", workspace_id: "22222222-2222-4222-8222-222222222222", reference_key: "agent-run:test:1", provider: "gemini", model: "gemini-test", reserved_usd: 0.4, rate_catalog: "ai_provider_model_rates", rate_version_id: "11111111-1111-4111-8111-111111111111", status: eventStatus, created_at: new Date().toISOString() }]), { status: 200 });
  if (target.includes("/rest/v1/rpc/aivanta_settle_ai_cost")) return new Response(JSON.stringify({ ok: true, actual_usd: 0.3 }), { status: 200 });
  if (target.includes("/rest/v1/rpc/aivanta_save_ai_provider_rate") ||
      target.includes("/rest/v1/rpc/aivanta_save_elevenlabs_video_rate") ||
      target.includes("/rest/v1/rpc/aivanta_save_elevenlabs_tts_rate") ||
      target.includes("/rest/v1/rpc/aivanta_save_video_render_rate")) {
    const args = JSON.parse(options.body || "{}");
    assert.ok(args.p_effective_from, "rate version writes must include UTC effective_from");
    return new Response(JSON.stringify({ id: "rate-version-1", effective_from: args.p_effective_from }), { status: 200 });
  }
  if (target.includes("/rest/v1/workspace_ai_cost_budgets?on_conflict=") || target.includes("/rest/v1/ai_provider_model_rates?on_conflict=") || target.includes("/rest/v1/elevenlabs_video_cost_rates?on_conflict=") || target.includes("/rest/v1/elevenlabs_tts_cost_rates?on_conflict=") || target.includes("/rest/v1/video_render_cost_rates?on_conflict=")) return new Response(JSON.stringify([{ ok: true }]), { status: 201 });
  if (target.includes("/rest/v1/audit_events")) return new Response("[]", { status: 201 });
  return new Response(JSON.stringify({ message: "Unexpected test fetch: " + target }), { status: 500 });
};

(async () => {
  try {
    const { handler } = require("../netlify/functions/ai-cost-management");

    let response = await handler({ httpMethod: "GET", headers: {} });
    assert.equal(response.statusCode, 401, "missing session must be rejected");

    isAdmin = false;
    response = await handler({ httpMethod: "GET", headers: { authorization: "Bearer valid-session" } });
    assert.equal(response.statusCode, 403, "non-admin must be rejected");

    isAdmin = true;
    response = await handler({ httpMethod: "GET", headers: { authorization: "Bearer valid-session" } });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["Cache-Control"], /no-store/);
    let payload = JSON.parse(response.body);
    assert.equal(payload.workspaces.length, 1);
    assert.equal(payload.rates[0].model, "gemini-test");
    assert.equal(payload.video_rates[0].billing_basis, "Pro plan verified");
    assert.equal(payload.tts_rates[0].output_format, "mp3_44100_128");
    assert.equal(payload.render_rates[0].usd_per_runner_minute, 0);
    assert.equal(payload.events[0].status, "uncertain");
    assert.equal(payload.events[0].rate_catalog, "ai_provider_model_rates");
    assert.equal(payload.events[0].rate_version_id, "11111111-1111-4111-8111-111111111111");
    assert.equal(payload.events[0].rate_catalog, "ai_provider_model_rates");
    assert.equal(payload.events[0].rate_version_id, "11111111-1111-4111-8111-111111111111");
    assert.equal(payload.events[0].rate_catalog, "ai_provider_model_rates");
    assert.equal(payload.events[0].rate_version_id, "11111111-1111-4111-8111-111111111111");
    assert.ok(eventQuery.url.includes("rate_version_id"), "admin audit must retrieve immutable rate version references");
    const eventQuery = calls.find(c => c.url.includes("/rest/v1/workspace_ai_cost_events?"));
    assert.ok(eventQuery.url.includes("rate_version_id"), "admin audit must retrieve immutable rate version references");
    assert.ok(eventQuery.url.includes("rate_version_id"), "admin audit must retrieve immutable rate version references");
    assert.ok(eventQuery.url.includes("period_start=gte."), "dashboard event query must include a real period filter");
    assert.ok(!eventQuery.url.includes("${"), "dashboard event query must not send literal template placeholders");
    assert.equal(payload.totals["22222222-2222-4222-8222-222222222222"].uncertain_count, 1);

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "settle_event", workspace_id: "22222222-2222-4222-8222-222222222222",
      reference_key: "agent-run:test:1", actual_usd: 0.3, input_tokens: 1200, output_tokens: 800
    }) });
    assert.equal(response.statusCode, 200, "uncertain provider event should reconcile with verified usage");
    eventStatus = "reserved";
    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "settle_event", workspace_id: "22222222-2222-4222-8222-222222222222",
      reference_key: "agent-run:test:1", actual_usd: 0.3, input_tokens: 1200, output_tokens: 800
    }) });
    assert.equal(response.statusCode, 409, "active reservations must not be reconciled early");
    eventStatus = "uncertain";

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_budget", workspace_id: "22222222-2222-4222-8222-222222222222", monthly_budget_usd: 50, enabled: true
    }) });
    assert.equal(response.statusCode, 200, "valid budget update should succeed");

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_budget", workspace_id: "not-a-uuid", monthly_budget_usd: -1, enabled: true
    }) });
    assert.equal(response.statusCode, 400, "invalid budget must be rejected");

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_rate", provider: "gemini", model: "gemini-test", input_cost_per_1m_usd: 1,
      output_cost_per_1m_usd: 2, max_output_tokens: 2048, enabled: true
    }) });
    assert.equal(response.statusCode, 200, "valid model rate update should succeed");

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_rate", provider: "gemini", model: "bad model", input_cost_per_1m_usd: 0,
      output_cost_per_1m_usd: 2, max_output_tokens: 9000, enabled: true
    }) });
    assert.equal(response.statusCode, 400, "invalid model pricing must be rejected");

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_video_rate", model: "veo-3.1-fast-generate-001", resolution: "720p",
      duration_secs: 8, generate_audio: true, estimated_usd: 0.2,
      billing_basis: "ElevenLabs Pro plan; verified account conversion", source_reference: "https://elevenlabs.io/pricing", enabled: true
    }) });
    assert.equal(response.statusCode, 200, "valid ElevenLabs video rate should save");
    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_video_rate", model: "veo", resolution: "8k", duration_secs: 8,
      generate_audio: true, estimated_usd: 0, billing_basis: "bad", enabled: true
    }) });
    assert.equal(response.statusCode, 400, "invalid video rate must be rejected");

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "settle_video_event", workspace_id: "22222222-2222-4222-8222-222222222222",
      reference_key: "creative-video-scene:job-123", actual_usd: 0.18
    }) });
    assert.equal(response.statusCode, 200, "uncertain ElevenLabs event should settle with verified actual USD");
    eventStatus = "reserved";
    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "settle_video_event", workspace_id: "22222222-2222-4222-8222-222222222222",
      reference_key: "creative-video-scene:job-123", actual_usd: 0.18
    }) });
    assert.equal(response.statusCode, 409, "active video reservation must not reconcile early");
    eventStatus = "uncertain";


    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_tts_rate", model: "eleven_multilingual_v2", output_format: "mp3_44100_128",
      usd_per_1000_characters: 0.02, billing_basis: "Verified ElevenLabs account plan", enabled: true
    }) });
    assert.equal(response.statusCode, 200, "valid TTS rate should save");
    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_tts_rate", model: "bad model", output_format: "mp3_44100_128",
      usd_per_1000_characters: 0, billing_basis: "bad", enabled: true
    }) });
    assert.equal(response.statusCode, 400, "invalid TTS rate must be rejected");

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_render_rate", runner_label: "ubuntu-latest", render_mode: "final",
      usd_per_runner_minute: 0, estimated_runner_minutes_per_output_minute: 2,
      billing_basis: "Verified included GitHub Actions minutes", enabled: true
    }) });
    assert.equal(response.statusCode, 200, "verified included runner minutes may be configured at zero USD");
    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_render_rate", runner_label: "ubuntu-latest", render_mode: "invalid",
      usd_per_runner_minute: -1, estimated_runner_minutes_per_output_minute: 0,
      billing_basis: "bad", enabled: true
    }) });
    assert.equal(response.statusCode, 400, "invalid render runner rate must be rejected");

    const writes = calls.filter(c => c.options.method === "POST" && (c.url.includes("on_conflict=") || c.url.includes("audit_events") || c.url.includes("/rpc/aivanta_save_")));
    assert.ok(writes.some(c => c.url.includes("workspace_ai_cost_budgets?on_conflict=")));
    for (const rpc of ["aivanta_save_ai_provider_rate","aivanta_save_elevenlabs_video_rate","aivanta_save_elevenlabs_tts_rate","aivanta_save_video_render_rate"]) {
      assert.ok(writes.some(c => c.url.includes("/rpc/" + rpc)), "rate history uses atomic version RPC: " + rpc);
    }
    assert.ok(!writes.some(c => c.url.includes("ai_provider_model_rates?on_conflict=") || c.url.includes("elevenlabs_video_cost_rates?on_conflict=") || c.url.includes("elevenlabs_tts_cost_rates?on_conflict=") || c.url.includes("video_render_cost_rates?on_conflict=")), "rate versions must not be overwritten by upsert");
    console.log("AI cost management API tests passed: auth, admin gate, dashboard aggregation, budget/rate validation, verified-event reconciliation and audited writes.");
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
