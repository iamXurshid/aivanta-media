"use strict";

const { rest, decryptCredentialBundle } = require("./aivanta");
const { encryptCredentialBundle } = require("./credential-crypto");

const DEFAULT_REFRESH_BUFFER_MS = 10 * 60 * 1000;

function isTokenExpiringSoon(tokenExpiresAt, bufferMs = DEFAULT_REFRESH_BUFFER_MS) {
  if (!tokenExpiresAt) return false;
  const expiryMs = new Date(tokenExpiresAt).getTime();
  if (Number.isNaN(expiryMs)) return false;
  return expiryMs <= Date.now() + bufferMs;
}

function isTokenExpired(tokenExpiresAt) {
  if (!tokenExpiresAt) return false;
  const expiryMs = new Date(tokenExpiresAt).getTime();
  if (Number.isNaN(expiryMs)) return false;
  return expiryMs <= Date.now();
}

async function readLatestConnectedCredentials(account) {
  const rows = await rest(
    "social_accounts?id=eq." + encodeURIComponent(account.id) +
    (account.client_id ? "&client_id=eq." + encodeURIComponent(account.client_id) : "") +
    "&select=access_token_ciphertext,token_expires_at,status&limit=1"
  );
  const latest = rows?.[0];
  if (!latest || latest.status !== "connected") return null;
  return {
    credentials: decryptCredentialBundle(latest.access_token_ciphertext),
    token_expires_at: latest.token_expires_at
  };
}

// Meta (Threads / Instagram Login) refresh endpoints answer HTTP 400 for temporary
// conditions too (rate limits, transient API errors), so the HTTP status alone does
// not mean the user must reconnect. Only explicit invalid/expired-token signals do.
const META_TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 368, 613]);
const META_TOKEN_SUBCODES = new Set([458, 459, 460, 463, 464, 467, 492]);

function isPermanentMetaRefreshFailure(status, data) {
  const httpStatus = Number(status || 0);
  if (httpStatus === 429 || httpStatus === 408 || httpStatus >= 500) return false;
  const err = data && typeof data.error === "object" && data.error ? data.error : {};
  if (err.is_transient === true) return false;
  const code = Number(err.code);
  if (META_TRANSIENT_CODES.has(code)) return false;
  if (code === 190 || code === 102) return true;
  if (META_TOKEN_SUBCODES.has(Number(err.error_subcode))) return true;
  const type = String(err.type || "");
  const message = String(err.message || (typeof data?.error === "string" ? data.error : "") || "");
  if (/OAuthException/i.test(type) && /(access token|session)/i.test(message) && /(invalid|expired|revoked|logged out|not authorized)/i.test(message)) return true;
  if (httpStatus === 401 && !code) return true;
  return false;
}

function isPermanentRefreshError(error) {
  if (!error) return false;
  if (error.reauthorize) return true;
  const code = String(error.code || "").toLowerCase();
  if (["invalid_grant", "invalid_token", "expired_token", "unauthorized_client"].includes(code)) return true;
  return false;
}

async function postForm(url, values, headers = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(values),
    signal: AbortSignal.timeout(25000)
  });
  const data = await response.json().catch(() => ({}));
  const errCode = data?.error?.code || (typeof data?.error === "string" ? data.error : null) || data?.data?.error;
  if (!response.ok || (errCode && errCode !== "ok")) {
    const error = new Error(String(data?.error_description || data?.error?.message || errCode || "Provider token refresh failed."));
    error.status = response.status;
    error.code = errCode || null;
    if (response.status === 401 || ["invalid_grant", "invalid_token", "expired_token"].includes(String(errCode || "").toLowerCase())) {
      error.reauthorize = true;
    }
    throw error;
  }
  return data;
}

