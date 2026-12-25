# AIVANTA AI provider cost guard — operator runbook

## What this protects

Every paid Gemini request must reserve estimated USD cost before it calls the provider. Agent Worker, Brand OS, Marketing Content, Brand Strategy, Marketing Copilot, Social AI CRUD and Creative Studio settle reservations using provider-reported token usage after successful responses. A timeout, network failure, HTTP 5xx, missing token metadata, or failed settlement keeps the reservation committed as uncertain until an operator reconciles it.

The database is the source of truth for both workspace budgets and model prices. Do not put price rates in agent configuration or browser code.

## Required configuration

This migration intentionally inserts no default budgets or provider prices. Until both records exist, the agent worker fails closed and does not call Gemini.

1. Confirm the official Gemini model input/output prices and unit (USD per 1,000,000 tokens) from the provider's current pricing page.
2. Decide the workspace monthly AI-provider budget with the workspace owner. Do not infer it from the subscription price.
3. Create a new model-price version in Admin → AI Cost Management using the exact provider/model identifier used by the worker. Never update an existing historical row.
4. Insert or update the workspace budget in `public.workspace_ai_cost_budgets`.
5. Verify the values using a read-only query before enabling agent runs.

The Admin API writes rate versions through transaction-scoped RPCs. It closes the prior open-ended version at the new `effective_from` and inserts a new immutable row. The Admin form accepts a local date/time and converts it to an explicit UTC timestamp. Budget rows remain upserted separately.

Rate windows use `[effective_from, effective_until)`: the start is inclusive and the end is exclusive. A missing end means the version remains open until a later version is created. Database exclusion constraints reject overlapping windows, including concurrent inserts. Runtime lookup returns a rate only when exactly one enabled version is active; missing, disabled, future, expired or ambiguous prices return `NULL` and block provider dispatch.

Do not use old rate-table `ON CONFLICT ... DO UPDATE` examples; historical rate rows must never be overwritten. Example templates (replace every placeholder; never execute them unchanged):

```sql
-- Rate versions are created through the audited Admin API/RPCs.
-- Do not upsert or update an existing historical rate row.
insert into public.workspace_ai_cost_budgets (workspace_id, monthly_budget_usd, enabled)
values ('<WORKSPACE_UUID>', <APPROVED_MONTHLY_BUDGET_USD>, true)
on conflict (workspace_id) do update set
  monthly_budget_usd = excluded.monthly_budget_usd,
  enabled = excluded.enabled,
  updated_at = now();
```

Apply the migration and test these statements only in an isolated Supabase test project first. Do not paste provider secrets into SQL or GitHub.

## Creative Studio Gemini model rates

Creative Studio's direct Gemini calls are guarded by the same workspace budget ledger:
- Image generation uses the configured `AIVANTA_IMAGE_MODEL` (default `gemini-3.1-flash-image`). The current official Gemini Developer API Standard price is $0.50 input and $60 image output per 1M tokens. For the default model, configure a conservative output cap of 2,520 tokens to cover the documented 4K image size. This yields a worst-case image-output reserve of about $0.1512 before the 25% safety margin and prompt input.
- Video storyboard planning uses `AIVANTA_STRATEGY_MODEL` (default `gemini-3.8-flash`). Standard pricing is $0.75 input and $3.75 output per 1M tokens through December 31, 2026; it doubles to $1.50 / $7.50 on January 1, 2027. Update the model rate catalog before that date if this model remains in use.

These are published Standard prices, not an assumption about the account's free/paid tier or negotiated discounts. Confirm the actual billing tier and any pricing changes before saving rates. The image model's output price is set to the image-token rate; the cost ledger intentionally errs on the safe side if the response combines image and text output tokens.

Official references:
- Gemini Developer API pricing: https://ai.google.dev/gemini-api/docs/pricing
- Gemini 3.1 Flash Image token counts by resolution: https://docs.cloud.google.com/gemini/platform/models/gemini/3-1-flash-image

ElevenLabs Image & Video generation is protected by a separate exact-tuple credit-to-USD reservation guard described below. It is not priced as Gemini tokens. Every enabled model/resolution/duration/audio tuple must be configured from the actual workspace billing basis; a missing tuple blocks paid dispatch.

The optional OpenAI Images fallback in PR #99 is intentionally not included here. It is per-image billed and requires its own exact model/size/quality rate catalog, USD reservation and settlement before `OPENAI_API_KEY` or `AIVANTA_IMAGE_PROVIDER=openai` is enabled. Keep PR #99 Draft until that guard is implemented and verified.

## Legacy Newsroom scripts — excluded from Marketing OS release

The article-driven Newsroom scripts `automation/newsroom.mjs` and `automation/video-pipeline.mjs` still contain direct Gemini/TTS calls and are not part of the current Marketing OS cost-guard scope. The Newsroom product was postponed during the product pivot. Do not enable or schedule these scripts for production until they are separately migrated to the shared USD cost guard. Before release, verify that no external scheduler or manual automation is invoking them.

## Reconciliation

Inspect current-period events:

