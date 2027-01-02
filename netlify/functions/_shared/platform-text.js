"use strict";

// Platform-specific wording that replaces the main text of a post on one channel.
// The approver must see it, and only the reviewed wording may be published.
const crypto = require("node:crypto");

const PLATFORMS = ["instagram", "facebook", "threads", "tiktok", "youtube", "telegram", "linkedin", "x"];
const FIELDS = ["text", "caption", "description", "title", "tags"];

function plain(value) {
  return (Array.isArray(value) ? value.map(String).join(", ") : String(value ?? "")).trim();
}

function platformOverrides(post) {
  const variants = post?.platform_variants;
  if (!variants || typeof variants !== "object" || Array.isArray(variants)) return [];
  const main = { title: plain(post.title), content: plain(post.content) };
  const found = [];
  for (const platform of PLATFORMS) {
    const variant = variants[platform];
    if (!variant || typeof variant !== "object") continue;
    for (const field of FIELDS) {
      const value = plain(variant[field]);
      if (!value || value === (field === "title" ? main.title : main.content)) continue;
      found.push({ platform, field, value });
    }
  }
  return found;
}

function overridesHash(post) {
  const overrides = platformOverrides(post);
  return overrides.length ? crypto.createHash("sha256").update(JSON.stringify(overrides)).digest("hex") : null;
}

// True when the wording for this channel is the main text or the exact text that was approved.
function overridesReviewed(post, platform) {
  if (!platformOverrides(post).some(item => item.platform === platform)) return true;
  return post.approved_overrides_hash === overridesHash(post);
}

module.exports = { platformOverrides, overridesHash, overridesReviewed };
