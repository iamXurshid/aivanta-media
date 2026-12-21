# Video Pipeline Classification, Recovery Mechanism & ElevenLabs Fallback Guide

Date: 2026-12-21 (Tashkent, UTC+5)

## 1. Production `video_jobs` Classification (Read-Only Audit)

Total rows in `public.video_jobs`: **112** (`public.video_generation_batches`: **0** rows).

| Status | Count | Attempts | Has Script | Has Video URL | Has Error | Created Window (Tashkent, UTC+5) | Assessment |
|---|---:|---:|---|---|---|---|---|
| `queued` | **87** | 0 | No | No | No | 2026-12-16 09:30:16 – 09:31:11 | Bulk-enqueued in 55 seconds; never attempted because `.github/workflows/video-automation.yml` was removed on 2026-12-18 (commit `58331eb`). Do **not** delete or blindly retry all 87 at once. |
| `rendered` | **24** | 1 (20), 2 (3), 3 (1) | Yes | Yes | No | 2026-12-15 09:52:43 – 2026-12-16 09:30:16 | Completed renders with script and video URL. |
| `partial_failed` | **1** | 2 | Yes | Yes | No | 2026-12-15 09:52:43 | Rendered asset exists; failed on one or more downstream social publications. |

## 2. Safe Recovery Mechanism (Disabled by Default)

To restore controlled processing of queued `video_jobs` **without** re-enabling automatic newsroom cron or blind bulk retries:

1. Review `docs/operations/video-automation-recovery.workflow.yml.template`.
2. When explicitly approved by the owner, copy it to `.github/workflows/video-automation-recovery.yml`.
3. Trigger it manually via **Actions -> AIVANTA Video Queue Recovery (Manual)** with:
   - `max_jobs`: start with `1` (canary) before increasing.
   - `dry_run`: `true` first to verify queue selection without rendering or spending API quota.
   - `publish_social`: stays `false` by default so nothing posts to real customer accounts.

## 3. ElevenLabs Missing-Key Fallback & Configuration Guide

`automation/video-render-worker.mjs` uses ElevenLabs for AI narration when `narration_script` is present.

### Option A — Configure ElevenLabs (Recommended for AI Voiceover)
Add the following repository / Netlify secrets (never commit secret values):
- `ELEVENLABS_API_KEY`: ElevenLabs API key with Text-to-Speech access.
- `AIVANTA_VOICE_ID`: ElevenLabs voice ID to use for narration.
- `AIVANTA_TTS_MODEL` (optional): defaults to `eleven_multilingual_v2`.

### Option B — Controlled Silent/Original-Audio Fallback (No ElevenLabs Key)
If `ELEVENLABS_API_KEY` or `AIVANTA_VOICE_ID` is not yet configured:
- By default, `resolveVoiceoverMode()` fails fast with an explicit error naming the missing variables (no silent degradation).
- To explicitly allow rendering with original scene audio and/or background music only (skipping AI narration), set:
  `AIVANTA_ALLOW_SILENT_VOICEOVER_FALLBACK=true`
