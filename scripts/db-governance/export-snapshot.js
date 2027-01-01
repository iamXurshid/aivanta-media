#!/usr/bin/env node
'use strict';
/*
 * AIVANTA DB governance — read-only snapshot export helper.
 *
 * This script never writes to a database. It either prints the read-only export SQL
 * (BEGIN READ ONLY ... SELECT ... ROLLBACK), runs it through psql inside that READ ONLY
 * transaction, or converts a saved MCP execute_sql result / psql output into a snapshot JSON.
 *
 * Usage:
 *   node scripts/db-governance/export-snapshot.js --print-sql
 *   PGHOST=... PGUSER=... PGPASSWORD=... node scripts/db-governance/export-snapshot.js --psql --environment staging --project-ref <ref> --out staging.json
 *   node scripts/db-governance/export-snapshot.js --from-mcp mcp-result.txt --environment production --project-ref <ref> --out production.json
 *   node scripts/db-governance/export-snapshot.js --from-psql staging-raw.json --environment staging --project-ref <ref> --out staging.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SQL_FILE = path.join(__dirname, 'export-snapshot.sql');
const FORMAT = 'aivanta-db-governance-snapshot/v1';

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

function readSql() {
  return fs.readFileSync(SQL_FILE, 'utf8');
}

// Guard: the export SQL must contain only read-only statements.
function assertReadOnlySql(sql) {
  const body = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  const statements = body.split(';').map((s) => s.trim()).filter(Boolean);
  for (const s of statements) {
    if (/^BEGIN READ ONLY$/i.test(s) || /^ROLLBACK$/i.test(s) || /^SELECT\b/i.test(s)) continue;
    throw new Error('Export SQL contains a non read-only statement: ' + s.slice(0, 60));
  }
  if (!statements.some((s) => /^BEGIN READ ONLY$/i.test(s))) throw new Error('Export SQL must start a READ ONLY transaction');
  return true;
}

function extractJson(text) {
  const t = String(text);
  const m = t.match(/<untrusted-data-[^>]+>\s*([\s\S]*?)\s*<\/untrusted-data-[^>]+>/);
  const payload = m ? m[1] : t.slice(t.indexOf('[') >= 0 && t.trim()[0] !== '{' ? t.indexOf('[') : t.indexOf('{'));
  const parsed = JSON.parse(payload);
  if (Array.isArray(parsed)) {
    if (parsed.length === 1 && parsed[0] && parsed[0].snapshot) return parsed[0].snapshot;
    return parsed;
  }
  return parsed.snapshot || parsed;
}

const SECRET_PATTERNS = [
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/, 'JWT'],
  [/sb_secret_[A-Za-z0-9_-]+/, 'Supabase secret key'],
  [/postgres(ql)?:\/\/[^\s"']*:[^\s"'@]+@/, 'database URL with password'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
];

function findSecrets(obj) {
  const text = JSON.stringify(obj);
  return SECRET_PATTERNS.filter(([re]) => re.test(text)).map(([, label]) => label);
}

function validateSnapshot(s) {
  if (!s || s.format !== FORMAT) throw new Error('Not an ' + FORMAT + ' snapshot');
  for (const k of ['history', 'tables', 'columns', 'indexes', 'functions', 'policies', 'buckets', 'storage_policies']) {
    if (!Array.isArray(s[k])) throw new Error('Snapshot missing array: ' + k);
  }
  return true;
}

function finalize(snapshot, opts) {
  validateSnapshot(snapshot);
  const out = Object.assign({}, snapshot, {
    environment: opts.environment || snapshot.environment || 'unknown',
    project_ref: opts['project-ref'] || snapshot.project_ref || null,
  });
  const secrets = findSecrets(out);
  if (secrets.length) throw new Error('Snapshot looks like it contains secrets: ' + secrets.join(', '));
  return out;
}

function main() {
  const o = args(process.argv.slice(2));
  if (o['print-sql']) {
    assertReadOnlySql(readSql());
    process.stdout.write(readSql());
    return;
  }
  let snapshot;
  if (o.psql) {
    assertReadOnlySql(readSql());
    const r = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', SQL_FILE], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      env: Object.assign({}, process.env, { PGOPTIONS: '-c default_transaction_read_only=on' }),
    });
    if (r.status !== 0) { process.stderr.write(r.stderr || 'psql failed\n'); process.exit(2); }
    snapshot = extractJson(r.stdout);
  } else if (o['from-mcp']) {
    snapshot = extractJson(fs.readFileSync(o['from-mcp'], 'utf8'));
  } else if (o['from-psql']) {
    snapshot = extractJson(fs.readFileSync(o['from-psql'], 'utf8'));
  } else {
    process.stderr.write('Nothing to do. Use --print-sql, --psql, --from-mcp <file> or --from-psql <file>.\n');
    process.exit(1);
  }
  const out = finalize(snapshot, o);
  const json = JSON.stringify(out, null, 2) + '\n';
  if (o.out) fs.writeFileSync(o.out, json); else process.stdout.write(json);
  const counts = Object.fromEntries(Object.entries(out).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length]));
  process.stderr.write(JSON.stringify({ environment: out.environment, read_only: out.read_only, counts, sha256: crypto.createHash('sha256').update(json).digest('hex') }) + '\n');
}

if (require.main === module) {
  try { main(); } catch (e) { process.stderr.write('export-snapshot: ' + e.message + '\n'); process.exit(2); }
}

module.exports = { assertReadOnlySql, extractJson, findSecrets, validateSnapshot, readSql };
