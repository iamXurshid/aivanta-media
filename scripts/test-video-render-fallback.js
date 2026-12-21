"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

globalThis.fetch = async () => { throw new Error("Network access forbidden in unit test"); };
process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key-do-not-leak";
const ROOT = path.join(__dirname, "..");

async function main() {
  const mod = await import(pathToFileURL(path.join(ROOT, "automation/video-render-worker.mjs")).href);
  assert.equal(typeof mod.resolveVoiceoverMode, "function");

  // 1. Both key and voice present -> elevenlabs mode
  const rOk = mod.resolveVoiceoverMode({ ELEVENLABS_API_KEY: "test-key", AIVANTA_VOICE_ID: "voice-123" });
  assert.equal(rOk.mode, "elevenlabs");
  assert.deepEqual(rOk.missing, []);

  // 2. Missing both without fallback -> explicit error listing both vars
  const rErrBoth = mod.resolveVoiceoverMode({});
  assert.equal(rErrBoth.mode, "error");
  assert.deepEqual(rErrBoth.missing, ["ELEVENLABS_API_KEY", "AIVANTA_VOICE_ID"]);
  assert.match(rErrBoth.error, /ELEVENLABS_API_KEY/);
  assert.match(rErrBoth.error, /AIVANTA_VOICE_ID/);

  // 3. Missing key only without fallback -> explicit error
  const rErrKey = mod.resolveVoiceoverMode({ AIVANTA_VOICE_ID: "voice-123" });
  assert.equal(rErrKey.mode, "error");
  assert.deepEqual(rErrKey.missing, ["ELEVENLABS_API_KEY"]);

  // 4. Missing key WITH explicit fallback flag -> fallback_no_voiceover mode
  const rFallback = mod.resolveVoiceoverMode({ AIVANTA_ALLOW_SILENT_VOICEOVER_FALLBACK: "true" });
  assert.equal(rFallback.mode, "fallback_no_voiceover");
  assert.match(rFallback.warning, /ELEVENLABS_API_KEY/);

  // 5. Recovery workflow template stays outside .github/workflows and has no active cron schedule
  const tplPath = path.join(ROOT, "docs/operations/video-automation-recovery.workflow.yml.template");
  const tpl = fs.readFileSync(tplPath, "utf8");
  assert.match(tpl, /workflow_dispatch:/);
  assert.doesNotMatch(tpl, /^\s*schedule:/m);
  assert.equal(fs.existsSync(path.join(ROOT, ".github/workflows/video-automation-recovery.yml")), false);

  console.log("PASS: Video render ElevenLabs fallback & manual recovery template tests (5/5)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
