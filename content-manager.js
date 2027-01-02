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

  // Perf: render the posts table in pages of 50 rows ("Show more") so large
  // workspaces do not build thousands of rows and listeners at once.
  const PAGE_SIZE = 50;
  let visibleCount = PAGE_SIZE;
  let loadSeq = 0;
  let tableBound = false;

  function bindTableOnce(wrap) {
    if (tableBound) return;
    tableBound = true;
    wrap.addEventListener("change", e => {
      const t = e.target;
      if (t && t.id === "cmSelectAll") {
        if (t.checked) state.posts.forEach(p => state.selectedIds.add(p.id));
        else state.selectedIds.clear();
        renderTable();
        syncBulkBar();
        return;
      }
      if (t && t.hasAttribute && t.hasAttribute("data-sel")) {
        const id = t.getAttribute("data-sel");
        if (t.checked) state.selectedIds.add(id); else state.selectedIds.delete(id);
        syncBulkBar();
      }
    }, true); // capture: programmatic change events do not bubble
    wrap.addEventListener("click", async e => {
      const hit = sel => { const el = e.target.closest?.(sel); return el && wrap.contains(el) ? el : null; };
      if (hit("[data-more-rows]")) { visibleCount += PAGE_SIZE; renderTable(); return; }
      let el;
      if ((el = hit("[data-detail]"))) { openDetail(el.getAttribute("data-detail")); return; }
      if ((el = hit("[data-edit]"))) {
        const post = state.posts.find(x => x.id === el.getAttribute("data-edit"));
        if (post) CO.handoffPostToWorkflow(post, "edit");
        return;
      }
      if ((el = hit("[data-resched]"))) {
        state.rescheduleSingleId = el.getAttribute("data-resched");
        $("cmSchedTitle").textContent = "Reschedule Post";
        $("cmStaggerWrap").style.display = "none";
        const current = state.posts.find(x => x.id === state.rescheduleSingleId)?.scheduled_at;
        $("cmSchedDate").value = current ? CO.dateKeyInTz(current, state.timezone) + "T" + CO.timeKeyInTz(current, state.timezone) : "";
        CO.modalError($("cmSchedModal"), "");
        $("cmSchedModal").classList.add("is-open");
        return;
      }
      const OPS = { "data-dup": ["duplicate_post", "Post duplicated as draft."], "data-arch": ["archive_post", "Post archived."] };
      for (const attr of Object.keys(OPS)) {
        if ((el = hit("[" + attr + "]"))) {
          try {
            await CO.apiRequest("/.netlify/functions/content-ops", {
              method: "POST",
              body: JSON.stringify({ client_id: state.clientId, action: OPS[attr][0], post_id: el.getAttribute(attr) })
            });
            CO.showBanner($("cmBanner"), OPS[attr][1], "success");
            loadPosts();
          } catch (err) { CO.showBanner($("cmBanner"), err.message, "error"); }
          return;
        }
      }
      if ((el = hit("[data-del]"))) {
        const ok = await CO.confirmAction("Delete post?", "This action cannot be undone.", "Delete post");
        if (!ok) return;
        try {
          await CO.apiRequest("/.netlify/functions/content-ops", {
            method: "POST",
            body: JSON.stringify({ client_id: state.clientId, action: "delete_post", post_id: el.getAttribute("data-del") })
          });
          CO.showBanner($("cmBanner"), "Post deleted.", "success");
          loadPosts();
        } catch (err) { CO.showBanner($("cmBanner"), err.message, "error"); }
      }
    });
  }

  function renderTable() {
    bindTableOnce($("cmContainer"));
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
        <table class="co-table co-table-cards">
          <thead>
            <tr>
              <th class="co-cell-check" style="width:36px" data-label="${CO.esc(CO.t("Select all posts"))}"><input type="checkbox" id="cmSelectAll" ${allSelected ? "checked" : ""} aria-label="Select all posts"></th>
              <th>Post</th>
              <th>Platforms</th>
              <th>Status</th>
              <th>${CO.esc(CO.t("Scheduled ({name})", { name: state.timezone }))}</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.posts.slice(0, visibleCount).map(p => {
              const st = p.effective_status || p.status || "draft";
              const label = CO.STATUS_LABELS[st] || st;
              const checked = state.selectedIds.has(p.id);
              return `
                <tr>
                  <td class="co-cell-check"><input type="checkbox" data-sel="${CO.esc(p.id)}" ${checked ? "checked" : ""} aria-label="${CO.esc(CO.t("Select {title}", { title: p.title }))}"></td>
                  <td class="co-cell-title">
                    <div style="font-weight:600;cursor:pointer" data-detail="${CO.esc(p.id)}">${CO.esc(p.title || "(Untitled)")}</div>
                    <div class="co-cell-text">${CO.esc(p.content || "")}</div>
                    ${p.last_error ? `<div style="font-size:11px;color:var(--co-danger);margin-top:3px">⚠ ${CO.esc(p.last_error)}</div>` : ""}
                  </td>
                  <td class="co-cell-plats" data-label="${CO.esc(CO.t("Platforms"))}">${(p.platforms || []).length ? p.platforms.map(pl => `<span class="co-plat">${CO.esc(pl)}</span>`).join(" ") : '<span style="color:var(--co-muted)">—</span>'}</td>
                  <td data-label="${CO.esc(CO.t("Status"))}"><span class="co-pill co-status-${CO.esc(st)}">${CO.esc(label)}</span></td>
                  <td class="co-cell-date" data-label="${CO.esc(CO.t("Scheduled"))}">${p.scheduled_at ? CO.formatDateInTz(p.scheduled_at, state.timezone) : "—"}</td>
                  <td class="co-cell-actions">
                    <div class="co-actions">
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
      </div>` +
      (state.posts.length > visibleCount ? `<div style="text-align:center;margin-top:12px"><button type="button" class="co-btn co-btn-sm" data-more-rows>Show more (${state.posts.length - visibleCount} remaining)</button></div>` : "");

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
        <div class="co-field"><label>${CO.esc(CO.t("Scheduled ({name})", { name: state.timezone }))}</label><div>${p.scheduled_at ? CO.formatDateInTz(p.scheduled_at, state.timezone) : "Not scheduled"}</div></div>
        <div class="co-field">
          <label>Publishing status &amp; history</label>
          ${(p.publications || []).length
            ? (p.publications || []).map(pub => `
                <div class="co-card" style="padding:10px;margin-bottom:8px;font-size:12px">
                  <b>${CO.esc(pub.platform)}</b> — <span class="co-pill co-status-${CO.esc(pub.status)}">${CO.esc(pub.status)}</span>
                  ${pub.published_at ? ` · Published: ${CO.formatDateInTz(pub.published_at, state.timezone)}` : ""}
                  ${pub.last_error_message ? `<div style="color:var(--co-danger);margin-top:4px"><span>${CO.esc(pub.last_error_message)}</span> <small>(${CO.esc(pub.last_error_code || "ERR")})</small></div>` : ""}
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
    const seq = ++loadSeq;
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
      if (seq !== loadSeq) return;
      state.posts = data.posts || [];
      visibleCount = PAGE_SIZE;
      state.timezone = data.client_timezone || state.timezone;
      renderTable();
      syncBulkBar();
    } catch (err) {
      if (seq !== loadSeq) return;
      CO.showBanner($("cmBanner"), err.message, "error");
      $("cmContainer").innerHTML = '<div class="co-empty"><h3>Could not load posts</h3><p>' + CO.esc(err.message) + '</p><button type="button" class="co-btn co-btn-sm" id="cmRetryBtn">Retry</button></div>';
      const retry = $("cmRetryBtn");
      if (retry) retry.onclick = () => loadPosts();
    }
  }

  function askQuickDraftTitle() {
    let dialog = $("cmQuickDraftDialog");
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "cmQuickDraftDialog";
      dialog.style.cssText = "width:min(440px,calc(100vw - 32px));border:1px solid rgba(167,139,250,.35);border-radius:14px;padding:22px;background:#111321;color:#f3f4ff;box-shadow:0 24px 80px rgba(0,0,0,.5)";
      dialog.innerHTML = `
        <form method="dialog" style="display:grid;gap:14px">
          <h2 style="margin:0;font-size:18px">Create quick draft</h2>
          <label for="cmQuickDraftTitle" style="display:grid;gap:7px;font-size:13px;color:#cbd5e1">Post title
            <input id="cmQuickDraftTitle" required maxlength="180" autocomplete="off" style="width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #41435b;border-radius:8px;background:#090b14;color:#fff">
          </label>
          <div style="display:flex;justify-content:flex-end;gap:8px">
            <button type="button" id="cmQuickDraftCancel" class="co-btn">Cancel</button>
            <button type="submit" value="save" class="co-btn co-btn-primary">Create draft</button>
          </div>
        </form>`;
      document.body.appendChild(dialog);
      dialog.querySelector("#cmQuickDraftCancel").addEventListener("click", () => dialog.close("cancel"));
    }
    const input = dialog.querySelector("#cmQuickDraftTitle");
    input.value = "";
    dialog.returnValue = "";
    return new Promise(resolve => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "save" ? input.value.trim() : ""), { once: true });
      dialog.showModal();
      input.focus();
    });
  }

  async function init() {
    const ctx = await CO.resolveClientContext();
    state.clientId = ctx.clientId;

    ["cmSearch", "cmPlatformFilter", "cmStatusFilter", "cmDateFrom", "cmDateTo", "cmSort"].forEach(id => {
      if (id === "cmSearch") {
        let t = null;
        $(id).addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => loadPosts(), 250); });
      } else $(id).addEventListener("change", () => loadPosts());
    });

    $("cmQuickNewBtn").onclick = async () => {
      const title = await askQuickDraftTitle();
      if (!title) return;
      try {
        await CO.apiRequest("/.netlify/functions/content-ops", {
          method: "POST",
          body: JSON.stringify({ client_id: state.clientId, action: "create_post", title, status: "draft", target_platforms: ["instagram"] })
        });
        CO.showBanner($("cmBanner"), "Draft created.", "success");
        loadPosts();
      } catch (err) {
        CO.showBanner($("cmBanner"), err.message, "error");
      }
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
      CO.modalError($("cmSchedModal"), "");
      if (!val) { CO.modalError($("cmSchedModal"), "Choose a date and time."); return; }
      await CO.runAction($("cmSchedSave"), msg => CO.modalError($("cmSchedModal"), msg), async () => {
      const iso = CO.localDateTimeToIso(val.slice(0, 10), val.slice(11, 16), state.timezone);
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
      });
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
