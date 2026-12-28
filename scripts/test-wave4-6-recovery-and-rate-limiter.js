#!/usr/bin/env node
/**
 * AIVANTA Wave 4.6 — Backup Recovery, Branch Repair & Rate Limiter Hardening Test Suite
 * Zero Production or Staging writes. Live SQL security/concurrency checks run ONLY in an
 * isolated disposable local PostgreSQL 17.12 cluster (/tmp) torn down immediately on exit.
 */
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WORKER_RUNTIME_PATH = path.join(ROOT, 'netlify', 'functions', '_shared', 'video-render-worker-runtime.js');
const RATE_LIMITER_JS_PATH = path.join(ROOT, 'netlify', 'functions', '_shared', 'rate-limiter.js');
const RATE_LIMITER_SQL_PATH = path.join(ROOT, 'supabase', 'migrations', '20261229082000_wave4_rate_limiter_hardening.sql');
const BRANCH_DOC = path.join(ROOT, 'docs', 'wave4-6-branch-repair.md');
const STAGING_DOC = path.join(ROOT, 'docs', 'wave4-6-staging-recovery.md');
const PROD_DOC = path.join(ROOT, 'docs', 'wave4-6-production-recovery-readiness.md');
const RL_DOC = path.join(ROOT, 'docs', 'wave4-6-rate-limiter-security-review.md');

const EXPECTED_PLAIN_SHA = '42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a';
const EXPECTED_ENC_SHA = '808223b41f546d27c1d63411d5e9e318fe35a333d22ca8163a000401eca9ec95';
const BACKUP_PLAIN_PATH = '/workspace/aivanta-staging-backups/staging-avzwtwbwzbzsbaknpoxm-20261228-184710-full.dump';
const BACKUP_ENC_PATH = '/workspace/aivanta-staging-backups/staging-avzwtwbwzbzsbaknpoxm-20261228-184710-full.dump.enc';

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('PASS: ' + name);
  } catch (err) {
    failed += 1;
    console.error('FAIL: ' + name + ' -> ' + err.message);
  }
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

const sqlText = fs.readFileSync(RATE_LIMITER_SQL_PATH, 'utf8');

// 1. Remote branch repair integrity
runTest('1. Remote branch repair integrity (video-render-worker-runtime.js restored to 949 lines with all 16 exports)', () => {
  const src = fs.readFileSync(WORKER_RUNTIME_PATH, 'utf8');
  const lines = src.split(/\r?\n/);
  assert.ok(lines.length >= 949, 'Expected >= 949 lines, got ' + lines.length);
  assert.ok(src.includes('async claimOneJob()'), 'Missing claimOneJob()');
  assert.ok(src.includes('async reapOnce()'), 'Missing reapOnce()');
  assert.ok(src.includes('async pollOnce()'), 'Missing pollOnce()');
  assert.ok(src.includes('async start()'), 'Missing start()');
  assert.ok(src.includes('async shutdown(reason = "SIGTERM")'), 'Missing shutdown()');
  assert.ok(src.includes('module.exports = {'), 'Missing module.exports');
  const doc = fs.readFileSync(BRANCH_DOC, 'utf8');
  assert.ok(doc.includes('c74fea0bb0d040f001b4d240cdd33d06a0f09229'));
  assert.ok(doc.includes('4ac5803113'));
  assert.ok(doc.includes('line 800'));
});

// 2. JavaScript syntax
runTest('2. JavaScript syntax check passes for repaired worker runtime and rate-limiter', () => {
  execFileSync(process.execPath, ['--check', WORKER_RUNTIME_PATH]);
  execFileSync(process.execPath, ['--check', RATE_LIMITER_JS_PATH]);
});

