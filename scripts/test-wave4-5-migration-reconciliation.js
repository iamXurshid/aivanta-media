#!/usr/bin/env node
/**
 * AIVANTA Wave 4.5 — Migration Reconciliation & Recovery Readiness Automated Test Suite
 * Strictly read-only: inspects local files, Wave 4.3 git baseline, drift report,
 * reconciliation plan, and Wave 4.4 proposed rate-limiter SQL. Zero DB connections.
 */
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const DRIFT_REPORT_PATH = path.join(ROOT, 'docs', 'wave4-5-schema-drift-report.json');
const READINESS_DOC_PATH = path.join(ROOT, 'docs', 'wave4-5-migration-reconciliation-readiness.md');
const BACKUP_DOC_PATH = path.join(ROOT, 'docs', 'wave4-5-backup-recovery-evidence.md');
const PLAN_DOC_PATH = path.join(ROOT, 'docs', 'wave4-5-reconciliation-plan.md');
const SEC_DOC_PATH = path.join(ROOT, 'docs', 'wave4-security-hardening.md');

const EXPECTED_KNOWN_DUPLICATES = {
  '202612150003': [
    '202612150003_social_publish_idempotency.sql',
    '202612150003_youtube_oauth.sql',
  ],
  '202612160001': [
    '202612160001_image_intelligence.sql',
    '202612160001_social_platform_expansion.sql',
  ],
};

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name} -> ${err.message}`);
  }
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function loadWave43Manifest() {
  const raw = execFileSync(
    'git',
    ['show', 'audit/wave4-migration-integrity:docs/wave4-migration-checksums.json'],
    { cwd: ROOT, encoding: 'utf8' }
  );
  return JSON.parse(raw);
}

// 1. Migration checksum integrity vs Wave 4.3 baseline
runTest('1. Migration SHA-256 checksum integrity matches Wave 4.3 baseline (83/83, 0 changes)', () => {
  const manifest = loadWave43Manifest();
  const baseMap = new Map(manifest.migrations.map((m) => [m.file, m.sha256]));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(files.length >= 83, `Expected at least 83 migration files, got ${files.length}`);
  assert.strictEqual(baseMap.size, 83, `Expected 83 baseline entries, got ${baseMap.size}`);

  for (const [baseFile, expectedHash] of baseMap.entries()) {
    const fullPath = path.join(MIGRATIONS_DIR, baseFile);
    assert.ok(fs.existsSync(fullPath), `Missing historical Wave 4.3 baseline migration: ${baseFile}`);
    const actualHash = sha256File(fullPath);
    assert.strictEqual(actualHash, expectedHash, `SHA-256 mismatch for historical file ${baseFile}`);
  }

  for (const file of files) {
    if (!baseMap.has(file)) {
      const m = file.match(/^(\d{14})_[a-z0-9_]+\.sql$/);
      assert.ok(m && m[1] >= '20261228080000', `New forward-only migration must use 14-digit UTC >= 20261228080000: ${file}`);
    }
  }
});

// 2. Duplicate prefix detection (exact preservation of 2 legacy pairs, 0 new duplicates)
runTest('2. Duplicate prefix detector preserves exact 2 legacy pairs and forbids new duplicates', () => {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const byVersion = new Map();
  for (const f of files) {
    const version = f.split('_')[0];
    if (!byVersion.has(version)) byVersion.set(version, []);
    byVersion.get(version).push(f);
  }
  const dups = Object.fromEntries(
    [...byVersion.entries()].filter(([, arr]) => arr.length > 1)
  );
  assert.deepStrictEqual(dups, EXPECTED_KNOWN_DUPLICATES, 'Duplicate prefixes diverged from frozen baseline');
  assert.strictEqual(byVersion.size, files.length - 2, `Expected ${files.length - 2} unique versions (exact 2 legacy duplicates), got ${byVersion.size}`);
});

// 3. Migration ordering & forward-only version format validation
runTest('3. Migration ordering is monotonic and post-20261225 files use 14-digit UTC prefixes', () => {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  let prev = '';
  for (const f of files) {
    const match = f.match(/^(\d{12}|\d{14})_[a-z0-9_]+\.sql$/);
    assert.ok(match, `Invalid migration filename format: ${f}`);
    const version = match[1];
    assert.ok(version >= prev, `Non-monotonic version ordering: ${version} < ${prev}`);
    if (version >= '20261225000000') {
      assert.strictEqual(version.length, 14, `Modern migration must use 14-digit UTC prefix: ${f}`);
    }
    prev = version;
  }
});

// 4. Schema drift report internal consistency
runTest('4. Schema drift report JSON is internally consistent and read-only confirmed', () => {
  const report = JSON.parse(fs.readFileSync(DRIFT_REPORT_PATH, 'utf8'));
  assert.strictEqual(report.read_only_confirmed, true);
  assert.strictEqual(report.counts.production.public_tables, 57);
  assert.strictEqual(report.counts.production.rls_enabled_tables, 57);
  assert.strictEqual(report.counts.staging.public_tables, 66);
  assert.strictEqual(report.counts.staging.rls_enabled_tables, 66);
  assert.strictEqual(
    report.tables.shared_count + report.tables.production_only_count,
    report.counts.production.public_tables
  );
  assert.strictEqual(
    report.tables.shared_count + report.tables.staging_only_count,
    report.counts.staging.public_tables
  );
  assert.strictEqual(report.migration_inventory.repo_total_files, 83);
  assert.strictEqual(report.migration_inventory.repo_unique_versions, 81);
  assert.strictEqual(report.migration_inventory.wave_4_3_baseline_diff.changed.length, 0);
  assert.strictEqual(report.migration_inventory.wave_4_3_baseline_diff.missing.length, 0);
  assert.strictEqual(report.migration_inventory.wave_4_3_baseline_diff.added.length, 0);
  const socialDrift = report.storage_buckets.critical_discrepancies.find((d) => d.bucket === 'aivanta-social');
  assert.ok(socialDrift, 'Missing aivanta-social storage discrepancy');
  assert.strictEqual(socialDrift.production_public, false);
  assert.strictEqual(socialDrift.staging_public, true);
  for (const obj of [
    'workspace_subscriptions',
    'payment_webhook_events',
    'workspace_ai_cost_budgets',
    'workspace_ai_cost_events',
    'video_render_jobs',
    'video_render_job_events',
    'video_worker_heartbeats',
    'infrastructure_expense_ledger',
    'rate_limit_buckets',
    'aivanta_consume_rate_limit',
  ]) {
    assert.ok(report.focus_objects[obj], `Missing focus object in drift report: ${obj}`);
  }
});

// 5. Forbidden destructive SQL / unsafe command detection across Wave 4.5 deliverables
runTest('5. Wave 4.5 deliverables contain zero executable destructive SQL or db push commands', () => {
  const plan = fs.readFileSync(PLAN_DOC_PATH, 'utf8');
  const readiness = fs.readFileSync(READINESS_DOC_PATH, 'utf8');
  const backup = fs.readFileSync(BACKUP_DOC_PATH, 'utf8');
  // Ensure plan explicitly forbids db push
  assert.ok(/supabase db push.*FORBIDDEN/i.test(plan), 'Reconciliation plan must explicitly forbid supabase db push');
  // Ensure SQL code blocks in plan contain only SELECT verification queries (no DROP/TRUNCATE/DELETE/ALTER/INSERT/UPDATE)
  const sqlBlocks = [...plan.matchAll(/```sql([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(sqlBlocks.length >= 1, 'Expected at least 1 read-only verification SQL block in plan');
  for (const block of sqlBlocks) {
    const stripped = block.replace(/--[^\n]*/g, '').replace(/'[^']*'/g, "''");
    assert.ok(!/\b(DROP|TRUNCATE|DELETE|INSERT|UPDATE|ALTER|CREATE)\b/i.test(stripped), `Non-SELECT SQL found in plan verification block: ${stripped.slice(0, 80)}`);
  }
  assert.ok(readiness.includes('BLOCKED — BACKUP/RESTORE EVIDENCE MISSING'));
  assert.ok(backup.includes('6169410523c5b885c24dfc56d40bef7683739d78a6f9d84a6f63ea52ce11813a'));
});

