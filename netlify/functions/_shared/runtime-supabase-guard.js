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
  "branch-deploy": TEST_REF,
  // Local development (netlify dev / a developer machine). Uses the Staging
  // project, or a local Supabase stack (see LOCAL_SUPABASE_HOSTS).
  "development": TEST_REF,
  "local": TEST_REF
};
const LOCAL_CONTEXTS = new Set(["development", "local"]);
const ALLOWED_CONTEXTS_TEXT = "production, deploy-preview, branch-deploy, development, or local";
// Local Supabase CLI stack. Only accepted for development/local.
const LOCAL_SUPABASE_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
// Hosts on which a developer's `netlify dev` serves Functions.
const LOCAL_DEV_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parseUrl(value, allowLocal = false) {
  const raw = String(value || "").trim();
  if (!raw) return { error: "supabase_url_missing" };
  let u;
  try { u = new URL(raw); } catch { return { error: "supabase_url_invalid" }; }
  if (allowLocal && (u.protocol === "http:" || u.protocol === "https:") && LOCAL_SUPABASE_HOSTS.has(u.hostname.toLowerCase())
      && !u.username && !u.password && (u.pathname === "/" || u.pathname === "") && !u.search && !u.hash && !/[?#]/.test(raw)) {
    return { url: u, local: true };
  }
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

function isLocalDevHost(host) {
  return LOCAL_DEV_HOSTS.has(String(host || ""));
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

function checkServiceRoleKeyBinding(env, context, urlRef, localUrl = false) {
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
  if (localUrl) {
    if (ref === PROD_REF || ref === TEST_REF) {
      return { ok: false, code: "local_supabase_with_hosted_service_key",
        detail: SERVICE_KEY_VAR + " belongs to a hosted Supabase project, but SUPABASE_URL is a local Supabase stack. Supabase access is blocked." };
    }
    return { ok: true, code: "ok" };
  }
  if (nonProduction && ref === PROD_REF) {
    return { ok: false, code: "preview_service_key_is_production",
      detail: SERVICE_KEY_VAR + " belongs to the production Supabase project, which is not allowed for runtime context " + context + ". Supabase access is blocked." };
  }
  // Local Supabase stack: the URL carries no project ref. A legacy key issued
  // for the hosted production or Staging project is refused, so local
  // development cannot silently use a hosted project's secret.
  if (context === "production" && ref === TEST_REF) {
    return { ok: false, code: "production_service_key_is_staging",
      detail: SERVICE_KEY_VAR + " belongs to the Staging Supabase project, which is not allowed for runtime context production. Supabase access is blocked." };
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

// Public (anon / publishable) key binding. SUPABASE_ANON_KEY is used server-side
// by status.js. A legacy anon JWT carries its project ref:
//   - production refuses a key issued for the Staging project;
//   - non-production refuses a key issued for the production project;
//   - any legacy key whose ref differs from the context's project is refused.
// sb_publishable_ keys carry no ref and cannot be bound; they are public keys.
const ANON_KEY_VAR = "SUPABASE_ANON_KEY";

function checkAnonKeyBinding(env, context, expectedRef) {
  const key = typeof env[ANON_KEY_VAR] === "string" ? env[ANON_KEY_VAR].trim() : "";
  if (!key) return { ok: true, code: "anon_key_missing_skipped" };
  if (/^sb_secret_/.test(key)) {
    return { ok: false, code: "anon_key_is_secret",
      detail: ANON_KEY_VAR + " is a secret key. Only a public anon/publishable key belongs here. Supabase access is blocked." };
  }
  const payload = decodeJwtPayload(key);
  if (!payload) return { ok: true, code: "anon_key_not_legacy_jwt" };
  const ref = typeof payload.ref === "string" ? payload.ref : "";
  if (payload.role !== undefined && payload.role !== "anon") {
    return { ok: false, code: "anon_key_wrong_role",
      detail: ANON_KEY_VAR + " is not an anon key. Supabase access is blocked." };
  }
  if (context === "production" && ref === TEST_REF) {
    return { ok: false, code: "production_anon_key_is_staging",
      detail: ANON_KEY_VAR + " belongs to the Staging Supabase project, which is not allowed for runtime context production. Supabase access is blocked." };
  }
  if (context !== "production" && ref === PROD_REF) {
    return { ok: false, code: "nonproduction_anon_key_is_production",
      detail: ANON_KEY_VAR + " belongs to the production Supabase project, which is not allowed for runtime context " + context + ". Supabase access is blocked." };
  }
  if (ref && ref !== expectedRef) {
    return { ok: false, code: "anon_key_project_mismatch",
      detail: ANON_KEY_VAR + " does not belong to the Supabase project allowed for runtime context " + context + ". Supabase access is blocked." };
  }
  return { ok: true, code: "ok" };
}

function missingEnv(name, context, expectedRef, code) {
  return { ok: false, status: 503, code: code || "missing_env: " + name, missing_env: name, context: context || null,
    expected_project_ref: expectedRef || null,
    detail: "Required environment variable " + name + " is not set" + (context ? " for runtime context " + context : "") + ". Supabase access is blocked." };
}

// options.requireServiceKey: when true, an empty SUPABASE_SERVICE_ROLE_KEY is a
// clear missing_env error. Used by withRuntimeGuard and assertRuntimeSupabase
// (every database call). status.js calls checkRuntimeSupabase directly and uses
// the anon key, so it keeps its own missing-anon handling.
function checkRuntimeSupabase(env = process.env, event, options) {
  const requireServiceKey = Boolean(options && options.requireServiceKey);
  const rawContext = env[CONTEXT_VAR];
  let context = typeof rawContext === "string" ? rawContext.trim().toLowerCase() : "";
  const scoped = event === undefined ? requestScope.getStore() : undefined;
  const host = scoped ? null : requestHost(event);
  const previewRequest = scoped ? scoped.previewRequest : isPreviewDeployHost(host);
  const localRequest = scoped ? Boolean(scoped.localRequest) : isLocalDevHost(host);
  if (previewRequest && context === "production") context = "deploy-preview";
  // A request served on localhost (netlify dev) never runs as production, even
  // when the Netlify "dev" context sets AIVANTA_RUNTIME_CONTEXT=production.
  if (localRequest && !previewRequest && (context === "production" || !context)) context = "development";
  if (!context) {
    return missingEnv(CONTEXT_VAR, previewRequest ? "deploy-preview" : null, null, "runtime_context_missing");
  }
  if (!Object.prototype.hasOwnProperty.call(EXPECTED_REF, context)) {
    if (previewRequest) {
      return { ok: false, status: 503, code: "runtime_context_unknown", context: "deploy-preview",
        detail: CONTEXT_VAR + " must be " + ALLOWED_CONTEXTS_TEXT + ". Supabase access is blocked." };
    }
    return { ok: false, status: 503, code: "runtime_context_unknown", context: null,
      detail: CONTEXT_VAR + " must be " + ALLOWED_CONTEXTS_TEXT + ". Supabase access is blocked." };
  }
  const expectedRef = EXPECTED_REF[context];
  const isLocalContext = LOCAL_CONTEXTS.has(context);
  const parsed = parseUrl(env.SUPABASE_URL, isLocalContext);
  if (parsed.error) {
    if (parsed.error === "supabase_url_missing") return missingEnv("SUPABASE_URL", context, expectedRef, "supabase_url_missing");
    return { ok: false, status: 503, code: parsed.error, context, expected_project_ref: expectedRef,
      detail: "SUPABASE_URL is not a valid https Supabase URL for runtime context " + context + "." };
  }
  const urlHost = parsed.url.hostname.toLowerCase();
  if (!(parsed.local && isLocalContext) && urlHost !== expectedRef + ".supabase.co") {
    let code = "supabase_url_wrong_project";
    if (context !== "production" && urlHost === PROD_REF + ".supabase.co") code = "preview_points_to_production_supabase";
    if (context === "production" && urlHost === TEST_REF + ".supabase.co") code = "production_points_to_test_supabase";
    if (LOCAL_SUPABASE_HOSTS.has(urlHost)) code = "local_supabase_outside_development";
    return { ok: false, status: 503, code, context, expected_project_ref: expectedRef,
      detail: "SUPABASE_URL does not belong to the Supabase project allowed for runtime context " + context + "." };
  }
  const keyRef = parsed.local ? null : expectedRef;
  const keyCheck = checkServiceRoleKeyBinding(env, context, keyRef, Boolean(parsed.local));
  if (!keyCheck.ok) {
    return { ok: false, status: 503, code: keyCheck.code, context, expected_project_ref: expectedRef, detail: keyCheck.detail };
  }
  const serviceKey = typeof env[SERVICE_KEY_VAR] === "string" ? env[SERVICE_KEY_VAR].trim() : "";
  if (requireServiceKey && !serviceKey) return missingEnv(SERVICE_KEY_VAR, context, expectedRef);
  const anonCheck = checkAnonKeyBinding(env, context, expectedRef);
  if (!anonCheck.ok) {
    return { ok: false, status: 503, code: anonCheck.code, context, expected_project_ref: expectedRef, detail: anonCheck.detail };
  }
  return { ok: true, status: 200, code: "ok", context, expected_project_ref: parsed.local ? "local" : expectedRef };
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
  const result = checkRuntimeSupabase(env, undefined, { requireServiceKey: true });
  if (!result.ok) throw new RuntimeGuardError(result);
  return result;
}

function blockedResponse(result) {
  return {
    statusCode: result.status || 503,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify({ ok: false, error: result.code, diagnosis: result.code,
      runtime_context: result.context, expected_project_ref: result.expected_project_ref || null,
      missing_env: result.missing_env || null, detail: result.detail })
  };
}

// Wrap a function handler so the guard runs before any handler code.
function withRuntimeGuard(handler) {
  const guarded = async function (event, context) {
    const previewRequest = isPreviewDeployHost(requestHost(event));
    return requestScope.run({ previewRequest, localRequest: isLocalDevHost(requestHost(event)) }, () => runWithCors(event, async () => {
      const result = checkRuntimeSupabase(process.env, event, { requireServiceKey: true });
      if (!result.ok) {
        console.error("[AIVANTA] Supabase runtime guard blocked request:", result.code);
        const blocked = blockedResponse(result);
        return { ...blocked, headers: { ...blocked.headers, ...corsHeaders(event) } };
      }
      // CORS only controls browser reads. Server-to-server webhooks and OAuth redirects
      // retain their endpoint-specific signature and redirect behavior.
      return applyCors(await handler(event, context), event);
    }));
  };
  return guarded;
}

module.exports = { checkAnonKeyBinding, isLocalDevHost, checkServiceRoleKeyBinding, checkRuntimeSupabase, assertRuntimeSupabase, withRuntimeGuard, blockedResponse, RuntimeGuardError, isPreviewDeployHost, requestHost, PROD_REF, TEST_REF, CONTEXT_VAR };
