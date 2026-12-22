const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const socialJs = fs.readFileSync(path.join(ROOT, "social.js"), "utf8");
const mig = fs.readFileSync(path.join(ROOT, "supabase/migrations/202612220001_grant_social_posts_media_thumbnail_url.sql"), "utf8");

// Client omits media_thumbnail_url when coverUrl is null
assert.ok(socialJs.includes("if(coverUrl)postPayload.media_thumbnail_url=coverUrl;"), "social.js should only attach media_thumbnail_url when coverUrl is set");
assert.ok(socialJs.includes("socialClient.from('social_posts').insert(postPayload)"), "social.js should insert postPayload");

// Migration is minimal, idempotent, and only grants to authenticated (never anon, never table-wide)
assert.match(mig, /add column if not exists media_thumbnail_url text/i);
assert.match(mig, /grant insert \(media_thumbnail_url\)\s+on public\.social_posts to authenticated/i);
assert.match(mig, /grant update \(media_thumbnail_url\)\s+on public\.social_posts to authenticated/i);
assert.ok(!/\bto\s+anon\b/i.test(mig), "migration must not grant to anon");
assert.ok(!/\btruncate\b/i.test(mig), "migration must not grant TRUNCATE");

console.log("PASS: AUD-03 social_posts client payload and minimal migration checks passed.");
