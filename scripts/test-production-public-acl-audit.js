"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const audit = fs.readFileSync(path.join(root, "scripts/audit-public-acl.sql"), "utf8");
const docs = fs.readFileSync(path.join(root, "docs/production-public-acl-audit.md"), "utf8");
const social = fs.readFileSync(path.join(root, "social.js"), "utf8");
const thumbnailMigration = fs.readFileSync(
  path.join(root, "supabase/migrations/202612220001_grant_social_posts_media_thumbnail_url.sql"),
  "utf8"
);

// Strip comments and SQL string literals so descriptive text is not mistaken for executable keywords.
const executableSql = audit
  .replace(/--[^\n]*/g, "")
  .replace(/'(?:''|[^'])*'/g, "''")
  .trim();
assert.match(executableSql, /^with\s/i, "ACL audit must be a SELECT-only CTE query");
assert.match(executableSql, /\bselect\b/i);
assert.doesNotMatch(executableSql, /\b(insert|update|delete|merge|alter|drop|create|grant|revoke|truncate|call|do)\b/i,
  "ACL audit must not contain executable state-changing statements");

for (const required of [
  "pg_default_acl", "aclexplode", "has_table_privilege",
  "has_sequence_privilege", "has_function_privilege",
  "information_schema.column_privileges", "pg_has_role", "global_function_default", "defaclnamespace=0"
]) {
  assert.ok(audit.includes(required), "ACL audit missing required inventory: " + required);
}
assert.ok(docs.includes("Do not attempt to alter `supabase_admin` defaults from `postgres`"));
assert.ok(docs.includes("social_posts.media_thumbnail_url"));

// Preserve the current authenticated column-only thumbnail flow; do not widen it to anon.
assert.ok(social.includes("if(coverUrl)postPayload.media_thumbnail_url=coverUrl;"));
assert.ok(social.includes("socialClient.from('social_posts').insert(postPayload)"));
assert.match(thumbnailMigration, /grant insert \(media_thumbnail_url\)\s+on public\.social_posts to authenticated/i);
assert.match(thumbnailMigration, /grant update \(media_thumbnail_url\)\s+on public\.social_posts to authenticated/i);
assert.doesNotMatch(thumbnailMigration, /\bto\s+anon\b/i);
assert.doesNotMatch(thumbnailMigration, /\bgrant\s+(all|insert|update|delete|truncate)\s+on\s+public\.social_posts\b/i);

console.log("PASS: production public ACL audit is read-only and preserves the authenticated thumbnail column grant.");
