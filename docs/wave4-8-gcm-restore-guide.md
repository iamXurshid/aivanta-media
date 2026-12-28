# AIVANTA — Wave 4.8: Standalone AES-256-GCM Checkpoint B1 Restore Guide

**Purpose:** independently verify and restore the Staging Checkpoint B1 backup into a **clean, isolated** PostgreSQL 17 database, so recovery readiness is proven before any future Phase B execution.  
**Scope:** isolated restore only. This guide does **not** authorize restoring over live Staging (`avzwtwbwzbzsbaknpoxm`) or Production (`jmeiqyktdzbrcbbrbdtl`).  
**Secrets:** the encryption key and decrypted plaintext never go into Git, docs, logs, or shell history.

---

## 1. Artifacts (all outside Git)

Directory `/workspace/aivanta-staging-backups/` (mode `0700`):

| File | Bytes | Mode | Ciphertext SHA-256 | Expected plaintext SHA-256 |
|---|---:|---|---|---|
| `checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-full.dump.gcm` | 690,010 | `0600` | `c947bc494c26f623649f74faad1526ebf8175d8288352ffcc378d78708954c8b` | `42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a` |
| `checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-roles.sql.gcm` | 6,148 | `0600` | `a5676152d976faa3fc0b097443030baf2961d36ebb2393681d9dcf6ae1ecb29c` | `956dbac2cb19eb15e859813833a74f04671883b13a7e278377ffc38f9e4b6ea2` |
| `checkpoint-b1-20261228-manifest.json` | — | `0600` | — | manifest of the above |

Key: `/home/box/.aivanta-staging-b1-gcm-key` (mode `0600`, hex-encoded 32-byte key). **Never** `cat`, echo, copy into the repo, or print it.

**Container format:** `AGCM` (4-byte magic) + 12-byte IV + 16-byte GCM authentication tag + ciphertext. Decryption fails if any byte was modified.

---

## 2. Verify permissions and ciphertext SHA-256

```bash
B=/workspace/aivanta-staging-backups
stat -c '%a %s %n' "$B" "$B"/checkpoint-b1-20261228-* /home/box/.aivanta-staging-b1-gcm-key
sha256sum "$B"/checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-full.dump.gcm \
          "$B"/checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-roles.sql.gcm
```

**STOP** if directory is not `0700`, files/key are not `0600`, or either ciphertext SHA-256 differs from the table above.

---

## 3. Decrypt into a private temporary directory and verify plaintext SHA-256

```bash
umask 077
R=$(mktemp -d /tmp/wave48-restore-XXXXXX)
node - "$R" <<'NODE'
const crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path");
const out = process.argv[2];
const B = "/workspace/aivanta-staging-backups";
const key = Buffer.from(fs.readFileSync("/home/box/.aivanta-staging-b1-gcm-key", "utf8").trim(), "hex");
const items = [
  ["checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-full.dump.gcm", "staging.dump", "42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a"],
  ["checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-roles.sql.gcm", "roles.sql", "956dbac2cb19eb15e859813833a74f04671883b13a7e278377ffc38f9e4b6ea2"],
];
let ok = true;
for (const [src, dst, want] of items) {
  const raw = fs.readFileSync(path.join(B, src));
  if (raw.subarray(0, 4).toString("ascii") !== "AGCM") { console.error("bad magic", src); ok = false; continue; }
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(4, 16));
    d.setAuthTag(raw.subarray(16, 32));
    const plain = Buffer.concat([d.update(raw.subarray(32)), d.final()]); // throws if auth tag invalid
    const got = crypto.createHash("sha256").update(plain).digest("hex");
    fs.writeFileSync(path.join(out, dst), plain, { mode: 0o600 });
    console.log(dst, plain.length, got, got === want ? "MATCH" : "MISMATCH");
    if (got !== want) ok = false;
  } catch (e) { console.error("decrypt failed", src); ok = false; }
}
process.exit(ok ? 0 : 1);
NODE
echo "decrypt exit=$?"
```

Expected: `staging.dump 689978 42833f07... MATCH`, `roles.sql 6116 956dbac2... MATCH`, `decrypt exit=0`.  
**STOP** on `MISMATCH`, `decrypt failed` (authentication failure), or non-zero exit.

---

## 4. Start a clean isolated PostgreSQL 17.12 target

```bash
PG=/usr/lib/postgresql/17/bin
SIM=$(mktemp -d /tmp/wave48-pg-restore-XXXXXX); mkdir -p "$SIM/sock"
"$PG/initdb" -D "$SIM/data" -A trust --encoding=UTF8 --no-locale >/dev/null
"$PG/pg_ctl" -D "$SIM/data" -l "$SIM/pg.log" -o "-k $SIM/sock -h ''" -w start >/dev/null   # Unix socket only, no TCP
"$PG/psql" --version    # expect PostgreSQL 17.12
```

