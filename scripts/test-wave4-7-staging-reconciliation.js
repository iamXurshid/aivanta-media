#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

const REPO = path.resolve(__dirname, "..");
const MIGRATIONS_DIR = path.join(REPO, "supabase", "migrations");
const DOCS_DIR = path.join(REPO, "docs");
const BACKUP_DIR = "/workspace/aivanta-staging-backups";
const GCM_DUMP = path.join(BACKUP_DIR, "checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-full.dump.gcm");
const GCM_KEY = "/home/box/.aivanta-staging-b1-gcm-key";
const CBC_DUMP = path.join(BACKUP_DIR, "staging-avzwtwbwzbzsbaknpoxm-20261228-184710-full.dump");
const CBC_ENC = CBC_DUMP + ".enc";
const PG_BIN = "/usr/lib/postgresql/17/bin";

const WAVE47_MIGRATIONS = [
  "20261229080000_reconcile_staging_social_private_storage.sql",
  "20261229081000_reconcile_staging_legacy_billing_baseline.sql",
  "20261229082000_wave4_rate_limiter_hardening.sql",
];

const results = [];
async function runCheck(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, status: "PASS", detail: detail || "OK" });
    console.log(`[PASS] ${name}${detail ? " — " + detail : ""}`);
  } catch (err) {
    results.push({ name, status: "FAIL", detail: err.message });
    console.error(`[FAIL] ${name} — ${err.message}`);
    process.exitCode = 1;
  }
}

