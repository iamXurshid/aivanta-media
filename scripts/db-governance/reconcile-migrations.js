#!/usr/bin/env node
'use strict';
/*
 * AIVANTA DB governance — migration & schema reconciliation (READ ONLY).
 *
 * Compares repository migration files (optionally from several git refs / branches) with
 * read-only snapshots of one or more databases (produced by export-snapshot.js) and reports:
 *   - duplicate versions, 12-digit (non timestamp) versions, invalid file names
 *   - repo-only / prod-only / staging-only migrations and presence per environment
 *   - version mismatches (same migration recorded under another version), matched by
 *     normalized name and by SQL hash (exact md5 and normalized md5 of stored statements)
 *   - duplicate history records, stored SQL differences, missing stored SQL
 *   - schema drift: tables, columns, indexes, RLS flags
 *   - function definition drift (md5 of pg_get_functiondef, raw and normalized)
 *   - RLS policy drift (raw and initplan-normalized)
 *   - storage bucket and storage policy drift
 *
 * It never connects to a database and never modifies migration history.
 *
 * Usage:
 *   node scripts/db-governance/reconcile-migrations.js \
 *     --migrations supabase/migrations \
 *     [--git-ref <ref> ...]            additional branch refs whose supabase/migrations are unioned
 *     [--snapshot production=path.json --snapshot staging=path.json] \
 *     [--baseline scripts/db-governance/migration-naming-baseline.json] \
 *     --out-dir <dir> [--prefix reconcile] [--fail-on-drift]
 *
 *   node scripts/db-governance/reconcile-migrations.js --fixtures   # CI-safe: bundled fixtures only
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function normalizeSql(s) {
  return String(s || '')
    .replace(/--[^\n]*/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function parseArgs(argv) {
  const o = { gitRefs: [], snapshots: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => argv[++i];
    if (a === '--migrations') o.migrations = val();
    else if (a === '--git-ref') o.gitRefs.push(val());
    else if (a === '--snapshot') {
      const v = val();
      const eq = v.indexOf('=');
      if (eq < 0) throw new Error('--snapshot expects <environment>=<file>');
      o.snapshots.push({ env: v.slice(0, eq), file: v.slice(eq + 1) });
    } else if (a === '--baseline') o.baseline = val();
    else if (a === '--search-all-refs') o.searchAllRefs = true;
    else if (a === '--out-dir') o.outDir = val();
    else if (a === '--prefix') o.prefix = val();
    else if (a === '--fixtures') o.fixtures = true;
    else if (a === '--fail-on-drift') o.failOnDrift = true;
    else if (a === '--repo-root') o.repoRoot = val();
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error('Unknown argument: ' + a);
  }
  return o;
}

// ---------- repository migrations ----------

function parseFileName(file) {
  const base = path.basename(file);
  const m = base.match(/^(\d+)_(.+)\.sql$/);
  if (!m) return { file: base, version: null, name: base.replace(/\.sql$/, ''), digits: 0, valid: false };
  return { file: base, version: m[1], name: m[2], digits: m[1].length, valid: true };
}

// A DB history name may carry an older version prefix, e.g. "202612220001_grant_x".
function normalizeName(name) {
  let n = String(name || '').replace(/\.sql$/, '');
  const prefixes = [];
  while (/^\d{8,14}_/.test(n)) {
    const m = n.match(/^(\d{8,14})_(.*)$/);
    prefixes.push(m[1]);
    n = m[2];
  }
  return { name: n, prefixes };
}

function loadDirMigrations(dir, source) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    return Object.assign(parseFileName(f), { sources: [source || dir], sql_md5: md5(sql), sql_norm_md5: md5(normalizeSql(sql)), sql });
  });
}

function loadGitRefMigrations(ref, repoRoot) {
  const listing = execFileSync('git', ['ls-tree', '-r', ref, '--', 'supabase/migrations/'], { cwd: repoRoot, encoding: 'utf8' });
  const out = [];
  for (const line of listing.split('\n').filter(Boolean)) {
    const m = line.match(/^\d+ blob ([0-9a-f]+)\t(.+)$/);
    if (!m || !m[2].endsWith('.sql')) continue;
    const sql = execFileSync('git', ['cat-file', 'blob', m[1]], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    out.push(Object.assign(parseFileName(m[2]), { sources: [ref], sql_md5: md5(sql), sql_norm_md5: md5(normalizeSql(sql)), sql }));
  }
  return out;
}

function unionRepo(lists) {
  const map = new Map();
  const contentConflicts = [];
  for (const list of lists) {
    for (const m of list) {
      const prev = map.get(m.file);
      if (!prev) map.set(m.file, Object.assign({}, m, { sources: m.sources.slice() }));
      else {
        for (const s of m.sources) if (!prev.sources.includes(s)) prev.sources.push(s);
        if (prev.sql_md5 !== m.sql_md5) contentConflicts.push({ file: m.file, sources: prev.sources.slice() });
      }
    }
  }
  return { migrations: [...map.values()].sort((a, b) => a.file.localeCompare(b.file)), contentConflicts };
}

function declaredObjects(sql) {
  const tables = new Set();
  const functions = new Set();
  const re = /create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:"?([a-z0-9_]+)"?\.)?"?([a-z0-9_]+)"?/gi;
  let m;
  while ((m = re.exec(sql))) tables.add(((m[1] || 'public') + '.' + m[2]).toLowerCase());
  const rf = /create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+(?:"?([a-z0-9_]+)"?\.)?"?([a-z0-9_]+)"?/gi;
  while ((m = rf.exec(sql))) functions.add(((m[1] || 'public') + '.' + m[2]).toLowerCase());
  return { tables: [...tables], functions: [...functions] };
}

