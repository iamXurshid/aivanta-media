# AIVANTA social-token encryption key rotation

## Scope

This procedure rotates encrypted credentials in `social_accounts` only. It does not migrate the legacy `video_platform_tokens` table, OAuth application secrets, or other encrypted data stores. Those must be audited separately before retiring any old key.

The existing envelope format remains `v1` (AES-256-GCM). Key rotation is supported through two environment variables:

- `AIVANTA_TOKEN_ENCRYPTION_KEY`: primary key used for all new ciphertext.
- `AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS`: optional previous key accepted only for decryption during migration.

Never paste either value into chat, a pull request, issue, log, or source file.

## Safe deployment sequence

1. Back up the production `social_accounts` table and confirm the backup is restorable.
2. Deploy the dual-key code while the current production key remains the primary key. Do not change the key during this deployment.
3. Generate a new random 32-byte key in a trusted local secret manager or secure terminal (for example, `openssl rand -base64 32`).
4. In every Netlify deploy context that serves the production site, configure the new value as `AIVANTA_TOKEN_ENCRYPTION_KEY` and move the existing value to `AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS`. Set both as secrets. Do not remove the old value yet.
5. Deploy the configuration change and verify a test account can read existing connected credentials and complete an OAuth reconnect. Confirm token refresh still works.
6. Run `node scripts/rotate-social-token-encryption-key.mjs` with the production `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and both key variables. The default is a dry run; it decrypts every eligible row before reporting the number that needs rotation.
7. Review the dry-run result and backup status. Only then run `node scripts/rotate-social-token-encryption-key.mjs --apply`. The script updates only ciphertext columns and is safe to rerun after a partial failure.
8. Run the script again without `--apply`. It should report zero accounts requiring rotation. Verify login, social account status, and token refresh with a controlled test account.
9. Keep the previous key configured for a recovery window. Remove it only after a separate audit confirms no other production table, function, background job, or stored artifact depends on the old key.

## Safety properties

- Decryption tries the primary key first, then the explicitly configured previous key.
- New ciphertext is always encrypted with the primary key.
- The rotation script is production-origin guarded, dry-run by default, and performs a complete decrypt pass before the first write.
- Before writing, the script requires a non-null `updated_at` for every account in scope.
- Each write is compare-and-swap guarded by the row's original `updated_at`; it also updates that timestamp and requires exactly one returned row. If OAuth refresh or another writer changes the row after it was read, rotation stops instead of overwriting the newer credentials. Rerun the dry-run after resolving the concurrent update.
- Logs contain aggregate counts only, never token values, ciphertext, keys, or account identifiers.
- If any row cannot be decrypted, or a row changes during rotation, the script stops safely. Earlier successful rows remain valid under the primary key, so rerunning is safe.
- Do not rotate the key by changing the primary value alone. Without the previous key, existing social account tokens become unreadable.

## Not yet authorized or performed

This code change does not change Netlify environment variables, generate or store a production key, execute a database migration, or run the production rotation. Those steps require a separately reviewed operational window and a verified backup.
