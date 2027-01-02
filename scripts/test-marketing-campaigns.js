"use strict";

const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";

const campaigns = [
  { id: "campaign-1", client_id: "client-1", name: "Spring launch", objective: "Leads", brief: "Offer", start_at: null, end_at: null, status: "active", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
  { id: "campaign-2", client_id: "client-1", name: "Summer", objective: "", brief: "", start_at: null, end_at: null, status: "draft", created_at: "2026-01-02T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" }
];
let lastPatch = null;
let created = null;
let memberRole = "editor";
let auditWrites = 0;
const foreignCampaign = { id: "campaign-foreign", client_id: "client-2", name: "Private campaign", objective: "", brief: "", start_at: null, end_at: null, status: "draft", created_at: "2026-01-03T00:00:00Z", updated_at: "2026-01-03T00:00:00Z" };

global.fetch = async (input, options = {}) => {
  const url = String(input);
  if (url.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
  if (url.includes("/rest/v1/workspace_clients")) {
    const id = new URL(url).searchParams.get("id")?.replace(/^eq\./, "");
    const rows = [
      { id: "client-1", workspace_id: "workspace-1", status: "active" },
      { id: "client-2", workspace_id: "workspace-2", status: "active" }
    ].filter(row => !id || row.id === id);
    return new Response(JSON.stringify(rows), { status: 200 });
  }
  if (url.includes("/rest/v1/workspace_members")) {
    const workspaceId = new URL(url).searchParams.get("workspace_id")?.replace(/^eq\./, "");
    return new Response(JSON.stringify(workspaceId === "workspace-1" ? [{ role: memberRole }] : []), { status: 200 });
  }
  if (url.includes("/rest/v1/marketing_campaigns")) {
    const params = new URL(url).searchParams;
    const clientId = params.get("client_id")?.replace(/^eq\./, "");
    const campaignId = params.get("id")?.replace(/^eq\./, "");
    if (options.method === "POST") {
      created = { id: "campaign-3", client_id: "client-1", ...JSON.parse(options.body) };
      return new Response(JSON.stringify([created]), { status: 201 });
    }
    if (options.method === "PATCH") {
      const current = [...campaigns, foreignCampaign].find(row => row.id === campaignId && row.client_id === clientId);
      if (!current) return new Response("[]", { status: 200 });
      lastPatch = JSON.parse(options.body);
      return new Response(JSON.stringify([{ ...current, ...lastPatch }]), { status: 200 });
    }
    return new Response(JSON.stringify([...campaigns, foreignCampaign].filter(row => !clientId || row.client_id === clientId)), { status: 200 });
  }
  if (url.includes("/rest/v1/marketing_posts")) {
    return new Response(JSON.stringify([
      { id: "post-1", campaign_id: "campaign-1" },
      { id: "post-2", campaign_id: "campaign-1" },
      { id: "post-3", campaign_id: "campaign-2" }
    ]), { status: 200 });
  }
  if (url.includes("/rest/v1/marketing_publications")) {
    return new Response(JSON.stringify([
      { post_id: "post-1", status: "published" },
      { post_id: "post-1", status: "queued" },
      { post_id: "post-2", status: "failed" },
      { post_id: "post-3", status: "awaiting_approval" }
    ]), { status: 200 });
  }
  if (url.includes("/rest/v1/audit_events")) { auditWrites += 1; return new Response("[]", { status: 201 }); }
  throw new Error("Unexpected test fetch: " + url);
};

const { handler } = require("../netlify/functions/marketing-campaigns");

async function invoke(method, body, query = {}) {
  return handler({
    httpMethod: method,
    headers: { authorization: "Bearer session-test" },
    queryStringParameters: query,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

(async () => {
  const listed = await invoke("GET", undefined, { client_id: "client-1" });
  assert.equal(listed.statusCode, 200);
  const rows = JSON.parse(listed.body).campaigns;
  assert.equal(rows[0].post_count, 2);
  assert.equal(rows[0].published_destinations, 1);
  assert.equal(rows[0].queued_destinations, 1);
  assert.equal(rows[0].failed_destinations, 1);
  assert.equal(rows[1].post_count, 1);
  assert.equal(rows[1].queued_destinations, 1);

  const invalidDates = await invoke("POST", { client_id: "client-1", name: "Bad dates", start_at: "2026-05-10", end_at: "2026-05-01" });
  assert.equal(invalidDates.statusCode, 400);

  const createdResponse = await invoke("POST", { client_id: "client-1", name: "Autumn campaign", objective: "Bookings", brief: "Focus on new customers" });
  assert.equal(createdResponse.statusCode, 201);
  assert.equal(created.brief, "Focus on new customers");
  assert.equal(created.status, "draft");

  const paused = await invoke("PATCH", { client_id: "client-1", campaign_id: "campaign-1", status: "paused" });
  assert.equal(paused.statusCode, 200);
  assert.equal(lastPatch.status, "paused");

  campaigns[0].status = "archived";
  const invalidTransition = await invoke("PATCH", { client_id: "client-1", campaign_id: "campaign-1", status: "active" });
  assert.equal(invalidTransition.statusCode, 409);

  const foreignRead = await invoke("GET", undefined, { client_id: "client-2" });
  assert.equal(foreignRead.statusCode, 404, "users must not read campaigns from another workspace");
  const foreignCreate = await invoke("POST", { client_id: "client-2", name: "Unauthorized campaign" });
  assert.equal(foreignCreate.statusCode, 404, "users must not create campaigns in another workspace");
  const auditsBeforeForeignMutation = auditWrites;
  const foreignMutation = await invoke("PATCH", { client_id: "client-1", campaign_id: "campaign-foreign", name: "Hijacked" });
  assert.equal(foreignMutation.statusCode, 404, "a foreign campaign ID must not be mutable through the current client");
  assert.equal(auditWrites, auditsBeforeForeignMutation, "a no-op foreign campaign update must not create a success audit event");
  memberRole = "viewer";
  const viewerWrite = await invoke("POST", { client_id: "client-1", name: "Viewer write attempt" });
  assert.equal(viewerWrite.statusCode, 404, "viewer membership must not grant campaign write access");

  process.stdout.write("Marketing campaign management and workspace isolation tests passed.\\n");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
