# Production migration-history reconciliation

Audit date: 2026-12-26  
Environment: production Supabase project (read-only inspection)

## Inventory

- Supabase reports **26 applied migration-history rows**.
- Current `main` contains **61 SQL files** under `supabase/migrations/`.
- **25 applied rows** can be associated with a repository migration by matching the migration name (or, for three ACL entries, the embedded original filename).
- Of those 25 associations, **22 have a different applied version timestamp than the current repository filename**; only 3 timestamps match exactly.
- **36 repository migration files** have no corresponding applied history row by name.
- One applied history row has no corresponding SQL file in the repository:
  - version: `20261223092654`
  - name: `backup_social_tokens_before_encryption_recovery_20261223`

These are history comparisons, not proof that the corresponding schema changes are absent or present. Some older files may have been applied manually, superseded, or intentionally left unused. A migration name match also does not prove that the applied SQL body is byte-for-byte identical to the current repository file.

## Applied rows with version/name drift

The following examples show why a blind `supabase db push` is unsafe. The database records one version while the repository file uses another:

| Production version | Repository migration file |
|---|---|
| `20261220152644` | `202612200003_atomic_draft_submission.sql` |
| `20261220152812` | `202612200001_meta_oauth_states.sql` |
| `20261220153400` | `202612200004_restrict_workspace_table_grants.sql` |
| `20261222072143` | `202612220001_grant_social_posts_media_thumbnail_url.sql` |
| `20261222072148` | `202612220002_revoke_truncate_anon_authenticated.sql` |
| `20261222072153` | `202612220003_restrict_aivanta_client_workspace_execute.sql` |
| `20261223020452` | `202612220004_workspace_plan_usage_enforcement.sql` |
| `20261223020458` | `202612220005_atomic_brand_quota.sql` |
| `20261223020504` | `202612220006_release_confirmed_failed_usage.sql` |
| `20261223020513` | `202612220011_admin_subscription_activation.sql` |
| `20261223020519` | `202612220012_multi_provider_payments.sql` |
| `20261223020524` | `202612220013_click_prepare_idempotency.sql` |
| `20261223020530` | `202612220014_one_pending_payment_per_workspace.sql` |
| `20261223020535` | `202612220015_payment_reconciliation_incidents.sql` |
| `20261223020540` | `202612220016_payment_statement_imports.sql` |
| `20261223020546` | `202612220017_click_cancel_transaction_safety.sql` |
| `20261223020553` | `202612230001_subscription_expiry_and_renewal.sql` |
| `20261223020559` | `202612230002_subscription_cancellation_retention.sql` |
| `20261224071221` | `202612240001_creative_user_media_uploads.sql` |
| `20261225054352` | `20261225110000_free_plan_brand_onboarding.sql` |
| `20261225054357` | `20261225120000_free_plan_lifecycle_guard.sql` |
| `20261225054403` | `20261225130000_free_brand_logo_asset.sql` |

Three other applied names contain the full historical source filename:
- `20261222072143 / 202612220001_grant_social_posts_media_thumbnail_url`
- `20261222072148 / 202612220002_revoke_truncate_anon_authenticated`
- `20261222072153 / 202612220003_restrict_aivanta_client_workspace_execute`

Their repository files exist, but exact applied SQL content parity is not established by the migration-history table.

## Orphaned backup migration

The orphaned migration name refers to a token-recovery backup. A separate read-only production audit found one row in `public.video_platform_tokens`, associated with YouTube. Token values were not read. The table has RLS enabled, no client-role SELECT/INSERT privileges, and service-role-only access.

The backup's exact purpose and retention requirement remain unconfirmed. Do not drop the table, delete the row, rewrite migration history, or recreate the migration from assumptions.

### Follow-up source investigation (read-only)

- Reviewed the historical `video_platform_tokens.sql` source file on five relevant repository branches (`feat/marketing-os-foundation`, `feat/multi-platform-publishing-adapters`, `feat/all-social-oauth-connections`, `feat/social-token-refresh-engine`, and `feat/production-stability-quality-2`). All contain the same original service-role-only table definition and comment: private OAuth token cache, RLS enabled, intentionally no anon/authenticated policies. These are bootstrap SQL files in the repository root, not the missing backup migration.
- The historical bootstrap definition covers Instagram/TikTok/Facebook/LinkedIn/Threads/X. The current production table has since been extended with YouTube and channel metadata (`channel_id`, `channel_title`, `channel_url`, `connected_by`). This demonstrates schema drift beyond the original bootstrap file.
- A catalog-only search for public table names containing `backup` or `token` found only `video_platform_tokens`; no separately named backup table currently exists in `public`.
- A metadata-only row count found one `youtube` row in `video_platform_tokens`; no token values, ciphertext, channel identifiers, or user identifiers were selected.
- The encryption rollout documentation instructs operators to take and verify a restorable backup of `video_platform_tokens` before running the dry-run/apply encryption script. It explicitly says the script covers the live token table. This is relevant operational context, but does not establish that the orphan migration row created a backup or where any backup artifact was stored.
- GitHub commit/code searches did not locate the orphan migration source or an associated backup artifact in the repository.

**Conclusion:** the current evidence is insufficient to reconstruct the orphan migration. It may refer to a temporary backup step or external backup artifact, but that remains unproven. The only safe next source is the operator's original Supabase SQL Editor/deployment history or verified external backup records. Keep the production row/table untouched and do not fabricate a replacement migration.

## Safe next steps

1. Obtain owner confirmation of the orphan backup's purpose and retention.
2. Compare the live production schema and object definitions against the 36 repository migrations absent from history; classify each as applied manually, superseded, intentionally unused, or genuinely pending.
3. For all 22 version/name mismatches, recover the exact historical SQL or deployment artifact and prove content parity before considering migration-history repair.
4. Only after a reviewed reconciliation plan, decide whether to use Supabase migration repair or a carefully scoped forward migration. Do not replay old SQL just to make history look aligned.

## Relationship to ACL remediation

PR #242 contains two forward-only ACL migrations with PostgreSQL 17 integration tests and rollback scripts. They have **not** been applied to production or staging. The migrations should remain unmerged/unapplied until their tests pass and the production migration-history risks above are resolved.
