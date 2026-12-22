// Read-only OAuth identity checks for optional legacy/shared channel credentials.
// No publishing, token refresh rotation, or secret output. Per-user OAuth tokens live in AIVANTA's database.
const timeoutMs = 12000;
const graphVersion = process.env.META_GRAPH_API_VERSION || "v27.0";

async function getJson(url, token) {
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("HTTP " + response.status);
  return data;
}

async function postForm(url, values) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) throw new Error("OAuth token endpoint HTTP " + response.status);
  return data;
}

async function check(name, fn) {
  try {
    const detail = await fn();
    return { name, status: "healthy", detail };
  } catch (error) {
    return { name, status: "unhealthy", detail: String(error?.message || error).slice(0, 160) };
  }
}

function optionalSharedCredential(name, detail) {
  return { name, status: "not_configured_optional", detail: detail || "No shared channel token is configured. This is not a failure: customer OAuth connections are stored per account in AIVANTA and are not checked by this shared-credential diagnostic." };
}

export async function runPlatformAuthChecks(env = process.env, request = { getJson, postForm }) {
  const results = [];

  if (env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET && env.YOUTUBE_REFRESH_TOKEN) {
    results.push(await check("Optional shared YouTube OAuth + channel identity", async () => {
      const token = await request.postForm("https://oauth2.googleapis.com/token", {
        client_id: env.YOUTUBE_CLIENT_ID,
        client_secret: env.YOUTUBE_CLIENT_SECRET,
        refresh_token: env.YOUTUBE_REFRESH_TOKEN,
        grant_type: "refresh_token",
      });
      if (!token.access_token) throw new Error("Google did not issue an access token.");
      const channel = await request.getJson("https://www.googleapis.com/youtube/v3/channels?part=id%2Csnippet&mine=true", token.access_token);
      if (!channel.items?.length) throw new Error("No YouTube channel is accessible for this shared account.");
      return "Shared OAuth credential valid; channel identity read successfully.";
    }));
  } else {
    results.push(optionalSharedCredential("Optional shared YouTube channel identity"));
  }

  const graph = "https://graph.facebook.com/" + graphVersion;
  if (env.FACEBOOK_PAGE_ID && env.FACEBOOK_PAGE_ACCESS_TOKEN) {
    results.push(await check("Optional shared Facebook Page token + identity", async () => {
      const page = await request.getJson(graph + "/" + encodeURIComponent(env.FACEBOOK_PAGE_ID) + "?fields=id%2Cname", env.FACEBOOK_PAGE_ACCESS_TOKEN);
      if (!page.id) throw new Error("Facebook did not return the configured Page identity.");
      return "Shared Page token valid; Page identity read successfully.";
    }));
  } else {
    results.push(optionalSharedCredential("Optional shared Facebook Page identity"));
  }

  if (env.INSTAGRAM_USER_ID && env.INSTAGRAM_ACCESS_TOKEN) {
    results.push(await check("Optional shared Instagram token + account identity", async () => {
      const account = await request.getJson(graph + "/" + encodeURIComponent(env.INSTAGRAM_USER_ID) + "?fields=id%2Cusername%2Caccount_type", env.INSTAGRAM_ACCESS_TOKEN);
      if (!account.id) throw new Error("Instagram did not return the configured account identity.");
      return "Shared Instagram token valid; account identity read successfully.";
    }));
  } else {
    results.push(optionalSharedCredential("Optional shared Instagram account identity"));
  }

  if (env.TIKTOK_ACCESS_TOKEN) {
    results.push(await check("Optional shared TikTok access token + user identity", async () => {
      const user = await request.getJson("https://open.tiktokapis.com/v2/user/info/?fields=open_id%2Cdisplay_name", env.TIKTOK_ACCESS_TOKEN);
      if (!user.data?.user?.open_id) throw new Error("TikTok did not return a user identity.");
      return "Shared access token valid; user identity read successfully.";
    }));
  } else if (env.TIKTOK_REFRESH_TOKEN) {
    results.push({ name: "Optional shared TikTok account identity", status: "credentials_present_unverified", detail: "Only a shared refresh token is configured. Refresh is intentionally skipped to avoid rotating credentials during diagnostics." });
  } else {
    results.push(optionalSharedCredential("Optional shared TikTok account identity"));
  }

  return results;
}

export function renderAuthReport(results) {
  return [
    "# AIVANTA Optional Shared OAuth Identity Checks",
    "",
    "| Check | Status | Details |",
    "|---|---|---|",
    ...results.map(item => "| " + item.name + " | " + item.status + " | " + String(item.detail).replace(/\\|/g, "/") + " |"),
    "",
    "These checks only inspect optional shared/legacy channel credentials. They do not determine whether a customer has connected their own account; per-user OAuth connections are stored separately in AIVANTA. They do not publish or rotate credentials.",
  ].join("\\n");
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], "file:").href) {
  const results = await runPlatformAuthChecks();
  const report = renderAuthReport(results);
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import("node:fs/promises");
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, report + "\\n");
  }
  if (results.some(item => item.status === "unhealthy")) process.exitCode = 1;
}