// 6. Reconciliation plan completeness
runTest('6. Reconciliation plan includes all required sections (order, deps, preconditions, backups, queries, stop conditions, risk)', () => {
  const plan = fs.readFileSync(PLAN_DOC_PATH, 'utf8');
  const requiredSections = [
    'Mandatory Preconditions',
    'Exact Ordered Sequence',
    'Phase 1 — Staging Convergence',
    'Phase 2 — Production Release Package',
    'Rollback & Forward-Recovery Strategy',
    'Post-Migration Read-Only Verification Queries',
    'Stop Conditions',
    'Estimated Operational Risk',
  ];
  for (const section of requiredSections) {
    assert.ok(plan.includes(section), `Reconciliation plan missing required section: ${section}`);
  }
});

// 7. Rate limiter SQL static security checks (Wave 4.4 proposed SQL)
runTest('7. Wave 4.4 rate limiter SQL static security check passes baseline controls and flags known hardening gaps', () => {
  const secDoc = fs.readFileSync(SEC_DOC_PATH, 'utf8');
  const match = secDoc.match(/```sql([\s\S]*?aivanta_consume_rate_limit[\s\S]*?)```/);
  assert.ok(match, 'Could not locate proposed rate limiter SQL in docs/wave4-security-hardening.md');
  const sql = match[1];

  // Positive baseline security controls present
  assert.ok(/ENABLE ROW LEVEL SECURITY/i.test(sql), 'Missing ENABLE ROW LEVEL SECURITY');
  assert.ok(/SECURITY DEFINER/i.test(sql), 'Missing SECURITY DEFINER');
  assert.ok(/SET search_path = public/i.test(sql), 'Missing SET search_path = public');
  assert.ok(/REVOKE ALL ON FUNCTION public\.aivanta_consume_rate_limit/i.test(sql), 'Missing REVOKE ALL ON FUNCTION');
  assert.ok(/GRANT EXECUTE ON FUNCTION public\.aivanta_consume_rate_limit.*TO service_role/i.test(sql), 'Missing GRANT EXECUTE TO service_role');
  assert.ok(/ON CONFLICT \(bucket_key\) DO UPDATE/i.test(sql), 'Missing atomic ON CONFLICT DO UPDATE');
  assert.ok(!/\bEXECUTE\s+['"`]/i.test(sql) && !/\bEXECUTE\s+format\(/i.test(sql), 'Dynamic SQL EXECUTE detected');

  // Verify Wave 4.5 audit accurately detected the missing hardening guards in the proposed SQL
  const hasWindowGuard = /p_window_ms\s*<=\s*0/.test(sql);
  const hasResetIndex = /CREATE INDEX.*reset_at_ms/i.test(sql);
  const hasServerClock = /clock_timestamp\(\)/i.test(sql);
  assert.strictEqual(hasWindowGuard, false, 'Expected proposed SQL to lack p_window_ms <= 0 guard (documented as PARTIAL)');
  assert.strictEqual(hasResetIndex, false, 'Expected proposed SQL to lack reset_at_ms TTL index (documented as PARTIAL)');
  assert.strictEqual(hasServerClock, false, 'Expected proposed SQL to trust caller p_now_ms (documented as PARTIAL)');
});

console.log(`\nWave 4.5 Migration Reconciliation Tests: ${passed}/${passed + failed} PASS`);
if (failed > 0) process.exit(1);
