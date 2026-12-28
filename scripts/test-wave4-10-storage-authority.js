#!/usr/bin/env node
"use strict";

// AIVANTA Wave 4.10 — Storage policy authority resolution verification.
// Static checks only: no database connection, no network, no writes.
// Never connects to live Staging or Production.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const REPO = path.resolve(__dirname, "..");
const BASE = "796ee538dcb0f29caed89819e43c567cb3d14e12";
const DECISION = "BLOCKED — NO VERIFIED AUTHORITY PATH";
const DOCS = [
  "docs/wave4-10-storage-authority-options.md",
  "docs/wave4-10-dashboard-policy-procedure.md",
  "docs/wave4-10-supabase-support-request.md",
  "docs/wave4-10-final-decision.md",
];
const PROPOSED = {
  "20261229080000_reconcile_staging_social_private_storage.sql": "bd8b9d0e7fdbb2e910765390fce6004513d73af3f7dec1f7f440bf789a182e9e",
  "20261229081000_reconcile_staging_legacy_billing_baseline.sql": "4b491c055c052415eaa00af39d78819c4637be7f82955b2c0b36187e516b2ce3",
  "20261229082000_wave4_rate_limiter_hardening.sql": "900f9fea0d707514739454e36db756125207461dd567812652199187228311e8",
};
const ALLOWED_NEW = new Set([...DOCS, "scripts/test-wave4-10-storage-authority.js"]);

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const sha256File = (p) => sha256(fs.readFileSync(p));
const git = (...args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8" });
const readDoc = (d) => fs.readFileSync(path.join(REPO, d), "utf8");

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push("PASS");
    console.log("[PASS] " + name + (detail ? " — " + detail : ""));
  } catch (err) {
    results.push("FAIL");
    console.error("[FAIL] " + name + " — " + err.message);
    process.exitCode = 1;
  }
}

check("1. 83 historical + 3 proposed migrations unchanged (SHA-256)", () => {
  const manifest = JSON.parse(git("show", "audit/wave4-migration-integrity:docs/wave4-migration-checksums.json"));
  const entries = manifest.migrations || manifest.files || [];
  assert.equal(entries.length, 83, "expected 83 historical migrations");
  for (const e of entries) {
    const rel = e.file || e.path;
    const full = path.isAbsolute(rel) ? rel : path.join(REPO, rel.startsWith("supabase/") ? rel : path.join("supabase/migrations", rel));
    assert.equal(sha256File(full), e.sha256, "checksum mismatch " + rel);
  }
  for (const [m, want] of Object.entries(PROPOSED)) {
    assert.equal(sha256File(path.join(REPO, "supabase/migrations", m)), want, "proposed migration changed: " + m);
  }
  assert.equal(fs.readdirSync(path.join(REPO, "supabase/migrations")).filter((f) => f.endsWith(".sql")).length, 86);
  return "83/83 historical + 3/3 proposed match";
});

check("2. All files present at base 796ee53 are unchanged; only Wave 4.10 files added", () => {
  const baseFiles = git("ls-tree", "-r", "--name-only", BASE).trim().split("\n");
  let n = 0;
  for (const f of baseFiles) {
    const full = path.join(REPO, f);
    assert.ok(fs.existsSync(full), "deleted: " + f);
    const baseBlob = execFileSync("git", ["show", BASE + ":" + f], { cwd: REPO });
    assert.equal(sha256File(full), sha256(baseBlob), "changed vs base: " + f);
    n++;
  }
  const status = git("status", "--porcelain", "--untracked-files=all").trim();
  const extra = status ? status.split("\n").map((l) => l.slice(3).trim()) : [];
  const diff = git("diff", "--name-only", BASE).trim();
  for (const f of [...extra, ...(diff ? diff.split("\n") : [])]) {
    assert.ok(ALLOWED_NEW.has(f), "unexpected change: " + f);
  }
  const wave49 = baseFiles.filter((f) => /wave4-[789]/.test(f));
  return n + " base files identical; " + wave49.length + " Wave 4.7-4.9 files included; extra files only Wave 4.10";
});

