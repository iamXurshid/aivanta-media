"use strict";
const assert = require("assert");
const crypto = require("crypto");
const { getProviderCapabilities, estimateTaskCostUsd, invokeProvider } = require("../netlify/functions/_shared/ai-provider-abstraction");
const { parseInstruction, validateMediaFormat, buildStructuredTaskQueue, computeNextRetryAt, createOrchestrator } = require("../netlify/functions/_shared/ai-agent-orchestrator");

function createMemoryStore() {
  const runs = new Map();
  const tasks = new Map();
  const logs = [];
  const drafts = [];
  return {
    runs, tasks, logs, drafts,
    async loadBrandProfile(workspaceId) {
      return {
        client_id: "client-" + workspaceId,
        business_name: "Tashkent Coffee Roasters",
        industry: "Food & Beverage",
        target_audience: "Young professionals in Tashkent 22-38",
        brand_voice: "Warm, premium, modern",
        primary_channels: ["instagram", "telegram"],
        brand_colors: ["#080812", "#8b5cf6"]
      };
    },
    async createRun(payload) {
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...payload };
      runs.set(row.id, row);
      return row;
    },
    async getRun(workspaceId, runId) {
      const r = runs.get(runId);
      return r && r.workspace_id === workspaceId ? r : null;
    },
    async listRuns(workspaceId, limit) {
      return Array.from(runs.values()).filter((r) => r.workspace_id === workspaceId).slice(0, limit);
    },
    async updateRun(workspaceId, runId, patch) {
      const r = runs.get(runId);
      if (!r || r.workspace_id !== workspaceId) throw new Error("Not found");
      Object.assign(r, patch);
      return r;
    },
    async createTasks(items) {
      const out = items.map((i) => {
        const row = { id: crypto.randomUUID(), ...i };
        tasks.set(row.id, row);
        return row;
      });
      return out;
    },
    async listTasks(workspaceId, runId) {
      return Array.from(tasks.values())
        .filter((t) => t.workspace_id === workspaceId && t.run_id === runId)
        .sort((a, b) => a.step_order - b.step_order);
    },
    async updateTask(workspaceId, taskId, patch) {
      const t = tasks.get(taskId);
      if (!t || t.workspace_id !== workspaceId) throw new Error("Task not found");
      Object.assign(t, patch);
      return t;
    },
    async insertAuditLog(entry) {
      logs.push({ id: logs.length + 1, created_at: new Date().toISOString(), ...entry });
    },
    async listAuditLogs(workspaceId, runId) {
      return logs.filter((l) => l.workspace_id === workspaceId && l.run_id === runId);
    },
    async createScheduledDraft(input) {
      const postId = crypto.randomUUID();
      drafts.push({ post_id: postId, ...input });
      return { mode: "marketing_post_created", post_id: postId, slots: [{ slot_index: 1, platform: input.platform, status: "scheduled_draft" }] };
    }
  };
}

