"use strict";

const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.GEMINI_API_KEY = "gemini-test";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

let membershipAllowed = true;
const accountQueries = [];
global.fetch = async input => {
  const url = String(input);
  if (url.includes("/auth/v1/user")) {
    return new Response(JSON.stringify({ id: "admin-1" }), { status: 200 });
  }
  if (url.includes("/rest/v1/workspace_clients?id=eq.client-1")) {
    return new Response(JSON.stringify([{ id: "client-1", workspace_id: "workspace-1", status: "active" }]), { status: 200 });
  }
  if (url.includes("/rest/v1/workspace_members?workspace_id=eq.workspace-1")) {
    return new Response(JSON.stringify(membershipAllowed ? [{ role: "owner" }] : []), { status: 200 });
  }
  if (url.includes("/rest/v1/social_accounts?")) {
    if (url.includes("select=id,platform,status")) accountQueries.push(url);
    const rows = ["telegram", "youtube", "x", "threads", "facebook", "instagram", "tiktok"].map((platform, index) => ({ id: "account-" + index, platform, status: "connected" }));
    return new Response(JSON.stringify(rows), { status: 200 });
  }
  if (url.includes("/rest/v1/")) return new Response("[]", { status: 200 });
  throw new Error("Unexpected test fetch: " + url);
};

const { handler } = require("../netlify/functions/marketing-readiness");

async function invoke() {
  return handler({ httpMethod: "GET", headers: { authorization: "Bearer session-test" }, queryStringParameters: { client_id: "client-1" } });
}

(async () => {
  const ready = await invoke();
  assert.ok(accountQueries.length >= 2);
  assert.ok(accountQueries.every(url => url.includes("client_id=eq.client-1")), "account health queries must be scoped to the selected client");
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

  membershipAllowed = false;
  const denied = await invoke();
  assert.equal(denied.statusCode, 403);
  membershipAllowed = true;

  const missingClient = await handler({ httpMethod: "GET", headers: { authorization: "Bearer session-test" } });
  assert.equal(missingClient.statusCode, 400);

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