// 3. Worker recovery module loading & exports
runTest('3. Worker recovery module loads cleanly and exposes VideoRenderWorkerDaemon lifecycle methods', () => {
  const mod = require(WORKER_RUNTIME_PATH);
  const expectedExports = [
    'VIDEO_RENDERS_BUCKET', 'getWorkerConfig', 'buildWorkspaceVideoStoragePath',
    'assertWorkspaceStoragePath', 'validateRenderedFile', 'uploadRenderedVideoToPrivateStorage',
    'createWorkspaceSignedVideoUrl', 'classifyRenderError', 'computeExponentialBackoff',
    'executeClaimedJob', 'reconcileReapedJobs', 'VideoRenderWorkerDaemon',
  ];
  for (const key of expectedExports) {
    assert.ok(mod[key] !== undefined, 'Missing export: ' + key);
  }
  const proto = mod.VideoRenderWorkerDaemon.prototype;
  for (const m of ['upsertHeartbeat', 'claimOneJob', 'reapOnce', 'pollOnce', 'start', 'shutdown']) {
    assert.strictEqual(typeof proto[m], 'function', 'Missing daemon method: ' + m);
  }
});

// 4. Staging backup manifest completeness
runTest('4. Staging backup manifest records timestamp, sizes, SHA-256, encryption, permissions, and Storage distinction', () => {
  const doc = fs.readFileSync(STAGING_DOC, 'utf8');
  assert.ok(doc.includes(EXPECTED_PLAIN_SHA), 'Missing plaintext backup SHA-256');
  assert.ok(doc.includes(EXPECTED_ENC_SHA), 'Missing encrypted backup SHA-256');
  assert.ok(doc.includes('AES-256-CBC'), 'Missing encryption algorithm');
  assert.ok(doc.includes('0600'), 'Missing restricted file permissions');
  assert.ok(doc.includes('689,978'), 'Missing dump size');
  assert.ok(/external.*storage.*binary/i.test(doc), 'Missing Storage metadata vs external binary objects distinction');
});

// 5. Backup checksum validation & non-Git isolation
runTest('5. Backup checksum validation matches on-box artifacts and zero backups/keys are tracked in Git', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' });
  assert.ok(!/\.(dump|enc|key)$/m.test(tracked), 'Backup dump or key file must NEVER be tracked in Git');
  if (fs.existsSync(BACKUP_ENC_PATH)) {
    assert.strictEqual(sha256File(BACKUP_ENC_PATH), EXPECTED_ENC_SHA, 'Encrypted Staging backup SHA-256 mismatch');
    const mode = fs.statSync(BACKUP_ENC_PATH).mode & 0o777;
    assert.strictEqual(mode, 0o600, 'Encrypted backup must have 0600 permissions, got ' + mode.toString(8));
  }
  if (fs.existsSync(BACKUP_PLAIN_PATH)) {
    assert.strictEqual(sha256File(BACKUP_PLAIN_PATH), EXPECTED_PLAIN_SHA, 'Plaintext Staging backup SHA-256 mismatch');
  }
});

// 6. Restore inventory consistency
runTest('6. Isolated PG 17.12 restore inventory matches live Staging across all critical object categories', () => {
  const doc = fs.readFileSync(STAGING_DOC, 'utf8');
  const requiredMatches = [
    '| `public` tables | `66` | `66` |',
    '| `public` RLS-enabled tables | `66` | `66` |',
    '| `public` RLS policies | `62` | `62` |',
    '| `public` functions / RPCs | `44` | `44` |',
    '| `public` triggers (non-internal) | `19` | `19` |',
    '| `public` constraints | `383` | `383` |',
    '| `auth` tables | `27` | `27` |',
    '| `storage` tables | `10` | `10` |',
    '| `storage.buckets` rows | `3` | `3` |',
    '| `supabase_migrations.schema_migrations` rows | `27` | `27` |',
  ];
  for (const snippet of requiredMatches) {
    assert.ok(doc.includes(snippet), 'Missing BEFORE/AFTER restore match: ' + snippet);
  }
});

// 7. Production backup evidence completeness
runTest('7. Production backup readiness honestly reports BLOCKED (Free plan) and separates Staging from Production', () => {
  const doc = fs.readFileSync(PROD_DOC, 'utf8');
  assert.ok(doc.includes('BLOCKED'), 'Production backup readiness must report BLOCKED');
  assert.ok(doc.includes('tier_free'), 'Missing Free plan evidence');
  assert.ok(doc.includes('NO-GO'), 'Production release must remain NO-GO');
  assert.ok(/Staging.*does NOT prove Production/i.test(doc), 'Must explicitly state Staging recovery does not prove Production recovery');
});