async function run() {
  // 1. Natural-language parsing in EN, UZ, RU
  const en = parseInstruction("Create 7 Reels, 10 Stories and 5 posts for next week on Instagram and TikTok for sales");
  assert.strictEqual(en.language, "en");
  assert.strictEqual(en.deliverables.reels, 7);
  assert.strictEqual(en.deliverables.stories, 10);
  assert.strictEqual(en.deliverables.posts, 5);
  assert.strictEqual(en.goal, "sales_conversion");
  assert.ok(en.platforms.includes("instagram") && en.platforms.includes("tiktok"));

  const uz = parseInstruction("Kelasi hafta uchun 3 ta reels va 4 ta post tayyorla, Telegram sotuv kampaniyasi");
  assert.strictEqual(uz.language, "uz");
  assert.strictEqual(uz.deliverables.reels, 3);
  assert.strictEqual(uz.deliverables.posts, 4);
  assert.ok(uz.platforms.includes("telegram"));

  const ru = parseInstruction("Создай 2 рилса и 3 поста на следующий месяц для запуска продукта");
  assert.strictEqual(ru.language, "ru");
  assert.strictEqual(ru.timeframe_days, 30);
  assert.strictEqual(ru.goal, "product_launch");

  // 2. Media format validation (valid + invalid)
  const validReel = validateMediaFormat("instagram", "reel", { mime_type: "video/mp4", aspect_ratio: "9:16", duration_sec: 30, file_size_mb: 15 }, "Great reel!");
  assert.strictEqual(validReel.valid, true);
  const badReel = validateMediaFormat("instagram", "reel", { mime_type: "image/gif", aspect_ratio: "16:9", duration_sec: 120, file_size_mb: 150 }, "Too long");
  assert.strictEqual(badReel.valid, false);
  assert.ok(badReel.errors.length >= 3);

  // 3. Provider abstraction & safe dry-run when credentials absent
  const caps = getProviderCapabilities({});
  assert.strictEqual(caps.text.configured, false);
  assert.strictEqual(caps.text.execution_mode, "dry_run_missing_provider_credentials");
  const dry = await invokeProvider("text", { brand: { name: "AIVANTA" }, platform: "instagram", format: "post", language: "uz" }, { env: {} });
  assert.strictEqual(dry.ok, true);
  assert.strictEqual(dry.billed_cost_usd, 0);
  assert.strictEqual(dry.execution_mode, "dry_run_missing_provider_credentials");

  // 4. Full orchestration lifecycle: plan -> execute up to approval -> approve -> execute to completion -> audit logs
  const store = createMemoryStore();
  const orch = createOrchestrator({ store, env: {} });
  const wsA = "ws-a-1111";
  const wsB = "ws-b-2222";
  const userA = "user-a-1111";

  const planned = await orch.planRun({
    workspaceId: wsA,
    userId: userA,
    instruction: "Create 2 Reels and 3 posts for next week on Instagram"
  });
  assert.strictEqual(planned.run.status, "planned");
  assert.ok(planned.tasks.length >= 6);
  assert.ok(planned.run.estimated_cost_usd > 0);
  assert.strictEqual(planned.run.plan_json.brand_snapshot.name, "Tashkent Coffee Roasters");

  // Execute before approval -> must pause at awaiting_approval
  const paused = await orch.executeNextTasks({ workspaceId: wsA, runId: planned.run.id, userId: userA, maxSteps: 20 });
  assert.strictEqual(paused.run.status, "awaiting_approval");
  assert.strictEqual(store.drafts.length, 0, "Must NOT schedule before user approval");

  // Cross-workspace isolation check
  let crossDenied = false;
  try {
    await orch.getRunStatus({ workspaceId: wsB, runId: planned.run.id });
  } catch (e) {
    crossDenied = e.statusCode === 404;
  }
  assert.strictEqual(crossDenied, true, "Workspace B must not access Workspace A run");

  // Approve and execute remaining tasks -> completes and creates scheduled draft
  await orch.approveRun({ workspaceId: wsA, runId: planned.run.id, userId: userA, decision: "approved" });
  const finished = await orch.executeNextTasks({ workspaceId: wsA, runId: planned.run.id, userId: userA, maxSteps: 20 });
  assert.strictEqual(finished.run.status, "completed");
  assert.strictEqual(store.drafts.length, 1);
  assert.ok(finished.audit_logs.length >= 5);

  // 5. Recoverable failure + retry backoff + manual retry
  const planned2 = await orch.planRun({ workspaceId: wsA, userId: userA, instruction: "1 post for Telegram" });
  const failedStep = await orch.executeNextTasks({ workspaceId: wsA, runId: planned2.run.id, userId: userA, maxSteps: 5, injectFailureOnStep: 2 });
  const retryTask = failedStep.tasks.find((t) => t.step_order === 2);
  assert.strictEqual(retryTask.status, "retry_scheduled");
  assert.strictEqual(retryTask.retry_count, 1);
  assert.ok(retryTask.next_retry_at);

  const retried = await orch.retryFailedTask({ workspaceId: wsA, runId: planned2.run.id, taskId: retryTask.id, userId: userA });
  const afterRetry = retried.tasks.find((t) => t.id === retryTask.id);
  assert.strictEqual(afterRetry.status, "completed");

  // 6. Cost guard enforcement
  const guardedOrch = createOrchestrator({
    store,
    env: {},
    costGuard: { async checkBudget() { return { allowed: false, reason: "Monthly AI budget cap exceeded" }; } }
  });
  let budgetBlocked = false;
  try {
    await guardedOrch.planRun({ workspaceId: wsA, userId: userA, instruction: "5 reels" });
  } catch (e) {
    budgetBlocked = e.statusCode === 402;
  }
  assert.strictEqual(budgetBlocked, true, "Cost guard must block over-budget runs");

  // 7. Exponential backoff helper
  const t0 = Date.parse("2026-12-28T00:00:00Z");
  assert.ok(Date.parse(computeNextRetryAt(2, t0)) > Date.parse(computeNextRetryAt(1, t0)));

  console.log("PASS test-ai-agent-orchestrator (all 7 suites verified)");
}

run().catch((err) => { console.error("FAIL:", err); process.exit(1); });