// Index every migration blob in every local/remote git ref, so DB-only history records can be
// traced to a file that exists on another branch (matched by stored SQL hash or by name).
function buildRefCatalog(repoRoot) {
  const refs = execFileSync('git', ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'], { cwd: repoRoot, encoding: 'utf8' }).split('\n').filter(Boolean);
  const blobs = new Map();
  for (const ref of refs) {
    let listing = '';
    try { listing = execFileSync('git', ['ls-tree', '-r', ref, '--', 'supabase/migrations/'], { cwd: repoRoot, encoding: 'utf8' }); } catch (e) { continue; }
    for (const line of listing.split('\n').filter(Boolean)) {
      const m = line.match(/^\d+ blob ([0-9a-f]+)\t(.+)$/);
      if (!m || !m[2].endsWith('.sql')) continue;
      if (!blobs.has(m[1])) blobs.set(m[1], { path: m[2], refs: [] });
      blobs.get(m[1]).refs.push(ref);
    }
  }
  const catalog = [];
  for (const [blob, v] of blobs) {
    const sql = execFileSync('git', ['cat-file', 'blob', blob], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    catalog.push({ file: path.basename(v.path), name: parseFileName(v.path).name, refs: v.refs, sql_md5: md5(sql), sql_norm_md5: md5(normalizeSql(sql)) });
  }
  return catalog;
}

function traceInCatalog(h, catalog) {
  if (!catalog) return null;
  const nn = normalizeName(h.name).name;
  const exact = h.sql_md5 ? catalog.filter((c) => c.sql_md5 === h.sql_md5) : [];
  const norm = !exact.length && h.sql_norm_md5 ? catalog.filter((c) => c.sql_norm_md5 === h.sql_norm_md5) : [];
  const byName = catalog.filter((c) => c.name === nn);
  const fmt = (l) => l.map((c) => ({ file: c.file, refs: c.refs.slice(0, 4) }));
  return { sql_exact: fmt(exact), sql_normalized: fmt(norm), same_name: fmt(byName) };
}

// ---------- snapshots ----------

function loadSnapshot(env, file) {
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (s.format !== 'aivanta-db-governance-snapshot/v1') throw new Error(file + ' is not a governance snapshot');
  s.environment = env;
  return s;
}

// ---------- matching ----------

function matchHistory(repo, snap) {
  const byVersion = new Map();
  const byName = new Map();
  const byExact = new Map();
  const byNorm = new Map();
  const push = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
  for (const r of repo) {
    if (r.version) push(byVersion, r.version, r);
    push(byName, r.name, r);
    push(byExact, r.sql_md5, r);
    push(byNorm, r.sql_norm_md5, r);
  }
  const records = [];
  for (const h of snap.history) {
    const nn = normalizeName(h.name);
    const rec = { version: h.version, name: h.name, normalized_name: nn.name, name_prefixes: nn.prefixes, stored_sql: h.sql_md5 ? 'present' : 'missing' };
    let match = null;
    let method = null;
    let sql = h.sql_md5 ? 'no_repo_sql_match' : 'no_stored_sql';
    const exactV = (byVersion.get(h.version) || []);
    if (exactV.length) {
      match = exactV.find((r) => r.name === nn.name) || exactV[0];
      method = match.name === nn.name ? 'version' : 'version_name_differs';
    }
    if (!match && byName.has(nn.name)) { match = byName.get(nn.name)[0]; method = 'name'; }
    if (!match && h.sql_md5 && byExact.has(h.sql_md5)) { match = byExact.get(h.sql_md5)[0]; method = 'sql_hash_exact'; }
    if (!match && h.sql_norm_md5 && byNorm.has(h.sql_norm_md5)) { match = byNorm.get(h.sql_norm_md5)[0]; method = 'sql_hash_normalized'; }
    if (match && h.sql_md5) {
      if (h.sql_md5 === match.sql_md5) sql = 'exact';
      else if (h.sql_norm_md5 === match.sql_norm_md5) sql = 'normalized_equal';
      else sql = 'different';
    }
    rec.repo_file = match ? match.file : null;
    rec.repo_version = match ? match.version : null;
    rec.match_method = method;
    rec.sql_comparison = sql;
    rec.version_mismatch = !!(match && match.version !== h.version);
    records.push(rec);
  }
  return records;
}

// ---------- drift helpers ----------

const key = (...p) => p.join('.');

function indexBy(list, fn) {
  const m = new Map();
  for (const x of list) m.set(fn(x), x);
  return m;
}

function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v);
}

// Normalize RLS initplan wrapping: "( SELECT auth.uid() AS uid)" -> "auth.uid()".
function normalizePolicyExpr(e) {
  if (e == null) return null;
  let s = String(e).toLowerCase().replace(/\s+/g, ' ');
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\(\s*select\s+((?:auth\.[a-z_]+\(\)|current_setting\([^()]*\)))(?:\s+as\s+[a-z_]+)?\s*\)/g, '$1');
  }
  return s.replace(/\s+/g, ' ').trim();
}

function diffSets(a, b, aName, bName, describe) {
  const out = [];
  for (const [k, v] of a) if (!b.has(k)) out.push({ object: k, kind: aName + '_only', [aName]: describe ? describe(v) : v });
  for (const [k, v] of b) if (!a.has(k)) out.push({ object: k, kind: bName + '_only', [bName]: describe ? describe(v) : v });
  return out;
}