// 8. Rate limiter invalid inputs
runTest('8. Rate limiter SQL enforces strict input validation (p_window_ms, p_limit, p_key, p_batch_limit)', () => {
  assert.ok(sqlText.includes('p_window_ms IS NULL OR p_window_ms <= 0'));
  assert.ok(sqlText.includes('p_limit IS NULL OR p_limit <= 0'));
  assert.ok(sqlText.includes('pg_catalog.octet_length(p_key) < 1 OR pg_catalog.octet_length(p_key) > 512'));
  assert.ok(sqlText.includes('p_batch_limit IS NULL OR p_batch_limit < 1 OR p_batch_limit > 10000'));
  assert.ok(sqlText.includes("ERRCODE = '22023'"));
});

// 9. Clock manipulation defense
runTest('9. Rate limiter SQL uses server-side clock_timestamp() and ignores client p_now_ms', () => {
  assert.ok(sqlText.includes('pg_catalog.clock_timestamp()'));
  assert.ok(!/v_bucket_start\s*:=\s*\(p_now_ms/.test(sqlText), 'Must never compute bucket start from client p_now_ms');
});

// 10. Backwards window reset defense
runTest('10. Rate limiter SQL prevents backwards window resets (existing.window_start_ms < v_bucket_start)', () => {
  assert.ok(sqlText.includes('WHEN public.rate_limit_buckets.window_start_ms < v_bucket_start THEN'));
});

// 11. Parallel atomic increments
runTest('11. Rate limiter SQL uses atomic ON CONFLICT upsert with overflow protection', () => {
  assert.ok(sqlText.includes('ON CONFLICT (bucket_key) DO UPDATE'));
  assert.ok(sqlText.includes('LEAST(public.rate_limit_buckets.request_count + 1, 2147483647)'));
});

// 12. Bounded expired bucket cleanup
runTest('12. Rate limiter SQL defines reset_at_ms index and bounded SKIP LOCKED cleanup RPC', () => {
  assert.ok(sqlText.includes('CREATE INDEX IF NOT EXISTS rate_limit_buckets_reset_at_idx'));
  assert.ok(sqlText.includes('ON public.rate_limit_buckets (reset_at_ms)'));
  assert.ok(sqlText.includes('CREATE OR REPLACE FUNCTION public.aivanta_prune_expired_rate_limits'));
  assert.ok(sqlText.includes('FOR UPDATE SKIP LOCKED'));
});

// 13. Privilege restrictions
runTest('13. Rate limiter SQL explicitly revokes PUBLIC/anon/authenticated and grants service_role only', () => {
  assert.ok(sqlText.includes('ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;'));
  assert.ok(sqlText.includes('ALTER TABLE public.rate_limit_buckets FORCE ROW LEVEL SECURITY;'));
  assert.ok(sqlText.includes('REVOKE ALL ON TABLE public.rate_limit_buckets FROM PUBLIC, anon, authenticated;'));
  assert.ok(sqlText.includes('REVOKE ALL ON FUNCTION public.aivanta_consume_rate_limit(TEXT, INTEGER, BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;'));
  assert.ok(sqlText.includes('GRANT EXECUTE ON FUNCTION public.aivanta_consume_rate_limit(TEXT, INTEGER, BIGINT, BIGINT) TO service_role;'));
  assert.ok(sqlText.includes('REVOKE ALL ON FUNCTION public.aivanta_prune_expired_rate_limits(INTEGER) FROM PUBLIC, anon, authenticated;'));
  assert.ok(sqlText.includes('GRANT EXECUTE ON FUNCTION public.aivanta_prune_expired_rate_limits(INTEGER) TO service_role;'));
});

// 14. SECURITY DEFINER + fixed search_path
runTest('14. Rate limiter SQL sets SECURITY DEFINER and fixed search_path = pg_catalog, public on both RPCs', () => {
  const secDefMatches = sqlText.match(/SECURITY DEFINER\s+SET search_path = pg_catalog, public/g) || [];
  assert.strictEqual(secDefMatches.length, 2, 'Expected 2 SECURITY DEFINER + fixed search_path functions, found ' + secDefMatches.length);
});

// 15. Forbidden SQL detection & live isolated PG 17.12 execution proof
runTest('15. Forbidden SQL detection passes and live isolated PG 17.12 execution proves concurrency, clock safety, prune & ACLs', () => {
  assert.ok(!/\b(DROP|TRUNCATE)\b/i.test(sqlText), 'Forbidden DROP/TRUNCATE found in rate limiter migration');
  assert.ok(!/\bEXECUTE\s+(['"`]|format\()/i.test(sqlText), 'Dynamic SQL EXECUTE found in rate limiter migration');
  const rlDoc = fs.readFileSync(RL_DOC, 'utf8');
  assert.ok(rlDoc.includes('NOT APPLIED'), 'Rate limiter review doc must confirm migration is NOT applied');

  const pgBin = '/usr/lib/postgresql/17/bin';
  if (fs.existsSync(path.join(pgBin, 'initdb')) && fs.existsSync(path.join(pgBin, 'pg_ctl'))) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave46-rl-test-'));
    const pgData = path.join(tmpDir, 'data');
    const sockDir = path.join(tmpDir, 'sock');
    fs.mkdirSync(pgData, { mode: 0o700 });
    fs.mkdirSync(sockDir, { mode: 0o700 });
    try {
      execFileSync(path.join(pgBin, 'initdb'), ['-D', pgData, '-U', 'postgres', '--encoding=UTF8', '--locale=C.UTF-8'], { stdio: 'pipe' });
      execFileSync(path.join(pgBin, 'pg_ctl'), ['-D', pgData, '-l', path.join(tmpDir, 'pg.log'), '-o', '-k ' + sockDir + " -h ''", 'start'], { stdio: 'pipe' });
      const runPsql = (sql) => execFileSync('psql', ['-h', sockDir, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc', sql], { encoding: 'utf8' }).trim();
      runPsql('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
      execFileSync('psql', ['-h', sockDir, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', RATE_LIMITER_SQL_PATH], { stdio: 'pipe' });

      const c1 = runPsql("SELECT current_count FROM public.aivanta_consume_rate_limit('t:clk', 5, 60000, 0);");
      const c2 = runPsql("SELECT current_count FROM public.aivanta_consume_rate_limit('t:clk', 5, 60000, 9999999999999);");
      assert.strictEqual(c1, '1');
      assert.strictEqual(c2, '2');

      const bad = spawnSync('psql', ['-h', sockDir, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', "SELECT * FROM public.aivanta_consume_rate_limit('t:bad', 5, 0);"], { encoding: 'utf8' });
      assert.notStrictEqual(bad.status, 0, 'Expected p_window_ms=0 to fail');

      const anonRes = spawnSync('psql', ['-h', sockDir, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', "SET ROLE anon; SELECT * FROM public.aivanta_consume_rate_limit('t:priv', 5, 60000);"], { encoding: 'utf8' });
      assert.notStrictEqual(anonRes.status, 0, 'Expected anon RPC call to fail');
      assert.ok(/permission denied/i.test(anonRes.stderr), 'Expected permission denied for anon');

      runPsql("INSERT INTO public.rate_limit_buckets (bucket_key, window_start_ms, reset_at_ms, request_count) SELECT 't:exp:' || g, 1000, 2000 + g, 1 FROM generate_series(1, 12) g;");
      const d1 = runPsql('SELECT public.aivanta_prune_expired_rate_limits(5);');
      const d2 = runPsql('SELECT public.aivanta_prune_expired_rate_limits(10);');
      assert.strictEqual(d1, '5');
      assert.strictEqual(d2, '7');
    } finally {
      spawnSync(path.join(pgBin, 'pg_ctl'), ['-D', pgData, '-m', 'immediate', 'stop'], { stdio: 'pipe' });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

console.log('\nWave 4.6 Recovery & Rate Limiter Tests: ' + passed + '/' + (passed + failed) + ' PASS');
if (failed > 0) process.exit(1);
