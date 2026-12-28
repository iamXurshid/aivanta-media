#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const KNOWN_LEGACY_DUPLICATES = Object.freeze(["202612150003", "202612160001"]);
const KNOWN_LEGACY_NO_INLINE_RLS = Object.freeze([
  "202612150003_youtube_oauth.sql:video_platform_tokens",
]);
const FILENAME_RE = /^(\d{12}|\d{14})_([a-z0-9_]+)\.sql$/i;

function sha256Text(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function normalizeMigrationName(name) {
  return String(name || "")
    .replace(/^\d+_/, "")
    .replace(/\.sql$/i, "")
    .toLowerCase();
}

function stripSqlComments(sql) {
  return String(sql || "")
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

function isReadOnlySelectQuery(sql) {
  const cleaned = stripSqlComments(sql).trim();
  if (!cleaned) return false;
  if (!/^(SELECT|WITH)\b/i.test(cleaned)) return false;
  const forbidden = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|VACUUM|REINDEX|CLUSTER|LOCK|CALL|DO)\b/i;
  return !forbidden.test(cleaned);
}

function scanMigrations(migrationsDir) {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  return files.map((file) => {
    const fullPath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(fullPath, "utf8");
    const match = file.match(FILENAME_RE);
    const version = match ? match[1] : (file.match(/^(\d+)_/)?.[1] || "INVALID");
    const slug = match ? match[2] : file.replace(/\.sql$/i, "");
    const noComments = stripSqlComments(sql);
    const createTables = [
      ...new Set(
        [...noComments.matchAll(/CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([a-zA-Z0-9_."]+)/gi)].map(
          (m) => m[1].replace(/"/g, "")
        )
      ),
    ];
    const alterTables = [
      ...new Set(
        [...noComments.matchAll(/ALTER\s+TABLE(?:\s+IF\s+EXISTS)?\s+([a-zA-Z0-9_."]+)/gi)].map(
          (m) => m[1].replace(/"/g, "")
        )
      ),
    ];
    const functions = [
      ...new Set(
        [...noComments.matchAll(/CREATE(?:\s+OR\s+REPLACE)?\s+FUNCTION\s+([a-zA-Z0-9_."]+)/gi)].map(
          (m) => m[1].replace(/"/g, "")
        )
      ),
    ];
    return {
      file,
      fullPath,
      version,
      slug,
      validFilename: Boolean(match),
      sha256: sha256Text(sql),
      bytes: Buffer.byteLength(sql, "utf8"),
      sql,
      noComments,
      createTables,
      alterTables,
      functions,
    };
  });
}

function detectDuplicateVersions(migrations, allowedLegacy = KNOWN_LEGACY_DUPLICATES) {
  const allowedSet = new Set(allowedLegacy);
  const byVersion = new Map();
  for (const m of migrations) {
    if (!byVersion.has(m.version)) byVersion.set(m.version, []);
    byVersion.get(m.version).push(m.file);
  }
  const allDuplicates = [];
  const legacyDuplicates = [];
  const unexpectedDuplicates = [];
  for (const [version, files] of byVersion.entries()) {
    if (files.length > 1) {
      const entry = { version, files };
      allDuplicates.push(entry);
      if (allowedSet.has(version)) legacyDuplicates.push(entry);
      else unexpectedDuplicates.push(entry);
    }
  }
  return {
    ok: unexpectedDuplicates.length === 0,
    totalUniqueVersions: byVersion.size,
    allDuplicates,
    legacyDuplicates,
    unexpectedDuplicates,
  };
}

function validateFilenamesAndOrdering(migrations) {
  const invalidFilenames = migrations
    .filter((m) => !m.validFilename)
    .map((m) => m.file);

  const orderingErrors = [];
  const sortedLex = [...migrations].sort((a, b) => a.file.localeCompare(b.file));
  const validNumeric = migrations.filter((m) => /^\d+$/.test(String(m.version)));
  const sortedLexValid = [...validNumeric].sort((a, b) => a.file.localeCompare(b.file));
  const sortedNorm14 = [...validNumeric].sort((a, b) => {
    const na = BigInt(String(a.version).padEnd(14, "0"));
    const nb = BigInt(String(b.version).padEnd(14, "0"));
    if (na !== nb) return na < nb ? -1 : 1;
    return a.file.localeCompare(b.file);
  });

  for (let i = 0; i < sortedLexValid.length; i++) {
    if (sortedLexValid[i].file !== sortedNorm14[i].file) {
      orderingErrors.push({
        index: i,
        lexFile: sortedLexValid[i].file,
        norm14File: sortedNorm14[i].file,
      });
    }
  }

  for (let i = 1; i < migrations.length; i++) {
    if (migrations[i].version < migrations[i - 1].version) {
      orderingErrors.push({
        index: i,
        previous: migrations[i - 1].file,
        current: migrations[i].file,
        reason: "version_decreased",
      });
    }
  }

  return {
    ok: invalidFilenames.length === 0 && orderingErrors.length === 0,
    invalidFilenames,
    orderingErrors,
  };
}

function verifyChecksums(migrations, manifest) {
  const manifestMap = new Map((manifest.migrations || []).map((m) => [m.file, m]));
  const currentMap = new Map(migrations.map((m) => [m.file, m]));

  const missingFromRepo = [];
  const checksumMismatches = [];
  const untrackedInManifest = [];

  for (const [file, expected] of manifestMap.entries()) {
    const actual = currentMap.get(file);
    if (!actual) {
      missingFromRepo.push(file);
    } else if (actual.sha256 !== expected.sha256) {
      checksumMismatches.push({
        file,
        expected: expected.sha256,
        actual: actual.sha256,
      });
    }
  }

  for (const file of currentMap.keys()) {
    if (!manifestMap.has(file)) {
      untrackedInManifest.push(file);
    }
  }

  return {
    ok:
      missingFromRepo.length === 0 &&
      checksumMismatches.length === 0 &&
      untrackedInManifest.length === 0,
    missingFromRepo,
    checksumMismatches,
    untrackedInManifest,
  };
}

function checkSqlDependenciesAndSafety(migrations, allowedLegacyNoRls = KNOWN_LEGACY_NO_INLINE_RLS) {
  const allowedNoRlsSet = new Set(allowedLegacyNoRls);
  const unsafeDrops = [];
  const unsafeGrants = [];
  const missingInlineRls = [];
  const tableFirstCreatedBy = new Map();
  const dependencyGraph = {};

  for (const m of migrations) {
    const sql = m.noComments;
    if (/DROP\s+TABLE\s+(?!IF\s+EXISTS)/i.test(sql)) {
      unsafeDrops.push({ file: m.file, issue: "DROP TABLE without IF EXISTS" });
    }
    if (/GRANT\s+ALL\b[^;]*\bTO\s+[^;]*\b(anon|authenticated)\b/i.test(sql)) {
      unsafeGrants.push({ file: m.file, issue: "GRANT ALL to anon/authenticated" });
    }

    const deps = new Set();
    for (const rawTbl of m.alterTables) {
      const bare = rawTbl.replace(/^public\./i, "");
      const creator = tableFirstCreatedBy.get(bare);
      if (creator && creator !== m.file) deps.add(creator);
    }
    if (deps.size > 0) dependencyGraph[m.file] = [...deps];

    for (const rawTbl of m.createTables) {
      if (/^(auth|storage|extensions|aivanta_acl_migration_backup)\./i.test(rawTbl)) continue;
      const bare = rawTbl.replace(/^public\./i, "");
      if (!tableFirstCreatedBy.has(bare)) tableFirstCreatedBy.set(bare, m.file);
      const rlsRe = new RegExp(
        `ALTER\\s+TABLE(?:\\s+IF\\s+EXISTS)?\\s+(?:public\\.)?"?${bare}"?\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`,
        "i"
      );
      if (!rlsRe.test(sql) && !allowedNoRlsSet.has(`${m.file}:${bare}`)) {
        missingInlineRls.push({ file: m.file, table: bare });
      }
    }
  }

  return {
    ok:
      unsafeDrops.length === 0 &&
      unsafeGrants.length === 0 &&
      missingInlineRls.length === 0,
    unsafeDrops,
    unsafeGrants,
    missingInlineRls,
    dependencyGraph,
  };
}

function compareMigrationHistories(repoMigrations, prodHistory = [], stagingHistory = []) {
  const repoByVer = new Map();
  const repoByNorm = new Map();
  for (const m of repoMigrations) {
    if (!repoByVer.has(m.version)) repoByVer.set(m.version, []);
    repoByVer.get(m.version).push(m.file);
    const norm = normalizeMigrationName(m.file);
    if (!repoByNorm.has(norm)) repoByNorm.set(norm, []);
    repoByNorm.get(norm).push(m.file);
  }

  function classify(history) {
    const exactVersion = [];
    const nameOnlyVersionDrift = [];
    const dbOnlyNotInRepo = [];
    const dbVersions = new Set();
    const dbNormNames = new Set();
    for (const row of history) {
      const ver = String(row.version);
      const name = String(row.name || "");
      dbVersions.add(ver);
      dbNormNames.add(normalizeMigrationName(name));
      if (repoByVer.has(ver)) exactVersion.push({ version: ver, name, repo: repoByVer.get(ver) });
      else if (repoByNorm.has(normalizeMigrationName(name))) {
        nameOnlyVersionDrift.push({ version: ver, name, repo: repoByNorm.get(normalizeMigrationName(name)) });
      } else {
        dbOnlyNotInRepo.push({ version: ver, name });
      }
    }
    const repoNotRecordedByVersion = repoMigrations
      .filter((m) => !dbVersions.has(m.version))
      .map((m) => m.file);
    const repoNotRecordedByVersionOrName = repoMigrations
      .filter((m) => !dbVersions.has(m.version) && !dbNormNames.has(normalizeMigrationName(m.file)))
      .map((m) => m.file);
    return {
      totalRecorded: history.length,
      exactVersionCount: exactVersion.length,
      nameOnlyVersionDriftCount: nameOnlyVersionDrift.length,
      dbOnlyNotInRepoCount: dbOnlyNotInRepo.length,
      repoNotRecordedByVersionCount: repoNotRecordedByVersion.length,
      repoNotRecordedByVersionOrNameCount: repoNotRecordedByVersionOrName.length,
      exactVersion,
      nameOnlyVersionDrift,
      dbOnlyNotInRepo,
    };
  }

  return {
    repoTotalFiles: repoMigrations.length,
    repoUniqueVersions: repoByVer.size,
    production: classify(prodHistory),
    staging: classify(stagingHistory),
  };
}

function computeSchemaDrift(prodSnapshot, stagingSnapshot, requiredTables = []) {
  const prodTables = new Set(prodSnapshot.tables || []);
  const stagingTables = new Set(stagingSnapshot.tables || []);
  const onlyInProd = [...prodTables].filter((t) => !stagingTables.has(t)).sort();
  const onlyInStaging = [...stagingTables].filter((t) => !prodTables.has(t)).sort();

  const requiredTableStatus = requiredTables.map((table) => {
    const inProd = prodTables.has(table);
    const inStaging = stagingTables.has(table);
    const prodCols = new Set((prodSnapshot.columnsByTable && prodSnapshot.columnsByTable[table]) || []);
    const stgCols = new Set((stagingSnapshot.columnsByTable && stagingSnapshot.columnsByTable[table]) || []);
    const missingInProdCols = [...stgCols].filter((c) => !prodCols.has(c)).sort();
    const missingInStgCols = [...prodCols].filter((c) => !stgCols.has(c)).sort();
    const hasDrift =
      inProd !== inStaging || missingInProdCols.length > 0 || missingInStgCols.length > 0;
    return {
      table,
      inProd,
      inStaging,
      hasDrift,
      missingInProdCols,
      missingInStgCols,
    };
  });

  const driftCount =
    onlyInProd.length +
    onlyInStaging.length +
    requiredTableStatus.filter((t) => t.hasDrift).length;

  return {
    hasDrift: driftCount > 0,
    prodTableCount: prodTables.size,
    stagingTableCount: stagingTables.size,
    onlyInProd,
    onlyInStaging,
    requiredTableStatus,
  };
}

function runMigrationPreflight({ migrationsDir, manifestPath }) {
  const migrations = scanMigrations(migrationsDir);
  const duplicates = detectDuplicateVersions(migrations);
  const ordering = validateFilenamesAndOrdering(migrations);
  const safety = checkSqlDependenciesAndSafety(migrations);
  let checksums = { ok: true, skipped: true };
  if (manifestPath && fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    checksums = verifyChecksums(migrations, manifest);
  }

  const cliPushSafe =
    duplicates.allDuplicates.length === 0 &&
    ordering.ok &&
    safety.ok &&
    checksums.ok;

  return {
    ok: duplicates.ok && ordering.ok && safety.ok && checksums.ok,
    cliPushSafe,
    cliPushBlockerReason:
      duplicates.allDuplicates.length > 0
        ? "Legacy duplicate version prefixes (202612150003, 202612160001) prevent raw supabase db push without reconciliation."
        : null,
    totalMigrations: migrations.length,
    duplicates,
    ordering,
    safety,
    checksums,
  };
}

module.exports = {
  KNOWN_LEGACY_DUPLICATES,
  KNOWN_LEGACY_NO_INLINE_RLS,
  sha256Text,
  normalizeMigrationName,
  isReadOnlySelectQuery,
  scanMigrations,
  detectDuplicateVersions,
  validateFilenamesAndOrdering,
  verifyChecksums,
  checkSqlDependenciesAndSafety,
  compareMigrationHistories,
  computeSchemaDrift,
  runMigrationPreflight,
};
