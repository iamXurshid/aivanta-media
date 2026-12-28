# AIVANTA Wave 4.4 — Security Hardening & UI Polish

## 1. CORS Origin Allowlist Configuration (`netlify/functions/_shared/aivanta.js`)

- **Wildcard removal:** `Access-Control-Allow-Origin: *` and the `AIVANTA_ALLOWED_ORIGIN || "*"` fallback have been completely removed.
- **Environment separation:** `resolveCorsEnvironment(env)` maps `AIVANTA_ENV` (or Netlify `CONTEXT` / `NODE_ENV`) strictly into `production`, `staging`, or `development`. Any unrecognized `AIVANTA_ENV` or `CONTEXT` value **fails closed** (empty allowlist).
- **Explicit env configuration:**
  - `AIVANTA_ALLOWED_ORIGINS` (comma-separated list of exact origins, e.g. `https://aivanta-news.netlify.app,https://aivanta.uz`)
  - `AIVANTA_ALLOWED_ORIGIN` (single origin; wildcard `*` is explicitly rejected and results in fail-closed empty allowlist)
  - In `production`, `http://` origins are rejected even if passed via env vars.
- **Default allowlists when env vars are unset:**
  - `production`: `https://aivanta-news.netlify.app`, `https://aivanta.uz`, `https://www.aivanta.uz`
  - `staging`: `https://staging--aivanta-news.netlify.app` (+ valid `https://*.netlify.app` `DEPLOY_PRIME_URL`)
  - `development`: `http://localhost:8888`, `http://127.0.0.1:8888`, `http://localhost:3000`, `http://127.0.0.1:3000`, `http://localhost:4173`, `http://127.0.0.1:4173`
- **Preflight & Credentialed requests:**
  - Allowed browser `Origin` -> `204 No Content` with exact `Access-Control-Allow-Origin: <origin>`, `Vary: Origin`, `Access-Control-Max-Age: 600`.
  - Unknown/disallowed `Origin` -> `403 Forbidden` (`CORS_ORIGIN_DENIED`) with NO `Access-Control-Allow-Origin` header.
  - `Access-Control-Allow-Credentials: true` is only emitted when `credentials: true` AND the request `Origin` is explicitly allowlisted (never with `*`).
- **OAuth callbacks & Server-to-server webhooks:** Requests without an `Origin` header succeed without emitting `Access-Control-Allow-Origin`; authentication relies on HMAC/signature/state/JWT, never CORS.

---

## 2. Distributed Rate Limiter (`netlify/functions/_shared/rate-limiter.js`)

- **Pluggable distributed store architecture:**
  - `checkRateLimitDistributed()` and `checkMultiScopeRateLimit()` enforce atomic window increment + expiry across **endpoint**, **workspaceId**, **userId**, and **IP**.
  - Separate **authenticated** vs **anonymous** policies in `RATE_LIMIT_POLICIES`, overridable via env vars (`AIVANTA_RL_<ENDPOINT>_AUTH_LIMIT`, `AIVANTA_RL_<ENDPOINT>_ANON_LIMIT`, `AIVANTA_RL_<ENDPOINT>_WORKSPACE_LIMIT`, `AIVANTA_RL_<ENDPOINT>_WINDOW_MS`).
  - Standard headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and on `429 Too Many Requests`: `Retry-After` (seconds).
  - **Fail-closed in production:** When `isProductionEnv()` is true and distributed storage is missing or throws an error on sensitive endpoints (`billing-payment-gateway`, `video-render-engine`, `superadmin-control-center`, `creative-studio`), requests are blocked with `503 Service Unavailable` (`RATE_LIMIT_STORE_UNAVAILABLE`) instead of silently falling back to in-memory unlimited access.
  - **Zero Cost Guard coupling:** Rate-limit buckets are strictly separate from Wave 4.1 `workspace_ai_cost_budgets` / `workspace_ai_cost_events`.

### Live DB Provisioning Status: `BLOCKED` (Awaiting Future Approved Forward-Only Migration)

Per Wave 4.4 safety constraints, **NO migration was created or applied in `supabase/migrations/`**. Once approved in the next release phase, create a 14-digit forward-only migration (`YYYYMMDDHHMMSS_wave4_distributed_rate_limit.sql`) with:

```sql
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  window_start_ms BIGINT NOT NULL,
  reset_at_ms BIGINT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_buckets FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.aivanta_consume_rate_limit(
  p_key TEXT,
  p_limit INTEGER,
  p_window_ms BIGINT,
  p_now_ms BIGINT
)
RETURNS TABLE (
  allowed BOOLEAN,
  current_count INTEGER,
  limit_val INTEGER,
  remaining INTEGER,
  reset_at_ms BIGINT,
  retry_after_sec INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bucket_start BIGINT := (p_now_ms / p_window_ms) * p_window_ms;
  v_reset_at BIGINT := v_bucket_start + p_window_ms;
  v_count INTEGER;
BEGIN
  INSERT INTO public.rate_limit_buckets (bucket_key, window_start_ms, reset_at_ms, request_count, updated_at)
  VALUES (p_key, v_bucket_start, v_reset_at, 1, now())
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    window_start_ms = CASE
      WHEN public.rate_limit_buckets.window_start_ms = v_bucket_start THEN public.rate_limit_buckets.window_start_ms
      ELSE v_bucket_start
    END,
    reset_at_ms = CASE
      WHEN public.rate_limit_buckets.window_start_ms = v_bucket_start THEN public.rate_limit_buckets.reset_at_ms
      ELSE v_reset_at
    END,
    request_count = CASE
      WHEN public.rate_limit_buckets.window_start_ms = v_bucket_start THEN public.rate_limit_buckets.request_count + 1
      ELSE 1
    END,
    updated_at = now()
  RETURNING request_count INTO v_count;

  IF v_count > p_limit THEN
    RETURN QUERY SELECT
      FALSE,
      v_count,
      p_limit,
      0,
      v_reset_at,
      GREATEST(1, CEIL((v_reset_at - p_now_ms)::numeric / 1000.0)::integer);
  ELSE
    RETURN QUERY SELECT
      TRUE,
      v_count,
      p_limit,
      GREATEST(0, p_limit - v_count),
      v_reset_at,
      0;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.aivanta_consume_rate_limit(TEXT, INTEGER, BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_consume_rate_limit(TEXT, INTEGER, BIGINT, BIGINT) TO service_role;
```

---

## 3. CSP & HTTP Security Headers (`netlify.toml`)

- **`script-src` hardened:** Extracted the sole active inline `<script>` from `social.html` into `/social-loader.js` and **removed `'unsafe-inline'` from `script-src`**. Verified `0` occurrences of `eval()` / `new Function()` (`unsafe-eval` remains absent).
- **Tightened resource directives:**
  - `img-src`: restricted from wildcard `https:` to `'self' data: blob: https://*.supabase.co https://*.fbcdn.net https://*.cdninstagram.com https://i.ytimg.com https://yt3.ggpht.com https://*.tiktokcdn.com https://t.me`.
  - `media-src`: restricted from wildcard `https:` to `'self' data: blob: https://*.supabase.co`.
  - `frame-src 'none'` added alongside `frame-ancestors 'none'` and `object-src 'none'`.
- **`style-src 'unsafe-inline'` rationale & nonce roadmap:** Static HTML pages and `i18n.js` currently rely on inline `<style>` blocks and `style="..."` attributes. Because Netlify static `[[headers]]` cannot mint per-request nonces without a Netlify Edge Function, `style-src` retains `'unsafe-inline'` in Wave 4.4 to avoid visual regressions; moving inline styles to external stylesheets or adding an Edge Function nonce injector is scheduled for a follow-up wave.

---

## 4. Webhook Replay Protection (Click, Payme, Uzum, Kaspi, Stripe)

- `verifyWebhook()` now defaults to `requireTimestamp = true` across all 5 providers with `±300s` tolerance.
- Header-vs-signed-body timestamp tampering (`> 5s` divergence) is explicitly rejected with `replayRejected: true` (`timestamp_header_mismatch`).
- Uzum & Kaspi prefer the signed payload timestamp over an unsigned `X-Webhook-Timestamp` header and also support `${ts}.${rawBody}` HMAC signatures.
- Replay & duplicate event protection is persisted in Postgres `payment_webhook_events` via `aivanta_apply_billing_webhook` RPC (not in-memory-only). Invalid, expired, future, missing-timestamp, or mismatched webhooks return `401` with **zero DB mutation**.
