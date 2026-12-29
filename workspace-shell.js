(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  let active = "overview", onAgents = null, snapshot = {}, calendarFilter = "all", calendarSearch = "";
  let checklistExpanded = false;

  const labels = {
    overview: "Home",
    content: "Content",
    calendar: "Schedule",
    agents: "AI Assistant",
    social: "Social accounts",
    analytics: "Results"
  };

  const icons = {
    overview: "home",
    content: "layers",
    calendar: "calendar",
    agents: "sparkles",
    social: "link",
    analytics: "chart"
  };

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Dashboard consistency strings (UZ / RU registered for the shared translation engine).
  const dashboardTranslations = [
    ["Publish attempts", "Nashr urinishlari", "Попытки публикации"],
    ["successful", "muvaffaqiyatli", "успешно"],
    ["failed", "muvaffaqiyatsiz", "неудачно"],
    ["Last 7 days", "Oxirgi 7 kun", "Последние 7 дней"],
    ["Last 30 days", "Oxirgi 30 kun", "Последние 30 дней"],
    ["Last 90 days", "Oxirgi 90 kun", "Последние 90 дней"],
    ["All loaded records", "Barcha yuklangan yozuvlar", "Все загруженные записи"],
    ["No publish attempts yet", "Hali nashr urinishlari yo‘q", "Попыток публикации пока нет"],
    ["Loading dashboard data…", "Boshqaruv paneli ma’lumotlari yuklanmoqda…", "Загрузка данных панели…"],
    ["Dashboard data could not be loaded", "Boshqaruv paneli ma’lumotlarini yuklab bo‘lmadi", "Не удалось загрузить данные панели"],
    ["Refresh the page to try again. Counts are hidden until the data loads.", "Qayta urinish uchun sahifani yangilang. Ma’lumotlar yuklanmaguncha hisoblar ko‘rsatilmaydi.", "Обновите страницу, чтобы повторить попытку. Показатели скрыты до загрузки данных."],
    ["Needs attention", "E’tibor talab qiladi", "Требует внимания"],
    ["Connected", "Ulangan", "Подключено"]
  ];
  const registerDashboardTranslations = () => window.AIVANTA_I18N?.register(dashboardTranslations);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", registerDashboardTranslations, { once: true });
  else registerDashboardTranslations();

  // An account counts as connected only when its status is connected and its
  // credentials are usable: not expired and not flagged with a credential error.
  const CREDENTIAL_ERROR = /DECRYPT|401|UNAUTHORIZED|REAUTH|INVALID_GRANT|TOKEN_EXPIRED|TOKEN_REVOKED/i;
  function accountTokenExpired(account) {
    if (account.token_expired || String(account.status || "").toLowerCase() === "expired") return true;
    if (!account.token_expires_at) return false;
    const time = new Date(account.token_expires_at).getTime();
    return Number.isFinite(time) && time <= Date.now();
  }
  function accountCredentialBroken(account) {
    return CREDENTIAL_ERROR.test(String(account.last_error_code || ""));
  }
  function accountNeedsReconnect(account) {
    const status = String(account.status || "").toLowerCase();
    return status === "reauthorization_required" || accountTokenExpired(account) || accountCredentialBroken(account);
  }
  function accountIsConnected(account) {
    return String(account.status || "").toLowerCase() === "connected" && !accountNeedsReconnect(account);
  }
  function scopedAccounts() {
    const accounts = snapshot.accounts || [];
    if (!snapshot.clientId) return accounts;
    return accounts.filter(account => !account.client_id || account.client_id === snapshot.clientId);
  }
  function dashboardLoadState() {
    return snapshot.loadState || "loading";
  }
  function skeletonMarkup() {
    return '<div class="av-overview-kpis" aria-busy="true" role="status" aria-live="polite" data-dashboard-state="loading">' +
      [0, 1, 2, 3].map(() => '<article class="av-live-metric is-skeleton"><small class="av-skeleton"></small><b class="av-skeleton"></b><span class="av-skeleton"></span></article>').join("") +
      '</div><p class="av-empty">Loading dashboard data…</p>';
  }
  function errorMarkup() {
    return '<div class="av-dashboard-error" role="alert" data-dashboard-state="error"><b>Dashboard data could not be loaded</b><p>' +
      (snapshot.loadError ? escapeHtml(snapshot.loadError) + " " : "") +
      '</p><p>Refresh the page to try again. Counts are hidden until the data loads.</p></div>';
  }

  const ico = (name, size = 16) => window.AIVANTA_ICONS?.svg ? window.AIVANTA_ICONS.svg(name, { size }) : "";

  function resultsVisitedKey() {
    return "aivanta_results_visited_v1:" + (snapshot.userId || "anon");
  }

  function hasVisitedResults() {
    try { return localStorage.getItem(resultsVisitedKey()) === "1"; } catch (_) { return false; }
  }

  function markResultsVisited() {
    try { localStorage.setItem(resultsVisitedKey(), "1"); } catch (_) {}
  }

  function getChecklistState() {
    const accounts = scopedAccounts();
    const posts = snapshot.posts || [];
    const publications = snapshot.publications || [];
    const connected = accounts.some(accountIsConnected);
    const created = posts.length > 0;
    const scheduled = publications.some(p =>
      Boolean(p.scheduled_at) || ["queued", "awaiting_approval", "publishing", "scheduled", "published"].includes(String(p.status || "").toLowerCase())
    ) || posts.some(p => ["scheduled", "published", "queued"].includes(String(p.status || "").toLowerCase()));
    const tracked = hasVisitedResults() || publications.some(p => String(p.status || "").toLowerCase() === "published");
    const steps = [
      { id: "connect", done: connected, title: "Connect a social account", desc: "Link Instagram, TikTok, Facebook, YouTube, or Telegram.", cta: "Connect", href: "/marketing-connections.html", icon: "link" },
      { id: "create", done: created, title: "Create your first content", desc: "Write a post, story, or upload a video for your audience.", cta: "Create post", tab: "content", focus: "content-composer", icon: "plus" },
      { id: "schedule", done: scheduled, title: "Set a publish time", desc: "Pick a date and time so AIVANTA publishes automatically.", cta: "Open schedule", tab: "calendar", icon: "calendar" },
      { id: "results", done: tracked, title: "Track your results", desc: "Review views, engagement, and what performs best.", cta: "View results", tab: "analytics", icon: "chart" }
    ];
    const doneCount = steps.filter(s => s.done).length;
    return { steps, doneCount, total: steps.length, allDone: doneCount === steps.length };
  }

  function renderGettingStarted() {
    const root = $("av-getting-started");
    if (!root) return;
    if (dashboardLoadState() !== "ready") { root.innerHTML = ""; root.className = "av-getting-started"; return; }
    const { steps, doneCount, total, allDone } = getChecklistState();
    const pct = Math.round((doneCount / total) * 100);

    if (allDone && !checklistExpanded) {
      root.className = "av-getting-started is-collapsed";
      root.innerHTML =
        '<div class="av-gs-collapsed-bar">' +
          '<div class="av-gs-collapsed-left">' +
            '<span class="av-gs-check is-done" aria-hidden="true">' + ico("check", 14) + '</span>' +
            '<b>All setup steps completed</b>' +
            '<span class="av-gs-pill">' + doneCount + ' / ' + total + '</span>' +
          '</div>' +
          '<div class="av-gs-collapsed-actions">' +
            '<button type="button" class="av-outline av-gs-replay" data-gs-action="replay">' + ico("help", 14) + '<span>Replay tutorial</span></button>' +
            '<button type="button" class="av-outline" data-gs-action="toggle-expand">Show</button>' +
          '</div>' +
        '</div>';
      return;
    }

    root.className = "av-getting-started";
    root.innerHTML =
      '<div class="av-gs-head">' +
        '<div>' +
          '<span class="av-view-eyebrow">QUICK START</span>' +
          '<h3>Getting started with AIVANTA</h3>' +
          '<p>Complete these 4 simple steps to launch your social media workflow.</p>' +
        '</div>' +
        '<div class="av-gs-head-right">' +
          '<span class="av-gs-pill">' + doneCount + ' / ' + total + '</span>' +
          '<button type="button" class="av-outline av-gs-replay" data-gs-action="replay">' + ico("help", 14) + '<span>Replay tutorial</span></button>' +
          (allDone ? '<button type="button" class="av-outline" data-gs-action="toggle-expand">Minimize</button>' : '') +
        '</div>' +
      '</div>' +
      '<div class="av-gs-bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + total + '" aria-valuenow="' + doneCount + '"><span style="width:' + pct + '%"></span></div>' +
      '<div class="av-gs-list">' +
        steps.map(step =>
          '<div class="av-gs-item ' + (step.done ? 'is-done' : '') + '" data-gs-step="' + step.id + '">' +
            '<span class="av-gs-check ' + (step.done ? 'is-done' : '') + '" aria-hidden="true">' + (step.done ? ico("check", 14) : ico(step.icon, 14)) + '</span>' +
            '<div class="av-gs-text"><b>' + escapeHtml(step.title) + '</b><small>' + escapeHtml(step.desc) + '</small></div>' +
            (step.href
              ? '<a class="av-gs-action" href="' + step.href + '">' + escapeHtml(step.cta) + '</a>'
              : '<button type="button" class="av-gs-action" data-gs-tab="' + step.tab + '"' + (step.focus ? ' data-gs-focus="' + step.focus + '"' : '') + '>' + escapeHtml(step.cta) + '</button>') +
          '</div>'
        ).join("") +
      '</div>';
  }

  function getStickyOffset() {
    const header = document.querySelector("header");
    const h = header ? Math.ceil(header.getBoundingClientRect().height) : 76;
    return Math.max(76, h) + 16;
  }

  function scrollToElement(el) {
    if (!el || typeof window.scrollTo !== "function") return;
    const rect = el.getBoundingClientRect();
    const top = Math.max(0, window.scrollY + rect.top - getStickyOffset());
    try {
      window.scrollTo({ top, behavior: "smooth" });
    } catch (_) {
      window.scrollTo(0, top);
    }
  }

  function resolveTabFromHash(hash) {
    const target = String(hash || "").replace(/^#/, "");
    if (!target) return null;
    if (target === "overview") return { tab: "overview", target: "av-panel-overview" };
    if (target === "content" || target === "content-composer" || target === "recent-posts-panel" || target === "publishing-workflow") {
      return { tab: "content", target: target === "content" ? "av-panel-content" : target };
    }
    if (target === "calendar" || target === "campaign-panel") {
      return { tab: "calendar", target };
    }
    if (target === "agents" || target === "copilot-panel") {
      return { tab: "agents", target: target === "agents" ? "av-panel-agents" : target };
    }
    if (target === "social" || target === "ai-social-crud-panel") {
      return { tab: "social", target: target === "social" ? "av-panel-social" : target };
    }
    if (target === "analytics") {
      return { tab: "analytics", target: "analytics" };
    }
    return null;
  }

  function mount() {
    const app = $("app");
    if (!app || $("av-workspace-shell")) return;
    const shell = document.createElement("div");
    shell.id = "av-workspace-shell";
    shell.className = "av-workspace-shell";
    shell.innerHTML = `
      <button type="button" class="av-mobile-menu" id="av-mobile-menu" aria-expanded="false" aria-controls="av-workspace-nav"><span></span><span></span><span></span><b>Menu</b></button>
      <div class="av-workspace-body">
        <aside class="av-workspace-nav" id="av-workspace-nav" aria-label="Workspace navigation">
          <div class="av-nav-caption">MAIN MENU</div>
          <nav>
            ${Object.entries(labels).map(([key, label]) => '<button type="button" data-workspace-tab="' + key + '" class="' + (key === active ? 'is-active' : '') + '"><span class="av-nav-icon" data-av-icon="' + icons[key] + '" aria-hidden="true"></span><span>' + label + '</span><i></i></button>').join("")}
          </nav>
          <div class="av-nav-secondary">
            <a class="av-nav-link" href="/creative-studio.html"><span class="av-nav-icon" data-av-icon="plus" aria-hidden="true"></span><span>Create</span></a>
            <a class="av-nav-link" href="/plans.html"><span class="av-nav-icon" data-av-icon="settings" aria-hidden="true"></span><span>Settings</span></a>
            <button type="button" class="av-nav-link" id="av-sidebar-replay-tutorial"><span class="av-nav-icon" data-av-icon="help" aria-hidden="true"></span><span>Replay tutorial</span></button>
          </div>
          <div class="av-nav-footer"><span class="av-live-dot"></span> Live workspace data</div>
        </aside>
        <div class="av-workspace-views">
          <div class="av-workspace-bar"><span class="av-breadcrumb">AIVANTA <i>/</i> <b id="av-workspace-breadcrumb">Home</b></span><div class="av-bar-actions"><button type="button" class="av-bar-cta" data-workspace-tab="content" data-focus-target="content-composer">Create post</button><span class="av-live-pill"><i></i> Live</span></div></div>
          <section class="av-workspace-panel is-active" id="av-panel-overview" data-workspace-panel="overview">
            <div class="av-view-head"><div><span class="av-view-eyebrow">HOME</span><h2>Today’s overview</h2></div><p id="av-overview-context">Select a brand to see today’s posts, accounts, and next steps.</p></div>
            <section id="av-getting-started" class="av-getting-started" aria-label="Getting started checklist"></section>
            <div id="av-overview-summary"></div>
            <div id="av-overview-content"></div>
          </section>
          <section class="av-workspace-panel" id="av-panel-content" data-workspace-panel="content">
            <div class="av-view-head"><div><span class="av-view-eyebrow">CONTENT</span><h2>Posts, stories & drafts</h2></div><p>Create new content, review drafts, and manage your publishing queue.</p></div>
            <div id="av-content-body"></div>
          </section>
          <section class="av-workspace-panel" id="calendar" data-workspace-panel="calendar">
            <div class="av-view-head"><div><span class="av-view-eyebrow">SCHEDULE</span><h2>Content schedule</h2></div><p>Plan your upcoming posts by date, status, and platform.</p></div>
            <div id="av-calendar-board"></div>
          </section>
          <section class="av-workspace-panel" id="av-panel-agents" data-workspace-panel="agents">
            <div class="av-view-head"><div><span class="av-view-eyebrow">AI ASSISTANT</span><h2>Your AI helper</h2></div><button type="button" class="av-outline" id="av-agents-refresh">Refresh</button></div>
            <div id="av-agents-copilot"></div>
            <div id="av-agents-board"><p class="av-empty">Loading AI assistant status…</p></div>
          </section>
          <section class="av-workspace-panel" id="av-panel-social" data-workspace-panel="social">
            <div class="av-view-head"><div><span class="av-view-eyebrow">SOCIAL ACCOUNTS</span><h2>Connected platforms</h2></div><a class="av-outline" href="/marketing-connections.html">Connect account</a></div>
            <div id="av-social-board"></div>
          </section>
          <section class="av-workspace-panel" id="av-panel-analytics" data-workspace-panel="analytics">
            <div class="av-view-head"><div><span class="av-view-eyebrow">RESULTS</span><h2>Views & engagement</h2></div><p>Track how your published posts perform across every connected platform.</p></div>
            <div id="av-analytics-content"></div>
          </section>
        </div>
      </div>
      <div class="av-mobile-scrim" id="av-mobile-scrim"></div>`;

    const header = $("workspace-header"), selector = $("workspace-selector");
    if (selector?.nextSibling) app.insertBefore(shell, selector.nextSibling); else app.appendChild(shell);

    const move = (id, targetEl) => { const el = $(id); if (el && targetEl) targetEl.appendChild(el); };
    move("marketing-quick-actions", $("av-overview-content"));
    move("publishing-readiness", $("av-overview-content"));
    move("content-composer", $("av-content-body"));
    move("publishing-workflow", $("av-content-body"));
    move("recent-posts-panel", $("av-content-body"));
    move("campaign-panel", shell.querySelector('[data-workspace-panel="calendar"]'));
    move("copilot-panel", $("av-agents-copilot"));
    move("ai-social-crud-panel", shell.querySelector('[data-workspace-panel="social"]'));
    move("analytics", $("av-analytics-content"));

    shell.addEventListener("click", event => {
      const replaySidebar = event.target.closest("#av-sidebar-replay-tutorial, [data-gs-action='replay']");
      if (replaySidebar) {
        closeMenu();
        window.AIVANTA_ONBOARDING?.open({ manual: true });
        return;
      }
      const toggleExpand = event.target.closest("[data-gs-action='toggle-expand']");
      if (toggleExpand) {
        checklistExpanded = !checklistExpanded;
        renderGettingStarted();
        return;
      }
      const gsTab = event.target.closest("[data-gs-tab]");
      if (gsTab) {
        show(gsTab.dataset.gsTab, { scroll: true, targetId: gsTab.dataset.gsFocus || null });
        return;
      }
      const tab = event.target.closest("[data-workspace-tab]");
      if (tab) {
        show(tab.dataset.workspaceTab, { scroll: true, targetId: tab.dataset.focusTarget || null });
        return;
      }
      if (event.target.closest("#av-mobile-menu")) toggleMenu();
      if (event.target.closest("#av-mobile-scrim")) closeMenu();
      if (event.target.closest("#av-agents-refresh")) onAgents?.();
      const filter = event.target.closest("[data-calendar-filter]");
      if (filter) { calendarFilter = filter.dataset.calendarFilter; renderCalendar(); }
      const anchor = event.target.closest('a[href^="#"]');
      if (anchor) {
        const resolved = resolveTabFromHash(anchor.getAttribute("href"));
        if (resolved) {
          event.preventDefault();
          show(resolved.tab, { scroll: true, targetId: resolved.target });
        }
      }
    });

    shell.addEventListener("input", event => {
      if (event.target.id === "av-calendar-search") { calendarSearch = event.target.value.trim().toLowerCase(); renderCalendar(); }
    });

    document.addEventListener("click", event => {
      const link = event.target.closest('a[href*="#"]');
      if (!link || shell.contains(link)) return;
      const href = link.getAttribute("href") || "";
      const hashIdx = href.indexOf("#");
      if (hashIdx === -1) return;
      const pathPart = href.slice(0, hashIdx);
      const onStudio = !pathPart || pathPart === "/marketing-studio.html" || pathPart === "/marketing-studio" || pathPart === location.pathname;
      if (!onStudio) return;
      const resolved = resolveTabFromHash(href.slice(hashIdx));
      if (!resolved) return;
      event.preventDefault();
      try { history.replaceState(null, "", href.slice(hashIdx)); } catch (_) {}
      show(resolved.tab, { scroll: true, targetId: resolved.target });
    });

    window.addEventListener("hashchange", () => {
      showFromHash(location.hash, { scroll: true });
    });

    if (window.AIVANTA_ICONS?.hydrate) window.AIVANTA_ICONS.hydrate(shell);
    const initial = resolveTabFromHash(location.hash);
    if (initial) show(initial.tab, { scroll: false, targetId: initial.target });
    renderOverview();
  }

  function showFromHash(hash, options = {}) {
    const resolved = resolveTabFromHash(hash);
    if (!resolved) return false;
    show(resolved.tab, { scroll: Boolean(options.scroll), targetId: resolved.target });
    return true;
  }

  function show(key, options = {}) {
    if (!labels[key]) key = "overview";
    active = key;
    document.querySelectorAll("[data-workspace-tab]").forEach(btn => {
      const selected = btn.dataset.workspaceTab === key;
      btn.classList.toggle("is-active", selected);
      btn.setAttribute("aria-current", selected ? "page" : "false");
    });
    document.querySelectorAll("[data-workspace-panel]").forEach(panel => panel.classList.toggle("is-active", panel.dataset.workspacePanel === key));
    const crumb = $("av-workspace-breadcrumb");
    if (crumb) crumb.textContent = labels[key];
    closeMenu();
    if (key === "analytics") {
      markResultsVisited();
      renderGettingStarted();
    }
    if (key === "agents" && onAgents) onAgents();
    if (key === "overview") renderOverview();
    if (key === "calendar") renderCalendar();
    if (key === "social") renderSocial();
    if (options && options.scroll) {
      const targetEl = (options.targetId && $(options.targetId)) || document.querySelector('[data-workspace-panel="' + key + '"]') || $("av-workspace-shell");
      requestAnimationFrame(() => scrollToElement(targetEl));
    }
  }

  function toggleMenu() {
    const nav = $("av-workspace-nav"), button = $("av-mobile-menu");
    const open = !nav.classList.contains("is-open");
    nav.classList.toggle("is-open", open);
    $("av-mobile-scrim").classList.toggle("is-visible", open);
    button.setAttribute("aria-expanded", String(open));
  }

  function closeMenu() {
    const nav = $("av-workspace-nav"), button = $("av-mobile-menu"), scrim = $("av-mobile-scrim");
    nav?.classList.remove("is-open");
    scrim?.classList.remove("is-visible");
    button?.setAttribute("aria-expanded", "false");
  }

  function setData(next) {
    snapshot = { ...snapshot, ...(next || {}) };
    renderOverview();
    renderCalendar();
    renderSocial();
    if (snapshot.agents) renderAgents(snapshot.agents);
  }

  function metric(label, value, detail) {
    return '<article class="av-live-metric"><small>' + escapeHtml(label) + '</small><b>' + escapeHtml(value) + '</b><span>' + escapeHtml(detail) + '</span></article>';
  }

  // Publish counts come from the analytics summary when it is loaded (same
  // source and period as the Results view); otherwise from the loaded
  // publication records. Attempts are never labelled as publishes.
  function publishMetric(publications) {
    const analytics = snapshot.analytics;
    let attempts, successful, failed, scope;
    if (analytics && analytics.metrics) {
      const m = analytics.metrics;
      attempts = Number(m.total_destinations || 0);
      successful = Number(m.destinations_published || 0);
      failed = Number(m.destinations_failed || 0);
      scope = "<span>Last " + escapeHtml(Number(analytics.period_days) || 30) + " days</span>";
    } else {
      const status = p => String(p.status || "").toLowerCase();
      attempts = publications.length;
      successful = publications.filter(p => status(p) === "published").length;
      failed = publications.filter(p => status(p) === "failed").length;
      scope = "<span>All loaded records</span>";
    }
    const detail = attempts
      ? scope + ' · <span>' + escapeHtml(successful) + '</span> <span>successful</span> · <span>' + escapeHtml(failed) + '</span> <span>failed</span>'
      : "<span>No publish attempts yet</span>";
    return '<article class="av-live-metric" data-metric="publish-attempts"><small>Publish attempts</small><b>' + escapeHtml(attempts) + '</b><span>' + detail + '</span></article>';
  }

  function connectedMetric(connected, needsAttention, total) {
    const detail = needsAttention
      ? '<span>' + escapeHtml(needsAttention) + '</span> · <span>Needs attention</span>'
      : '<span>' + escapeHtml(total ? total + " total" : "Connect a platform") + '</span>';
    return '<article class="av-live-metric" data-metric="connected-accounts"><small>Connected accounts</small><b>' + escapeHtml(connected) + '</b><span>' + detail + '</span></article>';
  }

  function renderOverview() {
    renderGettingStarted();
    const root = $("av-overview-summary");
    if (!root) return;
    const state = dashboardLoadState();
    if (state !== "ready") {
      root.innerHTML = state === "error" ? errorMarkup() : skeletonMarkup();
      return;
    }
    const posts = snapshot.posts || [], accounts = scopedAccounts(), campaigns = snapshot.campaigns || [];
    const connected = accounts.filter(accountIsConnected).length;
    const needsAttention = accounts.filter(account => !accountIsConnected(account)).length;
    const publications = snapshot.publications || [];
    const scheduled = publications.filter(p => ["queued", "awaiting_approval", "publishing"].includes(p.status)).length;
    const upcoming = publications
      .filter(p => p.scheduled_at && new Date(p.scheduled_at).getTime() >= Date.now() && ["queued", "awaiting_approval", "publishing", "scheduled"].includes(String(p.status || "").toLowerCase()))
      .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
    const latest = posts
      .map(p => ({ kind: "post", title: p.title || p.caption || "Untitled post", status: p.status || "draft", at: p.updated_at || p.created_at }))
      .concat(campaigns.map(x => ({ kind: "plan", title: x.name || x.title || "Post plan", status: x.status || "active", at: x.updated_at || x.created_at })))
      .filter(x => x.at)
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, 6);
    const next = upcoming[0];
    const fmt = value => { const date = new Date(value); return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); };
    const activity = latest.length
      ? latest.map(item => '<article class="av-activity-row"><span class="av-activity-icon" data-av-icon="' + (item.kind === "post" ? "edit" : "layers") + '" aria-hidden="true"></span><div><b>' + escapeHtml(item.title) + '</b><small>' + escapeHtml(item.kind) + ' · ' + escapeHtml(item.status) + '</small></div><time>' + escapeHtml(fmt(item.at)) + '</time></article>').join("")
      : '<p class="av-empty">Your recent posts and plans will appear here once you create your first post.</p>';
    const nextMarkup = next
      ? '<div class="av-next-publication"><span class="av-view-eyebrow">NEXT SCHEDULED POST</span><b>' + escapeHtml(next.title || next.caption || "Scheduled post") + '</b><p>' + escapeHtml(String(next.platform || "Social channel").toUpperCase()) + ' · ' + escapeHtml(fmt(next.scheduled_at)) + '</p></div>'
      : '<div class="av-next-publication"><span class="av-view-eyebrow">UPCOMING POSTS</span><b>No scheduled post yet</b><p>Schedule a post to see your next publish slot right here.</p><button type="button" class="av-outline" data-workspace-tab="content" data-focus-target="content-composer">Create post</button></div>';

    root.innerHTML =
      '<div class="av-overview-kpis">' +
        connectedMetric(connected, needsAttention, accounts.length) +
        metric("Posts & drafts", posts.length, scheduled + " scheduled") +
        metric("Active plans", campaigns.length, campaigns.length ? "In progress" : "Ready to start") +
        publishMetric(publications) +
      '</div>' +
      '<div class="av-overview-grid">' +
        '<section class="av-live-panel"><div class="av-live-panel-head"><h3>Recent activity</h3><span>' + latest.length + ' items</span></div>' + activity + '</section>' +
        '<section class="av-live-panel">' + nextMarkup + '</section>' +
      '</div>';

    const ctx = $("av-overview-context");
    if (ctx && snapshot.client) ctx.textContent = (snapshot.workspace ? snapshot.workspace + " · " : "") + snapshot.client;
    if (window.AIVANTA_ICONS?.hydrate) window.AIVANTA_ICONS.hydrate(root);
  }

  function renderCalendar() {
    const root = $("av-calendar-board");
    if (!root) return;
    const loadState = dashboardLoadState();
    if (loadState !== "ready") {
      root.innerHTML = loadState === "error" ? errorMarkup() : '<p class="av-empty" role="status" data-dashboard-state="loading">Loading dashboard data…</p>';
      return;
    }
    const posts = snapshot.posts || [], publications = snapshot.publications || [];
    const byPost = new Map();
    publications.forEach(pub => { const list = byPost.get(pub.post_id) || []; list.push(pub); byPost.set(pub.post_id, list); });
    const filtered = posts.filter(post => {
      const status = String(post.status || "draft").toLowerCase();
      const pub = (byPost.get(post.id) || []).map(p => String(p.status || "").toLowerCase());
      if (calendarFilter === "scheduled" && !pub.some(s => ["queued", "awaiting_approval", "publishing", "scheduled"].includes(s)) && status !== "scheduled") return false;
      if (calendarFilter === "drafts" && status !== "draft" && !pub.includes("draft")) return false;
      if (calendarFilter === "published" && status !== "published" && !pub.includes("published")) return false;
      if (calendarSearch) {
        const hay = [post.title, post.caption, status, ...(byPost.get(post.id) || []).map(p => p.platform)].join(" ").toLowerCase();
        if (!hay.includes(calendarSearch)) return false;
      }
      return true;
    });
    const rows = filtered.length
      ? filtered.slice(0, 30).map(post => {
          const pubs = byPost.get(post.id) || [];
          const platforms = pubs.map(p => p.platform).filter(Boolean).join(", ") || "No platform selected";
          const when = pubs.find(p => p.scheduled_at)?.scheduled_at || post.updated_at || post.created_at;
          const date = when ? new Date(when) : null;
          const dateLabel = date && !Number.isNaN(date.getTime()) ? date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "Unscheduled";
          return '<article class="av-calendar-card"><div><b>' + escapeHtml(post.title || post.caption || "Untitled post") + '</b><small>' + escapeHtml(platforms) + ' · ' + escapeHtml(dateLabel) + '</small></div><span class="av-status-chip">' + escapeHtml(post.status || "draft") + '</span></article>';
        }).join("")
      : '<p class="av-empty">No posts match this filter yet. Create a post and pick a publish time to fill your schedule.</p>';

    root.innerHTML =
      '<div class="av-calendar-toolbar">' +
        '<div class="av-filter-group">' +
          [["all", "All"], ["scheduled", "Scheduled"], ["drafts", "Drafts"], ["published", "Published"]].map(([k, l]) => '<button type="button" data-calendar-filter="' + k + '" class="' + (calendarFilter === k ? 'is-active' : '') + '">' + l + '</button>').join("") +
        '</div>' +
        '<input id="av-calendar-search" type="search" value="' + escapeHtml(calendarSearch) + '" placeholder="Search schedule…">' +
      '</div>' +
      '<div class="av-calendar-list">' + rows + '</div>';
  }

  function renderSocial() {
    const root = $("av-social-board");
    if (!root) return;
    const state = dashboardLoadState();
    if (state !== "ready") {
      root.innerHTML = state === "error" ? errorMarkup() : '<p class="av-empty" role="status" data-dashboard-state="loading">Loading dashboard data…</p>';
      return;
    }
    const accounts = scopedAccounts(); // snapshot.accounts for the selected client
    const connected = accounts.filter(accountIsConnected).length;
    const attention = accounts.length - connected;
    const cards = accounts.length
      ? accounts.map(account => {
          const expired = accountTokenExpired(account);
          const reconnect = accountNeedsReconnect(account) || String(account.status || "").toLowerCase() !== "connected";
          const expiring = !reconnect && (account.token_expiring_soon || (account.token_expires_at && (new Date(account.token_expires_at).getTime() - Date.now()) < 7 * 864e5));
          const ok = accountIsConnected(account) && !expiring;
          const stateLabel = reconnect ? "Reconnect required" : expiring ? "Expiring soon" : accountIsConnected(account) ? "connected" : (account.status || "not connected");
          const platform = String(account.platform || "social").toLowerCase();
          return '<article class="av-social-card ' + (ok ? '' : 'has-attention') + '"><span class="av-social-badge" data-av-icon="' + escapeHtml(platform) + '" aria-hidden="true"></span><div class="av-social-info"><b>' + escapeHtml(account.account_name || account.handle || platform) + '</b><small>' + escapeHtml(platform) + ' · ' + escapeHtml(stateLabel) + (account.last_error_code ? ' · ' + escapeHtml(account.last_error_code) : '') + (account.last_verified_at ? ' · Verified ' + escapeHtml(new Date(account.last_verified_at).toLocaleDateString()) : '') + '</small></div><a class="av-social-action" href="/marketing-connections.html">' + (ok ? "Manage" : "Reconnect") + '</a></article>';
        }).join("")
      : '<p class="av-empty">No social accounts connected yet. Connect Instagram, TikTok, Facebook, YouTube, or Telegram to start publishing.</p>';

    root.innerHTML =
      '<div class="av-social-summary">' +
        '<div><b>' + connected + '</b><span>Connected</span></div>' +
        '<div><b>' + attention + '</b><span>Needs attention</span></div>' +
        '<div><b>' + accounts.length + '</b><span>Total</span></div>' +
      '</div>' +
      '<div class="av-social-grid">' + cards + '</div>';

    if (window.AIVANTA_ICONS?.hydrate) window.AIVANTA_ICONS.hydrate(root);
  }

  function renderAgents(agents = [], runs = []) {
    const root = $("av-agents-board");
    if (!root) return;
    const list = Array.isArray(agents) ? agents : [];
    const history = Array.isArray(runs) ? runs : [];
    const agentNames = new Map(list.map(a => [a.id, a.name || a.role || "AI Assistant"]));
    const cards = list.length
      ? '<div class="av-agents-grid">' + list.map(a => '<article class="av-agent-card"><div class="av-agent-head"><span data-av-icon="sparkles" aria-hidden="true"></span><b>' + escapeHtml(a.name || "AI Assistant") + '</b><span class="av-status-chip">' + escapeHtml(a.status || "ready") + '</span></div><p>' + escapeHtml(a.role || a.description || "Helps draft posts and content ideas.") + '</p></article>').join("") + '</div>'
      : '<p class="av-empty">Use the AI Assistant above to generate post ideas, captions, and weekly plans.</p>';
    const fmt = value => { const date = new Date(value); return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); };
    const summary = run => { const input = run.input_summary; const prompt = typeof input === "string" ? input : (input && typeof input.prompt === "string" ? input.prompt : "Assistant request"); return prompt.slice(0, 180); };
    const runsMarkup = history.length
      ? history.slice(0, 20).map(run => '<article class="av-agent-run"><div class="av-agent-run-main"><b>' + escapeHtml(agentNames.get(run.agent_id) || "AI Assistant") + '</b><p>' + escapeHtml(summary(run)) + '</p><small>' + escapeHtml(run.trigger_type || "task") + ' · ' + escapeHtml(fmt(run.created_at)) + '</small></div><div class="av-agent-run-meta"><span class="av-agent-run-status is-' + escapeHtml(run.status || "unknown") + '">' + escapeHtml(run.status || "unknown") + '</span>' + (Number(run.total_tokens) > 0 ? '<small>' + escapeHtml(Number(run.total_tokens).toLocaleString()) + ' tokens</small>' : '') + '</div></article>').join("")
      : '<p class="av-empty">Your recent AI Assistant suggestions will appear here.</p>';
    root.innerHTML = cards + '<section class="av-agent-history"><div class="av-live-panel-head"><h3>Recent AI activity</h3><span>' + history.length + ' items</span></div>' + runsMarkup + '</section>';
    if (window.AIVANTA_ICONS?.hydrate) window.AIVANTA_ICONS.hydrate(root);
  }

  function init(options = {}) {
    onAgents = options.onAgents || null;
    mount();
  }

  window.AIVANTA_WORKSPACE_SHELL = {
    init,
    setData,
    show, showFromHash,
    renderAgents,
    getChecklistState,
    accountIsConnected,
    getActive: () => active
  };
})();
