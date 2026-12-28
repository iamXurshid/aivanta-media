#!/usr/bin/env node
"use strict";

// AIVANTA Wave 4.8 — Staging execution runbook verification.
// Runs ONLY against a disposable local PostgreSQL 17.12 cluster (/tmp/wave48-pg-*, Unix socket only).
// Never connects to live Staging or Production.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const REPO = path.resolve(__dirname, "..");
const MIGRATIONS_DIR = path.join(REPO, "supabase", "migrations");
const RUNBOOK_DIR = path.join(REPO, "scripts", "runbooks", "wave4-8");
const BACKUP_DIR = "/workspace/aivanta-staging-backups";
const GCM_DUMP = path.join(BACKUP_DIR, "checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-full.dump.gcm");
const GCM_ROLES = path.join(BACKUP_DIR, "checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-roles.sql.gcm");
const GCM_KEY = "/home/box/.aivanta-staging-b1-gcm-key";
const PG_BIN = "/usr/lib/postgresql/17/bin";

const PROPOSED = {
  "20261229080000_reconcile_staging_social_private_storage.sql": "bd8b9d0e7fdbb2e910765390fce6004513d73af3f7dec1f7f440bf789a182e9e",
  "20261229081000_reconcile_staging_legacy_billing_baseline.sql": "4b491c055c052415eaa00af39d78819c4637be7f82955b2c0b36187e516b2ce3",
  "20261229082000_wave4_rate_limiter_hardening.sql": "900f9fea0d707514739454e36db756125207461dd567812652199187228311e8",
};
const EXPECT_CIPHER = {
  dump: "c947bc494c26f623649f74faad1526ebf8175d8288352ffcc378d78708954c8b",
  roles: "a5676152d976faa3fc0b097443030baf2961d36ebb2393681d9dcf6ae1ecb29c",
};
const EXPECT_PLAIN = {
  dump: "42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a",
  roles: "956dbac2cb19eb15e859813833a74f04671883b13a7e278377ffc38f9e4b6ea2",
};
const SQL_SCRIPTS = [
  "00-preflight-and-storage-gate.sql",
  "01-m1-precheck.sql", "01-m1-exec.sql", "01-m1-postcheck.sql",
  "02-m2-precheck.sql", "02-m2-exec.sql", "02-m2-postcheck.sql",
  "03-m3-precheck.sql", "03-m3-exec.sql", "03-m3-postcheck.sql",
];
const DOCS = [
  "docs/wave4-8-staging-execution-runbook.md",
  "docs/wave4-8-gcm-restore-guide.md",
  "docs/wave4-8-signed-url-qa-checklist.md",
  "docs/wave4-8-operator-checklist.md",
];
const BILLING_TABLES = [
  "workspace_subscription_admin_events", "aivanta_payment_orders", "aivanta_payment_provider_transactions",
  "aivanta_billing_events", "aivanta_payment_reconciliation_incidents", "aivanta_payment_statement_lines",
];
const BILLING_RPCS = [
  "aivanta_admin_activate_subscription", "aivanta_click_cancel_transaction", "aivanta_click_prepare_transaction",
  "aivanta_complete_payment_order", "aivanta_payme_cancel_transaction", "aivanta_payme_create_transaction",
  "aivanta_payme_perform_transaction",
];

const results = [];
async function runCheck(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, status: "PASS" });
    console.log("[PASS] " + name + (detail ? " — " + detail : ""));
  } catch (err) {
    results.push({ name, status: "FAIL" });
    console.error("[FAIL] " + name + " — " + err.message);
    process.exitCode = 1;
  }
}
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const sha256File = (p) => sha256(fs.readFileSync(p));
const modeOctal = (p) => (fs.statSync(p).mode & 0o777).toString(8).padStart(4, "0");

function decryptGcm(file) {
  const key = Buffer.from(fs.readFileSync(GCM_KEY, "utf8").trim(), "hex");
  const raw = fs.readFileSync(file);
  assert.equal(raw.subarray(0, 4).toString("ascii"), "AGCM", "bad AGCM magic");
  const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(4, 16));
  d.setAuthTag(raw.subarray(16, 32));
  return Buffer.concat([d.update(raw.subarray(32)), d.final()]);
}

