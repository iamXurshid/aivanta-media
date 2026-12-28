#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const checker = require("./lib/migration-integrity-checker");

const REPO_ROOT = path.resolve(__dirname, "..");
const MIGRATIONS_DIR = path.join(REPO_ROOT, "supabase", "migrations");
const MANIFEST_PATH = path.join(REPO_ROOT, "docs", "wave4-migration-checksums.json");

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test("1. Duplicate version detector flags known legacy baseline & fails on any NEW duplicate", () => {
  const migrations = checker.scanMigrations(MIGRATIONS_DIR);
  const res = checker.detectDuplicateVersions(migrations);
  assert.strictEqual(res.ok, true, "Only known legacy duplicates should exist");
  assert.strictEqual(res.legacyDuplicates.length, 2, "Expected 2 known legacy duplicate prefixes");
  assert.deepStrictEqual(
    res.legacyDuplicates.map((d) => d.version).sort(),
    ["202612150003", "202612160001"]
  );
  assert.strictEqual(res.unexpectedDuplicates.length, 0);

  // Synthetic new duplicate must FAIL
  const mutated = [
    ...migrations,
    { ...migrations[migrations.length - 1], file: "20261228070000_duplicate_collision.sql" },
  ];
  const bad = checker.detectDuplicateVersions(mutated);
  assert.strictEqual(bad.ok, false, "New duplicate version prefix must fail detector");
  assert.strictEqual(bad.unexpectedDuplicates.length, 1);
  assert.strictEqual(bad.unexpectedDuplicates[0].version, "20261228070000");
});

test("2. Missing migration & filename format detector", () => {
  const migrations = checker.scanMigrations(MIGRATIONS_DIR);
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  assert.strictEqual(migrations.length, manifest.total_files);

  const ord = checker.validateFilenamesAndOrdering(migrations);
  assert.strictEqual(ord.invalidFilenames.length, 0, "All repo migration filenames must be valid");

  // Simulate missing migration from repo
  const missingCheck = checker.verifyChecksums(migrations.slice(1), manifest);
  assert.strictEqual(missingCheck.ok, false);
  assert.strictEqual(missingCheck.missingFromRepo.length, 1);
  assert.strictEqual(missingCheck.missingFromRepo[0], migrations[0].file);

  // Simulate invalid filename
  const badName = checker.validateFilenamesAndOrdering([
    ...migrations,
    { file: "bad_name.sql", version: "INVALID", validFilename: false },
  ]);
  assert.strictEqual(badName.ok, false);
  assert.ok(badName.invalidFilenames.includes("bad_name.sql"));
});

test("3. Migration ordering validator detects chronological/version regressions", () => {
  const migrations = checker.scanMigrations(MIGRATIONS_DIR);
  const ord = checker.validateFilenamesAndOrdering(migrations);
  assert.strictEqual(ord.ok, true, "Current repo ordering must be valid");
  assert.strictEqual(ord.orderingErrors.length, 0);

  // Simulate out-of-order sequence
  const swapped = [...migrations];
  const last = swapped[swapped.length - 1];
  swapped[swapped.length - 1] = swapped[swapped.length - 2];
  swapped[swapped.length - 2] = last;
  const badOrd = checker.validateFilenamesAndOrdering(swapped);
  assert.strictEqual(badOrd.ok, false, "Out-of-order versions must be detected");
  assert.ok(badOrd.orderingErrors.length > 0);
});

test("4. SHA-256 checksum manifest & mismatch detector", () => {
  const migrations = checker.scanMigrations(MIGRATIONS_DIR);
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const res = checker.verifyChecksums(migrations, manifest);
  assert.strictEqual(res.ok, true, "All 83 migrations must match immutable SHA-256 manifest");
  assert.strictEqual(res.checksumMismatches.length, 0);
  assert.strictEqual(res.missingFromRepo.length, 0);
  assert.strictEqual(res.untrackedInManifest.length, 0);

  // Mutate a single file hash in memory -> must FAIL
  const tampered = migrations.map((m, idx) =>
    idx === 0 ? { ...m, sha256: "0".repeat(64) } : m
  );
  const bad = checker.verifyChecksums(tampered, manifest);
  assert.strictEqual(bad.ok, false, "Tampered migration checksum must fail");
  assert.strictEqual(bad.checksumMismatches.length, 1);
  assert.strictEqual(bad.checksumMismatches[0].file, migrations[0].file);
});

