#!/usr/bin/env node
"use strict";

// Wave 5.3 local-only simulation of 20261229100000_social_media_private_storage.sql.
// Restores the encrypted Staging Checkpoint B1 into a throwaway PostgreSQL 17 cluster with
// supautils 4.0.1 loaded like hosted Staging (session_preload_libraries = supautils, same
// supautils.policy_grants), connects as non-superuser postgres, and checks:
//   1. the old Wave 4.7 M1 still fails with "permission denied for schema auth" (control)
//   2. the Wave 5.3 revision applies as postgres
//   3. runtime visibility: anon / stranger / follower / owner, thumbnails, legacy URLs,
//      pending (unreferenced) objects, cross-user path theft
//   4. idempotent re-run, unrelated policies unchanged
//   5. rollback restores the pre-migration Staging state
// Never connects to live Staging or Production. Plaintext dumps are shredded afterwards.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const REPO = path.resolve(__dirname, "..");
const BACKUP_DIR = "/workspace/aivanta-staging-backups";
const GCM_DUMP = path.join(BACKUP_DIR, "checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-full.dump.gcm");
const GCM_ROLES = path.join(BACKUP_DIR, "checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-roles.sql.gcm");
const GCM_KEY = "/home/box/.aivanta-staging-b1-gcm-key";
const PG_BIN = "/usr/lib/postgresql/17/bin";
const POLICY_GRANTS = '{"postgres":["auth.audit_log_entries","auth.flow_state","auth.identities","auth.instances","auth.mfa_amr_claims","auth.mfa_challenges","auth.mfa_factors","auth.oauth_clients","auth.one_time_tokens","auth.refresh_tokens","auth.saml_providers","auth.saml_relay_states","auth.sessions","auth.sso_domains","auth.sso_providers","auth.users","realtime.messages","realtime.subscription","storage.buckets","storage.buckets_analytics","storage.objects","storage.prefixes","storage.s3_multipart_uploads","storage.s3_multipart_uploads_parts"]}';
const MIG = path.join(REPO, "supabase/migrations/20261229100000_social_media_private_storage.sql");
const RB = path.join(REPO, "supabase/rollback/rollback_20261229100000_social_media_private_storage.sql");
const OLD_M1_BRANCH = "audit/wave4-10-storage-policy-authority-resolution";
const OLD_M1 = "supabase/migrations/20261229080000_reconcile_staging_social_private_storage.sql";

for (const f of [GCM_DUMP, GCM_ROLES, GCM_KEY]) {
  if (!fs.existsSync(f)) { console.log("SKIP: local encrypted Staging checkpoint not available (" + path.basename(f) + ")"); process.exit(0); }
}

function decryptGcm(buf) {
  const key = Buffer.from(fs.readFileSync(GCM_KEY, "utf8").trim(), "hex");
  assert.equal(buf.subarray(0, 4).toString("ascii"), "AGCM", "bad AGCM magic");
  const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(4, 16));
  d.setAuthTag(buf.subarray(16, 32));
  return Buffer.concat([d.update(buf.subarray(32)), d.final()]);
}

const SIM = fs.mkdtempSync("/tmp/wave53-test-pg-");
const DATA = path.join(SIM, "data");
const SOCK = path.join(SIM, "sock");
const PLAIN = path.join(SIM, "plain");
fs.mkdirSync(PLAIN, { mode: 0o700 }); fs.mkdirSync(SOCK, { mode: 0o700 });

function psql(args, user = "postgres", db = "sim") {
  const r = spawnSync("psql", ["-h", SOCK, "-d", db, "-X", "-v", "ON_ERROR_STOP=1", ...(user ? ["-U", user] : [])].concat(args), { cwd: REPO, encoding: "utf8" });
  return { code: r.status, out: ((r.stdout || "") + (r.stderr || "")).trim() };
}
function q(sql, user = "postgres") { const r = psql(["-Atq", "-c", sql], user); if (r.code !== 0) throw new Error(r.out); return r.out; }
function sqlAs(role, claims, sql) {
  const pre = ["BEGIN;", "SET LOCAL ROLE " + role + ";"];
  if (claims) pre.push("SELECT set_config('request.jwt.claims', '" + JSON.stringify(claims) + "', true);");
  const args = ["-Atq"];
  for (const s of pre) args.push("-c", s);
  args.push("-c", sql, "-c", "ROLLBACK;");
  const r = psql(args);
  if (r.code !== 0) throw new Error(r.out);
  return r.out.split("\n").filter((l) => l !== "BEGIN" && l !== "ROLLBACK" && l !== "SET" && !l.startsWith("{")).join("\n").trim();
}

