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


## AI Agent Manager
The Agent Manager requires these Netlify server-side variables:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (server functions only; never expose to browser assets)
- `GEMINI_API_KEY` (used only by the scheduled agent worker)
- `AIVANTA_ALLOWED_ORIGIN` (optional; set to the exact deployed origin to restrict API CORS)

Apply migrations in order: Core foundation (`202612150001_aivanta_core.sql`), then Agent Manager (`202612150002_agent_manager.sql`). Run `supabase/bootstrap_owner.sql` once after confirming the intended administrator email.

The scheduled worker checks the queue every five minutes and handles up to three tasks per invocation. Provider usage is captured from Gemini response metadata. Cost values are estimates and require manually configured input/output USD-per-million-token rates per agent.


## Workflow tracking
The scheduled newsroom and video-generation scripts now write managed agent runs and content assets to the AIVANTA Core tables. This requires the Core and Agent Manager migrations plus the owner bootstrap to have been applied. The workflows remain scheduled through GitHub Actions; the Platform Control Center displays their runs after they execute. The social publishing workflow is tracked in the separate PR #2 and is not active merely because these files exist.


## Short-video narration (no cloud TTS billing)
The scheduled video worker uses the locally installed eSpeak NG voice engine on the GitHub Actions runner. It does not require `GOOGLE_TTS_API_KEY`, a Google Cloud billing account, or a separate TTS provider. The default voice is `en-us`; optional `ESPEAK_VOICE`, `ESPEAK_SPEED`, and `ESPEAK_PITCH` environment values can tune it. Local eSpeak NG is more robotic than premium neural voices, but avoids per-character API charges.