function compareEnvironments(A, B) {
  const an = A.environment;
  const bn = B.environment;
  const drift = { tables: [], columns: [], indexes: [], rls_flags: [], functions: [], policies: [], buckets: [], storage_policies: [] };

  const tA = indexBy(A.tables, (t) => key(t.schema, t.name));
  const tB = indexBy(B.tables, (t) => key(t.schema, t.name));
  drift.tables = diffSets(tA, tB, an, bn, (t) => ({ rls: t.rls }));
  for (const [k, t] of tA) {
    const u = tB.get(k);
    if (u && (t.rls !== u.rls || t.force_rls !== u.force_rls)) drift.rls_flags.push({ object: k, [an]: { rls: t.rls, force_rls: t.force_rls }, [bn]: { rls: u.rls, force_rls: u.force_rls } });
  }
  for (const t of A.tables.concat(B.tables)) {
    if (!t.rls) {
      const already = drift.rls_flags.find((x) => x.object === key(t.schema, t.name) && x.rls_disabled);
      if (!already) drift.rls_flags.push({ object: key(t.schema, t.name), rls_disabled: true, environment_note: 'RLS disabled in at least one environment' });
    }
  }
  // record which env has RLS disabled
  for (const f of drift.rls_flags.filter((x) => x.rls_disabled)) {
    f.disabled_in = [];
    const a = tA.get(f.object); const b = tB.get(f.object);
    if (a && !a.rls) f.disabled_in.push(an);
    if (b && !b.rls) f.disabled_in.push(bn);
    f.client_select = { [an]: a ? { anon: a.anon_select, authenticated: a.authenticated_select } : null, [bn]: b ? { anon: b.anon_select, authenticated: b.authenticated_select } : null };
  }

  const cA = indexBy(A.columns, (c) => key(c.schema, c.table, c.name));
  const cB = indexBy(B.columns, (c) => key(c.schema, c.table, c.name));
  drift.columns = diffSets(cA, cB, an, bn, (c) => ({ type: c.type, not_null: c.not_null }));
  for (const [k, c] of cA) {
    const d = cB.get(k);
    if (!d) continue;
    const fields = ['type', 'not_null', 'default'].filter((f) => stable(c[f]) !== stable(d[f]));
    if (fields.length) drift.columns.push({ object: k, kind: 'definition_differs', fields, [an]: { type: c.type, not_null: c.not_null, default: c.default }, [bn]: { type: d.type, not_null: d.not_null, default: d.default } });
  }
  // Column absence caused by a missing table is reported at table level; keep column list but mark it.
  for (const c of drift.columns) {
    const tbl = c.object.split('.').slice(0, 2).join('.');
    if (c.kind !== 'definition_differs' && (!tA.has(tbl) || !tB.has(tbl))) c.table_missing = true;
  }

  const iA = indexBy(A.indexes, (i) => key(i.schema, i.name));
  const iB = indexBy(B.indexes, (i) => key(i.schema, i.name));
  drift.indexes = diffSets(iA, iB, an, bn, (i) => ({ table: i.table, def: i.def }));
  for (const [k, i] of iA) {
    const j = iB.get(k);
    if (j && i.def !== j.def) drift.indexes.push({ object: k, kind: 'definition_differs', [an]: i.def, [bn]: j.def });
  }
  for (const i of drift.indexes) {
    if (i.kind === 'definition_differs') continue;
    const tbl = key(i[an] ? A : B, '');
    void tbl;
    const src = i[an] || i[bn];
    const schema = i.object.split('.')[0];
    const t = key(schema, src.table);
    if (!tA.has(t) || !tB.has(t)) i.table_missing = true;
  }

  const fkey = (f) => f.schema + '.' + f.name + '(' + f.args + ')';
  const fA = indexBy(A.functions, fkey);
  const fB = indexBy(B.functions, fkey);
  drift.functions = diffSets(fA, fB, an, bn, (f) => ({ security_definer: f.security_definer }));
  for (const [k, f] of fA) {
    const g = fB.get(k);
    if (!g) continue;
    const rawDiff = f.def_md5 !== g.def_md5;
    const normDiff = f.def_norm_md5 !== g.def_norm_md5;
    const secDiff = f.security_definer !== g.security_definer || stable(f.config) !== stable(g.config);
    const grantDiff = f.anon_execute !== g.anon_execute || f.authenticated_execute !== g.authenticated_execute || f.service_role_execute !== g.service_role_execute;
    if (rawDiff || secDiff || grantDiff) {
      drift.functions.push({
        object: k, kind: normDiff ? 'definition_differs' : rawDiff ? 'formatting_only' : 'attributes_differ',
        security_definer_differs: f.security_definer !== g.security_definer, config_differs: stable(f.config) !== stable(g.config), grants_differ: grantDiff,
        [an]: { md5: f.def_md5, norm_md5: f.def_norm_md5, security_definer: f.security_definer, anon: f.anon_execute, authenticated: f.authenticated_execute },
        [bn]: { md5: g.def_md5, norm_md5: g.def_norm_md5, security_definer: g.security_definer, anon: g.anon_execute, authenticated: g.authenticated_execute },
      });
    }
  }

  const pkey = (p) => key(p.schema, p.table, p.name);
  const pA = indexBy(A.policies, pkey);
  const pB = indexBy(B.policies, pkey);
  drift.policies = diffSets(pA, pB, an, bn, (p) => ({ cmd: p.cmd, roles: p.roles }));
  const polSig = (p, norm) => stable({ permissive: p.permissive, roles: [...(p.roles || [])].sort(), cmd: p.cmd, qual: norm ? normalizePolicyExpr(p.qual) : p.qual, with_check: norm ? normalizePolicyExpr(p.with_check) : p.with_check });
  for (const [k, p] of pA) {
    const q = pB.get(k);
    if (!q) continue;
    if (polSig(p, false) !== polSig(q, false)) {
      drift.policies.push({ object: k, kind: polSig(p, true) === polSig(q, true) ? 'initplan_wrapping_only' : 'definition_differs', [an]: { cmd: p.cmd, roles: p.roles, qual: p.qual, with_check: p.with_check }, [bn]: { cmd: q.cmd, roles: q.roles, qual: q.qual, with_check: q.with_check } });
    }
  }
  for (const p of drift.policies) {
    if (p.kind === 'definition_differs' || p.kind === 'initplan_wrapping_only') continue;
    const tbl = p.object.split('.').slice(0, 2).join('.');
    if (!tA.has(tbl) || !tB.has(tbl)) p.table_missing = true;
  }

  const bA = indexBy(A.buckets, (b) => b.id);
  const bB = indexBy(B.buckets, (b) => b.id);
  drift.buckets = diffSets(bA, bB, an, bn, (b) => ({ public: b.public }));
  for (const [k, b] of bA) {
    const c = bB.get(k);
    if (!c) continue;
    const fields = ['public', 'file_size_limit', 'allowed_mime_types'].filter((f) => stable(b[f]) !== stable(c[f]));
    if (fields.length) drift.buckets.push({ object: k, kind: 'definition_differs', fields, [an]: { public: b.public, file_size_limit: b.file_size_limit, allowed_mime_types: b.allowed_mime_types }, [bn]: { public: c.public, file_size_limit: c.file_size_limit, allowed_mime_types: c.allowed_mime_types } });
  }
  for (const s of [A, B]) for (const b of s.buckets) if (b.public) drift.buckets.push({ object: b.id, kind: 'public_bucket', environment: s.environment, file_size_limit: b.file_size_limit });

  const skey = (p) => key(p.table, p.name);
  const sA = indexBy(A.storage_policies, skey);
  const sB = indexBy(B.storage_policies, skey);
  drift.storage_policies = diffSets(sA, sB, an, bn, (p) => ({ cmd: p.cmd, roles: p.roles }));
  for (const [k, p] of sA) {
    const q = sB.get(k);
    if (q && polSig(p, false) !== polSig(q, false)) drift.storage_policies.push({ object: k, kind: polSig(p, true) === polSig(q, true) ? 'initplan_wrapping_only' : 'definition_differs', [an]: { cmd: p.cmd, qual: p.qual, with_check: p.with_check }, [bn]: { cmd: q.cmd, qual: q.qual, with_check: q.with_check } });
  }
  return drift;
}

