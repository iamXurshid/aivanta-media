(() => {
  "use strict";
  const CO = window.AIVANTA_CO;
  const $ = id => document.getElementById(id);

  const state = {
    clientId: "",
    timezone: "Asia/Tashkent",
    posts: [],
    selectedIds: new Set(),
    rescheduleSingleId: null
  };

  function syncBulkBar() {
    const n = state.selectedIds.size;
    $("cmSelectedCount").textContent = `${n} selected`;
    $("cmBulkBar").classList.toggle("is-visible", n > 0);
  }

  function renderTable() {
    const wrap = $("cmContainer");
    if (!state.posts.length) {
      wrap.innerHTML = `
        <div class="co-empty">
          <h3>No posts match your filters</h3>
          <p>Create a new post in Workflow or generate a draft plan in Content Planning.</p>
        </div>`;
      return;
    }

    const allSelected = state.posts.length > 0 && state.posts.every(p => state.selectedIds.has(p.id));
    wrap.innerHTML = `
      <div class="co-table-wrap">
        <table class="co-table">
          <thead>
            <tr>
              <th style="width:36px"><input type="checkbox" id="cmSelectAll" ${allSelected ? "checked" : ""} aria-label="Select all posts"></th>
              <th>Post</th>
              <th>Platforms</th>
              <th>Status</th>
              <th>Scheduled (${CO.esc(state.timezone)})</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.posts.map(p => {
              const st = p.effective_status || p.status || "draft";
              const label = CO.STATUS_LABELS[st] || st;
              const checked = state.selectedIds.has(p.id);
              return `
                <tr>
                  <td><input type="checkbox" data-sel="${CO.esc(p.id)}" ${checked ? "checked" : ""} aria-label="Select ${CO.esc(p.title)}"></td>
                  <td>
                    <div style="font-weight:600;cursor:pointer" data-detail="${CO.esc(p.id)}">${CO.esc(p.title || "(Untitled)")}</div>
                    <div style="font-size:12px;color:var(--co-muted);max-width:340px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${CO.esc(p.content || "")}</div>
                    ${p.last_error ? `<div style="font-size:11px;color:var(--co-danger);margin-top:3px">⚠ ${CO.esc(p.last_error)}</div>` : ""}
                  </td>
                  <td>${(p.platforms || []).length ? p.platforms.map(pl => `<span class="co-plat">${CO.esc(pl)}</span>`).join(" ") : '<span style="color:var(--co-muted)">—</span>'}</td>
                  <td><span class="co-pill co-status-${CO.esc(st)}">${CO.esc(label)}</span></td>
                  <td>${p.scheduled_at ? CO.formatDateInTz(p.scheduled_at, state.timezone) : "—"}</td>
                  <td>
                    <div class="co-actions" style="gap:6px">
                      <button type="button" class="co-btn co-btn-sm" data-detail="${CO.esc(p.id)}">Details</button>
                      <button type="button" class="co-btn co-btn-sm" data-edit="${CO.esc(p.id)}">Edit</button>
                      <button type="button" class="co-btn co-btn-sm" data-resched="${CO.esc(p.id)}">Reschedule</button>
                      <button type="button" class="co-btn co-btn-sm" data-dup="${CO.esc(p.id)}">Duplicate</button>
                      <button type="button" class="co-btn co-btn-sm" data-arch="${CO.esc(p.id)}">Archive</button>
                      <button type="button" class="co-btn co-btn-sm co-btn-danger" data-del="${CO.esc(p.id)}">Delete</button>
                    </div>
                  </td>
                </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>`;

    $("cmSelectAll")?.addEventListener("change", e => {
      if (e.target.checked) state.posts.forEach(p => state.selectedIds.add(p.id));
      else state.selectedIds.clear();
      renderTable();
      syncBulkBar();
    });

    wrap.querySelectorAll("[data-sel]").forEach(cb => {
      cb.addEventListener("change", () => {
        const id = cb.getAttribute("data-sel");
        if (cb.checked) state.selectedIds.add(id); else state.selectedIds.delete(id);
        syncBulkBar();
      });
    });

    wrap.querySelectorAll("[data-detail]").forEach(el => el.addEventListener("click", () => openDetail(el.getAttribute("data-detail"))));
    wrap.querySelectorAll("[data-edit]").forEach(el => el.addEventListener("click", () => {
      const post = state.posts.find(x => x.id === el.getAttribute("data-edit"));
      if (post) CO.handoffPostToWorkflow(post, "edit");
    }));
    wrap.querySelectorAll("[data-resched]").forEach(el => el.addEventListener("click", () => {
      state.rescheduleSingleId = el.getAttribute("data-resched");
      $("cmSchedTitle").textContent = "Reschedule Post";
      $("cmStaggerWrap").style.display = "none";
      $("cmSchedModal").classList.add("is-open");
    }));
    wrap.querySelectorAll("[data-dup]").forEach(el => el.addEventListener("click", async () => {
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "duplicate_post", post_id: el.getAttribute("data-dup") })
      });
      CO.showBanner($("cmBanner"), "Post duplicated as draft.", "success");
      loadPosts();
    }));
    wrap.querySelectorAll("[data-arch]").forEach(el => el.addEventListener("click", async () => {
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "archive_post", post_id: el.getAttribute("data-arch") })
      });
      CO.showBanner($("cmBanner"), "Post archived.", "success");
      loadPosts();
    }));
    wrap.querySelectorAll("[data-del]").forEach(el => el.addEventListener("click", async () => {
      const ok = await CO.confirmAction("Delete post?", "This action cannot be undone.", "Delete post");
      if (!ok) return;
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "delete_post", post_id: el.getAttribute("data-del") })
      });
      CO.showBanner($("cmBanner"), "Post deleted.", "success");
      loadPosts();
    }));
  }

  async function openDetail(postId) {
    $("cmDetailModal").classList.add("is-open");
    $("cmDetailBody").innerHTML = '<div class="co-skeleton" style="height:160px"></div>';
    try {
      const data = await CO.apiRequest(`/.netlify/functions/content-ops?client_id=${encodeURIComponent(state.clientId)}&view=post_detail&post_id=${encodeURIComponent(postId)}`);
      const p = data.post;
      const st = p.effective_status || p.status || "draft";
      $("cmDetailTitle").textContent = p.title || "Post Details";
      $("cmDetailBody").innerHTML = `
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px">
          <span class="co-pill co-status-${CO.esc(st)}">${CO.esc(CO.STATUS_LABELS[st] || st)}</span>
          <span class="co-plat">${CO.esc(p.content_type || "post")}</span>
          ${(p.target_platforms || []).map(pl => `<span class="co-plat">${CO.esc(pl)}</span>`).join("")}
        </div>
        <div class="co-field"><label>Caption</label><div class="co-card" style="white-space:pre-wrap;font-size:13px">${CO.esc(p.content || "(No caption)")}</div></div>
        <div class="co-field"><label>Hashtags</label><div style="display:flex;flex-wrap:wrap;gap:6px">${(p.hashtags || []).length ? p.hashtags.map(h => `<span class="co-plat">${CO.esc(h)}</span>`).join("") : '<span style="color:var(--co-muted)">None</span>'}</div></div>
        <div class="co-field"><label>Scheduled date (${CO.esc(state.timezone)})</label><div>${p.scheduled_at ? CO.formatDateInTz(p.scheduled_at, state.timezone) : "Not scheduled"}</div></div>
        <div class="co-field">
          <label>Publishing status &amp; history</label>
          ${(p.publications || []).length
            ? (p.publications || []).map(pub => `
                <div class="co-card" style="padding:10px;margin-bottom:8px;font-size:12px">
                  <b>${CO.esc(pub.platform)}</b> — <span class="co-pill co-status-${CO.esc(pub.status)}">${CO.esc(pub.status)}</span>
                  ${pub.published_at ? ` · Published: ${CO.formatDateInTz(pub.published_at, state.timezone)}` : ""}
                  ${pub.last_error_message ? `<div style="color:var(--co-danger);margin-top:4px">Error (${CO.esc(pub.last_error_code || "ERR")}): ${CO.esc(pub.last_error_message)}</div>` : ""}
                </div>`).join("")
            : '<div style="font-size:12px;color:var(--co-muted)">No platform publications yet.</div>'}
          ${(p.attempts || []).length
            ? '<div style="font-size:11px;color:var(--co-muted);margin-top:6px">Attempts: ' + p.attempts.map(a => `#${a.attempt_number} ${a.outcome} (${CO.formatDateInTz(a.started_at, state.timezone)})`).join(" · ") + "</div>"
            : ""}
        </div>
      `;
    } catch (err) {
      $("cmDetailBody").innerHTML = `<div class="co-banner is-visible co-banner-error">${CO.esc(err.message)}</div>`;
    }
  }

  async function loadPosts() {
    if (!state.clientId) {
      CO.showBanner($("cmBanner"), "Sign in and select a workspace to manage posts.", "info");
      return;
    }
    $("cmContainer").innerHTML = '<div class="co-skeleton" style="height:220px"></div>';
    try {
      const qs = new URLSearchParams({
        client_id: state.clientId,
        view: "posts",
        q: $("cmSearch").value.trim(),
        platform: $("cmPlatformFilter").value,
        status: $("cmStatusFilter").value,
        date_from: $("cmDateFrom").value,
        date_to: $("cmDateTo").value,
        sort: $("cmSort").value
      });
      const data = await CO.apiRequest("/.netlify/functions/content-ops?" + qs.toString());
      state.posts = data.posts || [];
      state.timezone = data.client_timezone || state.timezone;
      renderTable();
      syncBulkBar();
    } catch (err) {
      CO.showBanner($("cmBanner"), err.message, "error");
      $("cmContainer").innerHTML = "";
    }
  }

  async function init() {
    const ctx = await CO.resolveClientContext();
    state.clientId = ctx.clientId;

    ["cmSearch", "cmPlatformFilter", "cmStatusFilter", "cmDateFrom", "cmDateTo", "cmSort"].forEach(id => {
      $(id).addEventListener(id === "cmSearch" ? "input" : "change", () => loadPosts());
    });

    $("cmQuickNewBtn").onclick = async () => {
      const title = prompt("Draft post title:");
      if (!title || !title.trim()) return;
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "create_post", title: title.trim(), status: "draft", target_platforms: ["instagram"] })
      });
      CO.showBanner($("cmBanner"), "Draft created.", "success");
      loadPosts();
    };

    $("cmDetailClose").onclick = () => $("cmDetailModal").classList.remove("is-open");
    $("cmClearSelBtn").onclick = () => { state.selectedIds.clear(); renderTable(); syncBulkBar(); };

    // Bulk status
    $("cmBulkStatusSelect").onchange = async e => {
      const st = e.target.value;
      if (!st || !state.selectedIds.size) return;
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "bulk_status", post_ids: [...state.selectedIds], status: st })
      });
      e.target.value = "";
      state.selectedIds.clear();
      CO.showBanner($("cmBanner"), "Bulk status updated.", "success");
      loadPosts();
    };

    // Bulk archive & delete (with confirmation)
    $("cmBulkArchiveBtn").onclick = async () => {
      const ids = [...state.selectedIds];
      const ok = await CO.confirmAction("Archive selected posts?", `Archive ${ids.length} post(s)?`, "Archive");
      if (!ok) return;
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "bulk_archive", post_ids: ids })
      });
      state.selectedIds.clear();
      CO.showBanner($("cmBanner"), `Archived ${ids.length} post(s).`, "success");
      loadPosts();
    };

    $("cmBulkDeleteBtn").onclick = async () => {
      const ids = [...state.selectedIds];
      const ok = await CO.confirmAction("Delete selected posts?", `Permanently delete ${ids.length} post(s)? This cannot be undone.`, "Delete all");
      if (!ok) return;
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "bulk_delete", post_ids: ids })
      });
      state.selectedIds.clear();
      CO.showBanner($("cmBanner"), `Deleted ${ids.length} post(s).`, "success");
      loadPosts();
    };

    // Bulk schedule / single reschedule modal
    $("cmBulkScheduleBtn").onclick = () => {
      state.rescheduleSingleId = null;
      $("cmSchedTitle").textContent = `Bulk Schedule (${state.selectedIds.size} posts)`;
      $("cmStaggerWrap").style.display = "flex";
      $("cmSchedModal").classList.add("is-open");
    };
    const closeSched = () => $("cmSchedModal").classList.remove("is-open");
    $("cmSchedClose").onclick = closeSched;
    $("cmSchedCancel").onclick = closeSched;
    $("cmSchedSave").onclick = async () => {
      const val = $("cmSchedDate").value;
      if (!val) return;
      const iso = new Date(val).toISOString();
      if (state.rescheduleSingleId) {
        await CO.apiRequest("/.netlify/functions/content-ops", {
          method: "POST",
          body: JSON.stringify({ client_id: state.clientId, action: "reschedule_post", post_id: state.rescheduleSingleId, scheduled_at: iso })
        });
      } else {
        await CO.apiRequest("/.netlify/functions/content-ops", {
          method: "POST",
          body: JSON.stringify({
            client_id: state.clientId,
            action: "bulk_schedule",
            post_ids: [...state.selectedIds],
            scheduled_at: iso,
            stagger_hours: Number($("cmStaggerHours").value || 0)
          })
        });
        state.selectedIds.clear();
      }
      closeSched();
      CO.showBanner($("cmBanner"), "Schedule updated.", "success");
      loadPosts();
    };

    // Bulk platforms modal
    $("cmPlatChecks").innerHTML = CO.PLATFORMS.map(p => `<label class="co-plat" style="cursor:pointer;gap:6px"><input type="checkbox" value="${p}"> ${p}</label>`).join("");
    $("cmBulkPlatformsBtn").onclick = () => $("cmPlatModal").classList.add("is-open");
    const closePlat = () => $("cmPlatModal").classList.remove("is-open");
    $("cmPlatClose").onclick = closePlat;
    $("cmPlatCancel").onclick = closePlat;
    $("cmPlatSave").onclick = async () => {
      const platforms = [...$("cmPlatChecks").querySelectorAll("input:checked")].map(i => i.value);
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({
          client_id: state.clientId,
          action: "bulk_platforms",
          post_ids: [...state.selectedIds],
          mode: $("cmPlatMode").value,
          platforms
        })
      });
      closePlat();
      state.selectedIds.clear();
      CO.showBanner($("cmBanner"), "Platforms updated.", "success");
      loadPosts();
    };

    loadPosts();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
