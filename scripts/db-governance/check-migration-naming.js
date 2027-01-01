#!/usr/bin/env node
'use strict';
/*
 * AIVANTA DB governance — migration naming policy check (CI-safe, offline).
 *
 * Policy for NEW migration files:
 *   - file name: YYYYMMDDHHMMSS_lower_snake_case.sql (exactly 14 digits, valid UTC timestamp)
 *   - version must be unique across supabase/migrations
 *   - version must be greater than every existing version (no back-dated migrations)
 * Historical files listed in migration-naming-baseline.json are grandfathered: 12-digit names and
 * the two historical duplicate versions stay as they are and are never renamed.
 * A grandfathered file whose content changed is reported as a warning only (history is not rewritten).
 *
 * Usage:
 *   node scripts/db-governance/check-migration-naming.js [--dir supabase/migrations] [--baseline <file>]
 *   node scripts/db-governance/check-migration-naming.js --write-baseline   (maintainer action; commit the result)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_BASELINE = path.join(__dirname, 'migration-naming-baseline.json');

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dir') o.dir = argv[++i];
    else if (argv[i] === '--baseline') o.baseline = argv[++i];
    else if (argv[i] === '--write-baseline') o.writeBaseline = true;
    else if (argv[i] === '--json') o.json = true;
    else throw new Error('Unknown argument ' + argv[i]);
  }
  return o;
}

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function isValidTimestamp14(v) {
  if (!/^\d{14}$/.test(v)) return false;
  const y = +v.slice(0, 4), mo = +v.slice(4, 6), d = +v.slice(6, 8), h = +v.slice(8, 10), mi = +v.slice(10, 12), s = +v.slice(12, 14);
  const dt = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d && dt.getUTCHours() === h && dt.getUTCMinutes() === mi && dt.getUTCSeconds() === s;
}

function listMigrations(dir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => {
    const m = f.match(/^(\d+)_(.+)\.sql$/);
    return { file: f, version: m ? m[1] : null, name: m ? m[2] : null, sha256: sha256File(path.join(dir, f)) };
  });
}

function writeBaseline(dir, baselinePath) {
  const files = listMigrations(dir);
  const data = {
    format: 'aivanta-migration-naming-baseline/v1',
    note: 'Grandfathered historical migration files. Do not rename them. New files must use unique 14-digit UTC timestamps.',
    files: Object.fromEntries(files.map((f) => [f.file, f.sha256])),
  };
  fs.writeFileSync(baselinePath, JSON.stringify(data, null, 2) + '\n');
  return files.length;
}

function check(dir, baselinePath) {
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const known = baseline.files || {};
  const files = listMigrations(dir);
  const errors = [];
  const warnings = [];
  const byVersion = new Map();
  for (const f of files) {
    if (!f.version) { errors.push({ file: f.file, rule: 'filename_format', message: 'File name must be <version>_<name>.sql' }); continue; }
    if (!byVersion.has(f.version)) byVersion.set(f.version, []);
    byVersion.get(f.version).push(f);
  }
  const grandfatheredVersions = files.filter((f) => known[f.file] && f.version).map((f) => f.version);
  const maxKnown = grandfatheredVersions.sort().pop() || '';
  for (const f of files) {
    if (!f.version) continue;
    const grandfathered = Object.prototype.hasOwnProperty.call(known, f.file);
    if (grandfathered) {
      if (!(Array.isArray(known[f.file]) ? known[f.file] : [known[f.file]]).includes(f.sha256)) warnings.push({ file: f.file, rule: 'historical_modified', message: 'Grandfathered migration content changed; historical migrations should stay immutable' });
      continue;
    }
    if (f.version.length !== 14) errors.push({ file: f.file, rule: 'version_14_digits', message: 'New migrations must use a 14-digit UTC timestamp YYYYMMDDHHMMSS (got ' + f.version.length + ' digits)' });
    else if (!isValidTimestamp14(f.version)) errors.push({ file: f.file, rule: 'valid_timestamp', message: 'Version is not a valid UTC timestamp' });
    if (!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(f.name)) errors.push({ file: f.file, rule: 'snake_case_name', message: 'Name must be lower snake_case' });
    if (f.version.length === 14 && maxKnown && f.version <= maxKnown && f.version.length === maxKnown.length) {
      errors.push({ file: f.file, rule: 'ordering', message: 'New migration version must be later than the latest existing version ' + maxKnown });
    }
  }
  for (const [v, list] of byVersion) {
    if (list.length < 2) continue;
    const fresh = list.filter((f) => !Object.prototype.hasOwnProperty.call(known, f.file));
    if (fresh.length) errors.push({ file: fresh.map((f) => f.file).join(', '), rule: 'duplicate_version', message: 'Version ' + v + ' is already used by ' + list.map((f) => f.file).join(', ') });
  }
  return { ok: errors.length === 0, checked: files.length, grandfathered: files.filter((f) => known[f.file]).length, new_files: files.filter((f) => f.version && !known[f.file]).length, errors, warnings };
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  const dir = path.resolve(o.dir || 'supabase/migrations');
  const baselinePath = path.resolve(o.baseline || DEFAULT_BASELINE);
  if (o.writeBaseline) {
    const n = writeBaseline(dir, baselinePath);
    process.stdout.write('Baseline written: ' + n + ' files\n');
    return;
  }
  const r = check(dir, baselinePath);
  if (o.json) process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  else {
    for (const w of r.warnings) process.stdout.write('WARN ' + w.rule + ' ' + w.file + ': ' + w.message + '\n');
    for (const e of r.errors) process.stdout.write('FAIL ' + e.rule + ' ' + e.file + ': ' + e.message + '\n');
    process.stdout.write((r.ok ? 'PASS' : 'FAIL') + ' migration naming: checked=' + r.checked + ' grandfathered=' + r.grandfathered + ' new=' + r.new_files + ' errors=' + r.errors.length + ' warnings=' + r.warnings.length + '\n');
  }
  if (!r.ok) process.exitCode = 1;
}

if (require.main === module) {
  try { main(); } catch (e) { process.stderr.write('check-migration-naming: ' + e.message + '\n'); process.exit(2); }
}

module.exports = { check, writeBaseline, isValidTimestamp14, listMigrations };
