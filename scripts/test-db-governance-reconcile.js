#!/usr/bin/env node
'use strict';
// Unit tests for the DB governance reconciliation system. Offline: fixtures only, no database, no secrets.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const here = __dirname;
const gov = path.join(here, 'db-governance');
const rec = require(path.join(gov, 'reconcile-migrations.js'));
const naming = require(path.join(gov, 'check-migration-naming.js'));
const exporter = require(path.join(gov, 'export-snapshot.js'));
const fx = path.join(gov, 'fixtures');

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('PASS ' + name); }
  catch (e) { failures.push(name); console.log('FAIL ' + name + ': ' + e.message); }
}

function fixtureResult() {
  const repo = [rec.loadDirMigrations(path.join(fx, 'repo', 'supabase', 'migrations'), 'dir')];
  const snapshots = ['production', 'staging'].map((env) => Object.assign(JSON.parse(fs.readFileSync(path.join(fx, env + '.json'), 'utf8')), { environment: env }));
  return rec.reconcile({ repoLists: repo, snapshots });
}
const R = fixtureResult();
const has = (cat, obj) => R.discrepancies.some((d) => d.category === cat && (obj === undefined || d.object.includes(obj)));
const count = (cat) => R.discrepancies.filter((d) => d.category === cat).length;

test('fixtures: duplicate repo version detected', () => assert.ok(has('duplicate_version', '202601010001')));
test('fixtures: 12-digit versions detected', () => assert.strictEqual(count('twelve_digit_version'), 2));
test('fixtures: logical categories', () => assert.deepStrictEqual(R.category_counts, { production_and_repo: 2, repo_only: 1, all_three: 1, staging_and_repo: 2, production_only: 1, staging_only: 1 }));
test('fixtures: version mismatch by name', () => assert.ok(R.history_matches.production.some((m) => m.name === 'alpha' && m.version_mismatch && m.match_method === 'name')));
test('fixtures: DB name with legacy version prefix is normalized', () => assert.ok(R.history_matches.production.some((m) => m.name === '20260103000000_delta' && m.repo_file === '20260103000000_delta.sql')));
test('fixtures: match by SQL hash when name differs', () => assert.ok(R.history_matches.staging.some((m) => m.name === 'renamed_zeta' && m.match_method === 'sql_hash_exact' && m.repo_file === '20260105000000_zeta.sql')));
test('fixtures: duplicate history record detected', () => assert.ok(has('duplicate_history_record', 'staging: epsilon')));
test('fixtures: stored SQL missing detected', () => assert.strictEqual(count('stored_sql_missing'), 2));
test('fixtures: prod-only and staging-only detected', () => { assert.ok(has('production_only', 'prod_backup')); assert.ok(has('staging_only', 'staging_experiment')); });
test('fixtures: schema drift tables/columns/indexes', () => { assert.ok(has('schema_drift_table', 'public.epsilon')); assert.ok(has('schema_drift_column', 'public.alpha.extra')); assert.ok(has('schema_drift_index', 'alpha_pkey')); });
test('fixtures: columns of missing tables are not double counted', () => assert.ok(!has('schema_drift_column', 'public.epsilon.id')));
test('fixtures: RLS disabled reported', () => assert.ok(has('rls_disabled', 'private_backup.old')));
test('fixtures: function drift separates real and formatting-only', () => {
  const f = R.discrepancies.filter((d) => d.category === 'function_drift');
  assert.ok(f.some((d) => d.object === 'public.f_common()' && d.risk === 'P1'));
  assert.ok(f.some((d) => d.object === 'public.f_fmt()' && d.risk === 'P2'));
});
test('fixtures: RLS policy initplan wrapping classified separately', () => assert.ok(R.discrepancies.some((d) => d.category === 'rls_policy_drift' && d.object === 'public.alpha.alpha_read' && /initplan/.test(d.current_state))));
test('fixtures: storage bucket and policy drift, public bucket', () => { assert.ok(has('storage_bucket_drift', 'media')); assert.ok(has('storage_public_bucket', 'media')); assert.ok(has('storage_policy_drift', 'renders_read')); });
test('every discrepancy has current, expected, risk, recommendation, rollback', () => {
  assert.ok(R.discrepancies.length > 0);
  for (const d of R.discrepancies) {
    for (const k of ['current_state', 'expected_state', 'risk', 'recommendation', 'rollback']) assert.ok(d[k] && String(d[k]).length > 0, d.id + ' missing ' + k);
    assert.ok(['P0', 'P1', 'P2'].includes(d.risk));
  }
});
test('CSV output has header and one row per discrepancy', () => {
  const csv = rec.toCsv(R.discrepancies);
  const lines = csv.trim().split('\n');
  assert.strictEqual(lines[0], 'id,category,object,risk,current_state,expected_state,recommendation,rollback');
  assert.ok(lines.length >= R.discrepancies.length + 1);
});
test('normalization helpers', () => {
  assert.deepStrictEqual(rec.normalizeName('202612220001_grant_x'), { name: 'grant_x', prefixes: ['202612220001'] });
  assert.strictEqual(rec.normalizeSql('SELECT  1; -- c\n'), 'select 1; ');
  assert.strictEqual(rec.normalizePolicyExpr('(owner = ( SELECT auth.uid() AS uid))'), rec.normalizePolicyExpr('(owner = auth.uid())'));
  assert.strictEqual(rec.parseFileName('202612150001_aivanta_core.sql').digits, 12);
});
test('CLI --fixtures runs offline and writes JSON/MD/CSV', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'dbgov-'));
  execFileSync('node', [path.join(gov, 'reconcile-migrations.js'), '--fixtures', '--out-dir', out], { encoding: 'utf8' });
  for (const f of ['fixtures.json', 'fixtures.md', 'fixtures.csv']) assert.ok(fs.existsSync(path.join(out, f)), f);
});
test('reconcile is deterministic apart from generated_at', () => {
  const a = fixtureResult(); const b = fixtureResult();
  delete a.generated_at; delete b.generated_at;
  assert.deepStrictEqual(a, b);
});

