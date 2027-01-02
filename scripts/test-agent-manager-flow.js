"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key-do-not-leak";
process.env.SUPABASE_ANON_KEY = "test-anon-key";

const ROOT = path.join(__dirname, "..");
const manager = require("../netlify/functions/agent-manager");

async function main() {
  const agents = new Map();
  const runs = new Map();
  const audits = [];
  let seq = 1;

  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    const method = (init.method || "GET").toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    const jsonRes = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

    if (url.includes("/auth/v1/user")) {
      return jsonRes({ id: "user-admin-1", email: "admin@aivanta.test", role: "authenticated" });
    }
    const p = url.replace(process.env.SUPABASE_URL + "/rest/v1/", "");
    if (p.startsWith("admin_users?")) {
      return jsonRes([{ user_id: "user-admin-1" }]);
    }
    if (p.startsWith("user_profiles?")) {
      return jsonRes([{ id: "user-admin-1", role: "admin" }]);
    }
    if (p.startsWith("workspace_members?")) {
      return jsonRes(p.includes("workspace_id=eq.ws-1") ? [{ role: "owner" }] : []);
    }
    if (p.startsWith("workspace_subscriptions?")) {
      return jsonRes([{ plan_id: "business", status: "active", grace_period_end: null }]);
    }
    if (p.startsWith("audit_events") && method === "POST") {
      audits.push(body);
      return jsonRes([{ id: "aud-" + audits.length }], 201);
    }
    if (p === "ai_agents" && method === "POST") {
      const id = "agent-" + (seq++);
      const row = { id, ...body, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      agents.set(id, row);
      return jsonRes([row], 201);
    }
    if (p.startsWith("ai_agents?") && method === "GET") {
      const m = p.match(/[?&]id=eq\.([^&]+)/);
      if (m) {
        const found = agents.get(decodeURIComponent(m[1]));
        return jsonRes(found ? [found] : []);
      }
      return jsonRes([...agents.values()]);
    }
    if (p.startsWith("ai_agents?") && method === "PATCH") {
      const m = p.match(/id=eq\.([^&]+)/);
      const id = m ? decodeURIComponent(m[1]) : "";
      const existing = agents.get(id);
      if (!existing) return jsonRes([]);
      const updated = { ...existing, ...body };
      agents.set(id, updated);
      return jsonRes([updated]);
    }
    if (p === "agent_runs" && method === "POST") {
      const id = "run-" + (seq++);
      const row = { id, ...body, created_at: new Date().toISOString() };
      runs.set(id, row);
      return jsonRes([row], 201);
    }
    if (p.startsWith("agent_runs?") && method === "GET") {
      const m = p.match(/id=eq\.([^&]+)/);
      if (m) {
        const found = runs.get(decodeURIComponent(m[1]));
        return jsonRes(found ? [found] : []);
      }
      return jsonRes([...runs.values()]);
    }
    if (p.startsWith("agent_runs?") && method === "PATCH") {
      const m = p.match(/id=eq\.([^&]+)/);
      const id = m ? decodeURIComponent(m[1]) : "";
      const existing = runs.get(id);
      if (!existing) return jsonRes([]);
      if (p.includes("status=in.(queued,running)") && !["queued", "running"].includes(existing.status)) {
        return jsonRes([]);
      }
      const updated = { ...existing, ...body };
      runs.set(id, updated);
      return jsonRes([updated]);
    }
    throw new Error("Unexpected fetch: " + method + " " + url);
  };

  const authHeaders = { Authorization: "Bearer valid-admin-jwt", "Content-Type": "application/json" };

  // 1. Create agent
  const rCreate = await manager.handler({
    httpMethod: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      action: "create_agent",
      workspace_id: "ws-1",
      name: "Social Distribution Agent",
      agent_key: "social-distribution-test",
      module: "distribution",
      provider: "gemini",
      model: "gemini-3.8-flash",
      description: "Test agent"
    })
  }, {});
  assert.equal(rCreate.statusCode, 201);
  const created = JSON.parse(rCreate.body).agent;
  assert.equal(created.model, "gemini-3.8-flash");
  assert.equal(created.status, "active");

  // 1b. Workspace agent reads require a matching membership
  const rListAgents = await manager.handler({
    httpMethod: "GET",
    headers: authHeaders,
    queryStringParameters: { resource: "agents", workspace_id: "ws-1" }
  }, {});
  assert.equal(rListAgents.statusCode, 200);
  assert.equal(JSON.parse(rListAgents.body).agents.length, 1);
  const rForeignAgents = await manager.handler({
    httpMethod: "GET",
    headers: authHeaders,
    queryStringParameters: { resource: "agents", workspace_id: "ws-other" }
  }, {});
  assert.equal(rForeignAgents.statusCode, 403);

  // 1c. Every AI-agent mutation is scoped to an owner/admin workspace membership.
  agents.set("agent-foreign", {
    id: "agent-foreign", workspace_id: "ws-other", name: "Foreign agent",
    agent_key: "foreign", module: "studio", provider: "gemini",
    model: "gemini-3.8-flash", status: "active", max_retries: 2
  });
  runs.set("run-foreign", {
    id: "run-foreign", workspace_id: "ws-other", agent_id: "agent-foreign",
    status: "queued", attempts: 1, max_attempts: 3
  });
  const rForeignCreate = await manager.handler({
    httpMethod: "POST", headers: authHeaders,
    body: JSON.stringify({
      action: "create_agent", workspace_id: "ws-other", name: "Foreign",
      agent_key: "foreign-new", module: "studio"
    })
  }, {});
  assert.equal(rForeignCreate.statusCode, 403);
  const rForeignEdit = await manager.handler({
    httpMethod: "PATCH", headers: authHeaders,
    body: JSON.stringify({ action: "update_agent", id: "agent-foreign", name: "Hacked" })
  }, {});
  assert.equal(rForeignEdit.statusCode, 403);
  assert.equal(agents.get("agent-foreign").name, "Foreign agent");
  const rForeignEnqueue = await manager.handler({
    httpMethod: "POST", headers: authHeaders,
    body: JSON.stringify({ action: "enqueue_run", agent_id: "agent-foreign", prompt: "Run on foreign workspace" })
  }, {});
  assert.equal(rForeignEnqueue.statusCode, 403);
  assert.equal([...runs.values()].filter(run => run.agent_id === "agent-foreign").length, 1);
  const rForeignCancel = await manager.handler({
    httpMethod: "PATCH", headers: authHeaders,
    body: JSON.stringify({ action: "cancel_run", run_id: "run-foreign" })
  }, {});
  assert.equal(rForeignCancel.statusCode, 403);
  assert.equal(runs.get("run-foreign").status, "queued");

  // Unsupported providers must be rejected before a queued run can reach the Gemini-only worker.
  agents.set("agent-platform-provider", {
    id: "agent-platform-provider", workspace_id: "ws-1", name: "Platform provider",
    agent_key: "platform-provider", module: "distribution", provider: "platform-api",
    model: "native-platform-apis", status: "active", max_retries: 2
  });
  const runsBeforeUnsupported = runs.size;
  const rUnsupportedProvider = await manager.handler({
    httpMethod: "POST", headers: authHeaders,
    body: JSON.stringify({ action: "enqueue_run", agent_id: "agent-platform-provider", prompt: "Do not queue this" })
  }, {});
  assert.equal(rUnsupportedProvider.statusCode, 409);
  assert.equal(JSON.parse(rUnsupportedProvider.body).code, "AGENT_PROVIDER_NOT_SUPPORTED");
  assert.equal(runs.size, runsBeforeUnsupported, "unsupported provider must not create an unprocessable run");

  // 2. Edit agent & verify custom/gemini-3.8-flash model persistence
  const rEdit = await manager.handler({
    httpMethod: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({
      action: "update_agent",
      id: created.id,
      name: "Social Distribution Agent v2",
      model: "gemini-3.8-flash"
    })
  }, {});
  assert.equal(rEdit.statusCode, 200);
  const edited = JSON.parse(rEdit.body).agent;
  assert.equal(edited.name, "Social Distribution Agent v2");
  assert.equal(edited.model, "gemini-3.8-flash");

  // 3. Verify agents.html & agents.js preserve gemini-3.8-flash and unknown stored models
  const agentWorker = fs.readFileSync(path.join(ROOT, "netlify/functions/agent-worker.js"), "utf8");
  assert.ok(agentWorker.includes("&started_at=eq.${encodeURIComponent(startedAt)}"), "worker updates must include the claimed attempt timestamp");
  assert.match(agentWorker, /if \(!id \|\| !startedAt\)/, "updates must reject missing attempt tokens");
  assert.match(agentWorker, /prefer: "return=representation"/);
  assert.match(agentWorker, /if \(!persisted\) return/);
  assert.match(agentWorker, /await updateRun\(claim\.run\.id, claim\.run\.started_at, \{/);

  const agentsHtml = fs.readFileSync(path.join(ROOT, "agents.html"), "utf8");
  const agentsJs = fs.readFileSync(path.join(ROOT, "agents.js"), "utf8");
  assert.match(agentsHtml, /value="gemini-3.8-flash"/);
  assert.match(agentsJs, /new Option\(storedModel,\s*storedModel\)/);

  // 4. Enqueue run on active agent
  const rRun = await manager.handler({
    httpMethod: "POST",
    headers: authHeaders,
    body: JSON.stringify({ action: "enqueue_run", agent_id: created.id, prompt: "Draft launch summary" })
  }, {});
  assert.equal(rRun.statusCode, 202);
  const queuedRun = JSON.parse(rRun.body).run;
  assert.equal(queuedRun.status, "queued");

  // 5. Cancel queued run
  const rCancel = await manager.handler({
    httpMethod: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ action: "cancel_run", run_id: queuedRun.id })
  }, {});
  assert.equal(rCancel.statusCode, 200);
  assert.equal(JSON.parse(rCancel.body).run.status, "cancelled");

  // 6. Cancelling already-cancelled run fails with 409
  const rCancelAgain = await manager.handler({
    httpMethod: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ action: "cancel_run", run_id: queuedRun.id })
  }, {});
  assert.equal(rCancelAgain.statusCode, 409);

  // 7. Cancelling missing run fails with 404
  const rCancelMissing = await manager.handler({
    httpMethod: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ action: "cancel_run", run_id: "non-existent-run" })
  }, {});
  assert.equal(rCancelMissing.statusCode, 404);

  // 8. Pause agent -> enqueue_run rejected with 409
  const rPause = await manager.handler({
    httpMethod: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ action: "update_agent", id: created.id, status: "paused" })
  }, {});
  assert.equal(rPause.statusCode, 200);
  const rRunPaused = await manager.handler({
    httpMethod: "POST",
    headers: authHeaders,
    body: JSON.stringify({ action: "enqueue_run", agent_id: created.id, prompt: "Should fail" })
  }, {});
  assert.equal(rRunPaused.statusCode, 409);

  // 9. Cover all 9 previously-failing Telegram unsupported-platform jobs in one batch
  const nineJobPreload = [
    "const rpcCalls = []; let telegramSends = 0; const pubs = new Map();",
    "const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });",
    "const jobs = Array.from({ length: 9 }, (_, i) => ({ id: '00000000-0000-4000-8000-00000000000' + (i + 1), article_id: 'a-' + (i + 1), video_url: 'https://cdn.example/v' + i + '.mp4', script: { title: 'T' + i, caption: 'C' + i }, status: 'partial_failed' }));",
    "globalThis.fetch = async (url, opts = {}) => {",
    "  url = String(url); const m = (opts.method || 'GET').toUpperCase();",
    "  if (url.startsWith('https://cdn.example/')) return new Response(new Uint8Array([1,2,3]), { status: 200 });",
    "  if (url.startsWith('https://api.telegram.org/')) { telegramSends++; return json({ ok: true, result: { message_id: 100 + telegramSends } }); }",
    "  const p = url.replace('https://jmeiqyktdzbrcbbrbdtl.supabase.co/rest/v1/', '');",
    "  if (p.startsWith('video_jobs?select=')) return json(jobs);",
    "  if (p.startsWith('workspaces?')) return json([{ id: 'w-1' }]);",
    "  if (p.startsWith('ai_agents?')) return json([{ id: 'ag-1', status: 'active' }]);",
    "  if (p === 'agent_runs' && m === 'POST') return json([{ id: 'run-batch-1' }]);",
    "  if (p.startsWith('agent_runs?')) return json([]);",
    "  if (p.startsWith('articles?')) return json([{ title: 'T', excerpt: 'E', source_urls: [] }]);",
    "  if (p.startsWith('video_platform_tokens?')) return json([]);",
    "  if (p.startsWith('social_publish_claims?')) return json([]);",
    "  if (p.startsWith('rpc/aivanta_claim_social_publication')) { rpcCalls.push(url); return json({ code: 'P0001', message: 'Unsupported social platform' }, 400); }",
    "  if (p.startsWith('video_publications?') && m === 'GET') { const jm = p.match(/video_job_id=eq\.([^&]+)/); const k = jm ? jm[1] : ''; const row = pubs.get(k); return json(row ? [row] : []); }",
    "  if (p === 'video_publications' && m === 'POST') { const b = JSON.parse(opts.body); const row = { id: 'pub-' + b.video_job_id, platform: 'telegram', status: 'publishing', attempts: 0 }; pubs.set(b.video_job_id, row); return json([row], 201); }",
    "  if (p.startsWith('video_publications?') && m === 'PATCH') { const b = JSON.parse(opts.body); for (const r of pubs.values()) if (p.includes(r.id)) r.status = b.status; return json([]); }",
    "  if (p.startsWith('video_jobs?') && m === 'PATCH') return json([]);",
    "  throw new Error('Unexpected fetch ' + m + ' ' + url);",
    "};",
    "process.on('exit', () => console.log('BATCH ' + JSON.stringify({ rpcCalls: rpcCalls.length, telegramSends, pubCount: pubs.size })));"
  ].join("\n");
  const batchRes = spawnSync(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(nineJobPreload), "automation/social-publish.mjs"], {
    cwd: ROOT, encoding: "utf8",
    env: { PATH: process.env.PATH, SUPABASE_URL: "https://jmeiqyktdzbrcbbrbdtl.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-key", TELEGRAM_BOT_TOKEN: "test-bot", TELEGRAM_CHAT_ID: "@aivanta_test", PUBLISH_LIMIT: "9" }
  });
  assert.equal(batchRes.status, 0, "9-job batch failed: " + batchRes.stderr);
  const batchLine = (batchRes.stdout || "").split("\n").find((l) => l.startsWith("BATCH "));
  assert.ok(batchLine, "missing BATCH summary");
  const summary = JSON.parse(batchLine.slice(6));
  assert.equal(summary.rpcCalls, 0, "must never call unsupported claim RPC for telegram");
  assert.ok(summary.telegramSends >= 1, "telegram sends executed");
  assert.doesNotMatch(batchRes.stdout + batchRes.stderr, /Unsupported social platform/);

  // 10. Audit trail recorded create, update, queue, cancel
  const actions = audits.map((a) => a.action);
  assert.ok(actions.includes("agent.created"));
  assert.ok(actions.includes("agent.updated"));
  assert.ok(actions.includes("agent.run_queued"));
  assert.ok(actions.includes("agent.run_cancelled"));

  console.log("PASS: AI Agents create, edit/model persistence, run, cancel & 9-job Telegram batch tests (10/10)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
