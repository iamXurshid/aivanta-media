"use strict";
// Autonomous AI Marketing Agent Orchestration Engine.
// Parses natural-language instructions (UZ/RU/EN), injects workspace brand context,
// builds structured executable task queues, validates media formats per platform,
// gates publishing behind explicit approval, tracks job statuses, retries recoverable
// failures with exponential backoff, logs every step to ai_agent_audit_logs,
// records estimated/actual costs & usage, and enforces strict workspace isolation.

const { getProviderCapabilities, estimateTaskCostUsd, invokeProvider } = require("./ai-provider-abstraction");

const PLATFORM_MEDIA_RULES = Object.freeze({
  instagram_reel: { allowedTypes: ["video/mp4", "video/quicktime"], aspectRatios: ["9:16"], maxDurationSec: 90, maxSizeMb: 100, maxCaptionChars: 2200 },
  instagram_story: { allowedTypes: ["image/jpeg", "image/png", "video/mp4"], aspectRatios: ["9:16"], maxDurationSec: 60, maxSizeMb: 50, maxCaptionChars: 500 },
  instagram_post: { allowedTypes: ["image/jpeg", "image/png", "video/mp4"], aspectRatios: ["1:1", "4:5", "16:9"], maxDurationSec: 60, maxSizeMb: 50, maxCaptionChars: 2200 },
  tiktok: { allowedTypes: ["video/mp4", "video/quicktime"], aspectRatios: ["9:16"], maxDurationSec: 180, maxSizeMb: 287, maxCaptionChars: 2200 },
  youtube_shorts: { allowedTypes: ["video/mp4"], aspectRatios: ["9:16"], maxDurationSec: 60, maxSizeMb: 256, maxCaptionChars: 100 },
  telegram: { allowedTypes: ["image/jpeg", "image/png", "image/webp", "video/mp4"], aspectRatios: ["9:16", "4:5", "1:1", "16:9"], maxDurationSec: 300, maxSizeMb: 50, maxCaptionChars: 1024 },
  facebook: { allowedTypes: ["image/jpeg", "image/png", "video/mp4"], aspectRatios: ["1:1", "4:5", "9:16", "16:9"], maxDurationSec: 240, maxSizeMb: 200, maxCaptionChars: 63206 },
  linkedin: { allowedTypes: ["image/jpeg", "image/png", "video/mp4"], aspectRatios: ["1:1", "4:5", "16:9"], maxDurationSec: 600, maxSizeMb: 200, maxCaptionChars: 3000 },
  x: { allowedTypes: ["image/jpeg", "image/png", "image/webp", "video/mp4"], aspectRatios: ["16:9", "1:1", "4:5"], maxDurationSec: 140, maxSizeMb: 512, maxCaptionChars: 280 }
});

function detectLanguage(instruction, fallback = "uz") {
  const text = String(instruction || "");
  if (/[а-яёА-ЯЁ]/.test(text)) {
    if (/(қ|ғ|ҳ|ў)/i.test(text)) return "uz";
    return "ru";
  }
  if (/\b(yarat|tayyorla|hafta|postlar|reklama|sotuv|mijoz|kontent|uchun)\b/i.test(text)) return "uz";
  if (/\b(create|generate|next week|campaign|schedule|posts|stories|reels)\b/i.test(text)) return "en";
  return fallback || "uz";
}

function clampCount(n, max = 14) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return 0;
  return Math.min(max, Math.floor(v));
}