test("5. SQL dependency & unsafe-DDL checker", () => {
  const migrations = checker.scanMigrations(MIGRATIONS_DIR);
  const res = checker.checkSqlDependenciesAndSafety(migrations);
  assert.strictEqual(res.ok, true, "No unexpected unsafe DDL should exist in repo migrations");
  assert.strictEqual(res.unsafeDrops.length, 0);
  assert.strictEqual(res.unsafeGrants.length, 0);
  assert.strictEqual(res.missingInlineRls.length, 0);

  // Verify dependency detection for duplicate-prefix chain
  const expansionDeps = res.dependencyGraph["202612160001_social_platform_expansion.sql"] || [];
  assert.ok(
    expansionDeps.includes("202612150003_social_publish_idempotency.sql"),
    "social_platform_expansion must depend on social_publish_idempotency"
  );
  assert.ok(
    expansionDeps.includes("202612150003_youtube_oauth.sql"),
    "social_platform_expansion must depend on youtube_oauth"
  );

  // Synthetic unsafe migration in temp dir must FAIL
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aivanta-mig-safety-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "20261229000000_unsafe_test.sql"),
      "CREATE TABLE public.unprotected_tmp (id uuid primary key);\nDROP TABLE public.old_tmp;\nGRANT ALL ON public.unprotected_tmp TO anon;\n"
    );
    const badMigs = checker.scanMigrations(tmpDir);
    const badSafety = checker.checkSqlDependenciesAndSafety(badMigs);
    assert.strictEqual(badSafety.ok, false);
    assert.strictEqual(badSafety.unsafeDrops.length, 1);
    assert.strictEqual(badSafety.unsafeGrants.length, 1);
    assert.strictEqual(badSafety.missingInlineRls.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("6. Production/Staging migration history & schema drift detector", () => {
  const migrations = checker.scanMigrations(MIGRATIONS_DIR);
  const hist = checker.compareMigrationHistories(
    migrations,
    [
      { version: "20261222092738", name: "harden_server_only_access_and_definer_grants" },
      { version: "20261222072143", name: "202612220001_grant_social_posts_media_thumbnail_url" },
      { version: "20261223092654", name: "backup_social_tokens_before_encryption_recovery_20261223" },
    ],
    [
      { version: "20261228050000", name: "wave3_real_product_engine" },
      { version: "20261228101642", name: "20261228070000_wave4_video_worker_production_readiness" },
      { version: "20261225085803", name: "move_btree_gist_to_extensions" },
    ]
  );
  assert.strictEqual(hist.production.exactVersionCount, 1);
  assert.strictEqual(hist.production.nameOnlyVersionDriftCount, 1);
  assert.strictEqual(hist.production.dbOnlyNotInRepoCount, 1);
  assert.strictEqual(hist.staging.exactVersionCount, 1);
  assert.strictEqual(hist.staging.nameOnlyVersionDriftCount, 1);
  assert.strictEqual(hist.staging.dbOnlyNotInRepoCount, 1);

  const drift = checker.computeSchemaDrift(
    {
      tables: ["workspace_subscriptions", "social_accounts", "aivanta_payment_orders"],
      columnsByTable: {
        workspace_subscriptions: ["workspace_id", "plan_id", "status"],
        social_accounts: ["id", "workspace_id", "last_error_code"],
      },
    },
    {
      tables: ["workspace_subscriptions", "social_accounts", "video_render_jobs", "payment_webhook_events"],
      columnsByTable: {
        workspace_subscriptions: ["workspace_id", "plan_id", "status", "last_webhook_event_at"],
        social_accounts: ["id", "workspace_id", "last_error_code"],
      },
    },
    ["workspace_subscriptions", "social_accounts", "video_render_jobs", "payment_webhook_events"]
  );
  assert.strictEqual(drift.hasDrift, true);
  assert.deepStrictEqual(drift.onlyInProd, ["aivanta_payment_orders"]);
  assert.deepStrictEqual(drift.onlyInStaging, ["payment_webhook_events", "video_render_jobs"]);
  const wsStatus = drift.requiredTableStatus.find((t) => t.table === "workspace_subscriptions");
  assert.deepStrictEqual(wsStatus.missingInProdCols, ["last_webhook_event_at"]);
});

test("7. Migration preflight gate & strict Read-Only SQL guard", () => {
  const preflight = checker.runMigrationPreflight({
    migrationsDir: MIGRATIONS_DIR,
    manifestPath: MANIFEST_PATH,
  });
  assert.strictEqual(preflight.ok, true, "Repo baseline preflight checks should pass");
  assert.strictEqual(
    preflight.cliPushSafe,
    false,
    "Raw supabase db push must remain blocked while legacy duplicate prefixes exist"
  );
  assert.ok(preflight.cliPushBlockerReason);

  // Read-only SQL guard must allow SELECT/WITH and reject any mutating SQL
  assert.strictEqual(checker.isReadOnlySelectQuery("SELECT version, name FROM supabase_migrations.schema_migrations;"), true);
  assert.strictEqual(checker.isReadOnlySelectQuery("WITH x AS (SELECT 1) SELECT * FROM x;"), true);
  assert.strictEqual(checker.isReadOnlySelectQuery("ALTER TABLE public.social_accounts ADD COLUMN x text;"), false);
  assert.strictEqual(checker.isReadOnlySelectQuery("DELETE FROM supabase_migrations.schema_migrations;"), false);
  assert.strictEqual(checker.isReadOnlySelectQuery("GRANT SELECT ON public.articles TO anon;"), false);
  assert.strictEqual(checker.isReadOnlySelectQuery("DROP TABLE public.video_render_jobs;"), false);
});

let passed = 0;
let failed = 0;
for (const t of tests) {
  try {
    t.fn();
    passed++;
    console.log(`PASS: ${t.name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${t.name} -> ${err.message}`);
  }
}

console.log(`\nWave 4.3 Migration Integrity Suite: ${passed}/${tests.length} PASS, ${failed} FAIL`);
if (failed > 0) process.exit(1);
