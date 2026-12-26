"use strict";

const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.GEMINI_API_KEY = "gemini-test";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

global.fetch = async input => {
  const url = String(input);
  if (url.includes("/auth/v1/user")) {
    return new Response(JSON.stringify({ id: "admin-1" }), { status: 200 });
  }
  if (url.includes("/rest/v1/workspace_members?user_id=")) {
    return new Response(JSON.stringify([{ role: "owner" }]), { status: 200 });
  }
  if (url.includes("/rest/v1/social_accounts?status=eq.connected")) return new Response(JSON.stringify(["telegram", "youtube", "x", "threads", "facebook", "instagram", "tiktok"].map((platform, index) => ({ id: "account-" + index, platform }))), { status: 200 });
  if (url.includes("/rest/v1/")) return new Response("[]", { status: 200 });
  throw new Error("Unexpected test fetch: " + url);
};

const { handler } = require("../netlify/functions/marketing-readiness");

async function invoke() {
  return handler({ httpMethod: "GET", headers: { authorization: "Bearer session-test" } });
}

(async () => {
  const ready = await invoke();
  assert.equal(ready.statusCode, 200);
  const report = JSON.parse(ready.body);
  assert.equal(report.ok, true);
  assert.equal(report.ai_drafts_configured, true);
  assert.equal(report.publishing_storage_ready, true);
  assert.equal(report.creative_storage_ready, true);
  assert.equal(report.video_pipeline_tables_ready, true);
  assert.equal(report.supported_connected_accounts_count, 7);
  assert.deepEqual(report.supported_publishers, ["telegram", "youtube", "x", "threads", "facebook", "instagram", "tiktok"]);
  assert.deepEqual(report.not_yet_supported_publishers, ["linkedin"]);
  assert.match(report.limitations[1], /Adapter presence does not confirm provider app approval/);
  assert.ok(report.checks.every(item => item.status === "ok"));
  assert.equal(ready.body.includes("service-role-test"), false);

  process.env.GEMINI_API_KEY = "";
  const noGemini = JSON.parse((await invoke()).body);
  assert.equal(noGemini.ai_drafts_configured, false);
  assert.equal(noGemini.publishing_storage_ready, true);

  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = "";
  const noEncryption = JSON.parse((await invoke()).body);
  assert.equal(noEncryption.publishing_storage_ready, false);

  process.stdout.write("Marketing readiness diagnostics tests passed.\\n");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