function parseInstruction(instruction, brandProfile = {}) {
  const raw = String(instruction || "").trim();
  if (!raw) throw new Error("Instruction is required.");
  const lower = raw.toLowerCase();
  const language = detectLanguage(raw, brandProfile.language || "uz");

  const extractCount = (regex) => {
    const m = lower.match(regex);
    return m ? clampCount(m[1]) : 0;
  };

  let reels = extractCount(/(\d+)\s*(?:ta\s*)?(?:reels?|rilslar|рилс(?:ов|а)?)/i);
  let stories = extractCount(/(\d+)\s*(?:ta\s*)?(?:stor(?:y|ies)|storis(?:lar)?|сторис(?:ов)?)/i);
  let videos = extractCount(/(\d+)\s*(?:ta\s*)?(?:videos?|videolar|видео)/i);
  let posts = extractCount(/(\d+)\s*(?:ta\s*)?(?:posts?|postlar|пост(?:ов|а)?)/i);

  if (reels + stories + videos + posts === 0) {
    reels = 2;
    stories = 3;
    posts = 2;
  }

  const platforms = [];
  const platformPatterns = [
    ["instagram", /instagram|insta|reels?|stor(?:y|ies)/i],
    ["tiktok", /tiktok|tiks*tok/i],
    ["telegram", /telegram|tg\b/i],
    ["youtube_shorts", /youtube|shorts/i],
    ["facebook", /facebook|fb\b/i],
    ["linkedin", /linkedin/i],
    ["x", /\bx\.com\b|\btwitter\b/i]
  ];
  for (const [id, re] of platformPatterns) {
    if (re.test(lower)) platforms.push(id);
  }
  if (!platforms.length) {
    const brandChannels = Array.isArray(brandProfile.primary_channels) && brandProfile.primary_channels.length
      ? brandProfile.primary_channels.map((c) => String(c).toLowerCase())
      : ["instagram", "telegram"];
    platforms.push(...brandChannels.slice(0, 3));
  }

  let timeframeDays = 7;
  if (/month|oy|месяц|30s*kun/i.test(lower)) timeframeDays = 30;
  else if (/2s*week|ikkis*hafta|2s*недел/i.test(lower)) timeframeDays = 14;
  else if (/today|bugun|сегодня/i.test(lower)) timeframeDays = 1;

  let goal = "brand_awareness";
  if (/sale|sotuv|продаж|discount|chegirma|скидк/i.test(lower)) goal = "sales_conversion";
  else if (/lead|mijoz|лид|заявк/i.test(lower)) goal = "lead_generation";
  else if (/launch|yangi|запуск/i.test(lower)) goal = "product_launch";
  else if (/community|obunachi|подписчик/i.test(lower)) goal = "community_growth";

  const requiresApproval = !/\b(auto[- ]?publish|avto[- ]?chop)\b/i.test(lower);

  return {
    raw_instruction: raw,
    language,
    goal,
    timeframe_days: timeframeDays,
    platforms: Array.from(new Set(platforms)),
    deliverables: { reels, stories, videos, posts },
    total_deliverables: reels + stories + videos + posts,
    requires_approval: requiresApproval
  };
}

function resolveMediaRuleKey(platform, format) {
  const p = String(platform || "instagram").toLowerCase();
  const f = String(format || "post").toLowerCase();
  if (p === "instagram") {
    if (f === "reel" || f === "video") return "instagram_reel";
    if (f === "story") return "instagram_story";
    return "instagram_post";
  }
  return PLATFORM_MEDIA_RULES[p] ? p : "instagram_post";
}

function validateMediaFormat(platform, format, media = {}, caption = "") {
  const ruleKey = resolveMediaRuleKey(platform, format);
  const rule = PLATFORM_MEDIA_RULES[ruleKey];
  const errors = [];
  const warnings = [];

  if (!media || typeof media !== "object") {
    errors.push("Missing media metadata.");
  } else {
    if (media.mime_type && !rule.allowedTypes.includes(media.mime_type)) {
      errors.push("Unsupported MIME type " + media.mime_type + " for " + ruleKey + " (allowed: " + rule.allowedTypes.join(", ") + ").");
    }
    if (media.aspect_ratio && !rule.aspectRatios.includes(media.aspect_ratio)) {
      errors.push("Invalid aspect ratio " + media.aspect_ratio + " for " + ruleKey + " (expected: " + rule.aspectRatios.join(" or ") + ").");
    }
    if (typeof media.duration_sec === "number" && media.duration_sec > rule.maxDurationSec) {
      errors.push("Duration " + media.duration_sec + "s exceeds " + ruleKey + " limit of " + rule.maxDurationSec + "s.");
    }
    if (typeof media.file_size_mb === "number" && media.file_size_mb > rule.maxSizeMb) {
      errors.push("File size " + media.file_size_mb + "MB exceeds " + ruleKey + " limit of " + rule.maxSizeMb + "MB.");
    }
  }

  const captionLen = String(caption || "").length;
  if (captionLen > rule.maxCaptionChars) {
    errors.push("Caption length " + captionLen + " exceeds " + ruleKey + " limit of " + rule.maxCaptionChars + " chars.");
  } else if (captionLen === 0) {
    warnings.push("Caption is empty.");
  }

  return {
    valid: errors.length === 0,
    rule_key: ruleKey,
    errors,
    warnings,
    checked_at: new Date().toISOString()
  };
}