// ---------- disposable PG 17.12 ----------
const SIM = "/tmp/wave48-pg-test-" + process.pid;
const DATA = path.join(SIM, "data");
const SOCK = path.join(SIM, "sock");
const PLAIN = path.join(SIM, "plain");
function cleanup() {
  try { execFileSync(path.join(PG_BIN, "pg_ctl"), ["-D", DATA, "-m", "immediate", "stop"], { stdio: "ignore" }); } catch {}
  try {
    for (const f of fs.existsSync(PLAIN) ? fs.readdirSync(PLAIN) : []) {
      try { execFileSync("shred", ["-u", path.join(PLAIN, f)], { stdio: "ignore" }); } catch {}
    }
  } catch {}
  try { fs.rmSync(SIM, { recursive: true, force: true }); } catch {}
}
function psqlFile(db, file) {
  const r = spawnSync("psql", ["-h", SOCK, "-d", db, "-X", "-v", "ON_ERROR_STOP=1", "-f", file], { cwd: REPO, encoding: "utf8" });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
function q(db, sql) {
  return execFileSync("psql", ["-h", SOCK, "-d", db, "-X", "-v", "ON_ERROR_STOP=1", "-Atq", "-c", sql], { encoding: "utf8" }).trim();
}
function createRestoredDb(db, dumpPath) {
  execFileSync("createdb", ["-h", SOCK, db]);
  q(db, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\" WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;");
  spawnSync(path.join(PG_BIN, "pg_restore"), ["-h", SOCK, "-d", db, dumpPath], { encoding: "utf8" });
}
const INVENTORY_SQL = "SELECT json_build_object(" +
  "'public_tables',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r')," +
  "'public_rls',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity)," +
  "'public_policies',(SELECT count(*) FROM pg_policies WHERE schemaname='public')," +
  "'public_functions',(SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')," +
  "'public_triggers',(SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT t.tgisinternal AND n.nspname='public')," +
  "'auth_tables',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='auth' AND c.relkind='r')," +
  "'storage_tables',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='storage' AND c.relkind='r')," +
  "'buckets',(SELECT count(*) FROM storage.buckets)," +
  "'schema_migrations',(SELECT count(*) FROM supabase_migrations.schema_migrations))";

function existingRowFingerprint(db) {
  const names = q(db, "SELECT string_agg(quote_ident(c.relname), ',' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname NOT IN ('" + BILLING_TABLES.join("','") + "','rate_limit_buckets')").split(",");
  const parts = [];
  for (const t of names) parts.push(t + "=" + q(db, "SELECT count(*) FROM public." + t));
  parts.push("storage.objects=" + q(db, "SELECT count(*) FROM storage.objects"));
  return { tables: names.length, fp: parts.join(";") };
}

(async () => {
  let restored = false;
  let before = null;
  try {
    await runCheck("1. Historical 83 migrations + 3 proposed migrations SHA-256 unchanged", () => {
      const manifest = JSON.parse(execFileSync("git", ["show", "audit/wave4-migration-integrity:docs/wave4-migration-checksums.json"], { cwd: REPO, encoding: "utf8" }));
      const entries = manifest.migrations || manifest.files || [];
      assert.equal(entries.length, 83, "expected 83 historical migrations, got " + entries.length);
      for (const e of entries) {
        const rel = e.file || e.path;
        const full = path.isAbsolute(rel) ? rel : path.join(REPO, rel.startsWith("supabase/") ? rel : path.join("supabase/migrations", rel));
        assert.equal(sha256File(full), e.sha256, "checksum mismatch " + rel);
      }
      for (const [m, want] of Object.entries(PROPOSED)) {
        assert.equal(sha256File(path.join(MIGRATIONS_DIR, m)), want, "proposed migration changed: " + m);
        const base = execFileSync("git", ["show", "4240bafeaa4991beead8a43813cdaa0825d79a4f:supabase/migrations/" + m], { cwd: REPO });
        assert.equal(sha256(base), want, "pinned checksum differs from Wave 4.7 base for " + m);
      }
      const total = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).length;
      assert.equal(total, 86, "expected 86 migration files, got " + total);
      return "83/83 historical + 3/3 proposed match (86 files)";
    });

    await runCheck("2. Wave 4.8 deliverables present; no secrets, no db push, no destructive DDL", () => {
      for (const d of DOCS) assert.ok(fs.existsSync(path.join(REPO, d)), "missing " + d);
      for (const s of SQL_SCRIPTS) assert.ok(fs.existsSync(path.join(RUNBOOK_DIR, s)), "missing " + s);
      const files = [...DOCS.map((d) => path.join(REPO, d)), ...SQL_SCRIPTS.map((s) => path.join(RUNBOOK_DIR, s)), __filename];
      const keyHex = fs.existsSync(GCM_KEY) ? fs.readFileSync(GCM_KEY, "utf8").trim() : null;
      for (const f of files) {
        const txt = fs.readFileSync(f, "utf8");
        if (keyHex) assert.ok(!txt.includes(keyHex), "encryption key material found in " + path.basename(f));
        assert.doesNotMatch(txt, /postgres(?:ql)?:\/\/[^\s:]+:[^\s@]+@/i, "credentialed connection string in " + path.basename(f));
        assert.doesNotMatch(txt, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key in " + path.basename(f));
        assert.doesNotMatch(txt, /(service_role_key|SUPABASE_SERVICE_ROLE_KEY)\s*[:=]\s*['"]?[A-Za-z0-9._-]{20,}/, "service key in " + path.basename(f));
      }
      for (const s of SQL_SCRIPTS) {
        const sql = fs.readFileSync(path.join(RUNBOOK_DIR, s), "utf8");
        const code = sql.replace(/--.*$/gm, "");
        assert.doesNotMatch(code, /supabase\s+db\s+push/i, "db push in " + s);
        assert.doesNotMatch(code, /\bDROP\s+(TABLE|SCHEMA|DATABASE|FUNCTION|SEQUENCE)\b/i, "destructive DROP in " + s);
        assert.doesNotMatch(code, /\bTRUNCATE\b/i, "TRUNCATE in " + s);
        assert.doesNotMatch(code, /\bDELETE\s+FROM\b/i, "DELETE FROM in " + s);
        assert.doesNotMatch(code, /\b(INSERT\s+INTO|UPDATE)\s+(supabase_migrations|storage|public)\b/i, "write statement in " + s);
        assert.match(sql, /\\set ON_ERROR_STOP on/, "missing ON_ERROR_STOP in " + s);
        if (/precheck|postcheck|preflight/.test(s)) {
          assert.match(sql, /RAISE EXCEPTION 'STOP\[/, "check script lacks STOP exception: " + s);
          assert.doesNotMatch(code, /^\s*(BEGIN|COMMIT)\s*;/im, "check script must be read-only: " + s);
        }
      }
      const wrappers = {
        "01-m1-exec.sql": "20261229080000_reconcile_staging_social_private_storage.sql",
        "02-m2-exec.sql": "20261229081000_reconcile_staging_legacy_billing_baseline.sql",
        "03-m3-exec.sql": "20261229082000_wave4_rate_limiter_hardening.sql",
      };
      for (const [w, m] of Object.entries(wrappers)) {
        const sql = fs.readFileSync(path.join(RUNBOOK_DIR, w), "utf8");
        assert.ok(sql.includes("\\ir ../../../supabase/migrations/" + m), w + " must include migration via \\ir");
        assert.match(sql, /^BEGIN;$/m, w + " must open a transaction");
        assert.match(sql, /^COMMIT;$/m, w + " must commit the transaction");
      }
      const tracked = execFileSync("git", ["ls-files"], { cwd: REPO, encoding: "utf8" });
      assert.doesNotMatch(tracked, /\.(dump|enc|gcm|key)$/m, "backup or key tracked in Git");
      return DOCS.length + " docs + " + SQL_SCRIPTS.length + " SQL scripts verified";
    });

    await runCheck("3. AES-256-GCM decrypt + SHA-256 verification + isolated PG 17.12 restore", () => {
      assert.equal(modeOctal(BACKUP_DIR), "0700");
      assert.equal(modeOctal(GCM_DUMP), "0600");
      assert.equal(modeOctal(GCM_ROLES), "0600");
      assert.equal(modeOctal(GCM_KEY), "0600");
      assert.equal(sha256File(GCM_DUMP), EXPECT_CIPHER.dump, "dump ciphertext SHA-256 mismatch");
      assert.equal(sha256File(GCM_ROLES), EXPECT_CIPHER.roles, "roles ciphertext SHA-256 mismatch");
      fs.mkdirSync(SOCK, { recursive: true });
      fs.mkdirSync(PLAIN, { recursive: true, mode: 0o700 });
      const dump = decryptGcm(GCM_DUMP);
      const roles = decryptGcm(GCM_ROLES);
      assert.equal(sha256(dump), EXPECT_PLAIN.dump, "decrypted dump SHA-256 mismatch");
      assert.equal(sha256(roles), EXPECT_PLAIN.roles, "decrypted roles SHA-256 mismatch");
      // Tamper detection: flipping one ciphertext byte must fail authentication.
      const raw = Buffer.from(fs.readFileSync(GCM_DUMP));
      raw[raw.length - 1] ^= 0x01;
      assert.throws(() => {
        const key = Buffer.from(fs.readFileSync(GCM_KEY, "utf8").trim(), "hex");
        const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(4, 16));
        d.setAuthTag(raw.subarray(16, 32));
        Buffer.concat([d.update(raw.subarray(32)), d.final()]);
      }, "tampered container was accepted");
      fs.writeFileSync(path.join(PLAIN, "staging.dump"), dump, { mode: 0o600 });
      fs.writeFileSync(path.join(PLAIN, "roles.sql"), roles, { mode: 0o600 });

      execFileSync(path.join(PG_BIN, "initdb"), ["-D", DATA, "-A", "trust", "--encoding=UTF8", "--no-locale"], { stdio: "ignore" });
      execFileSync(path.join(PG_BIN, "pg_ctl"), ["-D", DATA, "-l", path.join(SIM, "pg.log"), "-o", "-k " + SOCK + " -h ''", "-w", "start"], { stdio: "ignore" });
      const ver = execFileSync(path.join(PG_BIN, "postgres"), ["--version"], { encoding: "utf8" }).trim();
      assert.match(ver, /17\.12/, "expected PostgreSQL 17.12, got " + ver);
      spawnSync("psql", ["-h", SOCK, "-d", "postgres", "-f", path.join(PLAIN, "roles.sql")], { stdio: "ignore" });
      createRestoredDb("staging_restore", path.join(PLAIN, "staging.dump"));
      const inv = JSON.parse(q("staging_restore", INVENTORY_SQL));
      assert.deepEqual(inv, { public_tables: 66, public_rls: 66, public_policies: 62, public_functions: 44, public_triggers: 19, auth_tables: 27, storage_tables: 10, buckets: 3, schema_migrations: 27 });
      assert.equal(q("staging_restore", "SELECT count(*) FROM storage.objects"), "0");
      restored = true;
      before = existingRowFingerprint("staging_restore");
      return ver + "; inventory " + JSON.stringify(inv) + "; baseline fingerprint over " + before.tables + " existing public tables";
    });

    await runCheck("4. Sequential execution of all 10 runbook SQL scripts (psql -v ON_ERROR_STOP=1)", () => {
      assert.ok(restored, "restore did not succeed");
      const codes = [];
      for (const s of SQL_SCRIPTS) {
        const r = psqlFile("staging_restore", path.join("scripts", "runbooks", "wave4-8", s));
        codes.push(s + "=" + r.code);
        assert.equal(r.code, 0, s + " exited " + r.code + ": " + r.out.split("\n").filter((l) => /ERROR|STOP/.test(l)).join(" | "));
        if (/precheck|postcheck|preflight/.test(s)) assert.match(r.out, /PASS\[/, s + " did not emit PASS notice");
      }
      const inv = JSON.parse(q("staging_restore", INVENTORY_SQL));
      assert.equal(inv.public_tables, 73);
      assert.equal(inv.public_rls, 73);
      assert.equal(inv.public_functions, 53);
      assert.equal(inv.public_triggers, 19);
      assert.equal(inv.schema_migrations, 27);
      return "10/10 exit 0 (" + codes.join(", ") + ")";
    });

    await runCheck("5. Negative STOP gate: dummy storage.objects row makes preflight FAIL", () => {
      assert.ok(restored, "restore did not succeed");
      createRestoredDb("negative_gate", path.join(PLAIN, "staging.dump"));
      const clean = psqlFile("negative_gate", "scripts/runbooks/wave4-8/00-preflight-and-storage-gate.sql");
      assert.equal(clean.code, 0, "clean negative_gate DB should pass preflight");
      q("negative_gate", "INSERT INTO storage.objects (bucket_id, name) VALUES ('aivanta-social', 'wave48-test/dummy.txt')");
      const bad = psqlFile("negative_gate", "scripts/runbooks/wave4-8/00-preflight-and-storage-gate.sql");
      assert.notEqual(bad.code, 0, "preflight unexpectedly passed with storage.objects > 0");
      assert.match(bad.out, /STOP\[00-G4\]/);
      const badM1 = psqlFile("negative_gate", "scripts/runbooks/wave4-8/01-m1-precheck.sql");
      assert.notEqual(badM1.code, 0, "M1 precheck unexpectedly passed with storage.objects > 0");
      assert.match(badM1.out, /STOP\[M1-PRE-1\]/);
      // Out-of-order guard: M2 precheck before M1 on a fresh baseline must fail.
      createRestoredDb("order_gate", path.join(PLAIN, "staging.dump"));
      const ooo = psqlFile("order_gate", "scripts/runbooks/wave4-8/02-m2-precheck.sql");
      assert.notEqual(ooo.code, 0, "M2 precheck passed before M1");
      assert.match(ooo.out, /STOP\[M2-PRE-1\]/);
      return "clean exit 0; dummy row -> preflight exit " + bad.code + " (STOP[00-G4]), M1 precheck exit " + badM1.code + "; out-of-order M2 precheck exit " + ooo.code;
    });

    await runCheck("6. Billing post-migration ACL, RLS, and existing row preservation", () => {
      assert.ok(restored, "restore did not succeed");
      let denied = 0;
      for (const t of BILLING_TABLES) {
        assert.equal(q("staging_restore", "SELECT relrowsecurity FROM pg_class WHERE oid='public." + t + "'::regclass"), "t", "RLS off on " + t);
        for (const role of ["anon", "authenticated"]) {
          for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
            assert.equal(q("staging_restore", "SELECT has_table_privilege('" + role + "','public." + t + "','" + priv + "')"), "f", role + " has " + priv + " on " + t);
            denied++;
          }
        }
        assert.equal(q("staging_restore", "SELECT has_table_privilege('service_role','public." + t + "','SELECT')"), "t");
        assert.equal(q("staging_restore", "SELECT count(*) FROM public." + t), "0", t + " not empty");
      }
      for (const f of BILLING_RPCS) {
        for (const role of ["anon", "authenticated"]) {
          assert.equal(q("staging_restore", "SELECT bool_or(has_function_privilege('" + role + "', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='" + f + "'"), "f", role + " can execute " + f);
          denied++;
        }
        assert.equal(q("staging_restore", "SELECT bool_and(prosecdef AND proconfig @> ARRAY['search_path=\"\"']::text[]) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='" + f + "'"), "t", f + " definer/search_path");
      }
      for (const f of ["aivanta_consume_rate_limit", "aivanta_prune_expired_rate_limits"]) {
        for (const role of ["anon", "authenticated"]) {
          assert.equal(q("staging_restore", "SELECT bool_or(has_function_privilege('" + role + "', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='" + f + "'"), "f");
          denied++;
        }
      }
      assert.equal(q("staging_restore", "SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.rate_limit_buckets'::regclass"), "t");
      const after = existingRowFingerprint("staging_restore");
      assert.equal(after.tables, before.tables, "existing table count changed");
      assert.equal(after.fp, before.fp, "existing row counts changed");
      const key = q("staging_restore", "SELECT (SELECT count(*) FROM public.workspaces) || '/' || (SELECT count(*) FROM public.workspace_subscriptions) || '/' || (SELECT count(*) FROM public.ai_provider_model_rates)");
      return denied + " anon/authenticated privilege checks denied; 6/6 RLS; existing rows preserved across " + after.tables + " tables; workspaces/subs/rates=" + key;
    });

    await runCheck("7. aivanta-social private + policy + social.js signed URL audit", () => {
      assert.ok(restored, "restore did not succeed");
      assert.equal(q("staging_restore", "SELECT string_agg(id || '=' || public, ',' ORDER BY id) FROM storage.buckets"), "aivanta-creative-assets=false,aivanta-social=false,video-renders=false");
      assert.equal(q("staging_restore", "SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media follows post visibility'"), "1");
      assert.equal(q("staging_restore", "SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media is publicly readable'"), "0");
      const social = fs.readFileSync(path.join(REPO, "social.js"), "utf8");
      assert.match(social, /createSignedUrl\(path,\s*3600\)/);
      assert.match(social, /storage:\/\/aivanta-social\//);
      assert.match(social, /\/storage\/v1\/object\/public\/aivanta-social\//);
      const hits = [];
      const walk = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          if (["node_modules", ".git", "dist", "build"].includes(ent.name)) continue;
          const p = path.join(dir, ent.name);
          if (ent.isDirectory()) walk(p);
          else if (/\.(js|html|mjs|cjs|ts)$/.test(ent.name)) {
            const txt = fs.readFileSync(p, "utf8");
            if (txt.includes("getPublicUrl(")) hits.push(path.relative(REPO, p));
          }
        }
      };
      walk(REPO);
      const appHits = hits.filter((h) => !h.startsWith("scripts/test-"));
      assert.equal(appHits.length, 0, "getPublicUrl( found in application code: " + appHits.join(", "));
      return "aivanta-social private; policy replaced; social.js uses createSignedUrl(path, 3600); 0 application getPublicUrl( calls (test-only references: " + hits.length + ")";
    });

    await runCheck("8. Production/Staging no-write guarantee", () => {
      const files = [...SQL_SCRIPTS.map((s) => path.join(RUNBOOK_DIR, s)), __filename];
      for (const f of files) {
        const txt = fs.readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*--/.test(l) && !/^\s*(\/\/|\*)/.test(l)).join("\n");
        assert.doesNotMatch(txt, /supabase\s+(db\s+push|migration\s+repair|link)/i, "supabase write CLI in " + path.basename(f));
        assert.doesNotMatch(txt, /pooler\.supabase\.com|db\.[a-z]{20}\.supabase\.co/, "live DB host in " + path.basename(f));
      }
      const self = fs.readFileSync(__filename, "utf8");
      assert.match(self, /"-h", SOCK/, "test must connect via local Unix socket");
      assert.ok(SOCK.startsWith("/tmp/wave48-pg-"), "socket dir must be disposable local path");
      return "runbook SQL + test reference no live DB host; all DB access via local Unix socket " + "/tmp/wave48-pg-*";
    });
  } finally {
    cleanup();
  }

  await runCheck("9. Temporary plaintext and isolated cluster removed", () => {
    assert.ok(!fs.existsSync(SIM), "temporary directory still exists: " + SIM);
    return "plaintext shredded and " + SIM + " removed";
  });

  const passed = results.filter((r) => r.status === "PASS").length;
  console.log("\nWave 4.8 Staging Execution Runbook: " + passed + "/" + results.length + " PASS");
})();
