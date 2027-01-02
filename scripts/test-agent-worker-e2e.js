"use strict";
const assert = require("node:assert/strict");

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
process.env.GEMINI_API_KEY = "mock-gemini-key";

const worker = require("../netlify/functions/agent-worker");

async function runScenario(providerStatus) {
  const calls = {
    provider: 0, reserveCost: 0, reserveUsage: 0, settleCost: 0,
    releaseCost: 0, releaseUsage: 0, uncertain: 0, updates: []
  };
  let claimed = false;
  const startedAt = "2027-01-02T00:00:00.000Z";
  const claim = {
    run: {
      id: "run-mock-1", workspace_id: "workspace-mock-1", agent_id: "agent-mock-1",
      input_summary: { prompt: "Create a short product launch plan." },
      status: "running", attempts: 1, max_attempts: 3, started_at: startedAt
    },
    agent: {
      id: "agent-mock-1", model: "gemini-3.8-flash", timeout_seconds: 10,
      config: { system_prompt: "You are a concise marketing assistant." }
    }
  };

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = String(init.method || "GET").toUpperCase();
    const json = (body, status = 200) => new Response(JSON.stringify(body), {
      status, headers: { "Content-Type": "application/json" }
    });

    if (url.includes("generativelanguage.googleapis.com")) {
      calls.provider++;
      assert.equal(method, "POST");
      assert.match(url, /key=mock-gemini-key/, "provider call must use only the mock key");
      if (providerStatus) {
        return json({ error: { message: "Mock provider rejection" } }, providerStatus);
      }
      return json({
        candidates: [{ content: { parts: [{ text: "Launch plan ready." }] } }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 12, totalTokenCount: 32 }
      });
    }

    const restPath = url.replace(process.env.SUPABASE_URL + "/rest/v1/", "");
    if (restPath.startsWith("rpc/aivanta_claim_agent_run")) {
      if (claimed) return json(null);
      claimed = true;
      return json(claim);
    }
    if (restPath.startsWith("rpc/aivanta_get_ai_provider_rate")) {
      return json({ rate_id: "rate-mock-v1", input_cost_per_1m_usd: 1.5, output_cost_per_1m_usd: 7.5, max_output_tokens: 256 });
    }
    if (restPath.startsWith("rpc/aivanta_reserve_ai_cost")) {
      calls.reserveCost++;
      return json({ ok: true });
    }
    if (restPath.startsWith("rpc/aivanta_reserve_usage")) {
      calls.reserveUsage++;
      return json({ ok: true });
    }
    if (restPath.startsWith("rpc/aivanta_settle_ai_cost")) {
      calls.settleCost++;
      return json({ ok: true });
    }
    if (restPath.startsWith("rpc/aivanta_release_ai_cost")) {
      calls.releaseCost++;
      return json({ ok: true });
    }
    if (restPath.startsWith("rpc/aivanta_release_usage")) {
      calls.releaseUsage++;
      return json({ ok: true, released: true });
    }
    if (restPath.startsWith("rpc/aivanta_mark_ai_cost_uncertain")) {
      calls.uncertain++;
      return json({ ok: true });
    }
    if (restPath.startsWith("agent_runs?") && method === "PATCH") {
      const patch = JSON.parse(init.body);
      calls.updates.push(patch);
      return json([{ id: "run-mock-1", status: patch.status }]);
    }
    throw new Error("Unexpected mock request: " + method + " " + url);
  };

  const result = await worker.handler({
    httpMethod: "POST",
    headers: { host: "deploy-preview-123--aivanta-news.netlify.app" }
  }, {});
  assert.equal(result.statusCode, 200);
  assert.equal(JSON.parse(result.body).processed, 1);
  assert.equal(calls.provider, 1, "exactly one mocked provider request expected");
  assert.equal(calls.reserveCost, 1);
  assert.equal(calls.reserveUsage, 1);
  assert.equal(calls.updates.length, 1, "the claimed attempt must be persisted once");
  return calls;
}

async function main() {
  const success = await runScenario(0);
  assert.equal(success.settleCost, 1);
  assert.equal(success.releaseCost, 0);
  assert.equal(success.releaseUsage, 0);
  assert.equal(success.uncertain, 0);
  assert.equal(success.updates[0].status, "succeeded");

  const rateLimited = await runScenario(429);
  assert.equal(rateLimited.releaseCost, 1);
  assert.equal(rateLimited.releaseUsage, 1);
  assert.equal(rateLimited.settleCost, 0);
  assert.equal(rateLimited.uncertain, 0);
  assert.equal(rateLimited.updates[0].status, "queued", "429 should be retryable after reservations are released");

  const rejected = await runScenario(400);
  assert.equal(rejected.releaseCost, 1);
  assert.equal(rejected.releaseUsage, 1);
  assert.equal(rejected.settleCost, 0);
  assert.equal(rejected.updates[0].status, "failed", "definitive 4xx must not be retried");

  const timedOut = await runScenario(408);
  assert.equal(timedOut.releaseCost, 0);
  assert.equal(timedOut.releaseUsage, 0, "ambiguous outcomes must retain monthly quota");
  assert.equal(timedOut.uncertain, 1);
  assert.equal(timedOut.updates[0].status, "failed", "ambiguous outcome must not be retried automatically");

  console.log("PASS: agent worker mocked E2E (success, 429 retry/refund, 400 terminal/refund, 408 uncertain/no-refund); no live Gemini or Supabase calls.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