function buildStructuredTaskQueue(parsed, brandProfile = {}, env = process.env) {
  const tasks = [];
  let step = 1;
  const primaryPlatform = parsed.platforms[0] || "instagram";

  tasks.push({
    step_order: step++,
    task_type: "strategy_plan",
    platform: "multi",
    title: "Campaign Strategy & Content Calendar (" + parsed.timeframe_days + "d)",
    requires_approval: false,
    payload_json: {
      goal: parsed.goal,
      timeframe_days: parsed.timeframe_days,
      platforms: parsed.platforms,
      deliverables: parsed.deliverables,
      language: parsed.language,
      brand_name: brandProfile.business_name || brandProfile.name || "Workspace Brand"
    }
  });

  const formats = [
    ["reel", parsed.deliverables.reels],
    ["story", parsed.deliverables.stories],
    ["video", parsed.deliverables.videos],
    ["post", parsed.deliverables.posts]
  ];

  // Create grouped copy + media + validation tasks per format (capped for clean execution)
  let scheduleDayOffset = 1;
  for (const [format, count] of formats) {
    if (!count) continue;
    const platform = format === "reel" ? (parsed.platforms.includes("tiktok") ? "tiktok" : "instagram")
      : format === "video" ? (parsed.platforms.includes("youtube_shorts") ? "youtube_shorts" : primaryPlatform)
      : primaryPlatform;

    tasks.push({
      step_order: step++,
      task_type: "generate_copy",
      platform,
      title: "Generate " + count + " " + format + " caption(s) for " + platform,
      requires_approval: false,
      payload_json: { format, item_count: count, platform, language: parsed.language, goal: parsed.goal }
    });

    tasks.push({
      step_order: step++,
      task_type: "generate_media",
      platform,
      title: "Generate " + count + " " + format + " media asset(s) for " + platform,
      requires_approval: false,
      payload_json: { format, item_count: count, platform, language: parsed.language }
    });

    tasks.push({
      step_order: step++,
      task_type: "validate_media",
      platform,
      title: "Validate " + format + " media format & caption rules (" + platform + ")",
      requires_approval: false,
      payload_json: { format, item_count: count, platform }
    });

    scheduleDayOffset = Math.min(parsed.timeframe_days, scheduleDayOffset + 1);
  }

  tasks.push({
    step_order: step++,
    task_type: "request_approval",
    platform: "multi",
    title: "User approval gate before scheduling & publishing",
    requires_approval: parsed.requires_approval,
    payload_json: {
      total_deliverables: parsed.total_deliverables,
      platforms: parsed.platforms,
      approval_required: parsed.requires_approval
    }
  });

  tasks.push({
    step_order: step++,
    task_type: "schedule_publish",
    platform: primaryPlatform,
    title: "Create scheduled publishing jobs (" + parsed.total_deliverables + " items)",
    requires_approval: parsed.requires_approval,
    payload_json: {
      total_deliverables: parsed.total_deliverables,
      platforms: parsed.platforms,
      timeframe_days: parsed.timeframe_days,
      deliverables: parsed.deliverables
    }
  });

  let estimatedCostUsd = 0;
  for (const t of tasks) {
    estimatedCostUsd += estimateTaskCostUsd(t.task_type, t.platform, t.payload_json, env);
  }

  return {
    tasks,
    estimated_cost_usd: Number(estimatedCostUsd.toFixed(6)),
    provider_capabilities: getProviderCapabilities(env)
  };
}

function computeNextRetryAt(retryCount, nowMs = Date.now()) {
  const backoffSec = Math.min(3600, 30 * Math.pow(2, Math.max(0, Number(retryCount) || 0)));
  return new Date(nowMs + backoffSec * 1000).toISOString();
}

/**
 * Stateful Orchestration Service using an injected persistence adapter (Supabase REST or in-memory store for tests).
 */
