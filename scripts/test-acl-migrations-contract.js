const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const readSql = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const pairs = [
  [
    "supabase/migrations/202612220002_revoke_truncate_anon_authenticated.sql",
    "supabase/rollback/rollback_202612220002_revoke_truncate_anon_authenticated.sql",
  ],
  [
    "supabase/migrations/20261226050807_restrict_existing_public_client_grants.sql",
    "supabase/rollback/rollback_20261226110000_restrict_existing_public_client_grants.sql",
  ],
  [
    "supabase/migrations/20261228020000_restrict_user_preference_table_grants.sql",
    "supabase/rollback/rollback_20261228020000_restrict_user_preference_table_grants.sql",
  ],
  [
    "supabase/migrations/20261226120000_restrict_existing_public_column_grants.sql",
    "supabase/rollback/rollback_20261226120000_restrict_existing_public_column_grants.sql",
  ],
  [
    "supabase/migrations/20261226100000_restrict_public_default_acls.sql",
    "supabase/rollback/rollback_20261226100000_restrict_public_default_acls.sql",
  ],
];

for (const [mig, rb] of pairs) {
  assert.ok(fs.existsSync(path.join(root, mig)), "Missing migration: " + mig);
  assert.ok(fs.existsSync(path.join(root, rb)), "Missing rollback: " + rb);
}

// Check supplemental preference table migration
const prefMig = readSql("supabase/migrations/20261228020000_restrict_user_preference_table_grants.sql");
assert.match(prefMig, /REVOKE ALL ON TABLE[\s\S]*public\.aivanta_user_preferences[\s\S]*public\.social_creator_preferences[\s\S]*FROM anon;/i);
assert.match(prefMig, /REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE[\s\S]*public\.aivanta_user_preferences[\s\S]*public\.social_creator_preferences[\s\S]*FROM authenticated;/i);
assert.match(prefMig, /GRANT SELECT, INSERT, UPDATE ON TABLE[\s\S]*public\.aivanta_user_preferences[\s\S]*public\.social_creator_preferences[\s\S]*TO authenticated;/i);

// Check 20261226120000 idempotency hardening
const colMig = readSql("supabase/migrations/20261226120000_restrict_existing_public_column_grants.sql");
assert.match(colMig, /CREATE TABLE IF NOT EXISTS aivanta_acl_migration_backup\.column_privileges_20261226120000/i);
assert.match(colMig, /NOT EXISTS \(\s*SELECT 1 FROM aivanta_acl_migration_backup\.column_privileges_20261226120000\s*\)/i);
assert.match(colMig, /ON CONFLICT DO NOTHING;/i);

// Check combined coverage of all 16 Staging TRUNCATE tables across ACL migrations
const combined = [
  readSql("supabase/migrations/202612220002_revoke_truncate_anon_authenticated.sql"),
  readSql("supabase/migrations/20261226050807_restrict_existing_public_client_grants.sql"),
  prefMig,
].join("\n");

const all16Tables = [
  "admin_users",
  "agent_runs",
  "ai_agents",
  "aivanta_user_preferences",
  "articles",
  "content_assets",
  "reward_ledger",
  "social_bookmarks",
  "social_comments",
  "social_creator_preferences",
  "social_follows",
  "social_likes",
  "social_notifications",
  "social_posts",
  "social_profiles",
  "social_recommendation_events",
];

for (const tbl of all16Tables) {
  assert.ok(combined.includes(tbl), "ACL migrations must cover table: " + tbl);
}

// Verify i18n.js & social.js only require SELECT/INSERT/UPDATE (no DELETE) on preference tables
const i18nJs = readSql("i18n.js");
const socialJs = readSql("social.js");
assert.match(i18nJs, /aivanta_user_preferences/);
assert.doesNotMatch(i18nJs, /from\(['"]aivanta_user_preferences['"]\)\s*\.delete\(/);
assert.match(socialJs, /social_creator_preferences/);
assert.doesNotMatch(socialJs, /from\(['"]social_creator_preferences['"]\)\s*\.delete\(/);

console.log("ACL migrations contract test passed: 5 migrations, 5 rollbacks, 16/16 TRUNCATE tables covered, idempotency verified.");