let passed = 0, failed = 0;
function check(name, fn) {
  try { const d = fn(); passed++; console.log("[PASS] " + name + (d ? " - " + d : "")); }
  catch (e) { failed++; console.error("[FAIL] " + name + " - " + e.message); }
}

const A = "11111111-1111-1111-1111-111111111111";
const F = "22222222-2222-2222-2222-222222222222";
const S = "33333333-3333-3333-3333-333333333333";
const visible = () => "SELECT coalesce(string_agg(replace(name, '" + A + "/', ''), ',' ORDER BY name), '<none>') FROM storage.objects WHERE bucket_id = 'aivanta-social'";
const state = () => q("SELECT 'public=' || (SELECT public FROM storage.buckets WHERE id='aivanta-social') || ' legacy=' || (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media is publicly readable') || ' visibility=' || (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media follows post visibility') || ' total=' || (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects')");
const snapOthers = () => q("SELECT coalesce(string_agg(policyname || '|' || cmd || '|' || roles::text || '|' || coalesce(qual,'') || '|' || coalesce(with_check,''), E'\\n' ORDER BY policyname), '') FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname NOT IN ('social media is publicly readable','social media follows post visibility')");

try {
  fs.writeFileSync(path.join(PLAIN, "staging.dump"), decryptGcm(fs.readFileSync(GCM_DUMP)), { mode: 0o600 });
  fs.writeFileSync(path.join(PLAIN, "roles.sql"), decryptGcm(fs.readFileSync(GCM_ROLES)), { mode: 0o600 });
  execFileSync(path.join(PG_BIN, "initdb"), ["-D", DATA, "-A", "trust", "--encoding=UTF8", "--no-locale"], { stdio: "ignore" });
  fs.appendFileSync(path.join(DATA, "postgresql.conf"), "\nsession_preload_libraries = 'supautils'\nsupautils.policy_grants = '" + POLICY_GRANTS.replace(/'/g, "''") + "'\n");
  execFileSync(path.join(PG_BIN, "pg_ctl"), ["-D", DATA, "-l", path.join(SIM, "pg.log"), "-o", "-k " + SOCK + " -h ''", "-w", "start"], { stdio: "pipe" });
  spawnSync("psql", ["-h", SOCK, "-d", "postgres", "-f", path.join(PLAIN, "roles.sql")], { stdio: "ignore" });
  const roles = fs.readFileSync(path.join(PLAIN, "roles.sql"), "utf8");
  fs.writeFileSync(path.join(PLAIN, "memberships.sql"), roles.split("\n").filter((l) => /^GRANT .* TO /.test(l)).map((l) => l.replace(/ GRANTED BY [a-z_]+;/, ";")).join("\n") + "\n", { mode: 0o600 });
  spawnSync("psql", ["-h", SOCK, "-d", "postgres", "-f", path.join(PLAIN, "memberships.sql")], { stdio: "ignore" });
  execFileSync(path.join(PG_BIN, "createdb"), ["-h", SOCK, "sim"]);
  q("CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\" WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;", null);
  spawnSync(path.join(PG_BIN, "pg_restore"), ["-h", SOCK, "-d", "sim", path.join(PLAIN, "staging.dump")], { encoding: "utf8" });
  psql(["-c", "ALTER DATABASE sim OWNER TO postgres;"], null, "postgres");

  check("environment mirrors Staging permission model", () => {
    const env = q("SELECT current_user || ' super=' || rolsuper || ' storage_admin_member=' || pg_has_role(current_user,'supabase_storage_admin','USAGE') FROM pg_roles WHERE rolname=current_user");
    assert.match(env, /postgres super=false storage_admin_member=false/);
    assert.equal(q("SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='storage.objects'::regclass"), "supabase_storage_admin");
    assert.equal(q("SELECT has_schema_privilege('supabase_storage_admin','auth','USAGE')"), "f");
    assert.match(q("SELECT current_setting('session_preload_libraries') || ' ' || current_setting('supautils.version', true)"), /^supautils 4\.0\.1$/);
    const st = state();
    assert.match(st, /public=true legacy=1 visibility=0/);
    return env + "; storage admin auth USAGE=false; " + st;
  });

  check("control: Wave 4.7 M1 (auth.uid in policy) fails as postgres", () => {
    let old;
    try { old = execFileSync("git", ["show", OLD_M1_BRANCH + ":" + OLD_M1], { cwd: REPO, encoding: "utf8" }); }
    catch { return "SKIPPED: old M1 branch not present locally"; }
    const f = path.join(SIM, "old-m1.sql");
    fs.writeFileSync(f, "BEGIN;\n" + old + "\nROLLBACK;\n");
    const r = psql(["-f", f]);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /permission denied for schema auth/);
    return "permission denied for schema auth";
  });

  check("control: (select auth.uid()) variant also fails", () => {
    const r = psql(["-c", "BEGIN;", "-c", "CREATE POLICY \"probe\" ON storage.objects FOR SELECT TO authenticated USING (owner = (SELECT auth.uid()));", "-c", "ROLLBACK;"]);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /permission denied for schema auth/);
  });

  const othersBefore = snapOthers();
  const before = state();

  check("Wave 5.3 revision applies as postgres in one transaction", () => {
    const r = psql(["-1", "-f", MIG]);
    assert.equal(r.code, 0, r.out);
    const st = state();
    assert.match(st, /public=false legacy=0 visibility=1/);
    return st;
  });

  check("unrelated storage policies unchanged", () => {
    assert.equal(snapOthers(), othersBefore);
    return snapOthers().split("\n").filter(Boolean).length + " policies identical";
  });

  check("write policies still ownership-based", () => {
    const w = q("SELECT string_agg(policyname || ':' || cmd, ',' ORDER BY policyname) FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname IN ('users upload into their own social folder','users update their own social media','users delete their own social media')");
    assert.equal(w, "users delete their own social media:DELETE,users update their own social media:UPDATE,users upload into their own social folder:INSERT");
  });

  const fixtures = [
    "INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES",
    " ('" + A + "','00000000-0000-0000-0000-000000000000','authenticated','authenticated','a@example.test'),",
    " ('" + F + "','00000000-0000-0000-0000-000000000000','authenticated','authenticated','b@example.test'),",
    " ('" + S + "','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c@example.test') ON CONFLICT DO NOTHING;",
    "INSERT INTO public.social_posts (author_id, post_type, body, media_path, visibility, status) VALUES",
    " ('" + A + "','photo','pub','" + A + "/pub.jpg','public','published'),",
    " ('" + A + "','photo','fol','" + A + "/fol.jpg','followers','published'),",
    " ('" + A + "','photo','prv','" + A + "/prv.jpg','private','published'),",
    " ('" + A + "','photo','draft','" + A + "/draft.jpg','public','draft'),",
    " ('" + A + "','photo','hidden','" + A + "/hidden.jpg','public','hidden');",
    "INSERT INTO public.social_posts (author_id, post_type, body, media_path, media_thumbnail_url, visibility, status) VALUES",
    " ('" + A + "','reel','folreel','" + A + "/folreel.mp4','storage://aivanta-social/" + A + "/folcover.jpg','followers','published'),",
    " ('" + A + "','reel','pubreel','" + A + "/pubreel.mp4','https://example.supabase.co/storage/v1/object/public/aivanta-social/" + A + "/pubcover.jpg','public','published');",
    "INSERT INTO public.social_posts (author_id, post_type, body, media_path, media_url, visibility, status) VALUES",
    " ('" + A + "','photo','legacy',NULL,'https://example.supabase.co/storage/v1/object/public/aivanta-social/" + A + "/legacy.jpg','public','published'),",
    " ('" + A + "','photo','legacypriv',NULL,'https://example.supabase.co/storage/v1/object/public/aivanta-social/" + A + "/legacypriv.jpg','private','published');",
    "INSERT INTO public.social_posts (author_id, post_type, body, media_path, visibility, status) VALUES",
    " ('" + S + "','photo','steal','" + A + "/prv.jpg','public','published'),",
    " ('" + S + "','photo','steal-thumb',NULL,'public','published');",
    "UPDATE public.social_posts SET media_thumbnail_url = 'https://example.supabase.co/storage/v1/object/public/aivanta-social/" + A + "/legacypriv.jpg' WHERE body = 'steal-thumb';",
    "INSERT INTO public.social_follows (follower_id, following_id) VALUES ('" + F + "','" + A + "');",
    "INSERT INTO storage.objects (bucket_id, name, owner) VALUES",
    ["pub.jpg","fol.jpg","prv.jpg","draft.jpg","hidden.jpg","folreel.mp4","folcover.jpg","pubreel.mp4","pubcover.jpg","legacy.jpg","legacypriv.jpg","pending.jpg"].map((n) => " ('aivanta-social','" + A + "/" + n + "','" + A + "')").join(",") + ";"
  ].join("\n");
  const fx = psql(["-c", fixtures]);
  check("fixtures loaded", () => { assert.equal(fx.code, 0, fx.out); return q("SELECT count(*) FROM storage.objects WHERE bucket_id='aivanta-social'") + " objects"; });

  const anon = () => sqlAs("anon", null, visible());
  const as = (uid) => sqlAs("authenticated", { sub: uid, role: "authenticated" }, visible());
  const PUB = "legacy.jpg,pub.jpg,pubcover.jpg,pubreel.mp4";

  check("anon sees only Everyone published media (incl. public covers and legacy public URLs)", () => {
    const v = anon(); assert.equal(v, PUB); return v;
  });
  check("anon cannot list followers-only, private, draft, hidden, pending objects", () => {
    const v = anon().split(",");
    for (const n of ["fol.jpg", "folreel.mp4", "folcover.jpg", "prv.jpg", "legacypriv.jpg", "draft.jpg", "hidden.jpg", "pending.jpg"]) assert.ok(!v.includes(n), n + " visible to anon");
  });
  check("authenticated non-follower sees the same as anon; theft via own public post fails", () => {
    const v = as(S); assert.equal(v, PUB); return v;
  });
  check("follower sees followers-only media and its cover", () => {
    const v = as(F); assert.equal(v, "fol.jpg,folcover.jpg,folreel.mp4," + PUB); return v;
  });
  check("owner sees own private, followers, draft and hidden media", () => {
    const v = as(A); assert.equal(v, "draft.jpg,fol.jpg,folcover.jpg,folreel.mp4,hidden.jpg,legacy.jpg,legacypriv.jpg,prv.jpg,pub.jpg,pubcover.jpg,pubreel.mp4"); return v;
  });
  check("pending upload (no post references it) is readable by nobody, even the owner", () => {
    for (const v of [anon(), as(S), as(F), as(A)]) assert.ok(!v.split(",").includes("pending.jpg"));
  });
  check("follower loses access after unfollow", () => {
    const r = psql(["-c", "DELETE FROM public.social_follows WHERE follower_id='" + F + "' AND following_id='" + A + "'"]);
    assert.equal(r.code, 0, r.out);
    const v = as(F);
    psql(["-c", "INSERT INTO public.social_follows (follower_id, following_id) VALUES ('" + F + "','" + A + "')"]);
    assert.equal(v, PUB);
  });
  check("upload into own folder still allowed, into another folder denied", () => {
    const claims = (u) => "SELECT set_config('request.jwt.claims', '{\"sub\":\"" + u + "\",\"role\":\"authenticated\"}', true);";
    const ok = psql(["-c", "BEGIN; SET LOCAL ROLE authenticated; " + claims(A) + " INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('aivanta-social','" + A + "/new.jpg','" + A + "'); ROLLBACK;"]);
    assert.equal(ok.code, 0, ok.out);
    const bad = psql(["-c", "BEGIN; SET LOCAL ROLE authenticated; " + claims(S) + " INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('aivanta-social','" + A + "/evil.jpg','" + S + "'); ROLLBACK;"]);
    assert.notEqual(bad.code, 0);
    assert.match(bad.out, /row-level security/);
  });

  check("idempotent re-run", () => {
    const r = psql(["-1", "-f", MIG]);
    assert.equal(r.code, 0, r.out);
    assert.match(state(), /public=false legacy=0 visibility=1/);
    assert.equal(anon(), PUB);
  });

  check("rollback restores pre-migration Staging state", () => {
    const r = psql(["-1", "-f", RB]);
    assert.equal(r.code, 0, r.out);
    const st = state();
    assert.equal(st, before);
    assert.equal(snapOthers(), othersBefore);
    return st;
  });
  check("rollback re-exposes bucket listing to anon (why rollback is a last resort)", () => {
    const n = anon().split(",").length;
    assert.equal(n, 12);
    return "anon sees all " + n + " objects after rollback";
  });
} finally {
  try { execFileSync(path.join(PG_BIN, "pg_ctl"), ["-D", DATA, "-m", "immediate", "stop"], { stdio: "ignore" }); } catch {}
  for (const f of fs.existsSync(PLAIN) ? fs.readdirSync(PLAIN) : []) { try { execFileSync("shred", ["-u", path.join(PLAIN, f)], { stdio: "ignore" }); } catch {} }
  fs.rmSync(SIM, { recursive: true, force: true });
  console.log("cleanup: throwaway cluster removed:", !fs.existsSync(SIM));
}

console.log("\nWave 5.3 storage privacy migration simulation: " + passed + " passed, " + failed + " failed");
if (failed) process.exitCode = 1;