function createOrchestrator({ store, env = process.env, costGuard = null, usageLimits = null } = {}) {
  if (!store) throw new Error("Orchestrator requires a store adapter.");

  async function logAudit(workspaceId, runId, taskId, actorId, eventType, details = {}) {
    await store.insertAuditLog({
      workspace_id: workspaceId,
      run_id: runId,
      task_id: taskId || null,
      actor_id: actorId || null,
      event_type: eventType,
      details_json: details
    });
  }

  async function planRun({ workspaceId, clientId = null, userId, instruction }) {
    if (!workspaceId || !userId) throw new Error("workspaceId and userId are required.");
    const brandProfile = await store.loadBrandProfile(workspaceId, clientId);
    const parsed = parseInstruction(instruction, brandProfile);
    const built = buildStructuredTaskQueue(parsed, brandProfile, env);

    // Optional usage/budget pre-check (never silently bypasses limits)
    let budgetCheck = { allowed: true, mode: "unchecked" };
    if (costGuard && typeof costGuard.checkBudget === "function") {
      budgetCheck = await costGuard.checkBudget(workspaceId, built.estimated_cost_usd);
      if (budgetCheck && budgetCheck.allowed === false) {
        const err = new Error(budgetCheck.reason || "Workspace AI budget limit exceeded.");
        err.statusCode = 402;
        err.details = budgetCheck;
        throw err;
      }
    }
    if (usageLimits && typeof usageLimits.checkQuota === "function") {
      const quota = await usageLimits.checkQuota(workspaceId, "ai_agent_runs", 1);
      if (quota && quota.allowed === false) {
        const err = new Error(quota.reason || "Workspace AI agent quota reached.");
        err.statusCode = 402;
        err.details = quota;
        throw err;
      }
    }

    const run = await store.createRun({
      workspace_id: workspaceId,
      client_id: clientId || brandProfile.client_id || null,
      created_by: userId,
      instruction: parsed.raw_instruction,
      language: parsed.language,
      status: "planned",
      plan_json: {
        parsed,
        brand_snapshot: {
          name: brandProfile.business_name || brandProfile.name || "Workspace Brand",
          industry: brandProfile.industry || "",
          audience: brandProfile.target_audience || "",
          voice: brandProfile.brand_voice || "",
          colors: brandProfile.brand_colors || []
        },
        provider_capabilities: built.provider_capabilities
      },
      approval_status: parsed.requires_approval ? "pending" : "not_required",
      estimated_cost_usd: built.estimated_cost_usd,
      actual_cost_usd: 0,
      usage_summary: { total_tasks: built.tasks.length, completed_tasks: 0, failed_tasks: 0, retried_tasks: 0 }
    });

    const createdTasks = await store.createTasks(
      built.tasks.map((t) => ({
        ...t,
        run_id: run.id,
        workspace_id: workspaceId,
        status: "queued",
        retry_count: 0,
        max_retries: 3
      }))
    );

    await logAudit(workspaceId, run.id, null, userId, "run_planned", {
      total_tasks: createdTasks.length,
      estimated_cost_usd: built.estimated_cost_usd,
      platforms: parsed.platforms,
      deliverables: parsed.deliverables
    });

    return { run, tasks: createdTasks, budget_check: budgetCheck };
  }

  async function approveRun({ workspaceId, runId, userId, decision = "approved" }) {
    const run = await store.getRun(workspaceId, runId);
    if (!run) {
      const err = new Error("Agent run not found in this workspace.");
      err.statusCode = 404;
      throw err;
    }
    const approved = decision !== "rejected";
    const nowIso = new Date().toISOString();
    const updatedRun = await store.updateRun(workspaceId, runId, {
      approval_status: approved ? "approved" : "rejected",
      approved_by: userId,
      approved_at: nowIso,
      status: approved ? "approved" : "cancelled"
    });

    const tasks = await store.listTasks(workspaceId, runId);
    for (const task of tasks) {
      if (task.task_type === "request_approval" || task.status === "awaiting_approval") {
        await store.updateTask(workspaceId, task.id, {
          status: approved ? "approved" : "skipped",
          approved_at: approved ? nowIso : null
        });
      }
    }

    await logAudit(workspaceId, runId, null, userId, approved ? "run_approved" : "run_rejected", { decision });
    return { run: updatedRun, tasks: await store.listTasks(workspaceId, runId) };
  }

  async function executeNextTasks({ workspaceId, runId, userId, maxSteps = 10, allowLivePaidCalls = false, injectFailureOnStep = null }) {
    const run = await store.getRun(workspaceId, runId);
    if (!run) {
      const err = new Error("Agent run not found in this workspace.");
      err.statusCode = 404;
      throw err;
    }
    const tasks = await store.listTasks(workspaceId, runId);
    const brand = (run.plan_json && run.plan_json.brand_snapshot) || {};
    let executed = 0;
    let totalBilledUsd = Number(run.actual_cost_usd || 0);
    let lastCopyOutput = null;
    let lastMediaOutput = null;

    await store.updateRun(workspaceId, runId, { status: "running" });

    for (const task of tasks) {
      if (executed >= maxSteps) break;
      if (task.status === "completed" || task.status === "skipped") {
        if (task.task_type === "generate_copy" && task.output_json) lastCopyOutput = task.output_json;
        if (task.task_type === "generate_media" && task.output_json) lastMediaOutput = task.output_json;
        continue;
      }

      if (task.task_type === "request_approval" && task.requires_approval && run.approval_status !== "approved") {
        await store.updateTask(workspaceId, task.id, { status: "awaiting_approval" });
        await store.updateRun(workspaceId, runId, { status: "awaiting_approval" });
        await logAudit(workspaceId, runId, task.id, userId, "approval_requested", { title: task.title });
        break;
      }

      if (task.task_type === "schedule_publish" && task.requires_approval && run.approval_status !== "approved") {
        await store.updateRun(workspaceId, runId, { status: "awaiting_approval" });
        break;
      }

      if (task.status === "awaiting_approval" && run.approval_status !== "approved") {
        break;
      }

      await store.updateTask(workspaceId, task.id, { status: "running", last_error: null });
      executed++;

      try {
        if (injectFailureOnStep && injectFailureOnStep === task.step_order) {
          const e = new Error("Simulated transient provider timeout");
          e.recoverable = true;
          throw e;
        }

        let output = {};
        let mediaValidation = {};
        let scheduledPostId = null;

        if (task.task_type === "strategy_plan") {
          const res = await invokeProvider("text", { brand, language: run.language, goal: task.payload_json.goal, topic: run.instruction, title: task.title }, { env, allowLivePaidCalls });
          totalBilledUsd += Number(res.billed_cost_usd || 0);
          output = {
            strategy_summary: res.output.caption,
            platforms: task.payload_json.platforms,
            deliverables: task.payload_json.deliverables,
            execution_mode: res.execution_mode,
            provider: res.provider
          };
        } else if (task.task_type === "generate_copy") {
          const res = await invokeProvider("text", { brand, language: run.language, platform: task.platform, format: task.payload_json.format, goal: task.payload_json.goal, title: task.title }, { env, allowLivePaidCalls });
          totalBilledUsd += Number(res.billed_cost_usd || 0);
          output = { ...res.output, execution_mode: res.execution_mode, provider: res.provider };
          lastCopyOutput = output;
        } else if (task.task_type === "generate_media") {
          const modality = (task.payload_json.format === "reel" || task.payload_json.format === "video" || task.platform === "tiktok" || task.platform === "youtube_shorts") ? "video" : "image";
          const res = await invokeProvider(modality, { brand, language: run.language, platform: task.platform, format: task.payload_json.format, title: task.title }, { env, allowLivePaidCalls });
          totalBilledUsd += Number(res.billed_cost_usd || 0);
          output = { ...res.output, execution_mode: res.execution_mode, provider: res.provider };
          lastMediaOutput = output;
        } else if (task.task_type === "validate_media") {
          mediaValidation = validateMediaFormat(
            task.platform,
            task.payload_json.format,
            lastMediaOutput || { mime_type: "image/png", aspect_ratio: "4:5", file_size_mb: 1.5 },
            (lastCopyOutput && lastCopyOutput.caption) || "Prepared campaign copy"
          );
          if (!mediaValidation.valid) {
            const err = new Error("Media validation failed: " + mediaValidation.errors.join("; "));
            err.recoverable = false;
            throw err;
          }
          output = { validated: true, rule_key: mediaValidation.rule_key };
        } else if (task.task_type === "request_approval") {
          output = { approval_status: run.approval_status, approved_at: run.approved_at || new Date().toISOString() };
        } else if (task.task_type === "schedule_publish") {
          const scheduled = await store.createScheduledDraft({
            workspace_id: workspaceId,
            client_id: run.client_id,
            user_id: userId,
            run_id: runId,
            platform: task.platform,
            title: (lastCopyOutput && lastCopyOutput.title) || task.title,
            content: (lastCopyOutput && lastCopyOutput.caption) || run.instruction,
            deliverables: task.payload_json.deliverables,
            timeframe_days: task.payload_json.timeframe_days
          });
          scheduledPostId = scheduled && scheduled.post_id ? scheduled.post_id : null;
          output = {
            scheduled_mode: scheduled && scheduled.mode ? scheduled.mode : "draft_schedule_created",
            scheduled_post_id: scheduledPostId,
            scheduled_slots: scheduled && scheduled.slots ? scheduled.slots : []
          };
        }

        await store.updateTask(workspaceId, task.id, {
          status: "completed",
          output_json: output,
          media_validation_json: mediaValidation,
          scheduled_post_id: scheduledPostId
        });
        await logAudit(workspaceId, runId, task.id, userId, "task_completed", {
          task_type: task.task_type,
          platform: task.platform,
          execution_mode: output.execution_mode || "orchestrator"
        });
      } catch (err) {
        const recoverable = err && err.recoverable !== false;
        const nextRetryCount = Number(task.retry_count || 0) + 1;
        const canRetry = recoverable && nextRetryCount <= Number(task.max_retries || 3);
        const nextRetryAt = canRetry ? computeNextRetryAt(nextRetryCount) : null;
        await store.updateTask(workspaceId, task.id, {
          status: canRetry ? "retry_scheduled" : "failed",
          retry_count: nextRetryCount,
          next_retry_at: nextRetryAt,
          last_error: String(err && err.message || err)
        });
        await logAudit(workspaceId, runId, task.id, userId, canRetry ? "task_retry_scheduled" : "task_failed", {
          error: String(err && err.message || err),
          retry_count: nextRetryCount,
          next_retry_at: nextRetryAt
        });
        break;
      }
    }

    const finalTasks = await store.listTasks(workspaceId, runId);
    const completedCount = finalTasks.filter((t) => t.status === "completed").length;
    const failedCount = finalTasks.filter((t) => t.status === "failed").length;
    const retryCount = finalTasks.filter((t) => t.status === "retry_scheduled").length;
    const awaitingCount = finalTasks.filter((t) => t.status === "awaiting_approval").length;

    let finalStatus = "running";
    if (completedCount === finalTasks.length) finalStatus = "completed";
    else if (awaitingCount > 0) finalStatus = "awaiting_approval";
    else if (failedCount > 0) finalStatus = completedCount > 0 ? "partial_failure" : "failed";
    else if (retryCount > 0) finalStatus = "queued";

    const updatedRun = await store.updateRun(workspaceId, runId, {
      status: finalStatus,
      actual_cost_usd: Number(totalBilledUsd.toFixed(6)),
      usage_summary: {
        total_tasks: finalTasks.length,
        completed_tasks: completedCount,
        failed_tasks: failedCount,
        retried_tasks: retryCount,
        awaiting_approval: awaitingCount
      }
    });

    return { run: updatedRun, tasks: finalTasks, audit_logs: await store.listAuditLogs(workspaceId, runId) };
  }

  async function retryFailedTask({ workspaceId, runId, taskId, userId }) {
    const run = await store.getRun(workspaceId, runId);
    if (!run) {
      const err = new Error("Agent run not found in this workspace.");
      err.statusCode = 404;
      throw err;
    }
    const tasks = await store.listTasks(workspaceId, runId);
    const target = tasks.find((t) => t.id === taskId);
    if (!target) {
      const err = new Error("Task not found in this run.");
      err.statusCode = 404;
      throw err;
    }
    if (target.status !== "failed" && target.status !== "retry_scheduled") {
      const err = new Error("Only failed or retry_scheduled tasks can be retried.");
      err.statusCode = 400;
      throw err;
    }
    await store.updateTask(workspaceId, taskId, { status: "queued", next_retry_at: null, last_error: null });
    await logAudit(workspaceId, runId, taskId, userId, "task_manual_retry_queued", { previous_status: target.status });
    return executeNextTasks({ workspaceId, runId, userId, maxSteps: 1 });
  }

  async function getRunStatus({ workspaceId, runId }) {
    const run = await store.getRun(workspaceId, runId);
    if (!run) {
      const err = new Error("Agent run not found in this workspace.");
      err.statusCode = 404;
      throw err;
    }
    const [tasks, auditLogs] = await Promise.all([
      store.listTasks(workspaceId, runId),
      store.listAuditLogs(workspaceId, runId)
    ]);
    return { run, tasks, audit_logs: auditLogs };
  }

  async function listRuns({ workspaceId, limit = 15 }) {
    return store.listRuns(workspaceId, Math.min(50, Math.max(1, Number(limit) || 15)));
  }

  return {
    planRun,
    approveRun,
    executeNextTasks,
    retryFailedTask,
    getRunStatus,
    listRuns
  };
}

module.exports = {
  PLATFORM_MEDIA_RULES,
  parseInstruction,
  validateMediaFormat,
  buildStructuredTaskQueue,
  computeNextRetryAt,
  createOrchestrator
};
