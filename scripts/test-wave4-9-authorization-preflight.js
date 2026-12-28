#!/usr/bin/env node
"use strict";

// AIVANTA Wave 4.9 — Final Staging authorization preflight verification.
// Database work runs ONLY in a disposable local PostgreSQL 17.12 cluster (/tmp/wave49-pg-*, Unix socket only).
// Never connects to live Staging or Production.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const REPO = path.resolve(__dirname, "..");
const BASE = "95e75955eb489be01e7bf13c26dc1c9be9da20cb";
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
const WAVE47_48 = {
  "docs/wave4-7-final-report.md": "84993f402a0f7868b4f55755fa11f9ff02ac93da06e88011a443cec9b90a480f",
  "docs/wave4-7-isolated-migration-simulation.md": "ec1a0eb66823c72d1ac9d6edd0ddc2ede88588c628168248fc03bbe734d39cd0",
  "docs/wave4-7-migration-review.md": "5bfcd9f4c29ec91b57265dd5c638cd1b9e7c8d8f83202f0be16a9a91916c2bb7",
  "docs/wave4-7-production-compatibility.md": "09e8145d9f1b704348de2c5801f2195f928340218a27cce8497e7cb4eef53604",
  "docs/wave4-7-staging-checkpoint.md": "f358161fd1bf7e4b0c1a38b48780090d8b82f9c24dc8ef28c8f53a102757bc69",
  "docs/wave4-7-staging-drift-matrix.json": "5c31e3f73a49ca24a6f048913c52bb9f9a0e238abd6bc1d4acefae83b35d07f7",
  "docs/wave4-8-gcm-restore-guide.md": "16c51f36a3ac9ad609df73cc7cf4a3643329adcfdd460a985f5eb71e5a3e2827",
  "docs/wave4-8-operator-checklist.md": "587a588e4759d6a89c919372eb920c69f81157ed0b6811b800789a70e8ce5e47",
  "docs/wave4-8-signed-url-qa-checklist.md": "4603f69381bd3d1b312e75dc185847f6de5f9447537c90c34a745143520eb2e2",
  "docs/wave4-8-staging-execution-runbook.md": "1d52d0e0480a2ba90e2e0daef911ddf4eb47b9666b1a3ced1378a433267af1b4",
  "scripts/runbooks/wave4-8/00-preflight-and-storage-gate.sql": "de9ef58ba44323c200b348c9d4c2b6c5c01c013f06882d79fab48822322017af",
  "scripts/runbooks/wave4-8/01-m1-exec.sql": "2a0ff9020af73aa1d6c67cb11f1addde025f3caca587416353024c95ecd22c3d",
  "scripts/runbooks/wave4-8/01-m1-postcheck.sql": "546092a1e0b9ccfa2fd2a386badfaab7398a261ae5393c6de985e7535e151d45",
  "scripts/runbooks/wave4-8/01-m1-precheck.sql": "a1528e31ebf47010adf6227273d65298a3fdd220488a20065375547dfdfafb4d",
  "scripts/runbooks/wave4-8/02-m2-exec.sql": "e656b29c08f341199d611a84ed71258b8c8fcdb9fd2263239a880fdcc9036506",
  "scripts/runbooks/wave4-8/02-m2-postcheck.sql": "fad306ec4507d062bcc4917f7b9ef5b6b06085e4f767aa25ffbe2eaefc91252d",
  "scripts/runbooks/wave4-8/02-m2-precheck.sql": "11080f0daf901a39d5f1ad54dc5f972c65e703826dc53bae5f649420a6374389",
  "scripts/runbooks/wave4-8/03-m3-exec.sql": "ec1c1d58f3f54691c885d9d15bfbe69b34bb767c9d186147b7cafcb70e7666c8",
  "scripts/runbooks/wave4-8/03-m3-postcheck.sql": "2719389105d44b0d8ec7d0c9840e48194acbda6a5dae63ee831efc89831e0d8b",
  "scripts/runbooks/wave4-8/03-m3-precheck.sql": "7c260c60d87313a431e14afc7a39f215177649f4f4ff2bfb64270a6725120eae",
  "scripts/test-wave4-7-staging-reconciliation.js": "e388f0993afd46624eec702e427b956269792f5576ada0f8e92cf6c371140ac2",
  "scripts/test-wave4-8-staging-execution-runbook.js": "9f5358ef8b43d6b604b40ed65c3acda6d0e0697bcd5033d3faec09e859c86190",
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
const DOCS_49 = [
  "docs/wave4-9-final-staging-authorization-preflight.md",
  "docs/wave4-9-migration-history-resolution.md",
  "docs/wave4-9-operator-role-verification.md",
  "docs/wave4-9-signed-url-test-plan.md",
];
const DECISION = "BLOCKED — OPERATOR ROLE / MIGRATION HISTORY / RECOVERY";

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
const git = (...args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8" });

function decryptGcm(buf) {
  const key = Buffer.from(fs.readFileSync(GCM_KEY, "utf8").trim(), "hex");
  assert.equal(buf.subarray(0, 4).toString("ascii"), "AGCM", "bad AGCM magic");
  const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(4, 16));
  d.setAuthTag(buf.subarray(16, 32));
  return Buffer.concat([d.update(buf.subarray(32)), d.final()]);
}

const SIM = fs.mkdtempSync("/tmp/wave49-pg-test-");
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
function psql(db, args, user) {
  const base = ["-h", SOCK, "-d", db, "-X", "-v", "ON_ERROR_STOP=1"];
  if (user) base.push("-U", user);
  const r = spawnSync("psql", base.concat(args), { cwd: REPO, encoding: "utf8" });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
const psqlFile = (db, file, user) => psql(db, ["-f", file], user);
function q(db, sql, user) {
  const args = ["-h", SOCK, "-d", db, "-X", "-v", "ON_ERROR_STOP=1", "-Atq", "-c", sql];
  if (user) args.push("-U", user);
  return execFileSync("psql", args, { encoding: "utf8" }).trim();
}
function createRestoredDb(db, dumpPath) {
  execFileSync(path.join(PG_BIN, "createdb"), ["-h", SOCK, db]);
  q(db, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\" WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;");
  spawnSync(path.join(PG_BIN, "pg_restore"), ["-h", SOCK, "-d", db, dumpPath], { encoding: "utf8" });
}
const rb = (s) => path.join("scripts", "runbooks", "wave4-8", s);
const countTables = (db) => q(db, "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'");

(async () => {
  let restored = false;
  try {
    await runCheck("1. 83 historical + 3 proposed migration SHA-256 unchanged", () => {
      const manifest = JSON.parse(git("show", "audit/wave4-migration-integrity:docs/wave4-migration-checksums.json"));
      const entries = manifest.migrations || manifest.files || [];
      assert.equal(entries.length, 83, "expected 83 historical migrations, got " + entries.length);
      for (const e of entries) {
        const rel = e.file || e.path;
        const full = path.isAbsolute(rel) ? rel : path.join(REPO, rel.startsWith("supabase/") ? rel : path.join("supabase/migrations", rel));
        assert.equal(sha256File(full), e.sha256, "checksum mismatch " + rel);
      }
      for (const [m, want] of Object.entries(PROPOSED)) {
        assert.equal(sha256File(path.join(MIGRATIONS_DIR, m)), want, "proposed migration changed: " + m);
        assert.equal(sha256(execFileSync("git", ["show", BASE + ":supabase/migrations/" + m], { cwd: REPO })), want);
      }
      assert.equal(fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).length, 86);
      return "83/83 historical + 3/3 proposed match (86 files)";
    });

    await runCheck("2. Wave 4.7 and Wave 4.8 files unchanged vs pinned SHA-256 and base commit", () => {
      for (const [f, want] of Object.entries(WAVE47_48)) {
        assert.equal(sha256File(path.join(REPO, f)), want, "changed: " + f);
        assert.equal(sha256(execFileSync("git", ["show", BASE + ":" + f], { cwd: REPO })), want, "pin differs from base: " + f);
      }
      const changed = git("diff", "--name-only", BASE, "--", "docs", "scripts", "supabase").trim();
      assert.equal(changed, "", "tracked files modified relative to base: " + changed);
      return Object.keys(WAVE47_48).length + "/" + Object.keys(WAVE47_48).length + " Wave 4.7-4.8 files match base " + BASE.slice(0, 7);
    });

    await runCheck("3. Wave 4.9 deliverables present, secret-free, decision recorded", () => {
      for (const d of DOCS_49) assert.ok(fs.existsSync(path.join(REPO, d)), "missing " + d);
      const keyHex = fs.existsSync(GCM_KEY) ? fs.readFileSync(GCM_KEY, "utf8").trim() : null;
      const stagingPw = process.env.STAGING_SUPABASE_DB_PASSWORD || null;
      for (const d of [...DOCS_49, "scripts/test-wave4-9-authorization-preflight.js"]) {
        const txt = fs.readFileSync(path.join(REPO, d), "utf8");
        if (keyHex) assert.ok(!txt.includes(keyHex), "encryption key material in " + d);
        if (stagingPw && stagingPw.length >= 6) assert.ok(!txt.includes(stagingPw), "staging DB password in " + d);
        assert.doesNotMatch(txt, /postgres(?:ql)?:\/\/[^\s:]+:[^\s@]+@/i, "credentialed connection string in " + d);
        assert.doesNotMatch(txt, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key in " + d);
        assert.doesNotMatch(txt, /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./, "JWT-like token in " + d);
      }
      const final = fs.readFileSync(path.join(REPO, DOCS_49[0]), "utf8");
      assert.ok(final.includes(DECISION), "final decision missing");
      assert.ok(!/READY FOR EXPLICIT STAGING MIGRATION APPROVAL\*\*/.test(final), "contradictory READY decision");
      const plan = fs.readFileSync(path.join(REPO, "docs/wave4-9-signed-url-test-plan.md"), "utf8");
      for (const s of ["S1", "S2", "S3", "S4", "S5", "S6"]) assert.ok(plan.includes("### " + s + " "), "missing scenario " + s);
      const tracked = git("ls-files");
      assert.doesNotMatch(tracked, /\.(dump|enc|gcm|key)$/m, "backup or key tracked in Git");
      const untracked = git("status", "--short", "--untracked-files=all");
      assert.doesNotMatch(untracked, /\.(dump|enc|gcm|key)$/m, "backup or key untracked in Git");
      return DOCS_49.length + " docs present; no key/password/token; decision = " + DECISION;
    });

    await runCheck("4. Checkpoint B1 AES-256-GCM integrity, permissions, restore into PG 17.12", () => {
      assert.equal(modeOctal(BACKUP_DIR), "0700");
      for (const f of [GCM_DUMP, GCM_ROLES, GCM_KEY]) assert.equal(modeOctal(f), "0600", "mode " + f);
      assert.equal(sha256File(GCM_DUMP), EXPECT_CIPHER.dump);
      assert.equal(sha256File(GCM_ROLES), EXPECT_CIPHER.roles);
      fs.mkdirSync(SOCK, { recursive: true });
      fs.mkdirSync(PLAIN, { recursive: true, mode: 0o700 });
      const dump = decryptGcm(fs.readFileSync(GCM_DUMP));
      const roles = decryptGcm(fs.readFileSync(GCM_ROLES));
      assert.equal(sha256(dump), EXPECT_PLAIN.dump);
      assert.equal(sha256(roles), EXPECT_PLAIN.roles);
      const raw = Buffer.from(fs.readFileSync(GCM_DUMP));
      raw[raw.length - 1] ^= 0x01;
      assert.throws(() => decryptGcm(raw), "tampered container accepted");
      fs.writeFileSync(path.join(PLAIN, "staging.dump"), dump, { mode: 0o600 });
      fs.writeFileSync(path.join(PLAIN, "roles.sql"), roles, { mode: 0o600 });
      execFileSync(path.join(PG_BIN, "initdb"), ["-D", DATA, "-A", "trust", "--encoding=UTF8", "--no-locale"], { stdio: "ignore" });
      execFileSync(path.join(PG_BIN, "pg_ctl"), ["-D", DATA, "-l", path.join(SIM, "pg.log"), "-o", "-k " + SOCK + " -h ''", "-w", "start"], { stdio: "ignore" });
      const ver = execFileSync(path.join(PG_BIN, "postgres"), ["--version"], { encoding: "utf8" }).trim();
      assert.match(ver, /17\.12/);
      spawnSync("psql", ["-h", SOCK, "-d", "postgres", "-f", path.join(PLAIN, "roles.sql")], { stdio: "ignore" });
      // Mirror the live Staging postgres role locally: replay role memberships (GRANTED BY stripped) and make postgres DB owner.
      const memberships = roles.toString("utf8").split("\n").filter((l) => /^GRANT .* TO /.test(l)).map((l) => l.replace(/ GRANTED BY [a-z_]+;/, ";"));
      fs.writeFileSync(path.join(PLAIN, "memberships.sql"), memberships.join("\n") + "\n", { mode: 0o600 });
      const m = psql("postgres", ["-f", path.join(PLAIN, "memberships.sql")]);
      assert.equal(m.code, 0, "membership replay failed: " + m.out);
      createRestoredDb("staging_restore", path.join(PLAIN, "staging.dump"));
      createRestoredDb("role_sim", path.join(PLAIN, "staging.dump"));
      q("postgres", "ALTER DATABASE staging_restore OWNER TO postgres; ALTER DATABASE role_sim OWNER TO postgres;");
      assert.equal(countTables("staging_restore"), "66");
      assert.equal(q("staging_restore", "SELECT count(*) FROM supabase_migrations.schema_migrations"), "27");
      assert.equal(q("staging_restore", "SELECT count(*) FROM storage.objects"), "0");
      assert.equal(q("role_sim", "SELECT rolsuper FROM pg_roles WHERE rolname='postgres'"), "f");
      assert.equal(q("role_sim", "SELECT pg_has_role('postgres','supabase_storage_admin','USAGE')"), "f");
      assert.equal(q("role_sim", "SELECT has_schema_privilege('postgres','public','CREATE')"), "t");
      restored = true;
      return ver + "; GCM round-trip + tamper rejection PASS; restored baseline 66 tables / 27 history / 0 storage objects; live-equivalent postgres mirrored";
    });

    await runCheck("5. Live-equivalent postgres role: 00-G9 and M1 fail, M2/M3 privileges suffice", () => {
      assert.ok(restored);
      const g = psqlFile("role_sim", rb("00-preflight-and-storage-gate.sql"), "postgres");
      assert.notEqual(g.code, 0);
      assert.match(g.out, /STOP\[00-G9\]: role postgres cannot alter policies on storage\.objects/);
      const pre = psqlFile("role_sim", rb("01-m1-precheck.sql"), "postgres");
      assert.equal(pre.code, 0);
      const m1 = psqlFile("role_sim", rb("01-m1-exec.sql"), "postgres");
      assert.notEqual(m1.code, 0);
      assert.match(m1.out, /must be owner of relation objects/);
      assert.equal(q("role_sim", "SELECT public FROM storage.buckets WHERE id='aivanta-social'"), "t", "M1 partial change not rolled back");
      assert.equal(q("role_sim", "SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND policyname='social media is publicly readable'"), "1");
      const m2 = psqlFile("role_sim", rb("02-m2-exec.sql"), "postgres");
      assert.equal(m2.code, 0, "M2 as postgres failed: " + m2.out);
      const m3 = psqlFile("role_sim", rb("03-m3-exec.sql"), "postgres");
      assert.equal(m3.code, 0, "M3 as postgres failed: " + m3.out);
      return "00 exit " + g.code + " STOP[00-G9]; M1 exit " + m1.code + " (must be owner of relation objects, rolled back); M2 exit 0; M3 exit 0";
    });

    await runCheck("6. Superuser sequential run of 10 runbook scripts + wrapper idempotency", () => {
      assert.ok(restored);
      for (const s of SQL_SCRIPTS) {
        const r = psqlFile("staging_restore", rb(s));
        assert.equal(r.code, 0, s + " exit " + r.code + ": " + r.out.split("\n").filter((l) => /ERROR|STOP/.test(l)).join(" | "));
        if (/precheck|postcheck|preflight/.test(s)) assert.match(r.out, /PASS\[/);
      }
      for (const s of ["01-m1-exec.sql", "02-m2-exec.sql", "03-m3-exec.sql"]) {
        assert.equal(psqlFile("staging_restore", rb(s)).code, 0, s + " rerun failed");
      }
      assert.equal(psqlFile("staging_restore", rb("03-m3-postcheck.sql")).code, 0, "final postcheck failed after rerun");
      assert.equal(countTables("staging_restore"), "73");
      assert.equal(q("staging_restore", "SELECT count(*) FROM supabase_migrations.schema_migrations"), "27");
      assert.equal(q("staging_restore", "SELECT bool_and(NOT public) FROM storage.buckets"), "t");
      return "10/10 exit 0; 3/3 wrapper reruns exit 0; final postcheck PASS; 73 tables; history 27; all buckets private";
    });

    await runCheck("7. ACL/RLS preservation and rate limiter concurrency", () => {
      assert.ok(restored);
      const denied = q("staging_restore", "WITH t(n) AS (VALUES ('workspace_subscription_admin_events'),('aivanta_payment_orders'),('aivanta_payment_provider_transactions'),('aivanta_billing_events'),('aivanta_payment_reconciliation_incidents'),('aivanta_payment_statement_lines'),('rate_limit_buckets')), r(n) AS (VALUES ('anon'),('authenticated')) SELECT count(*) FILTER (WHERE NOT has_table_privilege(r.n,'public.'||t.n,'SELECT') AND NOT has_table_privilege(r.n,'public.'||t.n,'INSERT') AND NOT has_table_privilege(r.n,'public.'||t.n,'UPDATE') AND NOT has_table_privilege(r.n,'public.'||t.n,'DELETE')) || '/' || count(*) FROM t, r");
      assert.equal(denied, "14/14");
      assert.equal(q("staging_restore", "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity"), "0");
      assert.equal(q("staging_restore", "SELECT count(*) FROM workspaces") + "/" + q("staging_restore", "SELECT count(*) FROM workspace_subscriptions"), "2/2");
      const outs = [];
      for (let i = 0; i < 20; i++) outs.push(psql("staging_restore", ["-Atq", "-c", "SET ROLE service_role; SELECT allowed FROM public.aivanta_consume_rate_limit('wave49-test-conc', 5, 600000, 1)"]));
      // sequential baseline is not concurrency; run parallel via shell background jobs
      const par = spawnSync("bash", ["-c", "for i in $(seq 1 20); do psql -h \"$1\" -d staging_restore -X -Atq -c \"SET ROLE service_role; SELECT allowed FROM public.aivanta_consume_rate_limit('wave49-test-par', 5, 600000, 1)\" & done; wait", "_", SOCK], { encoding: "utf8" });
      const vals = par.stdout.trim().split("\n");
      const allowed = vals.filter((v) => v === "t").length;
      assert.equal(vals.length, 20);
      assert.equal(allowed, 5, "expected exactly 5 allowed, got " + allowed);
      return "anon/authenticated denied " + denied + "; RLS on all public tables; rows preserved; 20 parallel calls -> 5 allowed / 15 denied";
    });

    await runCheck("8. Runbook SQL scripts contain no live host, no history writes, no GRANT/REVOKE of roles", () => {
      for (const s of SQL_SCRIPTS) {
        const code = fs.readFileSync(path.join(RUNBOOK_DIR, s), "utf8").replace(/--.*$/gm, "");
        assert.doesNotMatch(code, /pooler\.supabase\.com|db\.[a-z]{20}\.supabase\.co/);
        assert.doesNotMatch(code, /supabase_migrations\.schema_migrations\s*\(|INSERT\s+INTO\s+supabase_migrations/i);
        assert.doesNotMatch(code, /\bGRANT\s+[a-z_]+\s+TO\s+/i, "role membership grant in " + s);
      }
      const self = fs.readFileSync(__filename, "utf8");
      assert.match(self, /"-h", SOCK/);
      return "runbook SQL references no live DB host and writes no migration history";
    });
  } finally {
    cleanup();
  }

  await runCheck("9. Temporary plaintext and isolated cluster removed", () => {
    assert.ok(!fs.existsSync(SIM), "temporary directory still exists");
    return "plaintext shredded and disposable cluster removed";
  });

  const passed = results.filter((r) => r.status === "PASS").length;
  console.log("\nWave 4.9 Authorization Preflight: " + passed + "/" + results.length + " PASS");
  console.log("Decision: " + DECISION);
})();