// ---------- main reconciliation ----------

function reconcile({ repoLists, snapshots, baseline, catalog }) {
  const { migrations: repo, contentConflicts } = unionRepo(repoLists);
  const envs = snapshots.map((s) => s.environment);
  const discrepancies = [];
  let seq = 0;
  const add = (category, object, risk, current, expected, recommendation, rollback, extra) => {
    seq += 1;
    discrepancies.push(Object.assign({ id: 'D' + String(seq).padStart(3, '0'), category, object, risk, current_state: current, expected_state: expected, recommendation, rollback }, extra || {}));
  };

  // repo hygiene
  const byVersion = new Map();
  for (const r of repo) if (r.version) { if (!byVersion.has(r.version)) byVersion.set(r.version, []); byVersion.get(r.version).push(r); }
  const duplicates = [...byVersion.entries()].filter(([, l]) => l.length > 1);
  for (const [v, l] of duplicates) {
    add('duplicate_version', v, 'P1',
      'Versiya ' + v + ' repoda ' + l.length + ' marta ishlatilgan: ' + l.map((x) => x.file).join(', '),
      'Har bir migratsiya noyob versiyaga ega bo‘lishi kerak.',
      'Tarixiy fayllarni qayta nomlamang. Baseline manifestga kiriting; yangi o‘rnatishlar uchun alohida tasdiqlangan baseline strategiyasini tayyorlang. CI yangi takrorlarni bloklaydi.',
      'Hech narsa o‘zgartirilmaydi; agar kelajakda yangi o‘rnatish uchun nomlash o‘zgarsa, eski fayl nomlari git tarixidan tiklanadi.');
  }
  const twelve = repo.filter((r) => r.valid && r.digits !== 14);
  for (const r of twelve) {
    add(r.digits === 12 ? 'twelve_digit_version' : 'non_14_digit_version', r.file, 'P2',
      'Repo fayli ' + r.digits + ' xonali versiyaga ega (' + r.version + '). Manba: ' + r.sources.join(', '),
      'Yangi migratsiyalar 14 xonali UTC timestamp (YYYYMMDDHHMMSS) bilan nomlanadi; tarixiy fayllar o‘zgarmaydi.',
      'Faylni qayta nomlamang (tarix va bog‘liqliklar buziladi). Baseline manifestga kiriting; CI faqat yangi 12 xonali fayllarni bloklaydi.',
      'O‘zgarish yo‘q. Noto‘g‘ri qayta nomlash bo‘lsa, git revert bilan tiklanadi.');
  }
  for (const r of repo.filter((x) => !x.valid)) {
    add('invalid_migration_filename', r.file, 'P2', 'Fayl nomi <versiya>_<nom>.sql formatida emas.', 'Format: YYYYMMDDHHMMSS_nom.sql', 'Fayl nomini tekshiring.', 'git revert.');
  }
  for (const c of contentConflicts) {
    add('repo_content_conflict', c.file, 'P1', 'Bir xil nomli migratsiya turli branchlarda turli mazmunga ega: ' + c.sources.join(', '), 'Bir xil nomli fayl barcha branchlarda bir xil bo‘lishi kerak.', 'Branchlarni solishtirib, qaysi mazmun to‘g‘ri ekanini aniqlang.', 'Branchlar o‘zgartirilmaydi.');
  }

  // per-environment matching
  const matches = {};
  for (const s of snapshots) {
    matches[s.environment] = matchHistory(repo, s);
    const byVer = new Map(s.history.map((h) => [h.version + '|' + h.name, h]));
    for (const rec of matches[s.environment]) {
      if (!rec.repo_file && catalog) rec.other_refs = traceInCatalog(byVer.get(rec.version + '|' + rec.name), catalog);
    }
  }

  // logical migrations keyed by normalized name
  const logical = new Map();
  const logicalKeyForRepo = (r) => r.name;
  for (const r of repo) {
    const k = logicalKeyForRepo(r);
    if (!logical.has(k)) logical.set(k, { key: k, repo: [], env: {} });
    logical.get(k).repo.push(r);
  }
  for (const env of envs) {
    for (const rec of matches[env]) {
      let k = rec.normalized_name;
      if (rec.repo_file) {
        const rf = repo.find((r) => r.file === rec.repo_file);
        if (rf) k = rf.name;
      }
      if (!logical.has(k)) logical.set(k, { key: k, repo: [], env: {} });
      const L = logical.get(k);
      if (!L.env[env]) L.env[env] = [];
      L.env[env].push(rec);
    }
  }

  const inventory = [];
  const categoryCounts = {};
  const sortedLogical = [...logical.values()].sort((a, b) => {
    const av = (a.repo[0] && a.repo[0].version) || Object.values(a.env).flat()[0].version;
    const bv = (b.repo[0] && b.repo[0].version) || Object.values(b.env).flat()[0].version;
    return String(av).localeCompare(String(bv)) || a.key.localeCompare(b.key);
  });

  for (const L of sortedLogical) {
    const inRepo = L.repo.length > 0;
    const present = envs.filter((e) => L.env[e] && L.env[e].length);
    let category;
    if (inRepo && present.length === envs.length) category = envs.length === 2 ? 'all_three' : 'repo_and_all_envs';
    else if (inRepo && present.length > 0) category = present[0] + '_and_repo';
    else if (inRepo) category = 'repo_only';
    else if (present.length === envs.length && envs.length > 1) category = 'all_envs_not_repo';
    else category = present[0] + '_only';
    categoryCounts[category] = (categoryCounts[category] || 0) + 1;

    const row = {
      name: L.key, category,
      repo_files: L.repo.map((r) => r.file), repo_sources: [...new Set(L.repo.flatMap((r) => r.sources))],
    };
    for (const e of envs) row[e] = (L.env[e] || []).map((r) => r.version + '_' + r.name);
    inventory.push(row);

    // evidence: declared objects present?
    const evidence = {};
    if (inRepo) {
      const decl = declaredObjects(L.repo[0].sql);
      for (const s of snapshots) {
        const tset = new Set(s.tables.map((t) => t.schema + '.' + t.name));
        const fset = new Set(s.functions.map((f) => f.schema + '.' + f.name));
        const total = decl.tables.length + decl.functions.length;
        const found = decl.tables.filter((t) => tset.has(t)).length + decl.functions.filter((f) => fset.has(f)).length;
        evidence[s.environment] = total ? found + '/' + total : 'no_declared_objects';
      }
      row.declared_objects_present = evidence;
    }

    if (category === 'repo_only') {
      const files = L.repo.map((r) => r.file).join(', ');
      const onMain = L.repo.some((r) => r.sources.some((s) => /(^|\/)main$/.test(s) || s === 'dir'));
      const pending = L.repo.every((r) => !r.sources.some((s) => /(^|\/)main$/.test(s) || s === 'dir'));
      const ev = envs.map((e) => e + ': ' + evidence[e]).join('; ');
      const allPresent = envs.every((e) => /^(\d+)\/\1$/.test(evidence[e] || ''));
      const noDeclared = envs.every((e) => evidence[e] === 'no_declared_objects');
      const missingSomewhere = envs.some((e) => { const m = /^(\d+)\/(\d+)$/.exec(evidence[e] || ''); return m && Number(m[1]) < Number(m[2]); });
      const repoOnlyRisk = pending ? 'P2' : missingSomewhere ? 'P1' : 'P2';
      add('repo_only', files, repoOnlyRisk,
        'Faqat repo tarixida bor; ' + envs.join(' va ') + ' migration tarixida yo‘q. Deklaratsiya qilingan obyektlar mavjudligi — ' + ev + '.' + (pending ? ' Fayl main’da emas, faqat feature branchda.' : ''),
        'Har bir muhit tarixida qo‘llangan migratsiya qayd etilgan bo‘lishi yoki qo‘llanmaganligi schema dalili bilan aniq bo‘lishi kerak.',
        pending
          ? 'Feature branch migratsiyasi. Alohida ruxsatsiz hech qayerga qo‘llamang.'
          : allPresent
            ? 'Obyektlar mavjud: migratsiya tarixga yozilmasdan bajarilgan yoki baseline orqali yaratilgan bo‘lishi mumkin. Qayta bajarmang; mapping manifestga “applied, not recorded (evidence)” deb yozing.'
            : noDeclared
              ? 'Migratsiya jadval/funksiya yaratmaydi (ustun, grant yoki ACL o‘zgarishi). Ta’sirini katalog so‘rovlari bilan read-only tekshiring; tarixga yozmang va qayta bajarmang.'
              : 'Deklaratsiya qilingan obyektlarning bir qismi yoki hammasi yo‘q: migratsiya qo‘llanmagan yoki keyingi migratsiya obyektni almashtirgan bo‘lishi mumkin. Bog‘liq obyektlarni read-only tekshiring; ko‘r-ko‘rona qo‘llamang.',
        'Hech narsa bajarilmaydi. Agar keyin alohida ruxsat bilan qo‘llansa, oldindan backup olinadi va migratsiyaning rollback fayli yoki teskari forward migratsiya ishlatiladi.',
        { evidence });
      void onMain;
    } else if (!inRepo) {
      for (const e of present) {
        const recs = L.env[e];
        const trace = recs.map((r) => r.other_refs).filter(Boolean);
        const traced = trace.flatMap((t) => t.sql_exact.map((x) => x.file + ' (SQL aynan mos)').concat(t.sql_normalized.map((x) => x.file + ' (SQL normallashtirilgan mos)')).concat(t.same_name.map((x) => x.file + ' (nom mos)')));
        add(e + '_only', recs.map((r) => r.version + '_' + r.name).join(', '), 'P1',
          'Faqat ' + e + ' tarixida bor; repo (tekshirilgan branchlar) da mos fayl topilmadi. Saqlangan SQL: ' + recs.map((r) => r.stored_sql).join(', ') + '.' + (trace.length ? ' Boshqa git ref’larda: ' + ([...new Set(traced)].join(', ') || 'mos fayl yo‘q') + '.' : ''),
          'Bazada qo‘llangan har bir migratsiyaning SQL fayli repoda bo‘lishi kerak.',
          'SQL faylini boshqa branchlar/backuplardan toping va ko‘rib chiqing; topilsa repoga alohida PR bilan hujjat sifatida qo‘shing. Tarixni o‘zgartirmang.',
          'Hech narsa o‘zgartirilmaydi. Fayl qo‘shilsa, git revert bilan olib tashlanadi.');
      }
    } else if (present.length < envs.length) {
      const missing = envs.filter((e) => !present.includes(e));
      const files = L.repo.map((r) => r.file).join(', ');
      const ev = missing.map((e) => e + ': ' + evidence[e]).join('; ');
      add(category, files, 'P2',
        'Repo va ' + present.join(', ') + ' da bor, lekin ' + missing.join(', ') + ' migration tarixida yo‘q. Yetishmayotgan muhitda deklaratsiya qilingan obyektlar — ' + ev + '.',
        'Migratsiya barcha muhitlarda bir xil qo‘llangan va qayd etilgan bo‘lishi kerak (yoki farq ataylab qilingan va hujjatlashtirilgan).',
        'Yetishmayotgan muhitda schema dalilini tekshiring. Obyektlar mavjud bo‘lsa, qayta qo‘llamang; bo‘lmasa, muhitga xos forward reja va alohida ruxsat kerak.',
        'Hech narsa bajarilmaydi. Keyingi qo‘llashdan oldin backup; rollback fayli bilan qaytariladi.');
    }

    for (const e of envs) {
      const recs = L.env[e] || [];
      if (recs.length > 1) {
        add('duplicate_history_record', e + ': ' + L.key, 'P1',
          e + ' tarixida "' + L.key + '" ' + recs.length + ' marta qayd etilgan: ' + recs.map((r) => r.version + '_' + r.name).join(', '),
          'Har bir migratsiya muhit tarixida bir marta qayd etiladi.',
          'Ikki yozuvning saqlangan SQL’ini va schema ta’sirini solishtiring. Tarixdan yozuv o‘chirmang; natijani mapping manifestga yozing.',
          'Tarix o‘zgartirilmaydi. Kelajakda tuzatish kerak bo‘lsa, oldin tarix jadvalining nusxasi olinadi.');
      }
      for (const r of recs) {
        if (r.version_mismatch) {
          add('version_mismatch', e + ': ' + (r.repo_file || L.key), 'P2',
            e + ' da ' + r.version + '_' + r.name + ' sifatida qayd etilgan; repoda ' + r.repo_file + '. Moslashtirish usuli: ' + r.match_method + '. SQL solishtiruvi: ' + r.sql_comparison + '.',
            'Muhit tarixidagi versiya repo fayl versiyasiga teng bo‘lishi kerak (aks holda CLI uni qo‘llanmagan deb hisoblaydi).',
            'Repo faylini yoki tarixni qayta nomlamang. Mapping manifestga haqiqiy versiya juftligini yozing; db push ishlatmang.',
            'O‘zgarish yo‘q. Tarix repair qilinsa, oldingi tarix nusxasidan tiklanadi.',
            { match_method: r.match_method, sql_comparison: r.sql_comparison });
        }
        if (r.match_method === 'version_name_differs') {
          add('same_version_different_name', e + ': ' + r.version, 'P1', e + ' dagi ' + r.version + '_' + r.name + ' repo fayli ' + r.repo_file + ' bilan bir versiyada, lekin nomi boshqa.', 'Bir versiya bir xil migratsiyani bildirishi kerak.', 'Qo‘lda tekshiring.', 'O‘zgarish yo‘q.');
        }
        if (r.sql_comparison === 'different') {
          add('stored_sql_differs', e + ': ' + r.version + '_' + r.name, 'P2',
            e + ' da saqlangan SQL repo fayli ' + r.repo_file + ' bilan baytma-bayt ham, normallashtirilganda ham mos emas.',
            'Saqlangan SQL repo fayli bilan mos bo‘lishi kerak.',
            'Farqni qo‘lda ko‘rib chiqing (formatlash bo‘lishi mumkin). Repo faylini tarixga moslab o‘zgartirmang.',
            'O‘zgarish yo‘q.');
        }
        if (r.stored_sql === 'missing') {
          add('stored_sql_missing', e + ': ' + r.version + '_' + r.name, 'P2', e + ' tarix yozuvida SQL matni saqlanmagan.', 'Tarix yozuvida qo‘llangan SQL saqlangan bo‘lishi dalil uchun foydali.', 'Moslikni nom va schema dalili bilan tekshiring.', 'O‘zgarish yo‘q.');
        }
      }
    }
  }

  // schema drift between environments (pairwise, first vs each other)
  const driftReports = [];
  for (let i = 0; i < snapshots.length; i++) {
    for (let j = i + 1; j < snapshots.length; j++) {
      const A = snapshots[i];
      const B = snapshots[j];
      const d = compareEnvironments(A, B);
      driftReports.push({ a: A.environment, b: B.environment, drift: d });
      const an = A.environment;
      const bn = B.environment;
      for (const t of d.tables) {
        const only = t.kind === an + '_only' ? an : bn;
        add('schema_drift_table', t.object, 'P1', 'Jadval faqat ' + only + ' da bor.', 'Boshqariladigan muhitlar schema jihatidan mos bo‘lishi yoki farq hujjatlashtirilgan bo‘lishi kerak.', 'Jadvalni yaratgan migratsiyani aniqlang; yetishmayotgan muhitga kerak bo‘lsa, alohida ruxsat bilan forward migratsiya.', 'Yangi jadval yaratilsa, rollback fayli (DROP faqat bo‘sh va backupdan keyin) yoki backupdan tiklash.');
      }
      for (const f of d.rls_flags) {
        if (f.rls_disabled) {
          const exposed = Object.values(f.client_select).some((x) => x && (x.anon || x.authenticated));
          add('rls_disabled', f.object, exposed ? 'P0' : 'P2', 'RLS o‘chirilgan: ' + f.disabled_in.join(', ') + '. anon/authenticated SELECT: ' + JSON.stringify(f.client_select) + '.', 'Barcha jadvallarda RLS yoqilgan bo‘lishi kerak.', exposed ? 'Darhol kirish huquqlarini tekshiring.' : 'Private backup sxemasi; klient rollariga huquq yo‘qligini tasdiqlang va RLS yoqishni rejalashtiring (alohida ruxsat bilan).', 'RLS yoqilsa, ALTER TABLE ... DISABLE ROW LEVEL SECURITY bilan qaytariladi.');
        } else {
          add('rls_flag_drift', f.object, 'P1', 'RLS bayroqlari farq qiladi: ' + JSON.stringify(f), 'RLS bayroqlari bir xil.', 'Farq sababini aniqlang.', 'Oldingi bayroq holatiga qaytarish.');
        }
      }
      for (const c of d.columns) {
        if (c.table_missing) continue;
        const desc = c.kind === 'definition_differs' ? 'Ustun ta’rifi farq qiladi (' + c.fields.join(', ') + '): ' + an + '=' + JSON.stringify(c[an]) + ', ' + bn + '=' + JSON.stringify(c[bn]) : 'Ustun faqat ' + (c.kind === an + '_only' ? an : bn) + ' da bor.';
        add('schema_drift_column', c.object, 'P1', desc, 'Umumiy jadvallarda ustunlar bir xil bo‘lishi kerak.', 'Ustunni qo‘shgan migratsiyani aniqlang va muhitga xos forward reja tuzing.', 'Qo‘shilgan ustun rollback fayli bilan olib tashlanadi (ma’lumot backupdan keyin).');
      }
      for (const ix of d.indexes) {
        if (ix.table_missing) continue;
        const desc = ix.kind === 'definition_differs' ? 'Indeks ta’rifi farq qiladi.' : 'Indeks faqat ' + (ix.kind === an + '_only' ? an : bn) + ' da bor.';
        add('schema_drift_index', ix.object, 'P2', desc, 'Umumiy jadvallarda indekslar bir xil bo‘lishi kerak.', 'Indeksni yaratgan migratsiyani aniqlang; yetishmasa forward migratsiya rejasi.', 'CREATE/DROP INDEX CONCURRENTLY bilan qaytariladi.');
      }
      for (const f of d.functions) {
        let risk = 'P2';
        let desc;
        if (f.kind === an + '_only' || f.kind === bn + '_only') { desc = 'Funksiya faqat ' + (f.kind === an + '_only' ? an : bn) + ' da bor.'; risk = 'P1'; }
        else if (f.kind === 'formatting_only') desc = 'Funksiya ta’rifi faqat formatlash/registr/izoh jihatidan farq qiladi (normallashtirilgan md5 bir xil).';
        else if (f.kind === 'definition_differs') { desc = 'Funksiya ta’rifi normallashtirilgandan keyin ham farq qiladi.'; risk = 'P1'; }
        else desc = 'Funksiya atributlari farq qiladi.';
        if (f.security_definer_differs || f.grants_differ) risk = 'P1';
        add('function_drift', f.object, risk, desc + (f.kind.endsWith('_only') ? '' : ' ' + an + '=' + JSON.stringify(f[an]) + ', ' + bn + '=' + JSON.stringify(f[bn])), 'Umumiy funksiyalar bir xil ta’rif, SECURITY DEFINER va EXECUTE huquqlariga ega bo‘lishi kerak.', f.kind === 'formatting_only' ? 'Mantiqiy farq yo‘q; hujjatlashtiring, o‘zgartirmang.' : 'Ta’riflarni o‘qib solishtiring; kerak bo‘lsa forward migratsiya rejasi.', 'Oldingi funksiya ta’rifini CREATE OR REPLACE bilan tiklash (oldingi ta’rif nusxasi saqlanadi).');
      }
      for (const p of d.policies) {
        if (p.table_missing) continue;
        let risk = 'P1';
        let desc;
        if (p.kind === 'initplan_wrapping_only') { desc = 'Policy faqat (SELECT auth.*()) initplan o‘rami bilan farq qiladi; mantiq bir xil.'; risk = 'P2'; }
        else if (p.kind === 'definition_differs') desc = 'Policy ta’rifi farq qiladi: ' + an + '=' + JSON.stringify(p[an]) + ', ' + bn + '=' + JSON.stringify(p[bn]);
        else desc = 'Policy faqat ' + (p.kind === an + '_only' ? an : bn) + ' da bor.';
        add('rls_policy_drift', p.object, risk, desc, 'Umumiy jadvallardagi policy’lar bir xil bo‘lishi kerak.', p.kind === 'initplan_wrapping_only' ? 'Initplan optimizatsiyasini ikkinchi muhitga alohida ruxsat bilan rejalashtiring.' : 'Policy’ni yaratgan migratsiyani aniqlang va xavfsizlik ta’sirini tekshiring.', 'Oldingi policy ta’rifini DROP/CREATE POLICY bilan tiklash.');
      }
      for (const b of d.buckets) {
        if (b.kind === 'public_bucket') {
          add('storage_public_bucket', b.environment + ': ' + b.object, 'P2', b.environment + ' da bucket public (file_size_limit: ' + b.file_size_limit + ').', 'Public bo‘lishi shart bo‘lmagan bucketlar private bo‘lishi kerak.', 'Bucketdan foydalanishni tekshirib, private qilish rejasini tayyorlang (Storage fazasi). Ruxsatsiz o‘zgartirmang.', 'public=false qilinsa, public=true ga qaytariladi; URL’lar signed URL’ga o‘tadi.');
          continue;
        }
        const desc = b.kind === 'definition_differs' ? 'Bucket sozlamalari farq qiladi (' + b.fields.join(', ') + '): ' + an + '=' + JSON.stringify(b[an]) + ', ' + bn + '=' + JSON.stringify(b[bn]) : 'Bucket faqat ' + (b.kind === an + '_only' ? an : bn) + ' da bor.';
        add('storage_bucket_drift', b.object, 'P1', desc, 'Bucketlar va ularning public/limit sozlamalari muhitlar bo‘yicha hujjatlashtirilgan va mos bo‘lishi kerak.', 'Farq ataylab qilinganmi, aniqlang; storage rejasiga kiriting.', 'Oldingi bucket sozlamalarini tiklash.');
      }
      for (const p of d.storage_policies) {
        const desc = p.kind === 'definition_differs' ? 'Storage policy ta’rifi farq qiladi.' : p.kind === 'initplan_wrapping_only' ? 'Storage policy faqat initplan o‘rami bilan farq qiladi.' : 'Storage policy faqat ' + (p.kind === an + '_only' ? an : bn) + ' da bor.';
        add('storage_policy_drift', p.object, p.kind === 'initplan_wrapping_only' ? 'P2' : 'P1', desc, 'Storage policy’lar muhitlar bo‘yicha mos bo‘lishi kerak.', 'Policy qaysi bucketga tegishli ekanini aniqlang; storage rejasiga kiriting.', 'Oldingi policy ta’rifini tiklash.');
      }
    }
  }

  const counts = {};
  const riskCounts = {};
  for (const d of discrepancies) {
    counts[d.category] = (counts[d.category] || 0) + 1;
    riskCounts[d.risk] = (riskCounts[d.risk] || 0) + 1;
  }
  const versionMismatchByEnv = {};
  for (const e of envs) versionMismatchByEnv[e] = matches[e].filter((r) => r.version_mismatch).length;

  return {
    format: 'aivanta-db-governance-reconciliation/v1',
    generated_at: new Date().toISOString(),
    read_only: true,
    repo: {
      migration_files: repo.length,
      sources: [...new Set(repo.flatMap((r) => r.sources))],
      twelve_digit: twelve.filter((r) => r.digits === 12).length,
      non_14_digit: twelve.length,
      duplicate_versions: duplicates.map(([v, l]) => ({ version: v, files: l.map((x) => x.file) })),
    },
    environments: snapshots.map((s) => ({ environment: s.environment, project_ref: s.project_ref || null, captured_at: s.captured_at, history_records: s.history.length, tables: s.tables.length, functions: s.functions.length, policies: s.policies.length, buckets: s.buckets.length, storage_policies: s.storage_policies.length })),
    logical_migrations: inventory.length,
    category_counts: categoryCounts,
    version_mismatch_history_records: versionMismatchByEnv,
    history_matches: matches,
    inventory,
    discrepancy_counts: counts,
    risk_counts: riskCounts,
    discrepancies,
    drift: driftReports,
    baseline_note: baseline ? 'baseline provided' : null,
  };
}

