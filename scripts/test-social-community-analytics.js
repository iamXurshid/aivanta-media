"use strict";
const assert = require("node:assert/strict");
const { hmacSha256Hex } = require("../netlify/functions/_shared/rate-limiter");
const {
  getAllPlatformSpecs,
  validateMediaForPlatform,
  verifyPlatformWebhookSignature,
  evaluateAccountHealth
} = require("../netlify/functions/_shared/social-connectors-registry");
const { evaluateIncomingComment } = require("../netlify/functions/_shared/ai-community-manager");
const { computeWorkspaceAnalytics } = require("../netlify/functions/_shared/real-analytics-engine");

const specs = getAllPlatformSpecs({});
const ids = specs.map((s) => s.id).sort();
assert.deepEqual(ids, ["facebook", "instagram", "linkedin", "pinterest", "telegram", "threads", "tiktok", "x", "youtube"]);
for (const s of specs) {
  assert.equal(s.oauth_credentials_configured, false);
  assert.equal(s.production_ready, false);
}

assert.equal(validateMediaForPlatform("instagram", { aspectRatio: "9:16", durationSec: 45, sizeMb: 20, caption: "Salom!", videoCodec: "h264" }).valid, true);
assert.equal(validateMediaForPlatform("x", { caption: "a".repeat(300) }).valid, false);
assert.equal(validateMediaForPlatform("telegram", { sizeMb: 80 }).valid, false);

const secret = "test-meta-webhook-secret";
const payload = JSON.stringify({ object: "instagram", entry: [] });
const validSig = "sha256=" + hmacSha256Hex(secret, payload);
assert.equal(verifyPlatformWebhookSignature("instagram", { rawBody: payload, headers: { "X-Hub-Signature-256": validSig }, secret }).valid, true);
assert.equal(verifyPlatformWebhookSignature("instagram", { rawBody: payload, headers: { "X-Hub-Signature-256": "sha256=deadbeef" }, secret }).valid, false);
assert.equal(verifyPlatformWebhookSignature("telegram", { rawBody: payload, headers: { "X-Telegram-Bot-Api-Secret-Token": secret }, secret }).valid, true);

assert.equal(evaluateAccountHealth({ status: "connected", platform: "instagram", token_expires_at: new Date(Date.now() - 1000).toISOString() }).status, "token_expired");
assert.equal(evaluateAccountHealth({ status: "connected", platform: "instagram", token_expires_at: new Date(Date.now() + 30 * 86400_000).toISOString() }).status, "healthy");

const uzPos = evaluateIncomingComment({
  platform: "instagram",
  authorHandle: "dilshod_uz",
  messageText: "Juda zo‘r mahsulot, katta rahmat!",
  brandName: "AIVANTA",
  workspaceAutoReplyEnabled: true
});
assert.equal(uzPos.language, "uz");
assert.equal(uzPos.sentiment, "positive");
assert.equal(uzPos.auto_reply_allowed, true);
assert.equal(uzPos.approval_status, "approved");

const ruUrgent = evaluateIncomingComment({
  platform: "instagram",
  authorHandle: "ivan_ru",
  messageText: "Не работает оплата, верните деньги! Срочно возврат!",
  workspaceAutoReplyEnabled: true
});
assert.equal(ruUrgent.language, "ru");
assert.equal(ruUrgent.sentiment, "urgent");
assert.equal(ruUrgent.escalated, true);
assert.equal(ruUrgent.auto_reply_allowed, false);
assert.equal(ruUrgent.approval_status, "pending");

const spamMsg = evaluateIncomingComment({
  platform: "youtube",
  authorHandle: "bot999",
  messageText: "FREE CRYPTO 100% PROFIT https://scam.example.com click my bio!",
  workspaceAutoReplyEnabled: true
});
assert.equal(spamMsg.is_spam, true);
assert.equal(spamMsg.approval_status, "spam_blocked");
assert.equal(spamMsg.ai_draft_reply, null);

const tiktokPos = evaluateIncomingComment({
  platform: "tiktok",
  authorHandle: "user_tk",
  messageText: "Awesome video, love it!",
  workspaceAutoReplyEnabled: true
});
assert.equal(tiktokPos.auto_reply_allowed, false);

const noApiAnalytics = computeWorkspaceAnalytics({
  publications: [
    { platform: "instagram", status: "published", campaign_id: "c1" },
    { platform: "telegram", status: "failed", campaign_id: "c1" }
  ],
  previousPublications: [{ platform: "instagram", status: "published" }],
  communityItems: [ruUrgent],
  videoRenderJobs: [{ status: "completed" }],
  platformSnapshots: []
});
assert.equal(noApiAnalytics.summary.reach.value, null);
assert.equal(noApiAnalytics.summary.reach.provenance, "unavailable");
assert.equal(noApiAnalytics.summary.published_posts.value, 1);
assert.equal(noApiAnalytics.summary.published_posts.provenance, "db_measured");
assert.ok(noApiAnalytics.ai_recommendations.some((r) => r.code === "CONNECT_OFFICIAL_ANALYTICS_API"));

const withApiAnalytics = computeWorkspaceAnalytics({
  publications: [{ platform: "instagram", status: "published", campaign_id: "c1" }],
  platformSnapshots: [{ reach: 4200, impressions: 5000, views: 3100, followers: 1200, likes: 300, comments: 50, shares: 50 }]
});
assert.equal(withApiAnalytics.summary.reach.value, 4200);
assert.equal(withApiAnalytics.summary.reach.provenance, "real_api");
assert.equal(withApiAnalytics.summary.engagement_rate_pct.value, 8);

console.log("Social (9 platforms) + AI Community Manager + Real Analytics tests passed.");
