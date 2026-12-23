const { checkRuntimeSupabase } = require("./_shared/runtime-supabase-guard");

exports.handler = async (event) => {
  const rawUrl = process.env.SUPABASE_URL || "";
  const anonKey = process.env.SUPABASE_ANON_KEY || "";
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  // Configuration problems are reported as failures (non-2xx), never as success.
  const reply = (statusCode, data) => ({ statusCode, headers, body: JSON.stringify({ ok: statusCode >= 200 && statusCode < 300, ...data }) });

  const guard = checkRuntimeSupabase(process.env, event);
  if (!guard.ok) {
    return reply(503, { deploy: "blocked", supabase_configured: false, runtime_context: guard.context,
      expected_project_ref: guard.expected_project_ref || null, diagnosis: guard.code, error: guard.code, detail: guard.detail });
  }
  const runtime = { runtime_context: guard.context, expected_project_ref: guard.expected_project_ref };
  if (!rawUrl || !anonKey) return reply(503, { ...runtime, deploy: "blocked", supabase_configured: false, diagnosis: "missing_environment_variables", error: "missing_environment_variables" });
  let parsed;
  try { parsed = new URL(rawUrl.trim()); } catch {
    return reply(503, { ...runtime, deploy: "blocked", supabase_configured: true, diagnosis: "invalid_supabase_url", error: "invalid_supabase_url", detail: "Copy the Project URL from Supabase Settings > API and paste it into SUPABASE_URL." });
  }
  if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".supabase.co")) {
    return reply(503, { ...runtime, deploy: "blocked", supabase_configured: true, diagnosis: "invalid_supabase_host", error: "invalid_supabase_host", host: parsed.hostname, detail: "Expected https://<project-ref>.supabase.co" });
  }
  const endpoint = parsed.origin + "/rest/v1/articles?select=id&limit=1";
  try {
    const response = await fetch(endpoint, { headers: { apikey: anonKey, Authorization: "Bearer " + anonKey }, signal: AbortSignal.timeout(12000) });
    const body = await response.text();
    let detail = body.slice(0, 250);
    try { detail = JSON.parse(body); } catch {}
    if (!response.ok) {
      return reply(502, { ...runtime, deploy: "degraded", supabase_configured: true, host: parsed.hostname, reachable: true, http_status: response.status, diagnosis: "supabase_api_response", error: "supabase_api_response", detail });
    }
    return reply(200, { ...runtime, deploy: "ok", supabase_configured: true, host: parsed.hostname, reachable: true, http_status: response.status, diagnosis: "ok" });
  } catch (error) {
    const cause = error?.cause || {};
    return reply(502, { ...runtime, deploy: "degraded", supabase_configured: true, host: parsed.hostname, reachable: false, diagnosis: "network_or_dns_error", error: "network_or_dns_error", detail: String(error), cause_code: cause.code || null, cause_message: cause.message || null, endpoint: endpoint });
  }
};
