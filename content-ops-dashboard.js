/* Content Operations Center 2.0 — Real-DB Dashboard Overview Integration for marketing-studio.html */
(() => {
  "use strict";
  const CO = window.AIVANTA_CO;
  if (!CO) return;

  function mountContainer() {
    if (document.getElementById("coDashboardSection")) return document.getElementById("coDashboardSection");
    const anchor = document.getElementById("publishing-workflow") || document.querySelector("main") || document.body;
    const sec = document.createElement("section");
    sec.id = "coDashboardSection";
    sec.className = "panel";
    sec.style.margin = "18px 0";
    sec.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px">
        <div>
          <div class="eyebrow">CONTENT OPERATIONS CENTER</div>
          <h2 style="margin:4px 0 0">Content Overview</h2>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px">
          <a class="secondary" style="text-decoration:none;padding:8px 12px;border-radius:8px;border:1px solid rgba(167,139,250,0.35);color:#f3f4ff;font-size:12px" href="/content-calendar.html">Content Calendar</a>
          <a class="secondary" style="text-decoration:none;padding:8px 12px;border-radius:8px;border:1px solid rgba(167,139,250,0.35);color:#f3f4ff;font-size:12px" href="/media-library.html">Media Library</a>
          <a class="secondary" style="text-decoration:none;padding:8px 12px;border-radius:8px;border:1px solid rgba(167,139,250,0.35);color:#f3f4ff;font-size:12px" href="/content-manager.html">Content Management</a>
          <a class="secondary" style="text-decoration:none;padding:8px 12px;border-radius:8px;border:1px solid rgba(167,139,250,0.35);color:#f3f4ff;font-size:12px" href="/content-planner.html">Content Planning</a>
        </div>
      </div>
      <div id="coDashBody" style="font-size:13px;color:#9ca3c7">Loading workspace content metrics...</div>
    `;
    if (anchor.parentNode && anchor.id === "publishing-workflow") {
      anchor.parentNode.insertBefore(sec, anchor);
    } else {
      anchor.prepend(sec);
    }
    return sec;
  }

  async function refreshDashboard(clientId) {
    mountContainer();
    const body = document.getElementById("coDashBody");
    if (!clientId) {
      body.innerHTML = '<div style="padding:12px 0">Select a client workspace to view live Content Operations statistics.</div>';
      return;
    }
    try {
      const ov = await CO.apiRequest(`/.netlify/functions/content-ops?client_id=${encodeURIComponent(clientId)}&view=overview`);
      const c = ov.counts || {};
      const tz = ov.client_timezone || "Asia/Tashkent";
      const total = c.total_content || 0;
      const dist = ov.platform_distribution || [];
      const maxDist = Math.max(1, ...dist.map(d => d.count));

      body.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin-bottom:16px">
          <div style="padding:12px;border:1px solid rgba(167,139,250,0.18);border-radius:10px;background:#0b0d18"><div style="font-size:11px;color:#9ca3c7;text-transform:uppercase">Total content</div><div style="font-size:24px;font-weight:800;color:#f3f4ff;margin-top:4px">${total}</div></div>
          <div style="padding:12px;border:1px solid rgba(167,139,250,0.18);border-radius:10px;background:#0b0d18"><div style="font-size:11px;color:#9ca3c7;text-transform:uppercase">Drafts</div><div style="font-size:24px;font-weight:800;color:#cbd5e1;margin-top:4px">${c.drafts || 0}</div></div>
          <div style="padding:12px;border:1px solid rgba(167,139,250,0.18);border-radius:10px;background:#0b0d18"><div style="font-size:11px;color:#9ca3c7;text-transform:uppercase">Scheduled</div><div style="font-size:24px;font-weight:800;color:#a78bfa;margin-top:4px">${c.scheduled || 0}</div></div>
          <div style="padding:12px;border:1px solid rgba(167,139,250,0.18);border-radius:10px;background:#0b0d18"><div style="font-size:11px;color:#9ca3c7;text-transform:uppercase">Published</div><div style="font-size:24px;font-weight:800;color:#4ade80;margin-top:4px">${c.published || 0}</div></div>
          <div style="padding:12px;border:1px solid rgba(167,139,250,0.18);border-radius:10px;background:#0b0d18"><div style="font-size:11px;color:#9ca3c7;text-transform:uppercase">Failed</div><div style="font-size:24px;font-weight:800;color:#fb7185;margin-top:4px">${c.failed || 0}</div></div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px">
          <div style="padding:14px;border:1px solid rgba(167,139,250,0.16);border-radius:12px;background:#0b0d18">
            <h3 style="margin:0 0 8px;font-size:14px;color:#f3f4ff">Upcoming publications</h3>
            ${(ov.upcoming_publications || []).length
              ? ov.upcoming_publications.slice(0, 5).map(u => `<div style="padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.06)"><b>${CO.esc(u.title)}</b><div style="font-size:11px;color:#9ca3c7">${CO.formatDateInTz(u.scheduled_at, tz)} · ${(u.platforms || []).join(", ") || "No platform"}</div></div>`).join("")
              : '<div style="color:#9ca3c7;font-size:12px">No upcoming scheduled posts.</div>'}
          </div>

          <div style="padding:14px;border:1px solid rgba(167,139,250,0.16);border-radius:12px;background:#0b0d18">
            <h3 style="margin:0 0 8px;font-size:14px;color:#f3f4ff">Recent activity</h3>
            ${(ov.recent_activity || []).length
              ? ov.recent_activity.slice(0, 5).map(r => `<div style="padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.06)"><b>${CO.esc(r.title)}</b><div style="font-size:11px;color:#9ca3c7">${CO.esc(CO.STATUS_LABELS[r.status] || r.status)} · ${CO.formatDateInTz(r.updated_at, tz)}</div></div>`).join("")
              : '<div style="color:#9ca3c7;font-size:12px">No recent content activity yet.</div>'}
          </div>

          <div style="padding:14px;border:1px solid rgba(167,139,250,0.16);border-radius:12px;background:#0b0d18">
            <h3 style="margin:0 0 8px;font-size:14px;color:#f3f4ff">Distribution by platform</h3>
            ${dist.length
              ? dist.map(d => `<div style="margin-bottom:8px"><div style="display:flex;justify-content:space-between;font-size:12px"><span>${CO.esc(d.platform)}</span><b>${d.count}</b></div><div style="height:6px;border-radius:999px;background:rgba(255,255,255,0.08);overflow:hidden;margin-top:3px"><div style="height:100%;width:${Math.round((d.count / maxDist) * 100)}%;background:linear-gradient(90deg,#7c5cff,#a78bfa)"></div></div></div>`).join("")
              : '<div style="color:#9ca3c7;font-size:12px">No platform distribution data yet.</div>'}
          </div>

          <div style="padding:14px;border:1px solid rgba(167,139,250,0.16);border-radius:12px;background:#0b0d18">
            <h3 style="margin:0 0 8px;font-size:14px;color:#f3f4ff">This week’s content plan</h3>
            ${ov.this_week_plan
              ? `<div><b>${CO.esc(ov.this_week_plan.title)}</b><div style="font-size:11px;color:#9ca3c7;margin:4px 0">${CO.esc(ov.this_week_plan.start_date)} → ${CO.esc(ov.this_week_plan.end_date)} · ${CO.esc(ov.this_week_plan.status)}</div><div style="font-size:12px;color:#cbd5e1">${(ov.this_week_plan.plan_items || []).length} planned item(s)</div><a href="/content-planner.html" style="display:inline-block;margin-top:8px;color:#a78bfa;font-size:12px">Open Content Planner →</a></div>`
              : '<div style="color:#9ca3c7;font-size:12px">No active weekly plan yet. <a href="/content-planner.html" style="color:#a78bfa">Create a plan →</a></div>'}
          </div>
        </div>
      `;
    } catch (err) {
      body.innerHTML = `<div style="color:#fda4af">${CO.esc(err.message)}</div>`;
    }
  }

  document.addEventListener("DOMContentLoaded", async () => {
    mountContainer();
    const ctx = await CO.resolveClientContext();
    refreshDashboard(ctx.clientId);
    const clientSel = document.getElementById("client");
    if (clientSel) {
      clientSel.addEventListener("change", () => {
        if (clientSel.value) {
          localStorage.setItem("aivanta_active_client_id", clientSel.value);
          refreshDashboard(clientSel.value);
        }
      });
    }
  });
})();
