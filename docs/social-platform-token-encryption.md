# Social Platform Token Encryption

The server-side social publishing credential rows in `video_platform_tokens` are now written using the shared AES-256-GCM token envelope. The helper accepts legacy plaintext values temporarily so existing production connections continue to work during rollout.

## Safe rollout

1. Deploy the dual-read / encrypted-write code while the existing `AIVANTA_TOKEN_ENCRYPTION_KEY` remains unchanged. Ensure every runtime executing `automation/social-publish.mjs` or `automation/x-news-publisher.mjs` receives that key through its secret environment; never fall back to plaintext writes if it is missing.
2. Confirm the YouTube analytics, automated publishing, and Facebook/Instagram/TikTok publishing flows work.
3. Take and verify a restorable backup of all affected rows in `video_platform_tokens`.
4. Configure GitHub repository Actions secrets `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `AIVANTA_TOKEN_ENCRYPTION_KEY` (the same current primary key already used by Netlify; do not rotate it). `AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS` is optional and should be set only if a previous key is actively needed. Then run **Actions → AIVANTA Social Token Encryption Dry Run → Run workflow**. This workflow is read-only and cannot apply changes.
5. For a local dry-run, use the production environment variables and run:
   `node scripts/encrypt-social-platform-tokens.mjs`
6. Review the aggregate counts. The script validates/decrypts every non-empty access and refresh token before performing any write.
7. Only after explicit operational approval, run:
   `node scripts/encrypt-social-platform-tokens.mjs --apply`
8. Run dry-run again. It should report zero rows requiring encryption or key rotation.
9. Verify YouTube analytics, scheduled social publishing, and X news publishing again before planning any future key rotation.

## Safety properties

- Dry-run is the default; writes require `--apply`.
- The script is production-origin guarded and refuses an unexpected Supabase project URL.
- It preflights all selected rows before the first write and is safe to rerun after a partial failure.
- Apply uses a compare-and-swap guard on each row's `updated_at` value. OAuth reconnects and token refresh writers also advance `updated_at`; if a row changes after the migration snapshot, the conditional update affects no row and the script stops rather than overwriting newer credentials.
- The migration writes a fresh `updated_at` value and requires exactly one returned row for every update. If an apply stops partway through, rerun dry-run before any retry; already migrated rows are skipped.
- Logs contain aggregate counts only; never token values, ciphertext, or row contents.
- Existing encrypted values are decrypted using the configured primary/previous key ring and re-encrypted with the primary key.
- The temporary plaintext fallback must remain until the production migration is complete and verified. Remove it only in a separate release after all legacy rows are confirmed encrypted.
- This migration covers all rows in `video_platform_tokens` (YouTube, Instagram, TikTok, Facebook, LinkedIn, Threads, and X). It does not change `social_accounts`, `video_jobs`, or any other credential store.
- Do not rotate or replace `AIVANTA_TOKEN_ENCRYPTION_KEY` as part of this rollout.
