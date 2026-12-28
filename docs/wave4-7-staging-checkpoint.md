# AIVANTA — Wave 4.7: Staging Checkpoint B1 Verification

**Date (Asia/Tashkent):** 2026-12-28 19:16:00 UTC+5  
**Target Staging Project:** `avzwtwbwzbzsbaknpoxm`  
**Phase:** Phase A Only (Read-Only Preflight — Staging & Production 100% Untouched)  
**Checkpoint Status:** **VERIFIED (PASS)**

---

## 1. Existing Wave 4.6 Backup Verification (AES-256-CBC)

All existing Wave 4.6 backup files in `/workspace/aivanta-staging-backups/` (outside Git, directory mode `0700`) were preserved untouched and independently re-verified:

| Artifact | Size (bytes) | Mode | SHA-256 | Round-Trip Decrypt |
|---|---:|---|---|---|
| `staging-avzwtwbwzbzsbaknpoxm-20261228-184710-full.dump` | 689,978 | `0600` | `42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a` | Source plaintext |
| `staging-avzwtwbwzbzsbaknpoxm-20261228-184710-full.dump.enc` | 690,000 | `0600` | `808223b41f546d27c1d63411d5e9e318fe35a333d22ca8163a000401eca9ec95` | **PASS** (exact SHA-256 match) |
| `staging-avzwtwbwzbzsbaknpoxm-20261228-184710-roles.sql` | 6,116 | `0600` | `956dbac2cb19eb15e859813833a74f04671883b13a7e278377ffc38f9e4b6ea2` | Source plaintext |
| `staging-avzwtwbwzbzsbaknpoxm-20261228-184710-roles.sql.enc` | 6,144 | `0600` | `2cecaec388dbe2914c3224ad66f056c038a7fcdbca75a0456cd71a50bf4c663b` | **PASS** |
| Key: `/home/box/.aivanta-staging-backup-key` | 65 | `0600` | *(secret excluded)* | Available outside Git |

---

## 2. Fresh Staging Drift Check & Authenticated AES-256-GCM Checkpoint B1 Package

A read-only live introspection against Staging (`avzwtwbwzbzsbaknpoxm`) confirmed **zero drift** since the `2026-12-28 18:47:10 UTC+5` dump:
- `public` tables: **66** (all 66 RLS enabled)
- `public` functions: **44**
- `supabase_migrations.schema_migrations`: **27** rows
- `storage.buckets`: **3** (`aivanta-creative-assets: false`, `aivanta-social: true`, `video-renders: false`)
- `storage.objects`: **0** object rows

Therefore, no redundant live `pg_dump` was required; instead, an **authenticated AES-256-GCM** Checkpoint B1 container (`AGCM` magic + 12-byte random IV + 16-byte GCM authentication tag + ciphertext) was created without overwriting any prior backup:

| Checkpoint B1 Artifact (AES-256-GCM) | Size (bytes) | Mode | Ciphertext SHA-256 | Decrypted Plaintext SHA-256 | Round-Trip |
|---|---:|---|---|---|---|
| `checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-full.dump.gcm` | 690,010 | `0600` | `c947bc494c26f623649f74faad1526ebf8175d8288352ffcc378d78708954c8b` | `42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a` | **PASS** |
| `checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-roles.sql.gcm` | 6,148 | `0600` | `a5676152d976faa3fc0b097443030baf2961d36ebb2393681d9dcf6ae1ecb29c` | `956dbac2cb19eb15e859813833a74f04671883b13a7e278377ffc38f9e4b6ea2` | **PASS** |
| `checkpoint-b1-20261228-manifest.json` | — | `0600` | Stored outside Git | — | **PASS** |
| Key: `/home/box/.aivanta-staging-b1-gcm-key` | 65 | `0600` | *(secret excluded)* | Stored outside Git | **PASS** |

- **PostgreSQL Compatibility:** `pg_restore (PostgreSQL) 17.12 (Debian 17.12-0+deb13u1)` matching isolated PG 17.12 restore engine.
- **Included Schemas:** `public`, `auth`, `storage`, `supabase_migrations` + roles export.
- **Git Hygiene:** Zero backup dumps, manifests, or encryption keys exist inside the Git working tree or index.

---

## 3. Storage Metadata vs. External Storage Binary Objects

> **CRITICAL DISTINCTION:** PostgreSQL `pg_dump` backs up **database metadata only** (`storage.buckets`, `storage.objects` rows, and `storage.objects` RLS policies). It does **NOT** export external S3/Supabase Storage binary object files.
>
> Live read-only check on Staging confirmed `SELECT count(*) FROM storage.objects` = **0**. Because Staging currently stores zero uploaded binary objects, no separate private binary object export is needed for Checkpoint B1 today. If any binary objects are uploaded before Phase B execution, a separately authorized private export + SHA-256 checksum manifest must be captured first without making any bucket public.
