"use strict";
const { timingSafeEqualHex, hmacSha256Hex } = require("./rate-limiter");

const SOCIAL_PLATFORMS = Object.freeze({
  instagram: {
    id: "instagram",
    name: "Instagram",
    authType: "oauth2",
    oauthAuthorizeUrl: "https://www.facebook.com/v21.0/dialog/oauth",
    oauthTokenUrl: "https://graph.facebook.com/v21.0/oauth/access_token",
    requiredEnvVars: ["META_APP_ID", "META_APP_SECRET"],
    scopes: ["instagram_basic", "instagram_content_publish", "instagram_manage_comments", "instagram_manage_insights", "pages_show_list"],
    tokenRefreshPolicy: { supportsRefresh: true, longLivedTtlDays: 60, refreshBeforeDays: 7 },
    webhookHeader: "x-hub-signature-256",
    webhookPrefix: "sha256=",
    capabilities: { publish_post: true, publish_video: true, publish_story: true, scheduling: true, comment_sync: true, auto_reply: true, webhooks: true, analytics_api: true },
    mediaRules: { aspectRatios: ["9:16", "1:1", "4:5", "16:9"], maxVideoDurationSec: 90, maxVideoSizeMb: 100, maxCaptionChars: 2200, allowedVideoCodecs: ["h264", "hevc"] },
    officialRestrictions: [
      "Requires Instagram Business or Creator account linked to a Facebook Page.",
      "Direct publishing requires approved Meta App Review permissions for production users."
    ]
  },
  facebook: {
    id: "facebook",
    name: "Facebook Pages",
    authType: "oauth2",
    oauthAuthorizeUrl: "https://www.facebook.com/v21.0/dialog/oauth",
    oauthTokenUrl: "https://graph.facebook.com/v21.0/oauth/access_token",
    requiredEnvVars: ["META_APP_ID", "META_APP_SECRET"],
    scopes: ["pages_manage_posts", "pages_read_engagement", "pages_manage_engagement", "pages_show_list"],
    tokenRefreshPolicy: { supportsRefresh: true, longLivedTtlDays: 60, refreshBeforeDays: 7 },
    webhookHeader: "x-hub-signature-256",
    webhookPrefix: "sha256=",
    capabilities: { publish_post: true, publish_video: true, publish_story: true, scheduling: true, comment_sync: true, auto_reply: true, webhooks: true, analytics_api: true },
    mediaRules: { aspectRatios: ["16:9", "1:1", "9:16", "4:5"], maxVideoDurationSec: 240, maxVideoSizeMb: 512, maxCaptionChars: 63206, allowedVideoCodecs: ["h264"] },
    officialRestrictions: ["Official Graph API supports Facebook Pages only; personal profile posting is not supported."]
  },
  threads: {
    id: "threads",
    name: "Threads",
    authType: "oauth2",
    oauthAuthorizeUrl: "https://threads.net/oauth/authorize",
    oauthTokenUrl: "https://graph.threads.net/oauth/access_token",
    requiredEnvVars: ["THREADS_APP_ID", "THREADS_APP_SECRET"],
    scopes: ["threads_basic", "threads_content_publish", "threads_manage_replies", "threads_manage_insights"],
    tokenRefreshPolicy: { supportsRefresh: true, longLivedTtlDays: 60, refreshBeforeDays: 7 },
    webhookHeader: "x-hub-signature-256",
    webhookPrefix: "sha256=",
    capabilities: { publish_post: true, publish_video: true, publish_story: false, scheduling: true, comment_sync: true, auto_reply: true, webhooks: true, analytics_api: true },
    mediaRules: { aspectRatios: ["9:16", "1:1", "16:9"], maxVideoDurationSec: 300, maxVideoSizeMb: 250, maxCaptionChars: 500, allowedVideoCodecs: ["h264"] },
    officialRestrictions: ["Text limit is 500 characters; requires Meta Threads API approval."]
  },
  tiktok: {
    id: "tiktok",
    name: "TikTok",
    authType: "oauth2",
    oauthAuthorizeUrl: "https://www.tiktok.com/v2/auth/authorize/",
    oauthTokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    requiredEnvVars: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"],
    scopes: ["user.info.basic", "video.publish", "video.list"],
    tokenRefreshPolicy: { supportsRefresh: true, longLivedTtlDays: 1, refreshBeforeDays: 0.2 },
    webhookHeader: "tiktok-signature",
    webhookPrefix: "",
    capabilities: { publish_post: false, publish_video: true, publish_story: false, scheduling: true, comment_sync: false, auto_reply: false, webhooks: true, analytics_api: true },
    mediaRules: { aspectRatios: ["9:16", "1:1", "16:9"], maxVideoDurationSec: 600, maxVideoSizeMb: 287, maxCaptionChars: 2200, allowedVideoCodecs: ["h264", "hevc"] },
    officialRestrictions: [
      "Unaudited TikTok Content Posting API apps can only post to private/self-only drafts.",
      "Official public comment auto-reply is not available via standard TikTok Content Posting API."
    ]
  },
  youtube: {
    id: "youtube",
    name: "YouTube",
    authType: "oauth2",
    oauthAuthorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    oauthTokenUrl: "https://oauth2.googleapis.com/token",
    requiredEnvVars: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"],
    scopes: ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.force-ssl", "https://www.googleapis.com/auth/yt-analytics.readonly"],
    tokenRefreshPolicy: { supportsRefresh: true, longLivedTtlDays: 0.04, refreshBeforeDays: 0.01 },
    webhookHeader: "x-hub-signature",
    webhookPrefix: "sha256=",
    capabilities: { publish_post: false, publish_video: true, publish_story: false, scheduling: true, comment_sync: true, auto_reply: true, webhooks: true, analytics_api: true },
    mediaRules: { aspectRatios: ["16:9", "9:16"], maxVideoDurationSec: 43200, maxVideoSizeMb: 2048, maxCaptionChars: 5000, allowedVideoCodecs: ["h264", "hevc", "vp9"] },
    officialRestrictions: [
      "Unverified Google OAuth apps have uploaded videos locked to private visibility until audit completes.",
      "Subject to YouTube Data API v3 daily quota units (default 10,000 units/day)."
    ]
  },
  telegram: {
    id: "telegram",
    name: "Telegram Channels & Groups",
    authType: "bot_token",
    oauthAuthorizeUrl: null,
    oauthTokenUrl: "https://api.telegram.org",
    requiredEnvVars: ["TELEGRAM_BOT_TOKEN"],
    scopes: ["channel_post", "group_reply", "webhook"],
    tokenRefreshPolicy: { supportsRefresh: false, longLivedTtlDays: 3650, refreshBeforeDays: 0 },
    webhookHeader: "x-telegram-bot-api-secret-token",
    webhookPrefix: "",
    capabilities: { publish_post: true, publish_video: true, publish_story: false, scheduling: true, comment_sync: true, auto_reply: true, webhooks: true, analytics_api: false },
    mediaRules: { aspectRatios: ["9:16", "1:1", "16:9"], maxVideoDurationSec: 3600, maxVideoSizeMb: 50, maxCaptionChars: 1024, allowedVideoCodecs: ["h264"] },
    officialRestrictions: [
      "Bot must be added as an administrator in the target channel or group.",
      "Standard Telegram Bot API caps direct video uploads at 50 MB and does not expose full channel reach analytics."
    ]
  },
  x: {
    id: "x",
    name: "X (Twitter)",
    authType: "oauth2_pkce",
    oauthAuthorizeUrl: "https://twitter.com/i/oauth2/authorize",
    oauthTokenUrl: "https://api.twitter.com/2/oauth2/token",
    requiredEnvVars: ["X_CLIENT_ID", "X_CLIENT_SECRET"],
    scopes: ["tweet.read", "tweet.write", "users.read", "offline.access"],
    tokenRefreshPolicy: { supportsRefresh: true, longLivedTtlDays: 0.08, refreshBeforeDays: 0.02 },
    webhookHeader: "x-twitter-webhooks-signature",
    webhookPrefix: "sha256=",
    capabilities: { publish_post: true, publish_video: true, publish_story: false, scheduling: true, comment_sync: true, auto_reply: true, webhooks: false, analytics_api: true },
    mediaRules: { aspectRatios: ["16:9", "1:1", "9:16"], maxVideoDurationSec: 140, maxVideoSizeMb: 512, maxCaptionChars: 280, allowedVideoCodecs: ["h264"] },
    officialRestrictions: ["API tier determines monthly tweet write and analytics read limits (Free/Basic/Pro)."]
  },
  linkedin: {
    id: "linkedin",
    name: "LinkedIn",
    authType: "oauth2",
    oauthAuthorizeUrl: "https://www.linkedin.com/oauth/v2/authorization",
    oauthTokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    requiredEnvVars: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
    scopes: ["openid", "profile", "w_member_social", "w_organization_social", "r_organization_social"],
    tokenRefreshPolicy: { supportsRefresh: true, longLivedTtlDays: 60, refreshBeforeDays: 7 },
    webhookHeader: "x-li-signature",
    webhookPrefix: "hmacsha256=",
    capabilities: { publish_post: true, publish_video: true, publish_story: false, scheduling: true, comment_sync: true, auto_reply: true, webhooks: true, analytics_api: true },
    mediaRules: { aspectRatios: ["16:9", "1:1", "9:16"], maxVideoDurationSec: 600, maxVideoSizeMb: 200, maxCaptionChars: 3000, allowedVideoCodecs: ["h264"] },
    officialRestrictions: ["Organization analytics and company-page comments require LinkedIn Community Management API approval."]
  },
  pinterest: {
    id: "pinterest",
    name: "Pinterest",
    authType: "oauth2",
    oauthAuthorizeUrl: "https://www.pinterest.com/oauth/",
    oauthTokenUrl: "https://api.pinterest.com/v5/oauth/token",
    requiredEnvVars: ["PINTEREST_APP_ID", "PINTEREST_APP_SECRET"],
    scopes: ["boards:read", "pins:read", "pins:write", "user_accounts:read"],
    tokenRefreshPolicy: { supportsRefresh: true, longLivedTtlDays: 30, refreshBeforeDays: 5 },
    webhookHeader: "x-pinterest-signature",
    webhookPrefix: "sha256=",
    capabilities: { publish_post: true, publish_video: true, publish_story: false, scheduling: true, comment_sync: false, auto_reply: false, webhooks: false, analytics_api: true },
    mediaRules: { aspectRatios: ["9:16", "2:3", "1:1"], maxVideoDurationSec: 900, maxVideoSizeMb: 2048, maxCaptionChars: 500, allowedVideoCodecs: ["h264", "hevc"] },
    officialRestrictions: ["Pins require an existing target board_id; comment auto-reply is not offered in Pinterest API v5."]
  }
});

