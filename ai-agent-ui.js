/* AIVANTA Wave 2: Autonomous AI Marketing Agent Command Center UI */
(function () {
  "use strict";

  let currentRun = null;
  let currentTasks = [];

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function statusClass(st) {
    if (st === "completed" || st === "approved") return "ok";
    if (st === "awaiting_approval" || st === "retry_scheduled" || st === "planned" || st === "queued") return "warn";
    if (st === "failed" || st === "partial_failure" || st === "rejected") return "err";
    return "";
  }

  async function getAuthContext() {
    try {
      if (window.AivantaMarketingContext && typeof window.AivantaMarketingContext.getContext === "function") {
        return await window.AivantaMarketingContext.getContext();
      }
    } catch (_) {}
    return null;
  }

  async function callAgentApi(payload) {
    const ctx = await getAuthContext();
    const token = ctx && ctx.session && ctx.session.access_token;
    const workspaceId = (ctx && ctx.workspaceId) || (payload && payload.workspace_id);
    if (!token || !workspaceId) {
      return { localPreview: true };
    }
    const res = await fetch("/.netlify/functions/ai-marketing-agent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + token
      },
      body: JSON.stringify(Object.assign({ workspace_id: workspaceId }, payload))
    });
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || "Agent request failed (" + res.status + ")");
    return data;
  }

  function buildLocalDryRunPlan(instruction) {
    const text = String(instruction || "").trim();
    const id = "preview-" + Date.now();
    const tasks = [
      { id: id + "-1", step_order: 1, task_type: "strategy_plan", platform: "multi", title: "Campaign Strategy & 7-Day Content Calendar", status: "queued", retry_count: 0 },
      { id: id + "-2", step_order: 2, task_type: "generate_copy", platform: "instagram", title: "Generate platform-specific captions & hashtags (UZ/RU/EN)", status: "queued", retry_count: 0 },
      { id: id + "-3", step_order: 3, task_type: "generate_media", platform: "instagram", title: "Generate Reels & Post media blueprints (provider abstraction)", status: "queued", retry_count: 0 },
      { id: id + "-4", step_order: 4, task_type: "validate_media", platform: "instagram", title: "Validate aspect ratio (9:16 / 4:5), duration & caption limits", status: "queued", retry_count: 0 },
      { id: id + "-5", step_order: 5, task_type: "request_approval", platform: "multi", title: "User approval gate before scheduling & publishing", status: "queued", requires_approval: true, retry_count: 0 },
      { id: id + "-6", step_order: 6, task_type: "schedule_publish", platform: "instagram", title: "Create scheduled publishing jobs in workspace calendar", status: "queued", requires_approval: true, retry_count: 0 }
    ];
    return {
      run: {
        id: id,
        instruction: text,
        status: "planned",
        approval_status: "pending",
        estimated_cost_usd: 0.245,
        actual_cost_usd: 0,
        mode: "local_dry_run_preview"
      },
      tasks: tasks
    };
  }

  function renderAgentPanel() {
    const queueEl = document.getElementById("av-agent-queue");
    const kpiEl = document.getElementById("av-agent-kpis");
    const approveBtn = document.getElementById("av-agent-approve-btn");
    const execBtn = document.getElementById("av-agent-execute-btn");
    if (!queueEl || !kpiEl) return;

    if (!currentRun) {
      queueEl.innerHTML = window.AivantaUIStates
        ? window.AivantaUIStates.empty("Vazifalar navbati bo'sh", "Tabiiy tilda topshiriq yozing va 'Reja tuzish' tugmasini bosing.")
        : "<p>No active run.</p>";
      kpiEl.innerHTML = "";
      if (approveBtn) approveBtn.disabled = true;
      if (execBtn) execBtn.disabled = true;
      return;
    }

    const doneCount = currentTasks.filter(function (t) { return t.status === "completed"; }).length;
    kpiEl.innerHTML =
      '<div class="av-agent-kpi"><small>Run Status</small><b><span class="av-pill ' + statusClass(currentRun.status) + '">' + esc(currentRun.status) + '</span></b></div>' +
      '<div class="av-agent-kpi"><small>Approval Gate</small><b><span class="av-pill ' + statusClass(currentRun.approval_status) + '">' + esc(currentRun.approval_status) + '</span></b></div>' +
      '<div class="av-agent-kpi"><small>Tasks Progress</small><b>' + doneCount + ' / ' + currentTasks.length + '</b></div>' +
      '<div class="av-agent-kpi"><small>Est. / Actual Cost</small><b>$' + Number(currentRun.estimated_cost_usd || 0).toFixed(3) + ' / $' + Number(currentRun.actual_cost_usd || 0).toFixed(3) + '</b></div>';

    if (approveBtn) approveBtn.disabled = currentRun.approval_status === "approved";
    if (execBtn) execBtn.disabled = currentRun.status === "completed";

    queueEl.innerHTML = currentTasks.map(function (t) {
      const retryHtml = (t.status === "failed" || t.status === "retry_scheduled")
        ? ' <button type="button" class="secondary" data-retry-task="' + esc(t.id) + '">Retry</button>'
        : "";
      return '<div class="av-agent-task"><div><strong>' + t.step_order + '. ' + esc(t.title) + '</strong>' +
        '<small>Type: ' + esc(t.task_type) + ' · Platform: ' + esc(t.platform) +
        (t.retry_count ? ' · Retries: ' + t.retry_count : '') +
        (t.last_error ? ' · Error: ' + esc(t.last_error) : '') +
        '</small></div><div style="display:flex;align-items:center;gap:8px">' +
        '<span class="av-pill ' + statusClass(t.status) + '">' + esc(t.status) + '</span>' + retryHtml + '</div></div>';
    }).join("");

    queueEl.querySelectorAll("[data-retry-task]").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        const taskId = btn.getAttribute("data-retry-task");
        const statusEl = document.getElementById("av-agent-status");
        try {
          if (currentRun.mode === "local_dry_run_preview") {
            currentTasks.forEach(function (t) { if (t.id === taskId) t.status = "completed"; });
          } else {
            const res = await callAgentApi({ action: "retry_failed_task", run_id: currentRun.id, task_id: taskId });
            currentRun = res.run; currentTasks = res.tasks || [];
          }
          if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.success("Qayta urinish bajarildi", "Vazifa holati yangilandi.");
          renderAgentPanel();
        } catch (err) {
          if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.error("Qayta urinish xatosi", err.message);
        }
      });
    });
  }

  function initAgentCommandCenter() {
    const form = document.getElementById("av-agent-form");
    const input = document.getElementById("av-agent-instruction");
    const statusEl = document.getElementById("av-agent-status");
    const approveBtn = document.getElementById("av-agent-approve-btn");
    const execBtn = document.getElementById("av-agent-execute-btn");
    if (!form || !input) return;

    document.querySelectorAll("[data-agent-preset]").forEach(function (chip) {
      chip.addEventListener("click", function () {
        input.value = chip.getAttribute("data-agent-preset") || "";
        input.focus();
      });
    });

    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      const instruction = (input.value || "").trim();
      if (!instruction) {
        if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.error("Topshiriq bo'sh", "Iltimos, AI Marketing Agent uchun ko'rsatma yozing.");
        return;
      }
      if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.loading("Reja tuzilmoqda...", "Brand profili va kontent vazifalar navbati shakllantirilmoqda.");
      try {
        const res = await callAgentApi({ action: "plan_run", instruction: instruction });
        if (res.localPreview) {
          const local = buildLocalDryRunPlan(instruction);
          currentRun = local.run; currentTasks = local.tasks;
          if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.success("Reja tayyor (Dry-Run Preview)", "Tizimga kirganingizda vazifalar Staging DB (ai_agent_runs) da saqlanadi.");
        } else {
          currentRun = res.run; currentTasks = res.tasks || [];
          if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.success("AI Marketing Agent rejasi yaratildi", currentTasks.length + " ta tuzilgan vazifa navbatga qo'shildi.");
        }
        renderAgentPanel();
      } catch (err) {
        if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.error("Reja tuzishda xatolik", err.message);
      }
    });

    if (execBtn) {
      execBtn.addEventListener("click", async function () {
        if (!currentRun) return;
        if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.loading("Vazifalar bajarilmoqda...", "Kontent, media validatsiya va tasdiqlash bosqichlari ishlamoqda.");
        try {
          if (currentRun.mode === "local_dry_run_preview") {
            for (var i = 0; i < currentTasks.length; i++) {
              var t = currentTasks[i];
              if (t.status === "completed") continue;
              if (t.requires_approval && currentRun.approval_status !== "approved") {
                t.status = "awaiting_approval";
                currentRun.status = "awaiting_approval";
                break;
              }
              t.status = "completed";
            }
            if (currentTasks.every(function (x) { return x.status === "completed"; })) currentRun.status = "completed";
          } else {
            const res = await callAgentApi({ action: "execute_next_tasks", run_id: currentRun.id, max_steps: 10 });
            currentRun = res.run; currentTasks = res.tasks || [];
          }
          if (statusEl && window.AivantaUIStates) {
            statusEl.innerHTML = currentRun.status === "awaiting_approval"
              ? window.AivantaUIStates.success("Tasdiqlash kutilmoqda", "Jadvalga qo'shishdan oldin 'Tasdiqlash (Approve)' tugmasini bosing.")
              : window.AivantaUIStates.success("Ijro yangilandi", "Joriy holat: " + currentRun.status);
          }
          renderAgentPanel();
        } catch (err) {
          if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.error("Ijro xatosi", err.message);
        }
      });
    }

    if (approveBtn) {
      approveBtn.addEventListener("click", async function () {
        if (!currentRun) return;
        try {
          if (currentRun.mode === "local_dry_run_preview") {
            currentRun.approval_status = "approved";
            currentRun.status = "approved";
            currentTasks.forEach(function (t) { if (t.status === "awaiting_approval") t.status = "approved"; });
          } else {
            const res = await callAgentApi({ action: "approve_run", run_id: currentRun.id, decision: "approved" });
            currentRun = res.run; currentTasks = res.tasks || [];
          }
          if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.success("Tasdiqlandi", "Endi 'Bajarish (Execute)' tugmasi bilan rejalashtirishni yakunlashingiz mumkin.");
          renderAgentPanel();
        } catch (err) {
          if (statusEl && window.AivantaUIStates) statusEl.innerHTML = window.AivantaUIStates.error("Tasdiqlash xatosi", err.message);
        }
      });
    }

    renderAgentPanel();
  }

  document.addEventListener("DOMContentLoaded", initAgentCommandCenter);
})();
