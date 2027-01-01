// Runtime guard: every Netlify Function that talks to Supabase must pass here.
// The deploy context comes ONLY from the custom variable AIVANTA_RUNTIME_CONTEXT
// (production | deploy-preview | branch-deploy). CONTEXT and DEPLOY_PRIME_URL are
// build-time variables and are deliberately NOT used here.
// Missing or unknown context, or a Supabase URL that does not belong to the
// context's project, blocks all Supabase access (fail closed).
const { AsyncLocalStorage } = require("async_hooks");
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

// Service key binding (added by fix/preview-service-key-guard).
// The URL check above proves SUPABASE_URL belongs to the context's project, but it
// says nothing about SUPABASE_SERVICE_ROLE_KEY. A legacy service_role JWT carries
// its project in the "ref" claim, so:
//   - a legacy key whose ref differs from the SUPABASE_URL project is refused;
//   - in deploy-preview / branch-deploy a legacy key issued for the production
//     project is refused (preview_service_key_is_production);
//   - in deploy-preview / branch-deploy a new-style sb_secret_ key carries no
//     project ref, so it cannot be proven to be the Staging key: refused
//     (preview_service_key_unverifiable) until previews use a verifiable key.
//   - a missing key is left to the existing "configuration missing" handling.
// Non-JWT placeholder strings (used only by local tests) carry no ref and are
// not treated as production keys. The key value is never logged or returned.
const SERVICE_KEY_VAR = "SUPABASE_SERVICE_ROLE_KEY";

function decodeJwtPayload(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || !parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
}

function checkServiceRoleKeyBinding(env, context, urlRef) {
  const key = typeof env[SERVICE_KEY_VAR] === "string" ? env[SERVICE_KEY_VAR].trim() : "";
  if (!key) return { ok: true, code: "service_key_missing_skipped" };
  const nonProduction = context !== "production";
  if (/^sb_secret_/.test(key)) {
    if (nonProduction) {
      return { ok: false, code: "preview_service_key_unverifiable",
        detail: SERVICE_KEY_VAR + " is a secret key without a project ref; it cannot be verified as the test project key for runtime context " + context + ". Supabase access is blocked." };
    }
    return { ok: true, code: "ok" };
  }
  const payload = decodeJwtPayload(key);
  if (!payload) return { ok: true, code: "service_key_not_legacy_jwt" };
  const ref = typeof payload.ref === "string" ? payload.ref : "";
  if (nonProduction && ref === PROD_REF) {
    return { ok: false, code: "preview_service_key_is_production",
      detail: SERVICE_KEY_VAR + " belongs to the production Supabase project, which is not allowed for runtime context " + context + ". Supabase access is blocked." };
  }
  if (!ref || ref !== urlRef) {
    return { ok: false, code: "service_key_project_mismatch",
      detail: SERVICE_KEY_VAR + " does not belong to the Supabase project in SUPABASE_URL for runtime context " + context + ". Supabase access is blocked." };
  }
  if (payload.role !== undefined && payload.role !== "service_role") {
    return { ok: false, code: "service_key_wrong_role",
      detail: SERVICE_KEY_VAR + " is not a service_role key. Supabase access is blocked." };
  }
  return { ok: true, code: "ok" };
}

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
  const keyCheck = checkServiceRoleKeyBinding(env, context, expectedRef);
  if (!keyCheck.ok) {
    return { ok: false, status: 503, code: keyCheck.code, context, expected_project_ref: expectedRef, detail: keyCheck.detail };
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
    return requestScope.run({ previewRequest }, async () => {
      const result = checkRuntimeSupabase(process.env, event);
      if (!result.ok) {
        console.error("[AIVANTA] Supabase runtime guard blocked request:", result.code);
        return blockedResponse(result);
      }
      return handler(event, context);
    });
  };
  return guarded;
}

module.exports = { checkServiceRoleKeyBinding, checkRuntimeSupabase, assertRuntimeSupabase, withRuntimeGuard, blockedResponse, RuntimeGuardError, isPreviewDeployHost, requestHost, PROD_REF, TEST_REF, CONTEXT_VAR };