// ---------- output ----------

function csvCell(v) {
  const s = v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(discrepancies) {
  const cols = ['id', 'category', 'object', 'risk', 'current_state', 'expected_state', 'recommendation', 'rollback'];
  return [cols.join(',')].concat(discrepancies.map((d) => cols.map((c) => csvCell(d[c])).join(','))).join('\n') + '\n';
}

function mdEscape(s) {
  return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function toMarkdown(r) {
  const L = [];
  L.push('# AIVANTA DB governance — reconciliation (machine-generated)');
  L.push('');
  L.push('Generated: ' + r.generated_at + '. Read-only: migration history o‘zgartirilmadi.');
  L.push('');
  L.push('## Manbalar');
  L.push('');
  L.push('- Repo migratsiya fayllari: ' + r.repo.migration_files + ' (manbalar: ' + r.repo.sources.join(', ') + ')');
  L.push('- 12 xonali versiyalar: ' + r.repo.twelve_digit + '; takroriy versiyalar: ' + r.repo.duplicate_versions.map((d) => d.version).join(', '));
  for (const e of r.environments) L.push('- ' + e.environment + ' (' + (e.project_ref || '-') + '): ' + e.history_records + ' tarix yozuvi, ' + e.tables + ' jadval, ' + e.functions + ' funksiya, ' + e.policies + ' policy, ' + e.buckets + ' bucket, ' + e.storage_policies + ' storage policy');
  L.push('');
  L.push('## Mantiqiy migratsiyalar: ' + r.logical_migrations);
  L.push('');
  L.push('| Tasnif | Soni |');
  L.push('|---|---:|');
  for (const [k, v] of Object.entries(r.category_counts).sort()) L.push('| ' + k + ' | ' + v + ' |');
  L.push('');
  L.push('Versiya mos kelmasligi (tarix yozuvlari): ' + JSON.stringify(r.version_mismatch_history_records));
  L.push('');
  L.push('## Tafovutlar: ' + r.discrepancies.length + ' (xavf: ' + JSON.stringify(r.risk_counts) + ')');
  L.push('');
  L.push('| Kategoriya | Soni |');
  L.push('|---|---:|');
  for (const [k, v] of Object.entries(r.discrepancy_counts).sort()) L.push('| ' + k + ' | ' + v + ' |');
  L.push('');
  L.push('| ID | Kategoriya | Obyekt | Xavf | Hozirgi holat | Kutilgan holat | Tavsiya | Rollback |');
  L.push('|---|---|---|---|---|---|---|---|');
  for (const d of r.discrepancies) L.push('| ' + [d.id, d.category, d.object, d.risk, d.current_state, d.expected_state, d.recommendation, d.rollback].map(mdEscape).join(' | ') + ' |');
  L.push('');
  return L.join('\n');
}

function run(o) {
  const repoRoot = o.repoRoot || process.cwd();
  const repoLists = []; o.gitRefs = o.gitRefs || [];
  if (o.migrations) repoLists.push(loadDirMigrations(path.resolve(repoRoot, o.migrations), fs.existsSync(path.join(repoRoot, '.git')) || o.migrations === 'supabase/migrations' ? 'dir' : o.migrations));
  for (const ref of o.gitRefs) repoLists.push(loadGitRefMigrations(ref, repoRoot));
  if (!repoLists.length) throw new Error('No repository migrations given (--migrations or --git-ref)');
  const snapshots = o.snapshots.map((s) => loadSnapshot(s.env, path.resolve(repoRoot, s.file)));
  const baseline = o.baseline ? JSON.parse(fs.readFileSync(path.resolve(repoRoot, o.baseline), 'utf8')) : null;
  const catalog = o.searchAllRefs ? buildRefCatalog(repoRoot) : null;
  const result = reconcile({ repoLists, snapshots, baseline, catalog });
  const outDir = path.resolve(repoRoot, o.outDir || 'db-governance-out');
  const prefix = o.prefix || 'reconcile';
  fs.mkdirSync(outDir, { recursive: true });
  const json = JSON.stringify(result, null, 2) + '\n';
  fs.writeFileSync(path.join(outDir, prefix + '.json'), json);
  fs.writeFileSync(path.join(outDir, prefix + '.md'), toMarkdown(result));
  fs.writeFileSync(path.join(outDir, prefix + '.csv'), toCsv(result.discrepancies));
  const summary = { logical_migrations: result.logical_migrations, category_counts: result.category_counts, discrepancy_counts: result.discrepancy_counts, risk_counts: result.risk_counts, version_mismatch_history_records: result.version_mismatch_history_records, out: outDir, sha256: sha256(json) };
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  if (o.failOnDrift && result.discrepancies.some((d) => d.risk === 'P0' || d.risk === 'P1')) process.exitCode = 3;
  return result;
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) {
    process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0] + '\n');
    return;
  }
  if (o.fixtures) {
    const fx = path.join(__dirname, 'fixtures');
    return run({
      migrations: path.join(fx, 'repo', 'supabase', 'migrations'),
      snapshots: [{ env: 'production', file: path.join(fx, 'production.json') }, { env: 'staging', file: path.join(fx, 'staging.json') }],
      outDir: o.outDir || path.join(require('os').tmpdir(), 'aivanta-db-governance-fixtures'),
      prefix: 'fixtures',
      repoRoot: process.cwd(),
      failOnDrift: false,
    });
  }
  return run(o);
}

if (require.main === module) {
  try { main(); } catch (e) { process.stderr.write('reconcile-migrations: ' + e.message + '\n'); process.exit(2); }
}

module.exports = { reconcile, normalizeSql, normalizeName, parseFileName, normalizePolicyExpr, compareEnvironments, matchHistory, unionRepo, declaredObjects, toCsv, toMarkdown, loadDirMigrations };
