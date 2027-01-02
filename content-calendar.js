(() => {
  "use strict";
  const CO = window.AIVANTA_CO;
  const $ = id => document.getElementById(id);

  const state = {
    clientId: "",
    timezone: "Asia/Tashkent",
    view: "month",
    cursor: new Date(),
    posts: [],
    activePost: null,
    dragPostId: null,
    expandedDays: new Set(),
    listLimit: 50
  };
  let loadSeq = 0;

  // Perf: cap DOM per month/week cell and per list page; hidden posts stay reachable
  // through "+N more" (expands the day) — no post is removed from the data.
  const CELL_LIMIT = 4;
  const LIST_PAGE = 50;

  function isoDay(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function postDayKey(p) {
    const raw = p.scheduled_at || p.created_at;
    return raw ? CO.dateKeyInTz(raw, state.timezone) : "";
  }

  function renderItemCard(p) {
    const st = p.effective_status || p.status || "draft";
    const thumb = Array.isArray(p.media) && p.media[0]?.url
      ? `<img src="${CO.esc(p.media[0].url)}" alt="" loading="lazy" decoding="async" width="28" height="28" style="width:28px;height:28px;border-radius:5px;object-fit:cover;flex-shrink:0">`
      : "";
    return `
      <div class="co-cal-item" draggable="true" data-post-id="${CO.esc(p.id)}">
        <div style="display:flex;align-items:center;gap:6px">
          ${thumb}
          <div class="co-cal-item-title">${CO.esc(p.title || "(Untitled)")}</div>
        </div>
        <div class="co-cal-item-meta">
          <span class="co-pill co-status-${CO.esc(st)}" style="font-size:11px;padding:2px 6px">${CO.esc(CO.STATUS_LABELS[st] || st)}</span>
          ${(p.platforms || []).slice(0, 3).map(pl => `<span class="co-plat" style="font-size:11px;padding:1px 5px">${CO.esc(pl)}</span>`).join("")}
        </div>
      </div>`;
  }

  // Perf: one delegated listener set on the container instead of 3-4 listeners per
  // post/cell on every re-render (listeners are not re-created, so none pile up).
  let interactionsBound = false;
  function bindCalendarInteractions() {
    if (interactionsBound) return;
    const root = $("calContainer");
    if (!root) return;
    interactionsBound = true;
    root.addEventListener("click", e => {
      const more = e.target.closest?.("[data-more-day]");
      if (more && root.contains(more)) {
        e.stopPropagation();
        state.expandedDays.add(more.getAttribute("data-more-day"));
        renderCalendar();
        return;
      }
      const less = e.target.closest?.("[data-less-day]");
      if (less && root.contains(less)) {
        e.stopPropagation();
        state.expandedDays.delete(less.getAttribute("data-less-day"));
        renderCalendar();
        return;
      }
      const moreList = e.target.closest?.("[data-list-more]");
      if (moreList && root.contains(moreList)) {
        state.listLimit += LIST_PAGE;
        renderCalendar();
        return;
      }
      const add = e.target.closest?.("[data-add-day]");
      if (add && root.contains(add)) {
        e.stopPropagation();
        openCreateModal(add.getAttribute("data-add-day"));
        return;
      }
      const el = e.target.closest?.("[data-post-id]");
      if (el && root.contains(el)) {
        const post = state.posts.find(x => x.id === el.getAttribute("data-post-id"));
        if (post) openDetailModal(post);
      }
    });
    root.addEventListener("dragstart", e => {
      const el = e.target.closest?.("[data-post-id]");
      if (!el) return;
      state.dragPostId = el.getAttribute("data-post-id");
      e.dataTransfer?.setData("text/plain", state.dragPostId || "");
    });
    root.addEventListener("dragover", e => {
      const cell = e.target.closest?.("[data-day-cell]");
      if (!cell) return;
      e.preventDefault();
      cell.classList.add("is-drag-over");
    });
    root.addEventListener("dragleave", e => {
      const cell = e.target.closest?.("[data-day-cell]");
      if (cell && !cell.contains(e.relatedTarget)) cell.classList.remove("is-drag-over");
    });
    root.addEventListener("drop", async e => {
      const cell = e.target.closest?.("[data-day-cell]");
      if (!cell) return;
      e.preventDefault();
      cell.classList.remove("is-drag-over");
      const postId = state.dragPostId || e.dataTransfer?.getData("text/plain");
      const targetDay = cell.getAttribute("data-day-cell");
      if (!postId || !targetDay) return;
      await rescheduleToDay(postId, targetDay);
    });
  }

  function renderDayItems(key, items) {
    if (items.length <= CELL_LIMIT || state.expandedDays.has(key)) {
      return items.map(renderItemCard).join("") +
        (items.length > CELL_LIMIT ? `<button type="button" class="co-cal-more" data-less-day="${CO.esc(key)}" style="font-size:10px;background:none;border:0;color:var(--co-muted);cursor:pointer;padding:2px 0">Show less</button>` : "");
    }
    return items.slice(0, CELL_LIMIT).map(renderItemCard).join("") +
      `<button type="button" class="co-cal-more" data-more-day="${CO.esc(key)}" aria-label="Show ${items.length - CELL_LIMIT} more posts on ${CO.esc(key)}" style="font-size:10px;background:none;border:0;color:#a78bfa;cursor:pointer;padding:2px 0">+${items.length - CELL_LIMIT} more</button>`;
  }

  async function rescheduleToDay(postId, targetDay) {
    const existing = state.posts.find(p => p.id === postId);
    const timePart = existing?.scheduled_at ? CO.timeKeyInTz(existing.scheduled_at, state.timezone) : "10:00";
    const iso = CO.localDateTimeToIso(targetDay, timePart, state.timezone);
    try {
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "reschedule_post", post_id: postId, scheduled_at: iso, keep_status: true })
      });
      CO.showBanner($("calBanner"), `Post moved to ${targetDay}.`, "success");
      loadCalendar();
    } catch (err) {
      CO.showBanner($("calBanner"), err.message, "error");
    }
  }

  function renderCalendar() {
    const root = $("calContainer");
    const byDay = new Map();
    for (const p of state.posts) {
      const key = postDayKey(p);
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(p);
    }

    const todayKey = CO.dateKeyInTz(new Date().toISOString(), state.timezone);

    if (state.view === "list") {
      $("calPeriodLabel").textContent = "List View";
      if (!state.posts.length) {
        root.innerHTML = '<div class="co-empty"><h3>No scheduled or draft posts</h3><p>Click "+ New post" to schedule content on the calendar.</p></div>';
        return;
      }
      const listPosts = state.posts.slice(0, state.listLimit);
      const listRemaining = state.posts.length - listPosts.length;
      root.innerHTML = `
        <div class="co-table-wrap">
          <table class="co-table co-table-cards">
            <thead><tr><th>${CO.esc(CO.t("Date ({name})", { name: state.timezone }))}</th><th>Post</th><th>Platforms</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${listPosts.map(p => {
                const st = p.effective_status || p.status || "draft";
                return `<tr>
                  <td class="co-cell-date" data-label="${CO.esc(CO.t("Date"))}">${p.scheduled_at ? CO.formatDateInTz(p.scheduled_at, state.timezone) : "Unscheduled"}</td>
                  <td class="co-cell-title"><b>${CO.esc(p.title || "(Untitled)")}</b></td>
                  <td class="co-cell-plats" data-label="${CO.esc(CO.t("Platforms"))}">${(p.platforms || []).map(pl => `<span class="co-plat">${CO.esc(pl)}</span>`).join(" ") || "—"}</td>
                  <td data-label="${CO.esc(CO.t("Status"))}"><span class="co-pill co-status-${CO.esc(st)}">${CO.esc(CO.STATUS_LABELS[st] || st)}</span></td>
                  <td class="co-cell-actions"><div class="co-actions"><button type="button" class="co-btn co-btn-sm" data-post-id="${CO.esc(p.id)}">Open / Move</button></div></td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
        ${listRemaining > 0 ? `<div style="text-align:center;margin-top:12px"><button type="button" class="co-btn co-btn-sm" data-list-more>Show more (${listRemaining} remaining)</button></div>` : ""}`;
      bindCalendarInteractions();
      return;
    }

    if (state.view === "day") {
      const dayKey = isoDay(state.cursor);
      $("calPeriodLabel").textContent = dayKey;
      const items = byDay.get(dayKey) || [];
      root.innerHTML = `
        <div class="co-cal-cell ${dayKey === todayKey ? "is-today" : ""}" data-day-cell="${dayKey}" style="min-height:260px">
          <div class="co-cal-cell-head">
            <span>${dayKey} (${items.length} posts)</span>
            <button type="button" class="co-cal-add" data-add-day="${dayKey}" title="Add post">+</button>
          </div>
          ${items.length ? items.map(renderItemCard).join("") : '<div style="color:var(--co-muted);font-size:13px;padding:16px 0">No posts on this day.</div>'}
        </div>`;
      bindCalendarInteractions();
      return;
    }

    const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const days = [];
    if (state.view === "week") {
      const d = new Date(state.cursor);
      const dow = (d.getDay() + 6) % 7;
      d.setDate(d.getDate() - dow);
      for (let i = 0; i < 7; i++) {
        const cur = new Date(d);
        cur.setDate(d.getDate() + i);
        days.push({ date: cur, otherMonth: false });
      }
      $("calPeriodLabel").textContent = `${isoDay(days[0].date)} — ${isoDay(days[6].date)}`;
    } else {
      const year = state.cursor.getFullYear();
      const month = state.cursor.getMonth();
      $("calPeriodLabel").textContent = window.AIVANTA_I18N?.formatDate?.(state.cursor, { day: false, time: false })
        || state.cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
      const first = new Date(year, month, 1);
      const startDow = (first.getDay() + 6) % 7;
      const gridStart = new Date(year, month, 1 - startDow);
      for (let i = 0; i < 42; i++) {
        const cur = new Date(gridStart);
        cur.setDate(gridStart.getDate() + i);
        days.push({ date: cur, otherMonth: cur.getMonth() !== month });
      }
    }

    root.innerHTML = `
      <div class="co-cal-grid">
        ${weekdays.map(w => `<div class="co-cal-weekday">${w}</div>`).join("")}
        ${days.map(({ date, otherMonth }) => {
          const key = isoDay(date);
          const items = byDay.get(key) || [];
          return `
            <div class="co-cal-cell ${otherMonth ? "is-other-month" : ""} ${key === todayKey ? "is-today" : ""}" data-day-cell="${key}">
              <div class="co-cal-cell-head">
                <span>${date.getDate()}</span>
                <button type="button" class="co-cal-add" data-add-day="${key}" title="Create post on ${key}">+</button>
              </div>
              ${renderDayItems(key, items)}
            </div>`;
        }).join("")}
      </div>`;
    bindCalendarInteractions();
  }

  function openCreateModal(dayKey) {
    const day = dayKey || isoDay(state.cursor);
    $("calNewTitle").value = "";
    $("calNewCaption").value = "";
    $("calNewDate").value = day + "T10:00";
    CO.modalError($("calCreateModal"), "");
    $("calOpenWorkflowLink").href = "/workflow.html?step=create&date=" + encodeURIComponent(day);
    $("calCreateModal").classList.add("is-open");
  }

  function openDetailModal(post) {
    state.activePost = post;
    CO.modalError($("calDetailModal"), "");
    const st = post.effective_status || post.status || "draft";
    $("calDetailTitle").textContent = post.title || "(Untitled post)";
    $("calDetailMeta").innerHTML = `
      <span class="co-pill co-status-${CO.esc(st)}">${CO.esc(CO.STATUS_LABELS[st] || st)}</span>
      ${(post.platforms || []).map(pl => `<span class="co-plat">${CO.esc(pl)}</span>`).join("")}
      <span style="font-size:12px;color:var(--co-muted)">${post.scheduled_at ? CO.formatDateInTz(post.scheduled_at, state.timezone) : "Unscheduled"}</span>
    `;
    $("calDetailCaption").textContent = post.content || "(No caption yet)";
    $("calMoveDate").value = post.scheduled_at
      ? CO.dateKeyInTz(post.scheduled_at, state.timezone) + "T" + CO.timeKeyInTz(post.scheduled_at, state.timezone)
      : isoDay(state.cursor) + "T10:00";
    $("calDetailModal").classList.add("is-open");
  }

  async function loadCalendar() {
    if (!state.clientId) {
      CO.showBanner($("calBanner"), "Sign in and select a workspace to view your Content Calendar.", "info");
      return;
    }
    const seq = ++loadSeq;
    $("calContainer").innerHTML = '<div class="co-skeleton" style="height:320px"></div>';
    try {
      const qs = new URLSearchParams({
        client_id: state.clientId,
        view: "calendar",
        platform: $("calPlatformFilter").value,
        status: $("calStatusFilter").value,
        date_from: $("calDateFrom").value,
        date_to: $("calDateTo").value,
        sort: "scheduled_asc"
      });
      const data = await CO.apiRequest("/.netlify/functions/content-ops?" + qs.toString());
      if (seq !== loadSeq) return; // stale response from an earlier filter change
      state.posts = data.posts || [];
      state.listLimit = LIST_PAGE;
      if (data.client_timezone) {
        state.timezone = data.client_timezone;
        if ([...$("calTimezone").options].some(o => o.value === state.timezone)) {
          $("calTimezone").value = state.timezone;
        }
      }
      renderCalendar();
    } catch (err) {
      if (seq !== loadSeq) return;
      CO.showBanner($("calBanner"), err.message, "error");
      $("calContainer").innerHTML = '<div class="co-empty"><h3>Could not load the calendar</h3><p>' + CO.esc(err.message) + '</p><button type="button" class="co-btn co-btn-sm" id="calRetryBtn">Retry</button></div>';
      const retry = $("calRetryBtn");
      if (retry) retry.onclick = () => loadCalendar();
    }
  }

  async function init() {
    const ctx = await CO.resolveClientContext();
    state.clientId = ctx.clientId;

    $("calTimezone").innerHTML = CO.TIMEZONES.map(tz => `<option value="${tz}">${tz}</option>`).join("");
    $("calNewPlatforms").innerHTML = CO.PLATFORMS.map(p => `<label class="co-plat" style="cursor:pointer;gap:5px"><input type="checkbox" value="${p}" ${p === "instagram" ? "checked" : ""}> ${p}</label>`).join("");

    document.querySelectorAll("[data-cal-view]").forEach(btn => {
      btn.onclick = () => {
        state.view = btn.getAttribute("data-cal-view");
        document.querySelectorAll("[data-cal-view]").forEach(b => b.classList.toggle("is-active", b === btn));
        renderCalendar();
      };
    });

    $("calPrevBtn").onclick = () => {
      if (state.view === "month") state.cursor.setMonth(state.cursor.getMonth() - 1);
      else if (state.view === "week") state.cursor.setDate(state.cursor.getDate() - 7);
      else state.cursor.setDate(state.cursor.getDate() - 1);
      renderCalendar();
    };
    $("calNextBtn").onclick = () => {
      if (state.view === "month") state.cursor.setMonth(state.cursor.getMonth() + 1);
      else if (state.view === "week") state.cursor.setDate(state.cursor.getDate() + 7);
      else state.cursor.setDate(state.cursor.getDate() + 1);
      renderCalendar();
    };
    $("calTodayBtn").onclick = () => { state.cursor = new Date(); renderCalendar(); };

    ["calPlatformFilter", "calStatusFilter", "calDateFrom", "calDateTo"].forEach(id => $(id).addEventListener("change", loadCalendar));
    $("calTimezone").addEventListener("change", async e => {
      const tz = e.target.value;
      state.timezone = tz;
      renderCalendar();
      if (state.clientId) {
        await CO.apiRequest("/.netlify/functions/content-ops", {
          method: "POST",
          body: JSON.stringify({ client_id: state.clientId, action: "update_timezone", timezone: tz })
        }).catch(() => null);
        CO.showBanner($("calBanner"), CO.t("Timezone saved: {name}", { name: tz }), "success");
      }
    });

    $("calNewPostBtn").onclick = () => openCreateModal();
    const closeCreate = () => $("calCreateModal").classList.remove("is-open");
    $("calCreateClose").onclick = closeCreate;
    $("calCreateCancel").onclick = closeCreate;
    $("calCreateSave").onclick = async () => {
      const title = $("calNewTitle").value.trim();
      CO.modalError($("calCreateModal"), "");
      if (!title) {
        CO.modalError($("calCreateModal"), "Enter a post title before saving.");
        $("calNewTitle").focus();
        return;
      }
      const platforms = [...$("calNewPlatforms").querySelectorAll("input:checked")].map(i => i.value);
      if (!platforms.length) {
        CO.modalError($("calCreateModal"), "Select at least one platform.");
        return;
      }
      const dt = $("calNewDate").value;
      if (!dt && $("calNewStatus").value === "scheduled") {
        CO.modalError($("calCreateModal"), "Choose a date and time for a scheduled post.");
        return;
      }
      await CO.runAction($("calCreateSave"), msg => CO.modalError($("calCreateModal"), msg), async () => {
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({
          client_id: state.clientId,
          action: "create_post",
          title,
          content: $("calNewCaption").value.trim(),
          status: $("calNewStatus").value,
          scheduled_at: dt ? CO.localDateTimeToIso(dt.slice(0, 10), dt.slice(11, 16), state.timezone) : null,
          target_platforms: platforms
        })
      });
      closeCreate();
      CO.showBanner($("calBanner"), "Post added to calendar.", "success");
      loadCalendar();
      });
    };

    $("calDetailClose").onclick = () => $("calDetailModal").classList.remove("is-open");
    $("calMoveSaveBtn").onclick = async () => {
      if (!state.activePost || !$("calMoveDate").value) return;
      const value = $("calMoveDate").value;
      let scheduledAt;
      try {
        scheduledAt = CO.localDateTimeToIso(value.slice(0, 10), value.slice(11, 16), state.timezone);
      } catch (err) {
        CO.modalError($("calDetailModal"), err.message);
        return;
      }
      try {
        await CO.apiRequest("/.netlify/functions/content-ops", {
          method: "POST",
          body: JSON.stringify({
            client_id: state.clientId,
            action: "reschedule_post",
            post_id: state.activePost.id,
            scheduled_at: scheduledAt,
            keep_status: true
          })
        });
        $("calDetailModal").classList.remove("is-open");
        CO.showBanner($("calBanner"), "Post rescheduled.", "success");
        loadCalendar();
      } catch (err) {
        CO.modalError($("calDetailModal"), err.message);
      }
    };
    $("calDetailEditWf").onclick = () => state.activePost && CO.handoffPostToWorkflow(state.activePost, "edit");
    $("calDetailDelete").onclick = async () => {
      if (!state.activePost) return;
      const ok = await CO.confirmAction("Delete post?", CO.t("Delete “{name}”?", { name: state.activePost.title }), "Delete");
      if (!ok) return;
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "delete_post", post_id: state.activePost.id })
      });
      $("calDetailModal").classList.remove("is-open");
      CO.showBanner($("calBanner"), "Post deleted.", "success");
      loadCalendar();
    };

    loadCalendar();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