---

## 5. Restore roles, extensions and database

```bash
# 5a. Roles (cluster-level). Some GRANT ... GRANTED BY supabase_admin statements fail locally
#     because the local bootstrap user is not supabase_admin; this is expected (see notes).
psql -h "$SIM/sock" -d postgres -f "$R/roles.sql" >"$SIM/roles.out" 2>"$SIM/roles.err" || true
grep -c ERROR "$SIM/roles.err" || true

# 5b. Target database + extensions used by the dump
createdb -h "$SIM/sock" staging_restore
psql -h "$SIM/sock" -d staging_restore -v ON_ERROR_STOP=1 -c "CREATE SCHEMA IF NOT EXISTS extensions;
  CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
  CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\" WITH SCHEMA extensions;
  CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;"

# 5c. Restore WITH owners and privileges (do not use --no-privileges if ACL checks are needed)
pg_restore -h "$SIM/sock" -d staging_restore "$R/staging.dump" 2>"$SIM/restore.err" || true
grep ERROR "$SIM/restore.err" || true
```

Notes from the Wave 4.8 rehearsal:
- Roles file: role `CREATE ROLE` statements succeed; `GRANT <role> TO ... GRANTED BY supabase_admin` lines report `permission denied to grant privileges as role "supabase_admin"`. Role membership grants are not needed for schema/data verification, but they matter for testing execution roles (see runbook Section 0).
- `pg_restore` reports one expected error: `schema "public" already exists` (createdb creates `public`). Any other error must be investigated.
- Because the local database owner differs from Supabase, `postgres` locally lacks `CREATE` on `public` until database ownership/membership mirrors Supabase. This affects only execution-role rehearsal, not the restored content.

---

## 6. Post-restore verification (expected Checkpoint B1 baseline)

```bash
psql -h "$SIM/sock" -d staging_restore -Atq -c "
SELECT json_build_object(
 'public_tables', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'),
 'public_tables_rls', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity),
 'public_policies', (SELECT count(*) FROM pg_policies WHERE schemaname='public'),
 'public_functions', (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'),
 'public_triggers', (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT t.tgisinternal AND n.nspname='public'),
 'auth_tables', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='auth' AND c.relkind='r'),
 'storage_tables', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='storage' AND c.relkind='r'),
 'buckets', (SELECT count(*) FROM storage.buckets),
 'storage_objects', (SELECT count(*) FROM storage.objects),
 'schema_migrations', (SELECT count(*) FROM supabase_migrations.schema_migrations));"
psql -h "$SIM/sock" -d staging_restore -Atq -c "SELECT id, public FROM storage.buckets ORDER BY id;"
```

| Check | Expected |
|---|---:|
| `public` tables | 66 |
| `public` tables with RLS | 66 |
| `public` policies | 62 |
| `public` functions | 44 |
| `public` triggers (non-internal) | 19 |
| `auth` tables | 27 |
| `storage` tables | 10 |
| `storage.buckets` | 3 (`aivanta-creative-assets` false, `aivanta-social` true, `video-renders` false) |
| `storage.objects` rows | 0 |
| `supabase_migrations.schema_migrations` | 27 |

Then run the runbook preflight against the restored database:
```bash
psql -h "$SIM/sock" -d staging_restore -X -v ON_ERROR_STOP=1 -f scripts/runbooks/wave4-8/00-preflight-and-storage-gate.sql; echo "exit=$?"
```
Expected `PASS[00]`, exit 0. (When run as the local superuser; gate 00-G9 checks role capability.)

**STOP** if any count differs.

---

## 7. Securely remove temporary plaintext and stop the isolated server

```bash
shred -u "$R/staging.dump" "$R/roles.sql" 2>/dev/null || rm -f "$R/staging.dump" "$R/roles.sql"
rm -rf "$R"
"$PG/pg_ctl" -D "$SIM/data" -m fast -w stop >/dev/null
rm -rf "$SIM"
ls /tmp | grep -E 'wave48-(restore|pg-restore)' || echo "no temporary plaintext left"
```

The encrypted containers, manifest and key remain untouched in their original locations. Never overwrite previous backups.

---

## 8. Storage metadata vs external binary files

`pg_dump` backs up **database metadata only**: `storage.buckets`, `storage.objects` rows and Storage RLS policies. It does **not** contain the external Storage binary object files. Checkpoint B1 was taken when Staging had `storage.objects` = **0**, so no binary export was needed then. If `storage.objects` > 0 before Phase B, a separately authorized **private** binary export plus SHA-256 manifest is required before Migration 1. Never make a bucket public or use public URLs for export.

## 9. Recovery limitations

Restoring Checkpoint B1 returns the database to its state at **2026-12-28 18:47:10 UTC+5** (source dump time). Any writes after that time are not in the backup. A restore used for recovery must first target a separate recovery database, be verified, and be explicitly approved before any live replacement.