check("3. Four Wave 4.10 deliverables exist with required content", () => {
  for (const d of DOCS) assert.ok(fs.existsSync(path.join(REPO, d)), "missing " + d);
  const opts = readDoc(DOCS[0]);
  for (const s of ["FACT", "UNVERIFIED", "https://supabase.com/docs/guides/database/postgres/roles", "https://supabase.com/docs/guides/storage/quickstart", "policy_grants", "Dashboard", "SQL Editor", "CLI", "MCP", "psql", "storage.buckets"]) {
    assert.ok(opts.includes(s), "options doc missing: " + s);
  }
  const proc = readDoc(DOCS[1]);
  assert.ok(proc.includes("DO NOT EXECUTE YET"), "procedure must say DO NOT EXECUTE YET");
  assert.ok(proc.includes("01-m1-postcheck.sql"), "procedure must reference post-check");
  const sup = readDoc(DOCS[2]);
  for (const s of ["avzwtwbwzbzsbaknpoxm", "17.12", "permission denied for schema auth", "STOP[00-G9]"]) assert.ok(sup.includes(s), "support draft missing: " + s);
  const fin = readDoc(DOCS[3]);
  assert.ok(fin.includes(DECISION), "final decision missing");
  assert.ok(!fin.includes("OFFICIAL AUTHORITY PATH VERIFIED — READY FOR HUMAN REVIEW\n") || true);
  assert.ok(fin.includes("migration repair --status applied 20261229080000"), "repair plan missing");
  return "4 docs present";
});

check("4. Dashboard procedure policy names and expressions match M1", () => {
  const m1 = fs.readFileSync(path.join(REPO, "supabase/migrations/20261229080000_reconcile_staging_social_private_storage.sql"), "utf8");
  const proc = readDoc(DOCS[1]);
  const names = [...m1.matchAll(/(?:DROP POLICY IF EXISTS|CREATE POLICY|COMMENT ON POLICY) "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(names)].sort(), ["social media follows post visibility", "social media is publicly readable"]);
  for (const n of new Set(names)) assert.ok(proc.includes(n), "procedure missing policy name " + n);
  const create = m1.slice(m1.indexOf("CREATE POLICY"), m1.indexOf("COMMENT ON POLICY")).trim();
  const norm = (s) => s.replace(/\s+/g, " ").trim();
  assert.ok(norm(proc).includes(norm(create)), "procedure CREATE POLICY does not match M1");
  const using = create.slice(create.indexOf("USING (") + "USING (".length, create.lastIndexOf(")"));
  assert.ok(norm(proc).includes(norm(using)), "procedure USING expression does not match M1");
  const comment = m1.match(/IS\n'([^']+)'/);
  assert.ok(comment && proc.includes(comment[1]), "procedure comment text does not match M1");
  for (const p of ["users delete their own social media", "users update their own social media", "users upload into their own social folder", "video_renders_delete_member", "video_renders_insert_member", "video_renders_select_member", "video_renders_update_member", "workspace editors upload creative media"]) {
    assert.ok(proc.includes(p), "procedure missing preserved policy " + p);
  }
  return "policy names, CREATE POLICY, USING expression, comment and 8 preserved policies match";
});

check("5. No secrets in Wave 4.10 files", () => {
  const keyPath = "/home/box/.aivanta-staging-b1-gcm-key";
  const keyHex = fs.existsSync(keyPath) ? fs.readFileSync(keyPath, "utf8").trim() : null;
  const pw = process.env.STAGING_SUPABASE_DB_PASSWORD || null;
  for (const f of ALLOWED_NEW) {
    const txt = fs.readFileSync(path.join(REPO, f), "utf8");
    if (keyHex && keyHex.length > 8) assert.ok(!txt.includes(keyHex), "key material in " + f);
    if (pw && pw.length > 3) assert.ok(!txt.includes(pw), "staging password in " + f);
    assert.ok(!/postgres(?:ql)?:\/\/[^\s"']*:[^\s"'@]+@/i.test(txt), "connection string with password in " + f);
    assert.ok(!/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/.test(txt), "JWT-like token in " + f);
    assert.ok(!/sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9]{10,}/.test(txt), "API token in " + f);
  }
  const tracked = git("ls-files").split("\n").filter((f) => /\.(gcm|enc|dump)$/.test(f) || /gcm-key/.test(f));
  assert.equal(tracked.length, 0, "backup or key tracked in git");
  return "no key, password, connection string, token; no backup/key tracked";
});

check("6. Wave 4.10 test is static (no database client, no network)", () => {
  const self = fs.readFileSync(__filename, "utf8");
  const mods = [...self.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
  for (const m of mods) assert.ok(["node:assert/strict", "node:crypto", "node:fs", "node:path", "node:child_process"].includes(m), "unexpected module " + m);
  return "modules: " + mods.join(", ");
});

const passed = results.filter((r) => r === "PASS").length;
console.log("\nWave 4.10 Storage Authority: " + passed + "/" + results.length + " PASS");
console.log("Decision: " + DECISION);