function getPlatformSpec(platform) {
  return SOCIAL_PLATFORMS[String(platform || "").toLowerCase()] || null;
}

function getAllPlatformSpecs(env = process.env) {
  return Object.values(SOCIAL_PLATFORMS).map((spec) => {
    const missingEnvVars = spec.requiredEnvVars.filter((k) => !env[k]);
    return {
      ...spec,
      oauth_credentials_configured: missingEnvVars.length === 0,
      missing_env_vars: missingEnvVars,
      production_ready: false,
      readiness_note: missingEnvVars.length === 0
        ? "Credentials present in env; requires live authorized OAuth account test to confirm production readiness."
        : `Missing official app credentials: ${missingEnvVars.join(", ")}`
    };
  });
}

function validateMediaForPlatform(platform, media = {}) {
  const spec = getPlatformSpec(platform);
  if (!spec) return { valid: false, errors: [`Unsupported platform: ${platform}`] };
  const errors = [];
  const rules = spec.mediaRules;
  if (media.aspectRatio && !rules.aspectRatios.includes(media.aspectRatio)) {
    errors.push(`${spec.name} does not support aspect ratio ${media.aspectRatio} (allowed: ${rules.aspectRatios.join(", ")})`);
  }
  if (media.durationSec && Number(media.durationSec) > rules.maxVideoDurationSec) {
    errors.push(`${spec.name} max video duration is ${rules.maxVideoDurationSec}s (got ${media.durationSec}s)`);
  }
  if (media.sizeMb && Number(media.sizeMb) > rules.maxVideoSizeMb) {
    errors.push(`${spec.name} max video size is ${rules.maxVideoSizeMb}MB (got ${media.sizeMb}MB)`);
  }
  if (media.caption && String(media.caption).length > rules.maxCaptionChars) {
    errors.push(`${spec.name} max caption length is ${rules.maxCaptionChars} chars (got ${String(media.caption).length})`);
  }
  if (media.videoCodec && !rules.allowedVideoCodecs.includes(String(media.videoCodec).toLowerCase())) {
    errors.push(`${spec.name} unsupported video codec ${media.videoCodec}`);
  }
  return { valid: errors.length === 0, platform: spec.id, errors };
}

