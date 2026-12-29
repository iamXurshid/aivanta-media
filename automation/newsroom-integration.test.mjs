import assert from "node:assert/strict";
import fs from "node:fs";

const api = fs.readFileSync("netlify/functions/newsroom-integration.js", "utf8");
const ui = fs.readFileSync("marketing-studio.js", "utf8");
const html = fs.readFileSync("marketing-studio.html", "utf8");
const migration = fs.readFileSync("supabase/migrations/202612190001_newsroom_social_imports.sql", "utf8");

// 1. Backend API safety contract (preserved intact after PR #320 UI removal)
assert.match(api, /status=eq\.published/, "only published Newsroom articles may be read");
assert.match(api, /workspace_members/, "API must check workspace membership");
assert.match(api, /\["owner", "admin", "editor"\]/, "only editor roles may import");
assert.match(api, /newsroom_social_imports/, "imports must be tracked");
assert.match(api, /status: "draft"/, "imported content must remain a draft");
assert.match(api, /approval_status: "pending"/, "imported content must require approval");
assert.match(api, /safeUrl\(article\.image_url\)/, "article images must pass HTTPS validation");
assert.doesNotMatch(api, /marketing-publisher|social_accounts.*POST/, "import must not directly publish");

// 2. Database migration safety contract (preserved intact)
assert.match(migration, /unique \(client_id, article_id\)/, "one article import per client");
assert.match(migration, /unique \(marketing_post_id\)/, "one mapping per draft");
assert.match(migration, /enable row level security/i, "import ledger must have RLS enabled");
assert.match(migration, /revoke all on public\.newsroom_social_imports from anon, authenticated/i, "ledger must be server-only");

// 3. PR #320 Newsroom UI removal regression contract (UI intentionally removed; do not restore)
assert.doesNotMatch(ui, /newsroom-integration/, "Marketing Studio JS must not call removed Newsroom UI integration");
assert.doesNotMatch(ui, /Import as draft/, "Marketing Studio JS must not render removed Newsroom import action");
assert.doesNotMatch(html, /id="newsroom-articles"/, "Marketing Studio HTML must not expose removed newsroom-articles container");
assert.doesNotMatch(html, /id="newsroom-search"/, "Marketing Studio HTML must not expose removed newsroom-search input");

console.log("Newsroom integration backend safety & UI-removal contract test passed (16/16 assertions).");