```sql
select workspace_id, reference_key, provider, model, reserved_usd, actual_usd,
       status, error_code, rate_catalog, rate_version_id, created_at, updated_at
from public.workspace_ai_cost_events
where period_start = date_trunc('month', now())
order by created_at desc;
```

- `reserved`: provider request may be in flight or worker stopped before recording an outcome.
- `uncertain`: provider may have processed/billed the request; keep the reservation until provider usage is verified.
- `settled`: actual provider-reported usage and cost were recorded.
- `released`: only use when a definitive provider rejection proves no generation charge occurred.

Do not manually release an uncertain event based only on a timeout or missing response. Use verified provider usage to settle it, or verified evidence of no charge to release it.

## Current scope and release gates

The current implementation covers:
- Scheduled Gemini `agent-worker` calls.
- Brand OS and Marketing Content Gemini generation.
- Brand Strategy section and full-strategy generation, including model fallback.
- Marketing Copilot analysis.
- Social AI CRUD draft, edit, account-display and media-metadata generation.
- Creative Studio Gemini image generation and video-storyboard planning.
- ElevenLabs Image & Video scene generation from both direct Creative Studio submissions and the scheduled video batch worker.
- ElevenLabs TTS voiceover generation in the final MP4 worker.
- GitHub Actions runner minutes used by FFmpeg final rendering, with a separate cost reference for every retry.
- Admin-only workspace budget, Gemini model-rate, ElevenLabs video/TTS-rate and render-rate configuration, plus reconciliation of uncertain provider charges.

The guard does **not** invent default prices, configure workspace budgets automatically, or guarantee a final provider invoice amount where the provider response omits it. Ambiguous charges remain reserved until verified reconciliation. The code and CI tests do not activate provider billing, apply production migrations, or deploy the site.


## ElevenLabs video credit-to-USD guard

Creative Studio video-scene submissions use ElevenLabs Image & Video credits, not Gemini tokens. The API create/status response does not provide a definitive billed credit amount. The guard therefore requires an exact administrator-configured rate tuple and keeps accepted or ambiguous submissions as `uncertain` until provider billing is checked.

1. Confirm the actual ElevenLabs workspace plan and credit conversion (subscription allowance, PAYG, or enterprise terms).
2. In the ElevenLabs UI, use the generation settings to view the displayed credit charge for the exact model, resolution, duration and audio setting.
3. Convert that displayed credit amount to a conservative USD estimate using the actual workspace's effective credit value. Do not use another plan's list-price ratio or infer video credit prices from TTS.
4. Configure the exact tuple in `public.elevenlabs_video_cost_rates`. Example only — replace every placeholder with values verified for your account:

```sql
-- Create each rate version through Admin → AI Cost Management.
-- Do not use ON CONFLICT to update historical rate rows.
```

5. Configure each supported duration separately. No wildcard or fallback rate is used. Missing exact tuples block the provider request.
6. After a provider submission is accepted, its estimate remains committed as uncertain. A provider-confirmed terminal failure releases it because ElevenLabs documents that failed generations are not charged. A completed generation stays uncertain until an administrator verifies the actual charge and reconciles the event in the AI cost management API using action `settle_video_event` and reference key `creative-video-scene:<job-id>`.
7. Never reconcile from the estimate alone. Use the actual billed amount from the provider account.

The final montage step uses local FFmpeg. It is not a paid ElevenLabs generation request, but its GitHub Actions runner-minute cost is metered separately below.

Official provider references:
- Image & Video API lifecycle and credit pricing: https://elevenlabs.io/docs/eleven-api/guides/cookbooks/image-and-video
- Image & Video plan / account pricing: https://elevenlabs.io/pricing
- API availability and plan requirements: https://elevenlabs.io/docs/overview/capabilities/image-video


## Complete video pipeline cost guard

The ElevenLabs scene-generation guard also applies to the scheduled video batch worker. Batch jobs use the same exact model/resolution/duration/audio rate tuple and reserve workspace budget before the paid API request. A missing tuple blocks the batch before provider dispatch.

### ElevenLabs final-render voiceover (TTS)

The final MP4 worker can generate narration through ElevenLabs Text-to-Speech. This is a separate paid API from Image & Video generation and is now guarded independently.

- Configure an exact (model, output_format) rate in public.elevenlabs_tts_cost_rates through Admin → AI Cost Management.
- Enter the verified account-specific USD amount per 1,000 characters and billing basis. No default price is seeded.
- The worker reserves the character-based estimate plus a 25% safety margin before the first TTS request.
- ElevenLabs TTS responses do not provide a verified final USD invoice amount. The event stays uncertain until an administrator checks the actual provider usage/billing record and reconciles the exact event.
- If a request is rejected before any billable audio is returned, the reservation can be released. Ambiguous outcomes and partial multi-chunk successes remain reserved.

### FFmpeg / GitHub Actions render infrastructure

FFmpeg is local open-source processing, not a paid ElevenLabs generation. The final MP4 worker runs on GitHub Actions, where runner-minute billing depends on the repository visibility, account plan, included allowance and runner class.