function verifyPlatformWebhookSignature(platform, { rawBody, headers = {}, secret }) {
  const spec = getPlatformSpec(platform);
  if (!spec) return { valid: false, reason: "unknown_platform" };
  if (!secret) return { valid: false, reason: "missing_webhook_secret" };
  const normalizedHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    normalizedHeaders[String(k).toLowerCase()] = String(v || "");
  }
  const received = normalizedHeaders[spec.webhookHeader] || "";
  if (!received) return { valid: false, reason: `missing_header:${spec.webhookHeader}` };

  if (spec.id === "telegram") {
    return { valid: timingSafeEqualHex(received, secret), header: spec.webhookHeader };
  }
  const expected = spec.webhookPrefix + hmacSha256Hex(secret, rawBody || "");
  return { valid: timingSafeEqualHex(received, expected), header: spec.webhookHeader };
}

function evaluateAccountHealth(account, nowMs = Date.now()) {
  if (!account) return { status: "disconnected", score: 0, actionRequired: "Connect social account via official OAuth." };
  if (account.status !== "connected") {
    return { status: account.status || "disconnected", score: 10, actionRequired: "Re-authenticate account." };
  }
  const spec = getPlatformSpec(account.platform);
  const expiresAtMs = account.token_expires_at ? Date.parse(account.token_expires_at) : null;
  if (expiresAtMs && expiresAtMs <= nowMs) {
    return { status: "token_expired", score: 20, actionRequired: "Refresh or reconnect OAuth token immediately." };
  }
  const refreshWindowMs = ((spec?.tokenRefreshPolicy?.refreshBeforeDays || 5) * 86400 * 1000);
  if (expiresAtMs && (expiresAtMs - nowMs) < refreshWindowMs) {
    return { status: "token_expiring_soon", score: 65, actionRequired: "Schedule OAuth token refresh." };
  }
  if (account.last_error) {
    return { status: "degraded", score: 50, actionRequired: `Investigate last error: ${account.last_error}` };
  }
  return { status: "healthy", score: 100, actionRequired: null };
}

module.exports = {
  SOCIAL_PLATFORMS,
  getPlatformSpec,
  getAllPlatformSpecs,
  validateMediaForPlatform,
  verifyPlatformWebhookSignature,
  evaluateAccountHealth
};
