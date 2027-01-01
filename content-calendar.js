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
    dragPostId: null
  };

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
      ? `<img src="${CO.esc(p.media[0].url)}" alt="" style="width:28px;height:28px;border-radius:5px;object-fit:cover;flex-shrink:0">`
      : "";
    return `
      <div class="co-cal-item" draggable="true" data-post-id="${CO.esc(p.id)}">
        <div style="display:flex;align-items:center;gap:6px">
          ${thumb}
          <div class="co-cal-item-title">${CO.esc(p.title || "(Untitled)")}</div>
        </div>
        <div class="co-cal-item-meta">
          <span class="co-pill co-status-${CO.esc(st)}" style="font-size:9px;padding:2px 6px">${CO.esc(CO.STATUS_LABELS[st] || st)}</span>
          ${(p.platforms || []).slice(0, 3).map(pl => `<span class="co-plat" style="font-size:9px;padding:1px 5px">${CO.esc(pl)}</span>`).join("")}
        </div>
      </div>`;
  }

  function bindCalendarInteractions() {
    const root = $("calContainer");
    root.querySelectorAll("[data-post-id]").forEach(el => {
      el.addEventListener("click", () => {
        const post = state.posts.find(x => x.id === el.getAttribute("data-post-id"));
        if (post) openDetailModal(post);
      });
      el.addEventListener("dragstart", e => {
        state.dragPostId = el.getAttribute("data-post-id");
        e.dataTransfer?.setData("text/plain", state.dragPostId || "");
      });
    });

    root.querySelectorAll("[data-day-cell]").forEach(cell => {
      cell.addEventListener("dragover", e => {
        e.preventDefault();
        cell.classList.add("is-drag-over");
      });
      cell.addEventListener("dragleave", () => cell.classList.remove("is-drag-over"));
      cell.addEventListener("drop", async e => {
        e.preventDefault();
        cell.classList.remove("is-drag-over");
        const postId = state.dragPostId || e.dataTransfer?.getData("text/plain");
        const targetDay = cell.getAttribute("data-day-cell");
        if (!postId || !targetDay) return;
        await rescheduleToDay(postId, targetDay);
      });
    });

    root.querySelectorAll("[data-add-day]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        openCreateModal(btn.getAttribute("data-add-day"));
      });
    });
  }

  async function rescheduleToDay(postId, targetDay) {
    const existing = state.posts.find(p => p.id === postId);
    const timePart = existing?.scheduled_at ? String(existing.scheduled_at).slice(11, 16) : "10:00";
    const iso = new Date(`${targetDay}T${timePart}:00Z`).toISOString();
    try {
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "reschedule_post", post_id: postId, scheduled_at: iso })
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
      root.innerHTML = `
        <div class="co-table-wrap">
          <table class="co-table">
            <thead><tr><th>Date (${CO.esc(state.timezone)})</th><th>Post</th><th>Platforms</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${state.posts.map(p => {
                const st = p.effective_status || p.status || "draft";
                return `<tr>
                  <td>${p.scheduled_at ? CO.formatDateInTz(p.scheduled_at, state.timezone) : "Unscheduled"}</td>
                  <td><b>${CO.esc(p.title || "(Untitled)")}</b></td>
                  <td>${(p.platforms || []).map(pl => `<span class="co-plat">${CO.esc(pl)}</span>`).join(" ") || "—"}</td>
                  <td><span class="co-pill co-status-${CO.esc(st)}">${CO.esc(CO.STATUS_LABELS[st] || st)}</span></td>
                  <td><button type="button" class="co-btn co-btn-sm" data-post-id="${CO.esc(p.id)}">Open / Move</button></td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>`;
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
      $("calPeriodLabel").textContent = state.cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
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
              ${items.map(renderItemCard).join("")}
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
    $("calOpenWorkflowLink").href = "/workflow.html?step=create&date=" + encodeURIComponent(day);
    $("calCreateModal").classList.add("is-open");
  }

  function openDetailModal(post) {
    state.activePost = post;
    const st = post.effective_status || post.status || "draft";
    $("calDetailTitle").textContent = post.title || "(Untitled post)";
    $("calDetailMeta").innerHTML = `
      <span class="co-pill co-status-${CO.esc(st)}">${CO.esc(CO.STATUS_LABELS[st] || st)}</span>
      ${(post.platforms || []).map(pl => `<span class="co-plat">${CO.esc(pl)}</span>`).join("")}
      <span style="font-size:12px;color:var(--co-muted)">${post.scheduled_at ? CO.formatDateInTz(post.scheduled_at, state.timezone) : "Unscheduled"}</span>
    `;
    $("calDetailCaption").textContent = post.content || "(No caption yet)";
    $("calMoveDate").value = post.scheduled_at ? String(post.scheduled_at).slice(0, 16) : isoDay(state.cursor) + "T10:00";
    $("calDetailModal").classList.add("is-open");
  }

  async function loadCalendar() {
    if (!state.clientId) {
      CO.showBanner($("calBanner"), "Sign in and select a workspace to view your Content Calendar.", "info");
      return;
    }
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
      state.posts = data.posts || [];
      if (data.client_timezone) {
        state.timezone = data.client_timezone;
        if ([...$("calTimezone").options].some(o => o.value === state.timezone)) {
          $("calTimezone").value = state.timezone;
        }
      }
      renderCalendar();
    } catch (err) {
      CO.showBanner($("calBanner"), err.message, "error");
      $("calContainer").innerHTML = "";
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
        CO.showBanner($("calBanner"), `Timezone saved: ${tz}`, "success");
      }
    });

    $("calNewPostBtn").onclick = () => openCreateModal();
    const closeCreate = () => $("calCreateModal").classList.remove("is-open");
    $("calCreateClose").onclick = closeCreate;
    $("calCreateCancel").onclick = closeCreate;
    $("calCreateSave").onclick = async () => {
      const title = $("calNewTitle").value.trim();
      if (!title) return;
      const platforms = [...$("calNewPlatforms").querySelectorAll("input:checked")].map(i => i.value);
      const dt = $("calNewDate").value;
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({
          client_id: state.clientId,
          action: "create_post",
          title,
          content: $("calNewCaption").value.trim(),
          status: $("calNewStatus").value,
          scheduled_at: dt ? new Date(dt).toISOString() : null,
          target_platforms: platforms
        })
      });
      closeCreate();
      CO.showBanner($("calBanner"), "Post added to calendar.", "success");
      loadCalendar();
    };

    $("calDetailClose").onclick = () => $("calDetailModal").classList.remove("is-open");
    $("calMoveSaveBtn").onclick = async () => {
      if (!state.activePost || !$("calMoveDate").value) return;
      await CO.apiRequest("/.netlify/functions/content-ops", {
        method: "POST",
        body: JSON.stringify({
          client_id: state.clientId,
          action: "reschedule_post",
          post_id: state.activePost.id,
          scheduled_at: new Date($("calMoveDate").value).toISOString()
        })
      });
      $("calDetailModal").classList.remove("is-open");
      CO.showBanner($("calBanner"), "Post rescheduled.", "success");
      loadCalendar();
    };
    $("calDetailEditWf").onclick = () => state.activePost && CO.handoffPostToWorkflow(state.activePost, "edit");
    $("calDetailDelete").onclick = async () => {
      if (!state.activePost) return;
      const ok = await CO.confirmAction("Delete post?", `Delete "${state.activePost.title}"?`, "Delete");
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