async function refreshSocialAccountToken(account) {
  const bundle = decryptCredentialBundle(account.access_token_ciphertext);
  const savedRefresh = account.refresh_token_ciphertext ? decryptCredentialBundle(account.refresh_token_ciphertext) : null;
  const refreshToken = savedRefresh?.refresh_token || bundle.refresh_token || null;
  const provider = account.platform;

  if (account.refresh_expires_at && isTokenExpired(account.refresh_expires_at)) {
    throw Object.assign(new Error("Refresh token has expired; reauthorization is required."), { reauthorize: true });
  }

  let next;
  if (provider === "youtube") {
    if (!refreshToken) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
    if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) {
      throw new Error("YouTube OAuth app is not configured.");
    }
    next = await postForm("https://oauth2.googleapis.com/token", {
      client_id: process.env.YOUTUBE_CLIENT_ID,
      client_secret: process.env.YOUTUBE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    });
  } else if (provider === "tiktok") {
    if (!refreshToken) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
    const sandbox = String(bundle.oauth_environment || "production").toLowerCase() === "sandbox";
    const clientKey = sandbox ? process.env.TIKTOK_SANDBOX_CLIENT_KEY : process.env.TIKTOK_CLIENT_KEY;
    const clientSecret = sandbox ? process.env.TIKTOK_SANDBOX_CLIENT_SECRET : process.env.TIKTOK_CLIENT_SECRET;
    if (!clientKey || !clientSecret) {
      throw new Error(sandbox ? "TikTok Sandbox OAuth app is not configured." : "TikTok OAuth app is not configured.");
    }
    const raw = await postForm("https://open.tiktokapis.com/v2/oauth/token/", {
      client_key: clientKey,
      client_secret: clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken
    });
    next = raw?.data || raw;
  } else if (provider === "x") {
    if (!refreshToken) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
    const id = process.env.X_CLIENT_ID;
    const secret = process.env.X_CLIENT_SECRET || "";
    if (!id) throw new Error("X OAuth app is not configured.");
    const headers = secret ? { Authorization: "Basic " + Buffer.from(id + ":" + secret).toString("base64") } : {};
    next = await postForm(
      "https://api.x.com/2/oauth2/token",
      { grant_type: "refresh_token", refresh_token: refreshToken, ...(!secret ? { client_id: id } : {}) },
      headers
    );
  } else if (provider === "linkedin") {
    if (!refreshToken) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
    if (!process.env.LINKEDIN_CLIENT_ID || !process.env.LINKEDIN_CLIENT_SECRET) {
      throw new Error("LinkedIn OAuth app is not configured.");
    }
    next = await postForm("https://www.linkedin.com/oauth/v2/accessToken", {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: process.env.LINKEDIN_CLIENT_ID,
      client_secret: process.env.LINKEDIN_CLIENT_SECRET
    });
  } else if (provider === "threads") {
    if (!bundle.access_token) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
    const url = new URL("https://graph.threads.net/refresh_access_token");
    url.searchParams.set("grant_type", "th_refresh_token");
    url.searchParams.set("access_token", bundle.access_token);
    const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
      const error = new Error(String(data?.error?.message || "Threads token refresh failed."));
      error.status = response.status;
      error.code = data?.error?.code ?? null;
      if (isPermanentMetaRefreshFailure(response.status, data)) error.reauthorize = true;
      throw error;
    }
    next = data;
  } else if (provider === "instagram" && String(bundle.login_type || "").toLowerCase() === "instagram_login") {
    if (!bundle.access_token) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
    const url = new URL("https://graph.instagram.com/refresh_access_token");
    url.searchParams.set("grant_type", "ig_refresh_token");
    url.searchParams.set("access_token", bundle.access_token);
    const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
      const error = new Error(String(data?.error?.message || "Instagram token refresh failed."));
      error.status = response.status;
      error.code = data?.error?.code ?? null;
      if (isPermanentMetaRefreshFailure(response.status, data)) error.reauthorize = true;
      throw error;
    }
    next = data;
  } else {
    throw Object.assign(new Error("Provider token refresh is not supported; reauthorization is required."), { reauthorize: true });
  }

  if (!next?.access_token) throw new Error("Provider did not return a new access token.");
  const expiresIn = Number(next.expires_in || 0);
  if (!expiresIn) throw new Error("Provider did not return token expiry.");

  const updatedBundle = {
    ...bundle,
    access_token: next.access_token,
    token_type: next.token_type || bundle.token_type || "Bearer",
    scope: next.scope || bundle.scope || ""
  };
  const nowIso = new Date().toISOString();
  const tokenExpiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
  const patch = {
    access_token_ciphertext: encryptCredentialBundle(updatedBundle),
    token_expires_at: tokenExpiresAt,
    status: "connected",
    last_error_code: null,
    updated_at: nowIso
  };
  if (next.refresh_token) {
    patch.refresh_token_ciphertext = encryptCredentialBundle({ refresh_token: next.refresh_token });
  }
  if (next.refresh_expires_in) {
    patch.refresh_expires_at = new Date(Date.now() + Number(next.refresh_expires_in) * 1000).toISOString();
  }

  const filter = "id=eq." + encodeURIComponent(account.id) +
    (account.client_id ? "&client_id=eq." + encodeURIComponent(account.client_id) : "") +
    (account.updated_at ? "&updated_at=eq." + encodeURIComponent(account.updated_at) : "&updated_at=is.null");
  const written = await rest("social_accounts?" + filter, {
    method: "PATCH",
    body: JSON.stringify(patch),
    prefer: "return=representation"
  });

  if (written?.length === 1) {
    return { credentials: updatedBundle, token_expires_at: tokenExpiresAt, refreshed: true };
  }

  // A concurrent refresh or reconnect won the compare-and-swap. Use the latest
  // connected credentials instead of returning or persisting this stale response.
  const latest = await readLatestConnectedCredentials(account);
  if (!latest || isTokenExpired(latest.token_expires_at)) {
    throw Object.assign(new Error("Social account changed during token refresh; retry publishing."), { status: 409, retryable: true, code: "OAUTH_REFRESH_CONFLICT" });
  }
  return { ...latest, refreshed: true };
}

