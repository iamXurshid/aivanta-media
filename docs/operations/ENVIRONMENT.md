# AIVANTA Environment Configuration

Set variables in the Netlify site environment or the relevant GitHub Actions environment. Never commit real values.

## Existing newsroom variables

| Variable | Where | Purpose |
|---|---|---|
| `SUPABASE_URL` | Netlify server | Supabase project URL |
| `SUPABASE_ANON_KEY` or `SUPABASE_PUBLISHABLE_KEY` | Public read function | Public/publishable read access only |
| `SUPABASE_SERVICE_ROLE_KEY` | Netlify server only | Trusted server-side writes; never expose to browser |
| `GEMINI_API_KEY` | Netlify / GitHub Actions server | AI provider access |
| `TELEGRAM_BOT_TOKEN` | Netlify server | Moderation bot |
| `TELEGRAM_CHAT_ID` | Netlify server | Moderation destination |
| `TELEGRAM_ADMIN_IDS` | Netlify server | Authorized moderator IDs |
| `TELEGRAM_WEBHOOK_SECRET` | Netlify server | Telegram webhook verification |
| `AIVANTA_SITE_URL` | Netlify server | Canonical public site URL |

## New Core rollout

No additional secret is required for the initial health endpoint. The Core migration uses the existing Supabase project and Supabase Auth identities.

Future integrations should use separate least-privilege credentials per environment (development, staging, production). Keep provider credentials in server-side secret storage. Do not place secret values in `VITE_*`, `NEXT_PUBLIC_*`, HTML, JavaScript bundles, GitHub commits, logs or database agent configuration.

## Deployment checklist

1. Review the branch and merge only after checks pass.
2. Apply `supabase/migrations/202612150001_aivanta_core.sql` in Supabase SQL Editor.
3. Deploy the Netlify branch preview.
4. Verify `/.netlify/functions/health` returns `ok: true`.
5. Verify existing homepage, article pages, RSS monitor and Telegram moderation still work.
6. Confirm Netlify deploy logs and browser bundles contain no secret values.