// export SQL must be read-only
test('export SQL contains only READ ONLY / SELECT / ROLLBACK', () => assert.ok(exporter.assertReadOnlySql(exporter.readSql())));
test('export SQL guard rejects writes', () => {
  assert.throws(() => exporter.assertReadOnlySql('BEGIN READ ONLY; UPDATE t SET a = 1; ROLLBACK;'));
  assert.throws(() => exporter.assertReadOnlySql('SELECT 1;'));
  assert.throws(() => exporter.assertReadOnlySql('BEGIN READ ONLY; DELETE FROM supabase_migrations.schema_migrations; ROLLBACK;'));
});
test('export secret scanner flags tokens', () => {
  assert.deepStrictEqual(exporter.findSecrets({ a: 'sb_secret_abc123' }), ['Supabase secret key']);
  assert.deepStrictEqual(exporter.findSecrets({ a: 'postgres://user:pw@host/db' }), ['database URL with password']);
  assert.deepStrictEqual(exporter.findSecrets({ a: 'schema metadata' }), []);
});
test('MCP result extraction', () => {
  const txt = 'Below... <untrusted-data-x>\n[{"snapshot":{"format":"aivanta-db-governance-snapshot/v1","history":[]}}]\n</untrusted-data-x>';
  assert.strictEqual(exporter.extractJson(txt).format, 'aivanta-db-governance-snapshot/v1');
});

// naming policy
function tempMigrations(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbgov-mig-'));
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), c);
  return dir;
}
const baseFiles = { '202612150001_core.sql': 'select 1;', '202612150003_a.sql': 'select 2;', '202612150003_b.sql': 'select 3;', '20261229100000_last.sql': 'select 4;' };
function baselineFor(dir) { const b = path.join(dir, '..', path.basename(dir) + '-baseline.json'); naming.writeBaseline(dir, b); return b; }

test('naming: historical 12-digit and duplicate versions are grandfathered', () => {
  const dir = tempMigrations(baseFiles);
  const r = naming.check(dir, baselineFor(dir));
  assert.ok(r.ok, JSON.stringify(r.errors));
});
test('naming: new 14-digit migration passes', () => {
  const dir = tempMigrations(baseFiles);
  const b = baselineFor(dir);
  fs.writeFileSync(path.join(dir, '20270102090000_new_feature.sql'), 'select 5;');
  const r = naming.check(dir, b);
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.strictEqual(r.new_files, 1);
});
test('naming: new 12-digit migration fails', () => {
  const dir = tempMigrations(baseFiles);
  const b = baselineFor(dir);
  fs.writeFileSync(path.join(dir, '202701020001_new_feature.sql'), 'select 5;');
  const r = naming.check(dir, b);
  assert.ok(!r.ok && r.errors.some((e) => e.rule === 'version_14_digits'));
});
test('naming: new duplicate version fails', () => {
  const dir = tempMigrations(baseFiles);
  const b = baselineFor(dir);
  fs.writeFileSync(path.join(dir, '20261229100000_other.sql'), 'select 5;');
  const r = naming.check(dir, b);
  assert.ok(!r.ok && r.errors.some((e) => e.rule === 'duplicate_version'));
});
test('naming: invalid timestamp and bad name fail', () => {
  const dir = tempMigrations(baseFiles);
  const b = baselineFor(dir);
  fs.writeFileSync(path.join(dir, '20271302090000_Bad-Name.sql'), 'select 5;');
  const r = naming.check(dir, b);
  assert.ok(!r.ok && r.errors.some((e) => e.rule === 'valid_timestamp'));
  assert.ok(r.errors.some((e) => e.rule === 'snake_case_name'));
});
test('naming: back-dated new migration fails ordering', () => {
  const dir = tempMigrations(baseFiles);
  const b = baselineFor(dir);
  fs.writeFileSync(path.join(dir, '20261201000000_backdated.sql'), 'select 5;');
  const r = naming.check(dir, b);
  assert.ok(!r.ok && r.errors.some((e) => e.rule === 'ordering'));
});
test('naming: modified historical file is a warning, not a failure', () => {
  const dir = tempMigrations(baseFiles);
  const b = baselineFor(dir);
  fs.writeFileSync(path.join(dir, '202612150001_core.sql'), 'select 42;');
  const r = naming.check(dir, b);
  assert.ok(r.ok && r.warnings.some((w) => w.rule === 'historical_modified'));
});
test('naming: repository passes on this branch', () => {
  const root = path.join(here, '..');
  const r = naming.check(path.join(root, 'supabase', 'migrations'), path.join(gov, 'migration-naming-baseline.json'));
  assert.ok(r.ok, JSON.stringify(r.errors));
});
test('naming CLI exits non-zero on violation', () => {
  const dir = tempMigrations(baseFiles);
  const b = baselineFor(dir);
  fs.writeFileSync(path.join(dir, '202701020002_bad.sql'), 'select 5;');
  const r = spawnSync('node', [path.join(gov, 'check-migration-naming.js'), '--dir', dir, '--baseline', b], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
});

console.log('\n' + passed + ' passed, ' + failures.length + ' failed');
if (failures.length) process.exit(1);
