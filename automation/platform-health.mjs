import { assertProductionSupabaseUrl } from "./production-supabase-origin.mjs";
// Read-only AIVANTA integration diagnostics. Never publishes content or prints secrets.
const timeoutMs = 12000;

async function probe(name, fn) {
  try {
    const detail = await fn();
    return { name, status: "healthy", detail };
  } catch (error) {
    return { name, status: "unhealthy", detail: safeMessage(error) };
  }
}

function safeMessage(error) {
  return String(error?.message || error || "Unknown error")
    .replace(/Bearer\s+[^\s]+/gi, "Bearer [REDACTED]")
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot[REDACTED]")
    .slice(0, 240);
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("HTTP " + response.status);
  return body;
}

export function credentialStatus(env, keys) {
  const present = keys.every(key => Boolean(env[key]));
  return {
    name: keys.join(" + "),
    status: present ? "credentials_present_unverified" : "missing_credentials",
    detail: present ? "Required variables are present; remote authorization is not verified." : "One or more required variables are missing.",
  };
}

// OAuth app credentials are shared developer configuration. They are distinct from
// each customer's per-user access/refresh tokens stored in AIVANTA's database.
export function oauthAppStatus(env, platform, keys, options = {}) {
  const requiredPresent = keys.every(key => Boolean(env[key]));
  const alternativePresent = !options.anyOf?.length || options.anyOf.some(key => Boolean(env[key]));
  const present = requiredPresent && alternativePresent;
  const missing = keys.filter(key => !env[key]);
  if (!alternativePresent) missing.push("one of " + options.anyOf.join(" or "));
  return {
    name: platform + " OAuth app configuration",
    status: present ? "app_configured" : "missing_app_configuration",
    detail: present
      ? "Developer app credentials are present; each user's account connection is separate and is not checked here."
      : "Missing developer app configuration: " + missing.join(", ") + ". User account tokens are not required as global environment variables.",
    ...(options.note ? { note: options.note } : {}),
  };
}

export async function runDiagnostics(env = process.env) {
  const results = [];
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    // Production-only: do not send the service-role key to a non-production Supabase project.
    assertProductionSupabaseUrl("Platform diagnostics", env.SUPABASE_URL);
    results.push(await probe("Supabase REST", async () => {
      const url = env.SUPABASE_URL.replace(/\/+$/, "") + "/rest/v1/workspaces?select=id&limit=1";
      await requestJson(url, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY } });
      return "REST endpoint responded successfully.";
    }));
  } else {
    results.push({ name: "Supabase REST", status: "missing_credentials", detail: "SUPABASE_URL or service-role key is missing." });
  }

  if (env.TELEGRAM_BOT_TOKEN) {
    results.push(await probe("Telegram Bot API", async () => {
      const me = await requestJson("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/getMe");
      if (!me.ok || !me.result?.id) throw new Error("Telegram getMe did not confirm the bot.");
      if (env.TELEGRAM_NEWS_CHAT_ID) {
        const chat = await requestJson("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/getChat?chat_id=" + encodeURIComponent(env.TELEGRAM_NEWS_CHAT_ID));
        if (!chat.ok || !chat.result?.id) throw new Error("Telegram getChat did not confirm the configured news chat.");
      }
      return env.TELEGRAM_NEWS_CHAT_ID ? "Bot identity and configured news chat verified." : "Bot identity verified; news chat was not checked.";
    }));
  } else {
    results.push({ name: "Telegram Bot API", status: "missing_credentials", detail: "TELEGRAM_BOT_TOKEN is missing." });
  }

  results.push(
    credentialStatus(env, ["GEMINI_API_KEY"]),
    oauthAppStatus(env, "YouTube", ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"]),
    oauthAppStatus(env, "Facebook", ["META_APP_ID", "META_APP_SECRET"]),
    oauthAppStatus(env, "Instagram", ["META_INSTAGRAM_APP_ID"], {
      anyOf: ["META_INSTAGRAM_APP_SECRET", "META_APP_SECRET"],
      note: "Instagram Login app credentials; META_APP_SECRET is supported as the shared secret fallback."
    }),
    oauthAppStatus(env, "TikTok", ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"]),
    oauthAppStatus(env, "LinkedIn", ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"]),
    oauthAppStatus(env, "X", ["X_CLIENT_ID"], { note: "X authorization uses PKCE; a client secret is not required by the current OAuth flow." }),
    oauthAppStatus(env, "Threads", ["THREADS_APP_ID", "THREADS_APP_SECRET"])
  );
  return results;
}

export function renderReport(results, now = new Date()) {
  const lines = [
    "# AIVANTA Integration Diagnostics",
    "",
    "Checked: " + now.toISOString(),
    "",
    "| Integration | Status | Details |",
    "|---|---|---|",
    ...results.map(item => "| " + item.name + " | " + item.status + " | " + String(item.detail).replace(/\|/g, "/") + " |"),
    "",
    "OAuth app configuration is shared developer setup. Customer social accounts connect separately; their per-user tokens are stored in AIVANTA and are not required as global environment variables.",
    "Credential presence does not prove that a platform token is valid or that publishing is enabled. This diagnostic performs no content publishing.",
  ];
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], "file:").href) {
  const results = await runDiagnostics();
  const report = renderReport(results);
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import("node:fs/promises");
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, report + "\n");
  }
  if (results.some(item => item.status === "unhealthy")) process.exitCode = 1;
}
