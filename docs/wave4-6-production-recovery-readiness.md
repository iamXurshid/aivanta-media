# AIVANTA — Wave 4.6: Workstream C — Production Backup & Recovery Readiness

**Environment:** Production Supabase (`jmeiqyktdzbrcbbrbdtl`, `aivanta-media`, `ap-southeast-2`, PostgreSQL `17.12.0.000`)
**Organization:** `ukymqpjdrujvboawqcss` (`iamXurshid's Org`)
**Verified Plan Tier:** `free` (`tier_free`)
**Status:** **BLOCKED** (No verified downloadable Production backup or PITR exists; Production was NOT modified and NO plan upgrade/purchase was made.)

---

## 1. Verified Facts

1. **Supabase Managed Backups & PITR:**
   - Live Supabase Management API (`getOrganization`, `getProject`) confirms `ukymqpjdrujvboawqcss` is on **`free` (`tier_free`)**.
   - Supabase Free plan provides **NO downloadable daily backups** and **NO Point-in-Time Recovery (PITR)**.
2. **Local / Off-box Logical Backups:**
   - No Production `pg_dump` artifact exists on this box, and no Production database password/read-only export secret is configured in the environment.
   - Per safety rules, no credentials were requested in chat and no Production write/upgrade was performed.
3. **Critical Rule — Non-Transferability:**
   - **Staging backup & restore recovery (Workstream B PASS) does NOT prove Production recoverability.** Production has distinct schema objects (6 Production-only legacy billing tables, 7 Production-only RPCs, private `aivanta-social` bucket) and live Production data that have never been backed up or restore-tested.

---

## 2. Recovery Options Evaluated (No Action Taken Without Approval)

| Option | Capabilities | Pros | Limitations / Preconditions |
|---|---|---|---|
| **Option 1: Supabase Pro Plan + PITR Add-on** | Automated daily backups (7-day retention on Pro) + continuous WAL archiving (PITR, RPO ~seconds) | Native restore, zero custom scripting, covers `public`, `auth`, `storage` DB metadata | Paid upgrade (requires explicit owner approval; forbidden in Wave 4.6) |
| **Option 2: Authorized Logical Export (`pg_dump`) + AES-256 Encryption** | Scheduled read-only `pg_dump --format=custom --no-owner --schema=public --schema=auth --schema=storage --schema=supabase_migrations` via dedicated read-only DB role/Vault secret, encrypted with AES-256-CBC/GCM, stored in private off-box encrypted object storage | Works on any tier, verifiable via isolated PG 17.12 restore dry-run (same pipeline proven in Workstream B) | Does NOT back up external Storage binary files; RPO limited to backup interval; requires owner to provision read-only DB secret in Vault (never in chat) |
| **Option 3: Storage Binary Object Export** | Private authenticated sync of `aivanta-social`, `aivanta-creative-assets`, `video-renders` objects into encrypted off-box bucket | Closes the `pg_dump` binary object gap | Required alongside Option 1 or Option 2 before any Production cutover |

---

## 3. Target Encryption, Retention, RTO & RPO Policy (Before Production Release)

- **Encryption at rest:** AES-256 (CBC+PBKDF2 or GCM) with key stored strictly outside Git and outside the backup storage bucket (`0600` permissions or KMS).
- **Retention:** Minimum 7 daily + 4 weekly encrypted snapshots (plus PITR if Pro+PITR is approved).
- **Target RPO:** `<= 15 minutes` (with PITR) or `<= 1 hour` pre-migration checkpoint snapshot (mandatory Checkpoint B2 immediately prior to any Production DDL).
- **Target RTO:** `<= 30 minutes` verified by an isolated PostgreSQL 17.12 restore drill before Production release approval.

---

## 4. Production Release Gate

- **Production Backup & Restore Readiness:** **BLOCKED**
- **Production Release Decision:** **NO-GO**
