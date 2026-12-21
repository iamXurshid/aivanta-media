// Resolves the site origin used for social OAuth callback and return URLs.
// Source: process.env.URL only. Netlify documents URL as one of the read-only
// variables available to Functions at runtime (with SITE_NAME and SITE_ID); it is
// the site's main address. DEPLOY_PRIME_URL / DEPLOY_URL are build-time variables
// and are not used. There is no hardcoded fallback host.
// Accepted: https://aivanta-news.netlify.app (the only confirmed production domain),
// optional root trailing slash, and only when AIVANTA_RUNTIME_CONTEXT is production.
// Deploy previews and branch deploys have no deploy-specific URL reliably available
// at runtime, and URL would point at the main (production) address, so they fail closed.
const PRODUCTION_HOST = "aivanta-news.netlify.app";

function resolveOAuthSiteOrigin(env = process.env) {
  const context = typeof env.AIVANTA_RUNTIME_CONTEXT === "string" ? env.AIVANTA_RUNTIME_CONTEXT.trim().toLowerCase() : "";
  if (context !== "production") {
    return { ok: false, code: "oauth_not_available_outside_production",
      detail: "Social account connections are only available on the production site." };
  }
  const raw = typeof env.URL === "string" ? env.URL.trim() : "";
  if (!raw) return { ok: false, code: "oauth_site_url_missing", detail: "The site URL is not available to this function." };
  let u;
  try { u = new URL(raw); } catch { return { ok: false, code: "oauth_site_url_invalid", detail: "The site URL is not valid." }; }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.pathname !== "/" || u.search || u.hash || /[?#]/.test(raw)) {
    return { ok: false, code: "oauth_site_url_invalid", detail: "The site URL is not a bare https origin." };
  }
  if (u.hostname.toLowerCase() !== PRODUCTION_HOST) {
    return { ok: false, code: "oauth_site_url_unconfirmed_host", detail: "The site URL is not the confirmed production domain." };
  }
  return { ok: true, origin: "https://" + PRODUCTION_HOST };
}

// Validates an explicitly configured provider redirect URI (META_OAUTH_REDIRECT_URI,
// YOUTUBE_REDIRECT_URI). The value is never rewritten: it is accepted only when it is
// exactly the registered callback for that provider, otherwise rejected (fail closed).
// A trailing slash on the path is rejected: nothing in the code treats it as the same URI,
// and providers compare redirect URIs exactly.
const CALLBACK_PATHS = Object.freeze({
  meta: "/.netlify/functions/meta-oauth-callback",
  youtube: "/.netlify/functions/youtube-oauth-callback",
  social: "/.netlify/functions/social-oauth-callback"
});

function expectedRedirectUri(provider) {
  if (typeof provider !== "string" || !Object.prototype.hasOwnProperty.call(CALLBACK_PATHS, provider)) return null;
  return "https://" + PRODUCTION_HOST + CALLBACK_PATHS[provider];
}

// provider is required: "meta", "youtube" or "social". Missing or unknown provider fails closed.
function validateExplicitRedirectUri(value, provider) {
  const expected = expectedRedirectUri(provider);
  if (!expected) return { ok: false, code: "oauth_redirect_uri_provider_missing" };
  // No trimming: leading or trailing whitespace makes the value differ from the registered URI.
  const raw = typeof value === "string" ? value : "";
  if (!raw) return { ok: false, code: "oauth_redirect_uri_missing" };
  if (raw !== expected) {
    let code = "oauth_redirect_uri_mismatch";
    try {
      const u = new URL(raw);
      if (u.hostname.toLowerCase() !== PRODUCTION_HOST) code = "oauth_redirect_uri_unconfirmed_host";
      else if (u.search || u.hash || /[?#]/.test(raw)) code = "oauth_redirect_uri_query_or_fragment";
      else if (u.pathname !== CALLBACK_PATHS[provider]) code = "oauth_redirect_uri_wrong_path";
    } catch { code = "oauth_redirect_uri_invalid"; }
    return { ok: false, code };
  }
  return { ok: true, uri: raw };
}

module.exports = { resolveOAuthSiteOrigin, validateExplicitRedirectUri, expectedRedirectUri, CALLBACK_PATHS, PRODUCTION_HOST };