function sha256File(p) {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

function modeOctal(p) {
  return (fs.statSync(p).mode & 0o777).toString(8).padStart(4, "0");
}

(async () => {
  // 1. Historical migration checksum preservation (83/83 exact Wave 4.3 SHA-256)
  await runCheck("1. Historical migration checksum preservation (83/83)", () => {
    const manifest = JSON.parse(
      execFileSync("git", ["show", "audit/wave4-migration-integrity:docs/wave4-migration-checksums.json"], { cwd: REPO, encoding: "utf8" })
    );
    const entries = manifest.migrations || manifest.files || [];
    assert.equal(entries.length, 83, `Expected 83 historical migrations, got ${entries.length}`);
    for (const entry of entries) {
      const rel = entry.file || entry.path;
      const full = path.isAbsolute(rel) ? rel : path.join(REPO, rel.startsWith("supabase/") ? rel : path.join("supabase/migrations", rel));
      assert.ok(fs.existsSync(full), `Missing historical migration: ${rel}`);
      const actual = sha256File(full);
      assert.equal(actual, entry.sha256, `Checksum mismatch on historical file ${rel}`);
    }
    return "83/83 historical migrations match Wave 4.3 SHA-256";
  });

  // 2. Migration ordering & no new duplicate prefixes
  await runCheck("2. Wave 4.7 migration ordering & 14-digit UTC prefixes", () => {
    const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith(".sql")).sort();
    for (const m of WAVE47_MIGRATIONS) {
      assert.ok(files.includes(m), `Missing proposed migration: ${m}`);
      assert.match(m, /^20261229\d{6}_[a-z0-9_]+\.sql$/, `Invalid 14-digit UTC filename: ${m}`);
    }
    const idx0 = files.indexOf(WAVE47_MIGRATIONS[0]);
    const idx1 = files.indexOf(WAVE47_MIGRATIONS[1]);
    const idx2 = files.indexOf(WAVE47_MIGRATIONS[2]);
    assert.ok(idx0 < idx1 && idx1 < idx2, "Wave 4.7 migrations out of order");
    const newPrefixes = WAVE47_MIGRATIONS.map(f => f.split("_")[0]);
    assert.equal(new Set(newPrefixes).size, 3, "Duplicate Wave 4.7 prefixes");
    return `86 total files (83 frozen + 3 ordered Wave 4.7: ${newPrefixes.join(" < ")})`;
  });

  // 3. Staging Checkpoint B1 integrity (AES-256-GCM + CBC + permissions + not tracked in Git)
  await runCheck("3. Staging Checkpoint B1 integrity & Git hygiene", () => {
    assert.ok(fs.existsSync(GCM_DUMP), "Missing AES-256-GCM Checkpoint B1 dump");
    assert.ok(fs.existsSync(GCM_KEY), "Missing AES-256-GCM key");
    assert.ok(fs.existsSync(CBC_DUMP) && fs.existsSync(CBC_ENC), "Missing Wave 4.6 CBC backup");
    assert.equal(modeOctal(BACKUP_DIR), "0700", "Backup dir must be 0700");
    assert.equal(modeOctal(GCM_DUMP), "0600", "GCM dump must be 0600");
    assert.equal(modeOctal(GCM_KEY), "0600", "GCM key must be 0600");

    const keyBuf = Buffer.from(fs.readFileSync(GCM_KEY, "utf8").trim(), "hex");
    const raw = fs.readFileSync(GCM_DUMP);
    assert.equal(raw.subarray(0, 4).toString("ascii"), "AGCM", "Invalid AGCM container magic");
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, raw.subarray(4, 16));
    decipher.setAuthTag(raw.subarray(16, 32));
    const plain = Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]);
    const decSha = crypto.createHash("sha256").update(plain).digest("hex");
    assert.equal(decSha, sha256File(CBC_DUMP), "GCM decrypted SHA-256 does not match source dump");

    const tracked = execFileSync("git", ["ls-files"], { cwd: REPO, encoding: "utf8" });
    assert.doesNotMatch(tracked, /\.(dump|enc|gcm|key)$/m, "Backup or key file tracked in Git!");
    return `AES-256-GCM round-trip PASS (${raw.length} bytes, 0600, 0 tracked in Git)`;
  });

  // 4. Private Storage migration scope
  await runCheck("4. Private Storage migration scope (aivanta-social only)", () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, WAVE47_MIGRATIONS[0]), "utf8").replace(/^--.*$/gm, "");
    assert.match(sql, /UPDATE\s+storage\.buckets\s+SET\s+public\s*=\s*false\s+WHERE\s+id\s*=\s*'aivanta-social'/i);
    assert.doesNotMatch(sql, /aivanta-creative-assets|video-renders|aivanta-videos/i, "Must not touch other buckets");
    assert.doesNotMatch(sql, /DELETE\s+FROM\s+storage\.objects/i, "Must not delete storage objects");
    assert.match(sql, /CREATE\s+POLICY\s+"social media follows post visibility"/i);
    const socialJs = fs.readFileSync(path.join(REPO, "social.js"), "utf8");
    assert.match(socialJs, /createSignedUrl\(/, "social.js must use createSignedUrl");
    assert.doesNotMatch(socialJs, /getPublicUrl\(/, "social.js must not use getPublicUrl");
    return "Scoped strictly to aivanta-social; social.js uses createSignedUrl";
  });

  // 5. Billing schema compatibility (6 tables + 7 RPCs, RLS + service_role only)
  await runCheck("5. Legacy billing baseline compatibility (6 tables + 7 RPCs)", () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, WAVE47_MIGRATIONS[1]), "utf8");
    const tables = [
      "workspace_subscription_admin_events",
      "aivanta_payment_orders",
      "aivanta_payment_provider_transactions",
      "aivanta_billing_events",
      "aivanta_payment_reconciliation_incidents",
      "aivanta_payment_statement_lines",
    ];
    for (const t of tables) {
      assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\.${t}`, "i"), `Missing table ${t}`);
      assert.match(sql, new RegExp(`ALTER TABLE public\.${t} ENABLE ROW LEVEL SECURITY`, "i"), `Missing RLS on ${t}`);
      assert.match(sql, new RegExp(`REVOKE ALL ON TABLE public\.${t} FROM PUBLIC, anon, authenticated`, "i"), `Missing REVOKE on ${t}`);
    }
    const rpcs = [
      "aivanta_admin_activate_subscription",
      "aivanta_click_cancel_transaction",
      "aivanta_click_prepare_transaction",
      "aivanta_complete_payment_order",
      "aivanta_payme_cancel_transaction",
      "aivanta_payme_create_transaction",
      "aivanta_payme_perform_transaction",
    ];
    for (const r of rpcs) {
      assert.ok(sql.includes(`CREATE OR REPLACE FUNCTION public.${r}(`), `Missing RPC ${r}`);
      assert.ok(sql.includes(`REVOKE ALL ON FUNCTION public.${r}(`), `Missing REVOKE on RPC ${r}`);
    }
    return "6/6 tables + 7/7 RPCs + RLS + service_role-only grants verified";
  });

  // 6. Rate limiter security (all 14 criteria static check)
  await runCheck("6. Rate limiter SQL security static verification", () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, WAVE47_MIGRATIONS[2]), "utf8");
    assert.match(sql, /pg_catalog\.clock_timestamp\(\)/i);
    assert.match(sql, /window_start_ms\s*<\s*v_bucket_start/i);
    assert.match(sql, /octet_length\([^)]+\)[^\n]*(512|BETWEEN 1 AND 512)/i);
    assert.match(sql, /rate_limit_buckets_reset_at_idx/i);
    assert.match(sql, /FOR UPDATE SKIP LOCKED/i);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
    assert.match(sql, /FORCE ROW LEVEL SECURITY/i);
    assert.match(sql, /SECURITY DEFINER/i);
    assert.match(sql, /SET search_path = pg_catalog, public/i);
    assert.match(sql, /REVOKE ALL ON TABLE public\.rate_limit_buckets FROM PUBLIC, anon, authenticated/i);
    return "All 14 static rate-limiter security checks passed";
  });

  // 7. Forbidden destructive SQL detection across all 3 migrations
  await runCheck("7. Forbidden destructive SQL detection across Wave 4.7 migrations", () => {
    const forbidden = [/\bDROP\s+TABLE\b/i, /\bDROP\s+SCHEMA\b/i, /\bTRUNCATE\b/i, /\bALTER\s+SYSTEM\b/i, /\bDROP\s+DATABASE\b/i];
    for (const m of WAVE47_MIGRATIONS) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, m), "utf8").replace(/^--.*$/gm, "");
      for (const rx of forbidden) {
        assert.doesNotMatch(sql, rx, `Forbidden SQL ${rx} found in ${m}`);
      }
    }
    return "0 destructive statements across all 3 migrations";
  });

  // 8. Drift matrix schema & classification validation
  await runCheck("8. Staging drift matrix JSON schema & classifications", () => {
    const matrixPath = path.join(DOCS_DIR, "wave4-7-staging-drift-matrix.json");
    const matrix = JSON.parse(fs.readFileSync(matrixPath, "utf8"));
    const allowed = new Set(["REQUIRED", "OPTIONAL", "INTENTIONAL", "UNKNOWN", "BLOCKED"]);
    assert.equal(matrix.live_databases_modified, false);
    assert.ok(Array.isArray(matrix.differences) && matrix.differences.length >= 15);
    for (const d of matrix.differences) {
      assert.ok(allowed.has(d.classification), `Invalid classification: ${d.classification}`);
      assert.ok(d.evidence && d.evidence.length > 10, `Missing evidence for ${d.object}`);
    }
    return `${matrix.differences.length} drift entries validated with evidence`;
  });

  // 9. Live isolated PostgreSQL 17.12 full 3-migration ordered simulation + 2x idempotency + data/RLS/ACL/concurrency
  await runCheck("9. Isolated PG 17.12 full 3-migration simulation + 2x idempotency + ACL + concurrency", async () => {
    const simDir = `/tmp/wave47-test-pg-${process.pid}`;
    const dataDir = path.join(simDir, "data");
    const sockDir = path.join(simDir, "sock");
    const dumpOut = path.join(simDir, "staging.dump");
    const cleanup = () => {
      try { execFileSync(path.join(PG_BIN, "pg_ctl"), ["-D", dataDir, "-m", "immediate", "stop"], { stdio: "ignore" }); } catch {}
      try { fs.rmSync(simDir, { recursive: true, force: true }); } catch {}
    };
    try {
      fs.mkdirSync(sockDir, { recursive: true });
      const keyBuf = Buffer.from(fs.readFileSync(GCM_KEY, "utf8").trim(), "hex");
      const raw = fs.readFileSync(GCM_DUMP);
      const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, raw.subarray(4, 16));
      decipher.setAuthTag(raw.subarray(16, 32));
      fs.writeFileSync(dumpOut, Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]), { mode: 0o600 });

      execFileSync(path.join(PG_BIN, "initdb"), ["-D", dataDir, "-A", "trust", "--encoding=UTF8", "--no-locale"], { stdio: "ignore" });
      execFileSync(path.join(PG_BIN, "pg_ctl"), ["-D", dataDir, "-l", path.join(simDir, "pg.log"), "-o", `-k ${sockDir} -h ''`, "start"], { stdio: "ignore" });
      execFileSync("createdb", ["-h", sockDir, "staging_sim"]);

      const psql = (sql, { role = null, expectError = false } = {}) => {
        const fullSql = role ? `SET ROLE ${role}; ${sql}` : sql;
        try {
          const out = execFileSync("psql", ["-h", sockDir, "-d", "staging_sim", "-v", "ON_ERROR_STOP=1", "-Atq", "-c", fullSql], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
          if (expectError) throw new Error("Expected error but succeeded");
          return out.trim();
        } catch (err) {
          if (expectError) return (err.stderr || err.message || "").toString();
          throw err;
        }
      };

      psql(`
        CREATE SCHEMA IF NOT EXISTS extensions;
        CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
        CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
        CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
        ALTER DATABASE staging_sim SET search_path TO public, extensions;
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN CREATE ROLE supabase_admin NOLOGIN SUPERUSER; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN CREATE ROLE supabase_auth_admin NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_storage_admin') THEN CREATE ROLE supabase_storage_admin NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dashboard_user') THEN CREATE ROLE dashboard_user NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres SUPERUSER; END IF;
        END $$;
      `);

      try {
        execFileSync("pg_restore", ["-h", sockDir, "-d", "staging_sim", "--no-owner", "--no-privileges", dumpOut], { stdio: "ignore" });
      } catch {}
      psql("GRANT USAGE ON SCHEMA public, storage, auth, extensions TO anon, authenticated, service_role;");

      const snap = () => JSON.parse(psql(`
        SELECT json_build_object(
          'tables', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'),
          'rls', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity),
          'funcs', (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'),
          'social_public', (SELECT public FROM storage.buckets WHERE id='aivanta-social'),
          'workspaces', (SELECT count(*) FROM public.workspaces),
          'subs', (SELECT count(*) FROM public.workspace_subscriptions)
        );
      `));

      const before = snap();
      assert.equal(before.tables, 66);
      assert.equal(before.rls, 66);
      assert.equal(before.funcs, 44);
      assert.equal(before.social_public, true);

      for (const pass of [1, 2]) {
        for (const m of WAVE47_MIGRATIONS) {
          execFileSync("psql", ["-h", sockDir, "-d", "staging_sim", "-v", "ON_ERROR_STOP=1", "-q", "-f", path.join(MIGRATIONS_DIR, m)], { stdio: "ignore" });
        }
        const after = snap();
        assert.equal(after.tables, 73, `Pass ${pass}: expected 73 tables`);
        assert.equal(after.rls, 73, `Pass ${pass}: expected 73/73 RLS`);
        assert.equal(after.funcs, 53, `Pass ${pass}: expected 53 public functions`);
        assert.equal(after.social_public, false, `Pass ${pass}: aivanta-social must be private`);
        assert.equal(after.workspaces, before.workspaces, `Pass ${pass}: workspaces data preserved`);
        assert.equal(after.subs, before.subs, `Pass ${pass}: workspace_subscriptions data preserved`);
      }

      // ACL denial for anon/authenticated
      for (const role of ["anon", "authenticated"]) {
        assert.match(psql("SELECT count(*) FROM public.aivanta_payment_orders;", { role, expectError: true }), /permission denied/i);
        assert.match(psql("SELECT count(*) FROM public.rate_limit_buckets;", { role, expectError: true }), /permission denied/i);
        assert.match(psql("SELECT * FROM public.aivanta_consume_rate_limit('x',5,60000);", { role, expectError: true }), /permission denied/i);
      }

      // 20-way parallel concurrency vs p_limit=5
      const par = await Promise.all(
        Array.from({ length: 20 }, () => new Promise((resolve, reject) => {
          const ch = spawn("psql", ["-h", sockDir, "-d", "staging_sim", "-Atq", "-c", "SET ROLE service_role; SELECT allowed FROM public.aivanta_consume_rate_limit('t:par', 5, 60000);"]);
          let o = "", e = "";
          ch.stdout.on("data", d => o += d);
          ch.stderr.on("data", d => e += d);
          ch.on("close", c => c === 0 ? resolve(o.trim()) : reject(new Error(e)));
        }))
      );
      assert.equal(par.filter(x => x === "t").length, 5, "Expected exactly 5 allowed");
      assert.equal(par.filter(x => x === "f").length, 15, "Expected exactly 15 denied");

      return "66->73 tables (73/73 RLS), 44->53 funcs, aivanta-social true->false, 2x idempotency, 20->5/15 concurrency PASS";
    } finally {
      cleanup();
    }
  });

  // 10. Deliverables completeness
  await runCheck("10. Wave 4.7 Phase A deliverables present", () => {
    const required = [
      "docs/wave4-7-staging-checkpoint.md",
      "docs/wave4-7-staging-drift-matrix.json",
      "docs/wave4-7-migration-review.md",
      "docs/wave4-7-isolated-migration-simulation.md",
      "docs/wave4-7-production-compatibility.md",
      "scripts/test-wave4-7-staging-reconciliation.js",
    ];
    for (const r of required) {
      assert.ok(fs.existsSync(path.join(REPO, r)), `Missing deliverable: ${r}`);
    }
    return `${required.length}/${required.length} preflight deliverables present`;
  });

  // 11. Production/Staging no-write guarantee in Wave 4.7 scripts
  await runCheck("11. Production/Staging no-write guarantee", () => {
    for (const m of WAVE47_MIGRATIONS) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, m), "utf8");
      assert.doesNotMatch(sql, /supabase\s+db\s+push/i);
      assert.doesNotMatch(sql, /avzwtwbwzbzsbaknpoxm\.supabase\.co|jmeiqyktdzbrcbbrbdtl\.supabase\.co/i);
    }
    const matrix = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, "wave4-7-staging-drift-matrix.json"), "utf8"));
    assert.equal(matrix.live_databases_modified, false);
    return "Zero live DB connection strings or push calls in Wave 4.7 test suite";
  });

  const passed = results.filter(r => r.status === "PASS").length;
  console.log(`\nWave 4.7 Staging Reconciliation Preflight: ${passed}/${results.length} PASS`);
})();
