(() => {
  "use strict";
  const CO = window.AIVANTA_CO;
  const $ = id => document.getElementById(id);

  const state = { clientId: "", plans: [] };

  function getTargets() {
    const out = {};
    $("cpTargetsGrid").querySelectorAll("input[data-plat]").forEach(inp => {
      const n = Number(inp.value || 0);
      if (n > 0) out[inp.getAttribute("data-plat")] = n;
    });
    return out;
  }

  function renderPlans() {
    const list = $("cpPlansList");
    if (!state.plans.length) {
      list.innerHTML = '<div class="co-empty"><h3>No content plans yet</h3><p>Use the AI Content Planner or save a manual weekly/monthly plan above.</p></div>';
      return;
    }
    list.innerHTML = state.plans.map(plan => {
      const items = Array.isArray(plan.plan_items) ? plan.plan_items : [];
      return `
        <article class="co-card" style="margin-bottom:14px">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:10px">
            <div>
              <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:4px">
                <strong style="font-size:16px">${CO.esc(plan.title)}</strong>
                <span class="co-pill co-status-${CO.esc(plan.status)}">${CO.esc(plan.status)}</span>
                <span class="co-plat">${CO.esc(plan.period_type)}</span>
              </div>
              <div style="font-size:12px;color:var(--co-muted)">
                ${CO.esc(plan.start_date)} → ${CO.esc(plan.end_date)}
                ${plan.goals ? " · Goal: " + CO.esc(plan.goals) : ""}
                ${plan.frequency ? " · " + CO.esc(plan.frequency) : ""}
              </div>
            </div>
            <div class="co-actions">
              ${plan.status === "draft" ? `<button type="button" class="co-btn co-btn-primary co-btn-sm" data-approve-plan="${CO.esc(plan.id)}">Approve Plan &amp; Create Drafts</button>` : ""}
              <button type="button" class="co-btn co-btn-sm co-btn-danger" data-del-plan="${CO.esc(plan.id)}">Delete</button>
            </div>
          </div>
          ${items.length ? `
            <div class="co-table-wrap">
              <table class="co-table co-table-cards">
                <thead><tr><th>Date</th><th>Platform</th><th>Type</th><th>Title &amp; Idea</th><th>Hashtags</th></tr></thead>
                <tbody>
                  ${items.map(it => `
                    <tr>
                      <td class="co-cell-date" data-label="${CO.esc(CO.t("Date"))}">${CO.esc(it.scheduled_date || "")} ${CO.esc(it.scheduled_time || "")}</td>
                      <td data-label="${CO.esc(CO.t("Platform"))}"><span class="co-plat">${CO.esc(it.platform || "")}</span></td>
                      <td data-label="${CO.esc(CO.t("Type"))}">${CO.esc(it.content_type || "post")}</td>
                      <td class="co-cell-title">
                        <div style="font-weight:600">${CO.esc(it.title || "")}</div>
                        <div style="font-size:12px;color:var(--co-muted)">${CO.esc(it.caption_idea || "")}</div>
                      </td>
                      <td class="co-cell-plats">${(it.hashtags || []).map(h => `<span class="co-plat">${CO.esc(h)}</span>`).join(" ")}</td>
                    </tr>`).join("")}
                </tbody>
              </table>
            </div>` : '<div style="font-size:12px;color:var(--co-muted)">No items in this plan yet.</div>'}
        </article>`;
    }).join("");

    list.querySelectorAll("[data-approve-plan]").forEach(btn => {
      btn.onclick = async () => {
        const planId = btn.getAttribute("data-approve-plan");
        const ok = await CO.confirmAction(
          "Approve plan & create draft posts?",
          "This creates Draft posts in Content Management. Nothing will be published automatically.",
          "Approve & Create Drafts"
        );
        if (!ok) return;
        const res = await CO.apiRequest("/.netlify/functions/content-ops", {
          method: "POST",
          body: JSON.stringify({ client_id: state.clientId, action: "approve_plan", plan_id: planId, create_drafts: true, schedule_items: false })
        });
        CO.showBanner($("cpBanner"), `Plan approved! Created ${(res.created_posts || []).length} draft post(s) in Content Management.`, "success");
        loadPlans();
      };
    });

    list.querySelectorAll("[data-del-plan]").forEach(btn => {
      btn.onclick = async () => {
        const ok = await CO.confirmAction("Delete content plan?", "Existing posts will not be deleted.", "Delete plan");
        if (!ok) return;
        await CO.apiRequest("/.netlify/functions/content-ops", {
          method: "POST",
          body: JSON.stringify({ client_id: state.clientId, action: "delete_plan", plan_id: btn.getAttribute("data-del-plan") })
        });
        CO.showBanner($("cpBanner"), "Plan deleted.", "success");
        loadPlans();
      };
    });
  }

  async function loadPlans() {
    if (!state.clientId) {
      CO.showBanner($("cpBanner"), "Sign in and select a workspace to manage Content Plans.", "info");
      return;
    }
    $("cpPlansList").innerHTML = '<div class="co-skeleton" style="height:160px"></div>';
    try {
      const data = await CO.apiRequest(`/.netlify/functions/content-ops?client_id=${encodeURIComponent(state.clientId)}&view=plans`);
      state.plans = data.plans || [];
      renderPlans();
    } catch (err) {
      CO.showBanner($("cpBanner"), err.message, "error");
      $("cpPlansList").innerHTML = "";
    }
  }

  async function submitPlan(action) {
    if (!state.clientId) return;
    if (action === "create_plan" && !Object.keys(getTargets()).length) {
      CO.showBanner($("cpBanner"), "Set how many posts you need for at least one platform.", "error");
      return;
    }
    const topics = $("cpTopics").value.split(",").map(s => s.trim()).filter(Boolean);
    CO.showBanner($("cpBanner"), action === "generate_ai_plan" ? "Generating AI draft plan..." : "Saving plan...", "info");
    try {
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({
          client_id: state.clientId,
          action,
          title: $("cpTitle").value.trim(),
          period_type: $("cpPeriod").value,
          start_date: $("cpStartDate").value,
          end_date: $("cpEndDate").value,
          goals: $("cpGoals").value.trim(),
          frequency: $("cpFrequency").value.trim(),
          prompt: $("cpAiPrompt").value.trim(),
          platform_targets: getTargets(),
          topics
        })
      });
      CO.showBanner($("cpBanner"), "Draft content plan created. Review and approve when ready.", "success");
      loadPlans();
    } catch (err) {
      CO.showBanner($("cpBanner"), err.message, "error");
    }
  }

  async function init() {
    const ctx = await CO.resolveClientContext();
    state.clientId = ctx.clientId;

    const today = new Date().toISOString().slice(0, 10);
    const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    $("cpStartDate").value = today;
    $("cpEndDate").value = nextWeek;

    $("cpTargetsGrid").innerHTML = CO.PLATFORMS.map(p => `
      <div class="co-field" style="margin-bottom:0">
        <label for="cpT_${p}">${p}</label>
        <input id="cpT_${p}" data-plat="${p}" class="co-input" type="number" min="0" max="30" value="0">
      </div>`).join("");

    $("cpSamplePromptBtn").onclick = () => {
      $("cpAiPrompt").value = "Keyingi hafta Instagram uchun 5 ta post va 3 ta Reel rejalashtir";
      $("cpTitle").value = "Instagram Weekly Growth Plan";
      $("cpPeriod").value = "weekly";
    };
    $("cpGenerateAiBtn").onclick = () => submitPlan("generate_ai_plan");
    $("cpSaveManualBtn").onclick = () => submitPlan("create_plan");

    loadPlans();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
