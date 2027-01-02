"use strict";
const assert = require("node:assert/strict");

process.env.AIVANTA_RUNTIME_CONTEXT = "branch-deploy";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
process.env.SUPER_ADMIN_EMAIL = "owner@aivanta.test";

const originalFetch = global.fetch;
const calls = [];
let authenticatedEmail = "owner@aivanta.test";
let eventStatus = "uncertain";
let eventRows = Array.from({ length: 1201 }, (_, index) => ({ id: String(index + 1).padStart(8, "0"), workspace_id: "22222222-2222-4222-8222-222222222222", reference_key: "agent-run:test:" + index, provider: "gemini", model: "gemini-test", reserved_usd: 0.4, actual_usd: null, status: "uncertain", rate_catalog: "ai_provider_model_rates", rate_version_id: "11111111-1111-4111-8111-111111111111", created_at: new Date(Date.now() - index).toISOString() }));
global.fetch = async (url, options = {}) => {
  const target = String(url);
  calls.push({ url: target, options });
  if (target.endsWith("/auth/v1/user")) {
    if (options.headers?.Authorization !== "Bearer valid-session") return new Response("{}", { status: 401 });
    return new Response(JSON.stringify({ id: "11111111-1111-4111-8111-111111111111", email: authenticatedEmail, email_confirmed_at: "2026-01-01T00:00:00.000Z" }), { status: 200 });
  }
  if (target.includes("/rest/v1/super_admin_audit_logs")) return new Response("[]", { status: 201 });
  if (target.includes("/rest/v1/super_admin_auth_attempts?") && target.includes("reason=eq.session")) return new Response(JSON.stringify([{ id: "admin-session" }]), { status: 200 });
  if (target.includes("/rest/v1/workspaces?")) return new Response(JSON.stringify([{ id: "22222222-2222-4222-8222-222222222222", name: "Test workspace", slug: "test" }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_budgets?")) return new Response(JSON.stringify([{ workspace_id: "22222222-2222-4222-8222-222222222222", monthly_budget_usd: 25, enabled: true }]), { status: 200 });
  if (target.includes("/rest/v1/ai_provider_model_rates?")) return new Response(JSON.stringify([{ provider: "gemini", model: "gemini-test", input_cost_per_1m_usd: 1, output_cost_per_1m_usd: 2, max_output_tokens: 2048, enabled: true }]), { status: 200 });
  if (target.includes("/rest/v1/elevenlabs_video_cost_rates?")) return new Response(JSON.stringify([{ model: "veo-3.1-fast-generate-001", resolution: "720p", duration_secs: 8, generate_audio: true, estimated_usd: 0.2, billing_basis: "Pro plan verified" }]), { status: 200 });
  if (target.includes("/rest/v1/elevenlabs_tts_cost_rates?")) return new Response(JSON.stringify([{ model: "eleven_multilingual_v2", output_format: "mp3_44100_128", usd_per_1000_characters: 0.02, billing_basis: "TTS account plan verified" }]), { status: 200 });
  if (target.includes("/rest/v1/video_render_cost_rates?")) return new Response(JSON.stringify([{ runner_label: "ubuntu-latest", render_mode: "final", usd_per_runner_minute: 0, estimated_runner_minutes_per_output_minute: 2, billing_basis: "Included minutes verified" }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_events?") && target.includes("select=status,provider")) return new Response(JSON.stringify([{ status: eventStatus, provider: "elevenlabs" }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_events?") && target.includes("select=status")) return new Response(JSON.stringify([{ status: eventStatus }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_events?")) {
    const parsed = new URL(target);
    const offset = Number(parsed.searchParams.get("offset") || 0);
    const limit = Number(parsed.searchParams.get("limit") || 1000);
    return new Response(JSON.stringify(eventRows.slice(offset, offset + limit)), { status: 200 });
  }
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

    authenticatedEmail = "legacy-admin@aivanta.test";
    response = await handler({ httpMethod: "GET", headers: { authorization: "Bearer valid-session" } });
    assert.equal(response.statusCode, 403, "legacy admin_users membership must not grant global AI cost access");
    assert.ok(!calls.some(call => call.url.includes("/rest/v1/admin_users?")), "AI cost management must not rely on legacy admin_users authorization");

    authenticatedEmail = "owner@aivanta.test";
    response = await handler({ httpMethod: "GET", headers: { authorization: "Bearer valid-session" } });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["Cache-Control"], /no-store/);
    let payload = JSON.parse(response.body);
    assert.equal(payload.workspaces.length, 1);
    assert.equal(payload.rates[0].model, "gemini-test");
    assert.equal(payload.video_rates[0].billing_basis, "Pro plan verified");
    assert.equal(payload.tts_rates[0].output_format, "mp3_44100_128");
    assert.equal(payload.render_rates[0].usd_per_runner_minute, 0);
    assert.equal(payload.events.length, 1000, "Super Admin event history should return only the newest 1,000 rows");
    assert.equal(payload.events[0].status, "uncertain");
    assert.equal(payload.events_truncated, true, "history truncation must be explicit while totals remain complete");
    assert.equal(payload.events[0].rate_catalog, "ai_provider_model_rates");
    assert.equal(payload.events[0].rate_version_id, "11111111-1111-4111-8111-111111111111");
    const eventQuery = calls.find(c => c.url.includes("/rest/v1/workspace_ai_cost_events?"));
    assert.ok(eventQuery.url.includes("rate_version_id"), "admin audit must retrieve immutable rate version references");
    assert.ok(eventQuery.url.includes("period_start=gte."), "dashboard event query must include a real period filter");
    assert.ok(!eventQuery.url.includes("${"), "dashboard event query must not send literal template placeholders");
    assert.equal(payload.totals["22222222-2222-4222-8222-222222222222"].uncertain_count, 1201, "totals must include every page, not only the displayed history window");
    assert.ok(Math.abs(payload.totals["22222222-2222-4222-8222-222222222222"].committed_usd - 480.4) < 1e-9, "all 1,201 reservations must contribute to the total within floating-point tolerance");
    const pagedEventQueries = calls.filter(c => c.url.includes("/rest/v1/workspace_ai_cost_events?") && c.url.includes("select=id,workspace_id"));
    assert.equal(pagedEventQueries.length, 3, "all event pages must be fetched");
    assert.ok(pagedEventQueries.some(c => new URL(c.url).searchParams.get("offset") === "1000"));

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "settle_event", workspace_id: "22222222-2222-4222-8222-222222222222",
      reference_key: "agent-run:test:1", actual_usd: 0.3, input_tokens: 1200, output_tokens: 800
    }) });
    assert.equal(response.statusCode, 200, "uncertain provider event should reconcile with verified usage");
    eventStatus = "reserved";
    const { __test } = require("../netlify/functions/ai-cost-management");
    await assert.rejects(
      () => __test.fetchAllRows("workspace_ai_cost_events?select=id", "id.asc", 10, 2, async () => Array.from({ length: 10 }, (_, index) => ({ id: index }))),
      /safe pagination ceiling/,
      "a full final page must fail closed instead of reporting partial cost totals"
    );
    await assert.rejects(
      () => __test.fetchAllRows("workspace_ai_cost_events?select=id", "id.asc", 10, 2, async () => null),
      /invalid page/,
      "invalid database pages must fail closed"
    );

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
    console.log("AI cost management API tests passed: true Super Admin gate, legacy-admin denial, full paginated dashboard aggregation, bounded event history, fail-closed pagination, budget/rate validation, verified-event reconciliation and Super Admin audit writes.");
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