async function ensureFreshAccountCredentials(job, bufferMs = DEFAULT_REFRESH_BUFFER_MS) {
  let account = null;
  if (job.social_account_id && job.client_id) {
    const rows = await rest(
      "social_accounts?id=eq." + encodeURIComponent(job.social_account_id) +
      "&client_id=eq." + encodeURIComponent(job.client_id) +
      "&select=id,client_id,platform,status,auth_method,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,refresh_expires_at,updated_at&limit=1"
    );
    account = rows?.[0] || null;
    if (!account || account.status !== "connected") {
      throw Object.assign(new Error("Social account is not connected. Reconnect the account before publishing."), { status: 401, code: "SOCIAL_ACCOUNT_NOT_CONNECTED" });
    }
  }

  const ciphertext = account?.access_token_ciphertext || job.credentials_ciphertext;
  let credentials;
  try {
    credentials = decryptCredentialBundle(ciphertext);
  } catch (error) {
    if (["TOKEN_ENCRYPTION_KEY_NOT_CONFIGURED", "TOKEN_ENCRYPTION_KEY_INVALID"].includes(error?.code)) {
      throw Object.assign(new Error("Server credential encryption configuration is unavailable. Contact an administrator; reconnecting the account will not fix this."), {
        status: 503, code: "CREDENTIAL_ENCRYPTION_CONFIG_INVALID"
      });
    }
    throw Object.assign(new Error("Stored credentials could not be decrypted. Reconnect this social account."), {
      status: 401, code: "SOCIAL_CREDENTIALS_DECRYPTION_FAILED"
    });
  }

  if (!account || account.auth_method !== "oauth" || !isTokenExpiringSoon(account.token_expires_at, bufferMs)) {
    return credentials;
  }

  try {
    const refreshed = await refreshSocialAccountToken(account);
    return refreshed.credentials;
  } catch (error) {
    if (["TOKEN_ENCRYPTION_KEY_NOT_CONFIGURED", "TOKEN_ENCRYPTION_KEY_INVALID"].includes(error?.code)) {
      throw Object.assign(new Error("Server credential encryption configuration is unavailable. Contact an administrator before retrying token refresh."), {
        status: 503, code: "CREDENTIAL_ENCRYPTION_CONFIG_INVALID"
      });
    }
    if (Number(error?.status) === 409) throw error;

    const nowIso = new Date().toISOString();
    const filter = "id=eq." + encodeURIComponent(account.id) + "&client_id=eq." + encodeURIComponent(account.client_id);
    const versionedFilter = filter +
      (account.updated_at ? "&updated_at=eq." + encodeURIComponent(account.updated_at) : "&updated_at=is.null");

    if (isPermanentRefreshError(error)) {
      const changed = await rest("social_accounts?" + versionedFilter, {
        method: "PATCH",
        body: JSON.stringify({
          status: "reauthorization_required",
          last_error_code: "OAUTH_REAUTH_REQUIRED",
          updated_at: nowIso
        }),
        prefer: "return=representation"
      }).catch(() => []);
      if (changed?.length !== 1) {
        const latest = await readLatestConnectedCredentials(account).catch(() => null);
        if (latest && !isTokenExpired(latest.token_expires_at)) return latest.credentials;
        throw Object.assign(new Error("Social account changed during token refresh; retry publishing."), { status: 409, retryable: true, code: "OAUTH_REFRESH_CONFLICT" });
      }
      throw Object.assign(new Error("OAuth token expired and could not be refreshed. Reconnect the account."), { status: 401, code: "OAUTH_REAUTH_REQUIRED" });
    }

    const changed = await rest("social_accounts?" + versionedFilter, {
      method: "PATCH",
      body: JSON.stringify({
        last_error_code: "OAUTH_REFRESH_TEMPORARY_FAILURE",
        updated_at: nowIso
      }),
      prefer: "return=representation"
    }).catch(() => []);
    if (changed?.length !== 1) {
      const latest = await readLatestConnectedCredentials(account).catch(() => null);
      if (latest && !isTokenExpired(latest.token_expires_at)) return latest.credentials;
      throw Object.assign(new Error("Social account changed during token refresh; retry publishing."), { status: 409, retryable: true, code: "OAUTH_REFRESH_CONFLICT" });
    }

    if (!isTokenExpired(account.token_expires_at)) {
      return credentials;
    }
    throw Object.assign(new Error("OAuth token refresh temporarily failed before publishing. Retry once the provider recovers."), { status: 424 });
  }
}

module.exports = {
  DEFAULT_REFRESH_BUFFER_MS,
  encryptCredentialBundle,
  isTokenExpiringSoon,
  isTokenExpired,
  isPermanentRefreshError,
  isPermanentMetaRefreshFailure,
  refreshSocialAccountToken,
  ensureFreshAccountCredentials
};
