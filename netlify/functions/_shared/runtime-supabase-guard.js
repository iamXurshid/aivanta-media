// Runtime guard: every Netlify Function that talks to Supabase must pass here.
// The deploy context comes ONLY from the custom variable AIVANTA_RUNTIME_CONTEXT
// (production | deploy-preview | branch-deploy). CONTEXT and DEPLOY_PRIME_URL are
// build-time variables and are deliberately NOT used here.
// Missing or unknown context, or a Supabase URL that does not belong to the
// context's project, blocks all Supabase access (fail closed).
const { AsyncLocalStorage } = require("async_hooks");
const { runWithCors, applyCors, corsHeaders } = require("./cors");
const PROD_REF = "jmeiqyktdzbrcbbrbdtl";
const TEST_REF = "avzwtwbwzbzsbaknpoxm";
const CONTEXT_VAR = "AIVANTA_RUNTIME_CONTEXT";
const EXPECTED_REF = {
  "production": PROD_REF,
  "deploy-preview": TEST_REF,
  "branch-deploy": TEST_REF
};

function parseUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return { error: "supabase_url_missing" };
  let u;
  try { u = new URL(raw); } catch { return { error: "supabase_url_invalid" }; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return { error: "supabase_url_invalid" };
  // The URL parser hides an explicit default port (":443"), so also reject any
  // explicit port in the raw authority.
  if (/^https:\/\/[^\/?#]*:/i.test(raw)) return { error: "supabase_url_invalid" };
  // Only the bare origin is accepted. A single root trailing slash is normalized;
  // any other path, and any query or fragment (even empty "?" or "#"), is rejected.
  if (u.pathname !== "/" || u.search || u.hash || /[?#]/.test(raw)) return { error: "supabase_url_invalid" };
  if (!/^[a-z0-9-]+\.supabase\.co$/.test(u.hostname.toLowerCase())) return { error: "supabase_url_invalid" };
  return { url: u };
}

// Deploy Preview / branch deploy hosts look like
//   deploy-preview-141--aivanta-news.netlify.app
//   6b29ef386c60a0754f34489b--aivanta-news.netlify.app
//   my-branch--aivanta-news.netlify.app
// The published production hosts (aivanta-news.netlify.app and any custom domain)
// never contain the "--" separator. Netlify routes by Host, so a request that
// reaches a preview deploy carries a preview Host.
const PREVIEW_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?--[a-z0-9-]+\.netlify\.app$/;

function requestHost(event) {
  const h = event && event.headers;
  if (!h || typeof h !== "object") return "";
  let raw = "";
  for (const k of Object.keys(h)) {
    if (k.toLowerCase() === "host") { raw = h[k]; break; }
  }
  return String(raw || "").trim().toLowerCase().replace(/:\d+$/, "");
}

function isPreviewDeployHost(host) {
  return PREVIEW_HOST.test(String(host || ""));
}

// event is optional. When the request Host is a preview/branch deploy host and
// AIVANTA_RUNTIME_CONTEXT says "production" (the variable is shared with the
// production deploy), the effective context becomes "deploy-preview". The
// preview must then use the test Supabase project; a production SUPABASE_URL is
// refused (preview_points_to_production_supabase). Preview never reports
// runtime_context "production". Production hosts are not affected.
// Request scope set by withRuntimeGuard, so inner checks (assertRuntimeSupabase in
// _shared/aivanta.js and direct callers) see the same request Host.
const requestScope = new AsyncLocalStorage();

function checkRuntimeSupabase(env = process.env, event) {
  const rawContext = env[CONTEXT_VAR];
  let context = typeof rawContext === "string" ? rawContext.trim().toLowerCase() : "";
  const scoped = event === undefined ? requestScope.getStore() : undefined;
  const previewRequest = scoped ? scoped.previewRequest : isPreviewDeployHost(requestHost(event));
  if (previewRequest && context === "production") context = "deploy-preview";
  if (!context) {
    if (previewRequest) {
      return { ok: false, status: 503, code: "runtime_context_missing", context: "deploy-preview",
        detail: CONTEXT_VAR + " is not set for Functions. Supabase access is blocked." };
    }
    return { ok: false, status: 503, code: "runtime_context_missing", context: null,
      detail: CONTEXT_VAR + " is not set for Functions. Supabase access is blocked." };
  }
  if (!Object.prototype.hasOwnProperty.call(EXPECTED_REF, context)) {
    if (previewRequest) {
      return { ok: false, status: 503, code: "runtime_context_unknown", context: "deploy-preview",
        detail: CONTEXT_VAR + " must be production, deploy-preview, or branch-deploy. Supabase access is blocked." };
    }
    return { ok: false, status: 503, code: "runtime_context_unknown", context: null,
      detail: CONTEXT_VAR + " must be production, deploy-preview, or branch-deploy. Supabase access is blocked." };
  }
  const expectedRef = EXPECTED_REF[context];
  const parsed = parseUrl(env.SUPABASE_URL);
  if (parsed.error) {
    return { ok: false, status: 503, code: parsed.error, context, expected_project_ref: expectedRef,
      detail: "SUPABASE_URL is " + (parsed.error === "supabase_url_missing" ? "missing" : "not a valid https Supabase URL") + " for runtime context " + context + "." };
  }
  const host = parsed.url.hostname.toLowerCase();
  if (host !== expectedRef + ".supabase.co") {
    let code = "supabase_url_wrong_project";
    if (context !== "production" && host === PROD_REF + ".supabase.co") code = "preview_points_to_production_supabase";
    if (context === "production" && host === TEST_REF + ".supabase.co") code = "production_points_to_test_supabase";
    return { ok: false, status: 503, code, context, expected_project_ref: expectedRef,
      detail: "SUPABASE_URL does not belong to the Supabase project allowed for runtime context " + context + "." };
  }
  return { ok: true, status: 200, code: "ok", context, expected_project_ref: expectedRef };
}

class RuntimeGuardError extends Error {
  constructor(result) {
    super("[AIVANTA] " + result.code + ": " + result.detail);
    this.name = "RuntimeGuardError";
    this.code = result.code;
    this.guard = result;
  }
}

function assertRuntimeSupabase(env = process.env) {
  const result = checkRuntimeSupabase(env);
  if (!result.ok) throw new RuntimeGuardError(result);
  return result;
}

function blockedResponse(result) {
  return {
    statusCode: result.status || 503,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify({ ok: false, error: result.code, diagnosis: result.code,
      runtime_context: result.context, expected_project_ref: result.expected_project_ref || null, detail: result.detail })
  };
}

// Wrap a function handler so the guard runs before any handler code.
function withRuntimeGuard(handler) {
  const guarded = async function (event, context) {
    const previewRequest = isPreviewDeployHost(requestHost(event));
    return requestScope.run({ previewRequest }, () => runWithCors(event, async () => {
      const result = checkRuntimeSupabase(process.env, event);
      if (!result.ok) {
        console.error("[AIVANTA] Supabase runtime guard blocked request:", result.code);
        const blocked = blockedResponse(result);
        return { ...blocked, headers: { ...blocked.headers, ...corsHeaders(event) } };
      }
      // CORS only controls browser reads. Never reject server-to-server webhooks
      // or OAuth redirects here; each endpoint retains its own verification.
      return applyCors(await handler(event, context), event);
    }));
  };
  return guarded;
}

module.exports = { checkRuntimeSupabase, assertRuntimeSupabase, withRuntimeGuard, blockedResponse, RuntimeGuardError, isPreviewDeployHost, requestHost, PROD_REF, TEST_REF, CONTEXT_VAR };