- Configure an exact (runner_label, render_mode) rate in public.video_render_cost_rates.
- Set USD per runner minute from the actual GitHub billing plan. A zero rate is valid only when included minutes have been verified.
- Set the runner-minutes-per-output-minute multiplier from measured AIVANTA render benchmarks; do not guess it.
- The worker reserves the computed render estimate before FFmpeg work. Billable runner usage stays uncertain until reconciled against GitHub Actions billing. Failed renders may still consume runner minutes and are not automatically released. Stale-job recovery checks every render and TTS cost event for that job across all attempts; any reserved, uncertain or settled event (or a failed cost-history lookup) blocks automatic requeue and requires manual reconciliation. Requeue is allowed only when no prior cost event exists or every prior event is definitively released.
- Render retries receive distinct cost references so every attempt is accounted for separately.

### Migration and rollout

Apply `20261224150103_video_render_cost_rates.sql` after the workspace cost guard and ElevenLabs video rate migrations, then apply `20261225140000_effective_dated_ai_cost_rates.sql`, `20261225140100_move_btree_gist_to_extensions.sql` and `20261225140200_enforce_immutable_rate_history.sql` and `20261225140300_link_cost_events_to_rate_versions.sql`, in the approved environment only. Configure all required exact rates before enabling paid video generation or final rendering. No production data or provider prices are seeded by this change.


## Required migration order

Apply these migrations in timestamp order in an approved isolated staging environment first:

1. `20261224150100_workspace_ai_cost_guard.sql` — workspace monthly USD budgets, provider model rates, reservation/settlement ledger and RPCs.
2. `20261224150101_ai_cost_settlement_serialization.sql` — serializes reservations and settlements on the workspace budget row.
3. `20261224150102_elevenlabs_video_cost_rates.sql` — exact ElevenLabs Image & Video rate tuples and verified-failure release RPC.
4. `20261224150103_video_render_cost_rates.sql` — ElevenLabs TTS and GitHub Actions render rate catalogs and lookup RPCs.
5. `20261225140000_effective_dated_ai_cost_rates.sql` — UTC rate windows, overlap protection, atomic version saves and time-aware lookups.
6. `20261225140100_move_btree_gist_to_extensions.sql` — keeps the GiST support extension outside the exposed public schema.
7. `20261225140200_enforce_immutable_rate_history.sql` — append-only trigger guards; only closing an open version once is allowed.
8. `20261225140300_link_cost_events_to_rate_versions.sql` — records the immutable rate catalog and version ID on every new cost reservation; validates the selected version is active before budget reservation.

Do not apply only migration `20261224150103`. Review and apply the complete dependency chain on the selected branch, together with any earlier unapplied migrations in timestamp order.

## Final staging acceptance checklist

- [ ] Apply migrations `20261224150100`–`20261224150103`, `20261225140000`–`20261225140300` to isolated staging in timestamp order; confirm all RPCs, effective windows, exclusion constraints and cost-event rate-version linkage exist.
- [ ] Configure a monthly workspace USD budget and exact Gemini model rates for every active model in Agent Worker, Brand OS, Marketing Content, Brand Strategy, Marketing Copilot, Social AI CRUD and Creative Studio, using the account's actual billing tier.
- [ ] Configure every enabled ElevenLabs video tuple (model, resolution, duration, audio flag) from the workspace's displayed credit charge and effective credit-to-USD conversion.
- [ ] Configure TTS (model, output format) USD/1,000 characters from the actual account billing basis.
- [ ] Configure the exact GitHub Actions runner label and render mode; enter measured runner minutes per output minute. Use zero only after confirming included minutes.
- [ ] Test effective-window boundaries: exact start is active; exact end is expired; future and expired rates are blocked; UTC midnight transitions work.
- [ ] Test overlapping rate versions are rejected under concurrent transactions; gaps, disabled rows and ambiguous lookup results fail closed.
- [ ] Test a successful Gemini request and verify settlement against provider-reported usage.
- [ ] Test duplicate idempotency keys, concurrent reservations at the workspace budget boundary, exhausted budget, and missing/disabled rates.
- [ ] Test provider 4xx rejection releases only the pre-dispatch reservation; timeout, network failure, 5xx and missing usage metadata remain uncertain.
- [ ] Test direct and batch ElevenLabs video submissions; accepted/ambiguous jobs remain uncertain, and only a provider-confirmed terminal failure releases the reservation.
- [ ] Test TTS partial multi-chunk failure and verify the paid/ambiguous portion remains reserved.
- [ ] Test FFmpeg render failure and retry; each attempt has its own cost reference and runner-minute estimate.
- [ ] Reconcile only with provider-verified actual USD/token usage; confirm active reservations cannot be reconciled early.
- [ ] Verify admin-only access, audit events, and `Cache-Control: no-store` on sensitive responses.
- [ ] Confirm the legacy Newsroom scripts are not invoked by external schedules; keep them out of production until separately cost-guarded.

Production release remains a separate approval: staging acceptance, provider account verification, real rates, budgets, callbacks/secrets, migration review and rollback plan must all be confirmed before production changes.
