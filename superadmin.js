"use strict";
(() => {
  const SESSION_KEY = "aivanta.superadmin.token.v1";
  const LANG_KEY = "aivanta_lang";
  const ICONS = {
    overview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    workspaces: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/></svg>',
    subscriptions: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/></svg>',
    finance: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" x2="12" y1="2" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>',
    "ai-costs": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/></svg>',
    "social-accounts": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/></svg>',
    "content-publishing": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>',
    "system-health": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>',
    "audit-logs": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'
  };
  const DICT = {
    en: {
      "gate.subtitle": "Super Admin Control Center", "gate.heading": "Owner Authentication",
      "gate.desc": "Private platform-wide command center. Access is restricted and verified server-side on every request.",
      "gate.email": "Email address", "gate.password": "Password", "gate.submit": "Sign in to Control Center",
      "gate.notice": "Public registration is disabled. All access attempts are logged.",
      "nav.overview": "Overview", "nav.users": "Users", "nav.workspaces": "Workspaces", "nav.subscriptions": "Subscriptions",
      "nav.finance": "Revenue & Finance", "nav.ai-costs": "AI Usage & Costs", "nav.social-accounts": "Social Accounts",
      "nav.content-publishing": "Content & Publishing", "nav.system-health": "System Health", "nav.audit-logs": "Audit Logs",
      "nav.settings": "Settings", "nav.logout": "Sign out",
      "common.refresh": "Refresh", "common.unavailable": "Unavailable", "common.noData": "No records found.",
      "common.loading": "Loading platform data…", "common.prev": "Previous", "common.next": "Next", "common.close": "Close", "common.save": "Save"
    },
    uz: {
      "gate.subtitle": "Super Admin Boshqaruv Markazi", "gate.heading": "Egasi autentifikatsiyasi",
      "gate.desc": "Platforma miqyosidagi yopiq boshqaruv markazi. Kirish har bir so‘rovda server tomonidan tekshiriladi.",
      "gate.email": "Elektron pochta", "gate.password": "Parol", "gate.submit": "Boshqaruv markaziga kirish",
      "gate.notice": "Ochiq ro‘yxatdan o‘tish o‘chirilgan. Barcha urinishlar audit jurnaliga yoziladi.",
      "nav.overview": "Umumiy ko‘rinish", "nav.users": "Foydalanuvchilar", "nav.workspaces": "Ish maydonlari", "nav.subscriptions": "Obunalar",
      "nav.finance": "Daromad va Moliya", "nav.ai-costs": "AI sarfi va Xarajatlar", "nav.social-accounts": "Ijtimoiy tarmoqlar",
      "nav.content-publishing": "Kontent va Nashrlar", "nav.system-health": "Tizim holati", "nav.audit-logs": "Audit jurnali",
      "nav.settings": "Sozlamalar", "nav.logout": "Chiqish",
      "common.refresh": "Yangilash", "common.unavailable": "Mavjud emas", "common.noData": "Ma’lumot topilmadi.",
      "common.loading": "Platforma ma’lumotlari yuklanmoqda…", "common.prev": "Oldingi", "common.next": "Keyingi", "common.close": "Yopish", "common.save": "Saqlash"
    },
    ru: {
      "gate.subtitle": "Центр управления Super Admin", "gate.heading": "Вход владельца",
      "gate.desc": "Закрытый центр управления платформой. Доступ проверяется на сервере при каждом запросе.",
      "gate.email": "Электронная почта", "gate.password": "Пароль", "gate.submit": "Войти в панель",
      "gate.notice": "Публичная регистрация отключена. Все попытки входа фиксируются.",
      "nav.overview": "Обзор", "nav.users": "Пользователи", "nav.workspaces": "Пространства", "nav.subscriptions": "Подписки",
      "nav.finance": "Доходы и Финансы", "nav.ai-costs": "AI и Расходы", "nav.social-accounts": "Соцсети",
      "nav.content-publishing": "Контент и Публикации", "nav.system-health": "Состояние системы", "nav.audit-logs": "Журнал аудита",
      "nav.settings": "Настройки", "nav.logout": "Выйти",
      "common.refresh": "Обновить", "common.unavailable": "Недоступно", "common.noData": "Записи не найдены.",
      "common.loading": "Загрузка данных платформы…", "common.prev": "Назад", "common.next": "Далее", "common.close": "Закрыть", "common.save": "Сохранить"
    }
  };
  const SECTIONS = ["overview","users","workspaces","subscriptions","finance","ai-costs","social-accounts","content-publishing","system-health","audit-logs","settings"];
  const state = {
    lang: ["uz","en","ru"].includes(localStorage.getItem(LANG_KEY)) ? localStorage.getItem(LANG_KEY) : "uz",
    token: null, actor: null, sessionExpiresAt: null, section: "overview", chartPeriod: "monthly",
    usersQuery: { q: "", plan: "all", status: "all", online: "all", sort: "created_at", dir: "desc", page: 1 },
    workspacesQuery: { q: "", status: "all", page: 1 },
    socialQuery: { platform: "all", status: "all", page: 1 },
    contentQuery: { status: "all", page: 1 },
    auditQuery: { action_filter: "", outcome: "all", page: 1 },
    lastFinanceData: null
  };
  const $ = (id) => document.getElementById(id);
  const t = (key) => (DICT[state.lang] && DICT[state.lang][key]) || (DICT.en && DICT.en[key]) || key;
  const esc = (val) => String(val ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  function fmtUsd(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return t("common.unavailable");
    const n = Number(val);
    return (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtDate(iso) {
    if (!iso) return "—";
    try { return new Date(iso).toLocaleString(state.lang === "ru" ? "ru-RU" : (state.lang === "uz" ? "uz-UZ" : "en-US"), { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }); }
    catch { return String(iso); }
  }
  function readStoredToken() {
    try {
      const direct = sessionStorage.getItem(SESSION_KEY);
      if (direct) return direct;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && /^sb-.*-auth-token$/.test(k)) {
          const parsed = JSON.parse(localStorage.getItem(k) || "null");
          if (parsed && parsed.access_token) return parsed.access_token;
        }
      }
    } catch {}
    return null;
  }
  function saveToken(token) {
    state.token = token;
    try { if (token) sessionStorage.setItem(SESSION_KEY, token); else sessionStorage.removeItem(SESSION_KEY); } catch {}
  }
  async function apiFetch(url, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (state.token) headers.Authorization = "Bearer " + state.token;
    if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    const res = await fetch(url, Object.assign({}, options, { headers }));
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) {
      if (url.includes("super-admin-api")) { saveToken(null); showAuthGate(data.error || "Session expired or unauthorized."); }
      const err = new Error(data.error || "Unauthorized"); err.status = res.status; throw err;
    }
    if (!res.ok) { const err = new Error(data.error || "Request failed (" + res.status + ")"); err.status = res.status; throw err; }
    return data;
  }
  function applyLang() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll("[data-sa-i18n]").forEach(el => { el.textContent = t(el.getAttribute("data-sa-i18n")); });
    document.querySelectorAll("[data-sa-lang]").forEach(btn => { btn.classList.toggle("is-active", btn.getAttribute("data-sa-lang") === state.lang); });
    renderSidebarNav();
    if (state.actor) $("sa-page-title").textContent = t("nav." + state.section);
  }
  function renderSidebarNav() {
    const nav = $("sa-nav"); if (!nav) return;
    nav.innerHTML = SECTIONS.map(sec =>
      '<button type="button" class="sa-nav-item ' + (state.section === sec ? "is-active" : "") + '" data-sa-section="' + sec + '">' +
      (ICONS[sec] || "") + "<span>" + esc(t("nav." + sec)) + "</span></button>"
    ).join("");
  }
  function showAuthGate(errorMsg) {
    $("sa-app").hidden = true; $("sa-auth-gate").hidden = false; state.actor = null;
    const errEl = $("sa-auth-error");
    if (errorMsg) { errEl.textContent = errorMsg; errEl.hidden = false; } else { errEl.hidden = true; }
  }
  function showAppShell() {
    $("sa-auth-gate").hidden = true; $("sa-app").hidden = false;
    $("sa-actor-email").textContent = (state.actor && state.actor.email) || "—";
    $("sa-session-exp").textContent = state.sessionExpiresAt ? "Exp: " + fmtDate(state.sessionExpiresAt) : "";
    renderSidebarNav(); loadSection(state.section);
  }
  function toggleDrawer(open) { $("sa-sidebar").classList.toggle("is-open", open); $("sa-drawer-backdrop").hidden = !open; }
  function openModal(html) { $("sa-modal-panel").innerHTML = html; $("sa-modal-host").hidden = false; }
  function closeModal() { $("sa-modal-host").hidden = true; $("sa-modal-panel").innerHTML = ""; }
  function statusBadge(status) {
    const s = String(status || "").toLowerCase();
    if (["online","active","connected","paid","published","succeeded","operational","success","actual"].includes(s)) return '<span class="sa-badge sa-badge-ok">' + esc(s) + "</span>";
    if (["recently_active","trialing","pending","expiring","queued","processing","partial_data","unconfirmed"].includes(s)) return '<span class="sa-badge sa-badge-warn">' + esc(s) + "</span>";
    if (["suspended","failed","error","denied","cancelled","reauthorization_required","degraded"].includes(s)) return '<span class="sa-badge sa-badge-danger">' + esc(s) + "</span>";
    return '<span class="sa-badge sa-badge-muted">' + esc(s || "—") + "</span>";
  }
  function kpiCard(label, value, meta, badgeHtml) {
    return '<div class="sa-card"><div class="sa-kpi-label"><span>' + esc(label) + "</span>" + (badgeHtml || "") + '</div><div class="sa-kpi-value">' + esc(value) + "</div>" + (meta ? '<div class="sa-kpi-meta">' + esc(meta) + "</div>" : "") + "</div>";
  }
  function renderLoading() { $("sa-content").innerHTML = '<div class="sa-kpi-grid">' + '<div class="sa-skeleton"></div>'.repeat(4) + '</div><div class="sa-skeleton" style="height:260px"></div>'; }
  function renderError(msg) { $("sa-content").innerHTML = '<div class="sa-alert sa-alert-error">' + esc(msg) + "</div>"; }
  function renderFinanceChartSvg(series) {
    if (!Array.isArray(series) || !series.length) return '<div class="sa-empty">' + esc(t("common.noData")) + "</div>";
    const w = 720, h = 230, padL = 56, padR = 16, padT = 18, padB = 34;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const values = series.flatMap(d => [Number(d.revenue_usd || 0), Number(d.costs_usd || 0), Number(d.net_profit_usd || 0)]);
    const maxVal = Math.max(10, ...values.map(v => Math.abs(v)));
    const minVal = Math.min(0, ...values);
    const span = Math.max(1, maxVal - minVal);
    const yFor = (v) => padT + ((maxVal - v) / span) * plotH;
    const zeroY = yFor(0);
    const groupW = plotW / series.length;
    const barW = Math.max(6, Math.min(18, groupW * 0.28));
    const bars = series.map((d, i) => {
      const cx = padL + i * groupW + groupW / 2;
      const revY = yFor(d.revenue_usd), revH = Math.max(1, zeroY - revY);
      const costY = yFor(d.costs_usd), costH = Math.max(1, zeroY - costY);
      const label = series.length > 10 && i % 2 === 1 ? "" : String(d.label).slice(-5);
      return '<rect x="' + (cx - barW - 1).toFixed(1) + '" y="' + revY.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + revH.toFixed(1) + '" rx="3" fill="#8b5cf6"><title>' + esc(d.label) + " Revenue: " + fmtUsd(d.revenue_usd) + "</title></rect>" +
        '<rect x="' + (cx + 1).toFixed(1) + '" y="' + costY.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + costH.toFixed(1) + '" rx="3" fill="#f59e0b"><title>' + esc(d.label) + " Costs: " + fmtUsd(d.costs_usd) + "</title></rect>" +
        (label ? '<text x="' + cx.toFixed(1) + '" y="' + (h - 10) + '" text-anchor="middle" fill="#a69ec4" font-size="10">' + esc(label) + "</text>" : "");
    }).join("");
    const pts = series.map((d, i) => (padL + i * groupW + groupW / 2).toFixed(1) + "," + yFor(d.net_profit_usd).toFixed(1)).join(" ");
    return '<div class="sa-chart-box"><svg class="sa-chart-svg" viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="Financial performance chart">' +
      '<line x1="' + padL + '" x2="' + (w - padR) + '" y1="' + zeroY.toFixed(1) + '" y2="' + zeroY.toFixed(1) + '" stroke="rgba(167,139,250,0.28)" stroke-dasharray="4 4"/>' +
      '<text x="' + (padL - 8) + '" y="' + (padT + 4) + '" text-anchor="end" fill="#a69ec4" font-size="10">' + fmtUsd(maxVal) + "</text>" +
      '<text x="' + (padL - 8) + '" y="' + (zeroY + 4) + '" text-anchor="end" fill="#a69ec4" font-size="10">$0</text>' +
      (minVal < 0 ? '<text x="' + (padL - 8) + '" y="' + (padT + plotH) + '" text-anchor="end" fill="#a69ec4" font-size="10">' + fmtUsd(minVal) + "</text>" : "") +
      bars + '<polyline fill="none" stroke="#22c55e" stroke-width="2.2" points="' + pts + '"/></svg>' +
      '<div class="sa-chart-legend"><span><span class="sa-legend-dot" style="background:#8b5cf6"></span>Verified Revenue (USD)</span><span><span class="sa-legend-dot" style="background:#f59e0b"></span>Recorded Costs (USD)</span><span><span class="sa-legend-dot" style="background:#22c55e"></span>Net Profit / Loss (USD)</span></div></div>';
  }
  function renderOverview(d) {
    const k = d.kpis, act = d.live_activity;
    const planPills = Object.entries(k.users_by_plan || {}).map(([p, c]) => '<span class="sa-badge sa-badge-accent">' + esc(p.toUpperCase()) + ": " + esc(c) + "</span>").join(" ");
    $("sa-content").innerHTML =
      (!d.presence_tracking_ready ? '<div class="sa-alert sa-alert-warn">Presence heartbeat table (user_presence) is pending migration 20261228010000_super_admin_control_center.sql.</div>' : "") +
      '<div class="sa-kpi-grid">' +
        kpiCard("Total Registered Users", k.total_registered_users, "+" + k.new_registrations_today + " today · +" + k.new_registrations_week + " 7d") +
        kpiCard("Currently Online (<=5m)", k.currently_online_users, "Recently active (<=30m): " + k.recently_active_users, statusBadge("online")) +
        kpiCard("Active Users (D / W / M)", k.active_users_today + " / " + k.active_users_week + " / " + k.active_users_month, "Heartbeat + login activity") +
        kpiCard("Workspaces (Active / Inactive)", k.active_workspaces + " / " + k.inactive_workspaces, "Platform-wide workspaces") +
        kpiCard("Connected Social Accounts", k.total_connected_social_accounts, "Total accounts: " + k.total_social_accounts) +
        kpiCard("Scheduled Posts", k.total_scheduled_posts, "Published: " + k.successful_publications + " · Failed: " + k.failed_publications) +
        kpiCard("Active AI Agents", k.active_ai_agents, "Across all workspaces") +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Workspaces by Subscription Plan</h2></div><div style="display:flex;gap:8px;flex-wrap:wrap">' + (planPills || esc(t("common.noData"))) + "</div></div>" +
      '<div class="sa-grid-2">' +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Online Users &amp; Live Heartbeat</h2></div><div class="sa-list">' +
          (act.online_users.length ? act.online_users.map(u => '<div class="sa-list-row"><div><strong>' + esc(u.name) + '</strong><div class="sa-mono">' + esc(u.email) + " · " + esc(u.last_path) + "</div></div><div>" + statusBadge("online") + ' <span class="sa-mono">' + fmtDate(u.last_seen_at) + "</span></div></div>").join("") : '<div class="sa-empty">No users currently online (<=5m heartbeat).</div>') +
        "</div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Suspicious Auth &amp; Failed Jobs</h2></div><div class="sa-list">' +
          ((act.suspicious_auth.length + act.failed_jobs.length) ? [
            ...act.suspicious_auth.map(s => '<div class="sa-list-row"><div><strong>' + esc(s.action) + '</strong><div class="sa-mono">' + esc(s.actor_email) + "</div></div><div>" + statusBadge("denied") + ' <span class="sa-mono">' + fmtDate(s.created_at) + "</span></div></div>"),
            ...act.failed_jobs.map(j => '<div class="sa-list-row"><div><strong>' + esc(j.source) + '</strong><div class="sa-mono">' + esc(j.error) + "</div></div><div>" + statusBadge("failed") + ' <span class="sa-mono">' + fmtDate(j.created_at) + "</span></div></div>")
          ].join("") : '<div class="sa-empty">No failed jobs or suspicious auth attempts recorded.</div>') +
        "</div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Recent Registrations &amp; Logins</h2></div><div class="sa-list">' +
          (act.recent_registrations.slice(0, 5).map(r => '<div class="sa-list-row"><div><strong>' + esc(r.name) + '</strong><div class="sa-mono">' + esc(r.email) + '</div></div><span class="sa-mono">' + fmtDate(r.created_at) + "</span></div>").join("") || '<div class="sa-empty">' + esc(t("common.noData")) + "</div>") +
        "</div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Recent Payments &amp; Publishing</h2></div><div class="sa-list">' +
          (act.recent_payments.slice(0, 5).map(p => '<div class="sa-list-row"><div><strong>' + esc(p.order_code) + '</strong> <span class="sa-mono">' + esc(p.provider) + " · " + esc(p.plan_id) + "</span></div><div>" + statusBadge(p.status) + " <strong>" + esc(p.amount) + " " + esc(String(p.currency || "").toUpperCase()) + "</strong></div></div>").join("") || '<div class="sa-empty">No payment orders recorded yet.</div>') +
        "</div></div>" +
      "</div>";
  }
  function renderUsers(d) {
    const q = state.usersQuery, p = d.pagination;
    $("sa-content").innerHTML =
      '<div class="sa-card"><div class="sa-toolbar">' +
        '<input id="sa-u-search" class="sa-input" type="search" value="' + esc(q.q) + '" placeholder="Search name, email, ID, workspace…">' +
        '<select id="sa-u-plan" class="sa-select"><option value="all">All plans</option>' + (d.available_plans || []).map(pl => '<option value="' + esc(pl) + '" ' + (q.plan === pl ? "selected" : "") + ">" + esc(pl.toUpperCase()) + "</option>").join("") + "</select>" +
        '<select id="sa-u-status" class="sa-select"><option value="all">All statuses</option><option value="active" ' + (q.status === "active" ? "selected" : "") + '>Active</option><option value="suspended" ' + (q.status === "suspended" ? "selected" : "") + '>Suspended</option><option value="unconfirmed" ' + (q.status === "unconfirmed" ? "selected" : "") + ">Unconfirmed</option></select>" +
        '<select id="sa-u-online" class="sa-select"><option value="all">All presence</option><option value="online" ' + (q.online === "online" ? "selected" : "") + '>Online (<=5m)</option><option value="recently_active" ' + (q.online === "recently_active" ? "selected" : "") + '>Recently active</option><option value="offline" ' + (q.online === "offline" ? "selected" : "") + ">Offline</option></select>" +
        '<button id="sa-u-apply" type="button" class="sa-btn sa-btn-primary">Filter</button></div>' +
      '<div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>User</th><th>Presence</th><th>Plan / Status</th><th>Workspace</th><th class="sa-num">Social</th><th class="sa-num">Posts</th><th class="sa-num">AI Usage</th><th class="sa-num">Payments</th><th>Account</th><th>Actions</th></tr></thead><tbody>' +
      (d.users.length ? d.users.map(u =>
        "<tr><td><strong>" + esc(u.name) + '</strong><div class="sa-mono">' + esc(u.email) + '</div><div class="sa-mono">' + esc(u.user_id.slice(0, 12)) + "…</div></td>" +
        "<td>" + statusBadge(u.online_status) + '<div class="sa-mono">' + fmtDate(u.last_login_at) + "</div></td>" +
        '<td><span class="sa-badge sa-badge-accent">' + esc(u.subscription_plan.toUpperCase()) + "</span> " + statusBadge(u.subscription_status) + "</td>" +
        "<td>" + esc(u.workspace_name) + "</td>" +
        '<td class="sa-num">' + esc(u.connected_social_accounts) + "</td>" +
        '<td class="sa-num">' + esc(u.posts_created) + " / " + esc(u.posts_published) + "</td>" +
        '<td class="sa-num">' + fmtUsd(u.ai_usage_usd) + "</td>" +
        '<td class="sa-num">' + fmtUsd(u.total_payments_usd) + "</td>" +
        "<td>" + statusBadge(u.account_status) + "</td>" +
        '<td><div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="sa-btn sa-btn-secondary sa-btn-sm" data-sa-user-detail="' + esc(u.user_id) + '">Profile</button>' +
        (u.workspace_id ? '<button type="button" class="sa-btn sa-btn-secondary sa-btn-sm" data-sa-change-sub="' + esc(u.workspace_id) + '" data-sa-cur-plan="' + esc(u.subscription_plan) + '">Plan</button>' : "") +
        '<button type="button" class="sa-btn ' + (u.account_status === "suspended" ? "sa-btn-secondary" : "sa-btn-danger") + ' sa-btn-sm" data-sa-toggle-user="' + esc(u.user_id) + '" data-sa-next-status="' + (u.account_status === "suspended" ? "active" : "suspended") + '" data-sa-user-email="' + esc(u.email) + '">' + (u.account_status === "suspended" ? "Reactivate" : "Suspend") + "</button></div></td></tr>"
      ).join("") : '<tr><td colspan="10"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      '</tbody></table></div><div class="sa-pagination"><span>Page ' + p.page + " of " + p.total_pages + " (" + p.total + ' users)</span><div class="sa-pagination-actions"><button type="button" class="sa-btn sa-btn-secondary sa-btn-sm" id="sa-u-prev" ' + (p.page <= 1 ? "disabled" : "") + ">" + esc(t("common.prev")) + '</button><button type="button" class="sa-btn sa-btn-secondary sa-btn-sm" id="sa-u-next" ' + (p.page >= p.total_pages ? "disabled" : "") + ">" + esc(t("common.next")) + "</button></div></div></div>";
    $("sa-u-apply").onclick = () => {
      state.usersQuery.q = $("sa-u-search").value.trim(); state.usersQuery.plan = $("sa-u-plan").value;
      state.usersQuery.status = $("sa-u-status").value; state.usersQuery.online = $("sa-u-online").value;
      state.usersQuery.page = 1; loadSection("users");
    };
    $("sa-u-prev").onclick = () => { state.usersQuery.page = Math.max(1, p.page - 1); loadSection("users"); };
    $("sa-u-next").onclick = () => { state.usersQuery.page = p.page + 1; loadSection("users"); };
  }
  async function openUserDetailDrawer(userId) {
    openModal('<div class="sa-empty">' + esc(t("common.loading")) + "</div>");
    try {
      const d = await apiFetch("/.netlify/functions/super-admin-api?section=user-detail&user_id=" + encodeURIComponent(userId));
      const u = d.user;
      openModal(
        '<div class="sa-card-header"><div><h2 class="sa-card-title">' + esc(u.name) + '</h2><p class="sa-card-sub">' + esc(u.email) + " · " + esc(u.user_id) + '</p></div><button type="button" class="sa-btn sa-btn-ghost sa-btn-sm" data-sa-close-modal>' + esc(t("common.close")) + "</button></div>" +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">' + statusBadge(u.account_status) + statusBadge(u.online_status) + '<span class="sa-badge sa-badge-muted">Registered: ' + fmtDate(u.registered_at) + "</span></div>" +
        '<h3 class="sa-card-title" style="margin:14px 0 8px">Workspaces (' + d.workspaces.length + ')</h3><div class="sa-list">' + (d.workspaces.map(w => '<div class="sa-list-row"><strong>' + esc(w.name) + '</strong><span class="sa-badge sa-badge-accent">' + esc(w.role) + "</span></div>").join("") || '<div class="sa-empty">No workspaces</div>') + "</div>" +
        '<h3 class="sa-card-title" style="margin:14px 0 8px">Connected Social Accounts (' + d.social_accounts.length + ')</h3><div class="sa-list">' + (d.social_accounts.map(a => '<div class="sa-list-row"><div><strong>' + esc(a.platform) + "</strong> · " + esc(a.account_name) + "</div>" + statusBadge(a.status) + "</div>").join("") || '<div class="sa-empty">None</div>') + "</div>" +
        '<h3 class="sa-card-title" style="margin:14px 0 8px">Payment History (' + d.payment_history.length + ')</h3><div class="sa-list">' + (d.payment_history.map(p => '<div class="sa-list-row"><div><strong>' + esc(p.order_code) + "</strong> · " + esc(p.plan_id) + "</div><div>" + statusBadge(p.status) + " <strong>" + esc(p.amount) + " " + esc(String(p.currency).toUpperCase()) + "</strong></div></div>").join("") || '<div class="sa-empty">No payment records</div>') + "</div>"
      );
    } catch (err) {
      openModal('<div class="sa-alert sa-alert-error">' + esc(err.message) + '</div><button type="button" class="sa-btn sa-btn-ghost" style="margin-top:12px" data-sa-close-modal>' + esc(t("common.close")) + "</button>");
    }
  }
  function openChangeSubscriptionModal(workspaceId, currentPlan) {
    openModal(
      '<div class="sa-card-header"><h2 class="sa-card-title">Change Workspace Subscription</h2><button type="button" class="sa-btn sa-btn-ghost sa-btn-sm" data-sa-close-modal>' + esc(t("common.close")) + "</button></div>" +
      '<p class="sa-card-sub" style="margin-bottom:14px">Server-validated operation. Recorded in Super Admin audit log.</p><form id="sa-sub-form" class="sa-form">' +
      '<label class="sa-field"><span>Plan (real billing catalog)</span><select id="sa-sub-plan"><option value="free" ' + (currentPlan === "free" ? "selected" : "") + '>FREE ($0/mo)</option><option value="starter" ' + (currentPlan === "starter" ? "selected" : "") + '>STARTER ($49/mo)</option><option value="growth" ' + (currentPlan === "growth" ? "selected" : "") + '>GROWTH ($99/mo)</option><option value="business" ' + (currentPlan === "business" ? "selected" : "") + ">BUSINESS ($249/mo)</option></select></label>" +
      '<label class="sa-field"><span>Status</span><select id="sa-sub-status"><option value="active">active</option><option value="trialing">trialing</option><option value="cancelled">cancelled</option><option value="inactive">inactive</option></select></label>' +
      '<label class="sa-field"><span>Audit reason (required)</span><input id="sa-sub-reason" type="text" required minlength="3" placeholder="e.g., Manual upgrade approved by owner"></label>' +
      '<div id="sa-modal-err" class="sa-alert sa-alert-error" hidden></div><button type="submit" class="sa-btn sa-btn-primary">Confirm Subscription Change</button></form>'
    );
    $("sa-sub-form").onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch("/.netlify/functions/super-admin-api", { method: "POST", body: JSON.stringify({ action: "change_subscription", workspace_id: workspaceId, plan_id: $("sa-sub-plan").value, status: $("sa-sub-status").value, reason: $("sa-sub-reason").value.trim() }) });
        closeModal(); loadSection("users");
      } catch (err) { $("sa-modal-err").textContent = err.message; $("sa-modal-err").hidden = false; }
    };
  }
  function openToggleUserModal(userId, nextStatus, email) {
    openModal(
      '<div class="sa-card-header"><h2 class="sa-card-title">' + (nextStatus === "suspended" ? "Suspend User Account" : "Reactivate User Account") + '</h2><button type="button" class="sa-btn sa-btn-ghost sa-btn-sm" data-sa-close-modal>' + esc(t("common.close")) + "</button></div>" +
      '<p class="sa-card-sub" style="margin-bottom:14px">Target: <strong>' + esc(email) + '</strong>. Logged in super_admin_audit_logs.</p><form id="sa-suspend-form" class="sa-form">' +
      '<label class="sa-field"><span>Confirmation reason (required)</span><input id="sa-suspend-reason" type="text" required minlength="3" placeholder="State exact reason for audit trail"></label>' +
      '<div id="sa-modal-err" class="sa-alert sa-alert-error" hidden></div><button type="submit" class="sa-btn ' + (nextStatus === "suspended" ? "sa-btn-danger" : "sa-btn-primary") + '">' + (nextStatus === "suspended" ? "Confirm Suspend" : "Confirm Reactivate") + "</button></form>"
    );
    $("sa-suspend-form").onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch("/.netlify/functions/super-admin-api", { method: "POST", body: JSON.stringify({ action: "set_account_status", user_id: userId, status: nextStatus, reason: $("sa-suspend-reason").value.trim() }) });
        closeModal(); loadSection("users");
      } catch (err) { $("sa-modal-err").textContent = err.message; $("sa-modal-err").hidden = false; }
    };
  }
  function renderWorkspaces(d) {
    const p = d.pagination;
    $("sa-content").innerHTML = '<div class="sa-card"><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Workspace</th><th>Slug</th><th>Status</th><th>Plan</th><th class="sa-num">Members</th><th class="sa-num">Social</th><th>Created</th></tr></thead><tbody>' +
      (d.workspaces.length ? d.workspaces.map(w => "<tr><td><strong>" + esc(w.name) + '</strong><div class="sa-mono">' + esc(w.id.slice(0, 12)) + '…</div></td><td class="sa-mono">' + esc(w.slug) + "</td><td>" + statusBadge(w.status) + '</td><td><span class="sa-badge sa-badge-accent">' + esc(w.plan_id.toUpperCase()) + "</span> " + statusBadge(w.subscription_status) + '</td><td class="sa-num">' + esc(w.members_count) + '</td><td class="sa-num">' + esc(w.social_accounts_count) + '</td><td class="sa-mono">' + fmtDate(w.created_at) + "</td></tr>").join("") : '<tr><td colspan="7"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      '</tbody></table></div><div class="sa-pagination"><span>Page ' + p.page + " of " + p.total_pages + " (" + p.total + " workspaces)</span></div></div>";
  }
  function renderSubscriptions(d) {
    $("sa-content").innerHTML =
      '<div class="sa-alert sa-alert-info">Plan pricing is read strictly from <strong>' + esc(d.catalog_source) + "</strong>. Live payments enabled: <strong>" + (d.live_payments_enabled ? "YES" : "NO") + "</strong>.</div>" +
      '<div class="sa-kpi-grid">' +
        kpiCard("Paid Conversion Rate", d.metrics.conversion_rate_pct !== null ? d.metrics.conversion_rate_pct + "%" : t("common.unavailable"), "Active paid / total workspaces", statusBadge(d.metrics.conversion_status)) +
        kpiCard("Subscription Churn", d.metrics.churn_rate_pct !== null ? d.metrics.churn_rate_pct + "%" : t("common.unavailable"), "Cancelled / ever-paid subscriptions", statusBadge(d.metrics.churn_status)) +
      "</div>" +
      '<div class="sa-card"><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Plan</th><th class="sa-num">Monthly Price</th><th class="sa-num">Activation</th><th class="sa-num">Subscribers</th><th class="sa-num">Active</th><th class="sa-num">Trial</th><th class="sa-num">Cancelled</th><th class="sa-num">Verified Revenue (USD)</th></tr></thead><tbody>' +
      d.plans.map(pl => "<tr><td><strong>" + esc(pl.name) + "</strong> " + (!pl.defined_in_catalog ? '<span class="sa-badge sa-badge-warn">Not in catalog</span>' : "") + '</td><td class="sa-num">' + (pl.monthly_usd !== null ? fmtUsd(pl.monthly_usd) : t("common.unavailable")) + '</td><td class="sa-num">' + (pl.activation_usd !== null ? fmtUsd(pl.activation_usd) : t("common.unavailable")) + '</td><td class="sa-num">' + esc(pl.subscribers) + '</td><td class="sa-num">' + esc(pl.active) + '</td><td class="sa-num">' + esc(pl.trial) + '</td><td class="sa-num">' + esc(pl.cancelled) + '</td><td class="sa-num"><strong>' + fmtUsd(pl.verified_revenue_usd) + "</strong></td></tr>").join("") +
      "</tbody></table></div></div>";
  }
  function renderFinance(d) {
    state.lastFinanceData = d;
    const rev = d.revenue, pay = d.payments, cost = d.costs, prof = d.profitability;
    $("sa-content").innerHTML =
      (prof.missing_sources.length ? '<div class="sa-alert sa-alert-warn"><strong>Incomplete Cost / Billing Sources (Actuals Only — Nothing Fabricated):</strong><ul style="margin:6px 0 0 18px;padding:0">' + prof.missing_sources.map(s => "<li>" + esc(s) + "</li>").join("") + "</ul></div>" : "") +
      '<div class="sa-kpi-grid">' +
        kpiCard("Verified Total Revenue (USD)", fmtUsd(rev.total_usd), "UZS separate: " + Number(rev.total_uzs || 0).toLocaleString() + " UZS", statusBadge("actual")) +
        kpiCard("Verified MRR", rev.mrr_usd !== null ? fmtUsd(rev.mrr_usd) : t("common.unavailable"), "From active paid billing windows", statusBadge(rev.mrr_status)) +
        kpiCard("Verified ARR", rev.arr.value_usd !== null ? fmtUsd(rev.arr.value_usd) : t("common.unavailable"), rev.arr.reason || rev.arr.formula, statusBadge(rev.arr.status)) +
        kpiCard("Revenue (Today / 7d / Month)", fmtUsd(rev.today_usd), "7d: " + fmtUsd(rev.week_usd) + " · Month: " + fmtUsd(rev.month_usd)) +
        kpiCard("AI Provider Costs", fmtUsd(cost.ai_usd), "Settled: " + fmtUsd(cost.ai_settled_usd) + " · Uncertain: " + fmtUsd(cost.ai_uncertain_reserved_usd)) +
        kpiCard("Video Rendering Costs", fmtUsd(cost.video_rendering_usd), "Recorded video/render events") +
        kpiCard("Storage / Infrastructure", cost.storage_usd !== null || cost.infrastructure_usd !== null ? fmtUsd((cost.storage_usd || 0) + (cost.infrastructure_usd || 0)) : t("common.unavailable"), "Storage: " + fmtUsd(cost.storage_usd) + " · Infra: " + fmtUsd(cost.infrastructure_usd), statusBadge(cost.storage_status === "actual" && cost.infrastructure_status === "actual" ? "actual" : "partial_data")) +
        kpiCard("Gross Profit", fmtUsd(prof.gross_profit_usd), "Net Verified Revenue - Direct COGS", statusBadge(prof.completeness)) +
        kpiCard("Net Profit / Loss", fmtUsd(prof.net_profit_usd), "Net Verified Revenue - All Recorded Expenses", statusBadge(prof.completeness)) +
        kpiCard("Payments Health", pay.successful_count + " paid / " + pay.failed_count + " failed", "Refunds: " + fmtUsd(pay.refunded_usd) + " · Outstanding: " + fmtUsd(pay.outstanding_usd)) +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><div><h2 class="sa-card-title">Financial Performance Over Time</h2><p class="sa-card-sub">Verified USD revenue vs recorded costs vs net profit/loss</p></div><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><div class="sa-tabs" role="tablist">' +
      ["daily","weekly","monthly","yearly"].map(per => '<button type="button" class="sa-tab ' + (state.chartPeriod === per ? "is-active" : "") + '" data-sa-chart-period="' + per + '">' + esc(per.charAt(0).toUpperCase() + per.slice(1)) + "</button>").join("") +
      '</div><button type="button" id="sa-add-expense-btn" class="sa-btn sa-btn-primary sa-btn-sm">+ Record Expense</button></div></div><div id="sa-finance-chart-wrap">' + renderFinanceChartSvg(d.charts[state.chartPeriod]) + "</div></div>" +
      '<div class="sa-grid-2">' +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Verified Revenue by Plan</h2></div><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Plan</th><th class="sa-num">Paid Orders</th><th class="sa-num">USD Revenue</th><th class="sa-num">UZS Revenue</th></tr></thead><tbody>' +
          rev.by_plan.map(p => "<tr><td><strong>" + esc(p.plan_name) + '</strong></td><td class="sa-num">' + esc(p.paid_orders) + '</td><td class="sa-num">' + fmtUsd(p.verified_revenue_usd) + '</td><td class="sa-num">' + Number(p.verified_revenue_uzs || 0).toLocaleString() + "</td></tr>").join("") +
        "</tbody></table></div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Verified Revenue by Workspace</h2></div><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Workspace</th><th class="sa-num">Orders</th><th class="sa-num">USD Revenue</th></tr></thead><tbody>' +
          (rev.by_workspace.length ? rev.by_workspace.slice(0, 12).map(w => "<tr><td>" + esc(w.workspace_name) + '</td><td class="sa-num">' + esc(w.paid_orders) + '</td><td class="sa-num">' + fmtUsd(w.verified_revenue_usd) + "</td></tr>").join("") : '<tr><td colspan="3"><div class="sa-empty">No verified workspace payments yet.</div></td></tr>') +
        "</tbody></table></div></div>" +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Documented Financial Formulas</h2></div><div class="sa-formula-list">' +
      Object.entries(prof.formulas || {}).map(([name, expr]) => '<div class="sa-formula-item"><div class="sa-formula-name">' + esc(name) + '</div><div class="sa-formula-expr">' + esc(expr) + "</div></div>").join("") +
      "</div></div>";
    $("sa-add-expense-btn").onclick = openRecordExpenseModal;
  }
  function openRecordExpenseModal() {
    openModal(
      '<div class="sa-card-header"><h2 class="sa-card-title">Record Verified Operational Expense</h2><button type="button" class="sa-btn sa-btn-ghost sa-btn-sm" data-sa-close-modal>' + esc(t("common.close")) + "</button></div>" +
      '<form id="sa-exp-form" class="sa-form"><label class="sa-field"><span>Category</span><select id="sa-exp-cat"><option value="storage">Storage</option><option value="infrastructure">Infrastructure / Hosting</option><option value="ai_provider">AI Provider</option><option value="video_rendering">Video Rendering</option><option value="payment_fees">Payment Fees</option><option value="other">Other Operational</option></select></label>' +
      '<label class="sa-field"><span>Provider / Vendor</span><input id="sa-exp-provider" required placeholder="e.g., Supabase, Netlify, OpenAI"></label>' +
      '<label class="sa-field"><span>Amount (USD)</span><input id="sa-exp-amount" type="number" step="0.01" min="0" required></label>' +
      '<label class="sa-field"><span>Date (YYYY-MM-DD)</span><input id="sa-exp-date" type="date" value="' + new Date().toISOString().slice(0, 10) + '" required></label>' +
      '<label class="sa-field"><span>Description / Invoice Reference</span><input id="sa-exp-desc" placeholder="Invoice # or note"></label>' +
      '<div id="sa-modal-err" class="sa-alert sa-alert-error" hidden></div><button type="submit" class="sa-btn sa-btn-primary">' + esc(t("common.save")) + "</button></form>"
    );
    $("sa-exp-form").onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch("/.netlify/functions/super-admin-api", { method: "POST", body: JSON.stringify({ action: "record_expense", category: $("sa-exp-cat").value, provider: $("sa-exp-provider").value.trim(), amount_usd: Number($("sa-exp-amount").value), occurred_on: $("sa-exp-date").value, description: $("sa-exp-desc").value.trim() }) });
        closeModal(); loadSection("finance");
      } catch (err) { $("sa-modal-err").textContent = err.message; $("sa-modal-err").hidden = false; }
    };
  }
  function renderAiCosts(d) {
    $("sa-content").innerHTML =
      '<div class="sa-kpi-grid">' +
        kpiCard("Settled AI Cost (USD)", fmtUsd(d.totals.settled_usd), "Verified actual_usd events") +
        kpiCard("Uncertain Reserved (USD)", fmtUsd(d.totals.uncertain_reserved_usd), "Pending settlement") +
        kpiCard("Total Tokens", (d.totals.total_input_tokens + d.totals.total_output_tokens).toLocaleString(), "In: " + d.totals.total_input_tokens.toLocaleString() + " · Out: " + d.totals.total_output_tokens.toLocaleString()) +
        kpiCard("Active AI Agents", d.totals.active_agents, "Total cost events: " + d.totals.total_events) +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Cost Breakdown by Provider &amp; Model</h2></div><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Provider</th><th>Model</th><th class="sa-num">Events</th><th class="sa-num">Settled USD</th><th class="sa-num">Uncertain USD</th><th class="sa-num">Input Tokens</th><th class="sa-num">Output Tokens</th></tr></thead><tbody>' +
      (d.by_provider_model.length ? d.by_provider_model.map(r => "<tr><td><strong>" + esc(r.provider) + '</strong></td><td class="sa-mono">' + esc(r.model) + '</td><td class="sa-num">' + esc(r.events) + '</td><td class="sa-num">' + fmtUsd(r.settled_usd) + '</td><td class="sa-num">' + fmtUsd(r.uncertain_usd) + '</td><td class="sa-num">' + r.input_tokens.toLocaleString() + '</td><td class="sa-num">' + r.output_tokens.toLocaleString() + "</td></tr>").join("") : '<tr><td colspan="7"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      "</tbody></table></div></div>";
  }
  function renderSocialAccounts(d) {
    const badges = Object.entries(d.summary_by_platform || {}).map(([p, c]) => '<span class="sa-badge sa-badge-accent">' + esc(p) + ": " + esc(c) + "</span>").join(" ");
    $("sa-content").innerHTML =
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Connected Platforms Summary</h2></div><div style="display:flex;gap:8px;flex-wrap:wrap">' + (badges || esc(t("common.noData"))) + "</div></div>" +
      '<div class="sa-card"><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Platform</th><th>Account</th><th>Client</th><th>Status</th><th>Last Verified</th><th>Error</th></tr></thead><tbody>' +
      (d.accounts.length ? d.accounts.map(a => "<tr><td><strong>" + esc(a.platform) + "</strong></td><td>" + esc(a.account_name) + ' <span class="sa-mono">' + esc(a.account_handle || "") + "</span></td><td>" + esc(a.client_name) + "</td><td>" + statusBadge(a.status) + '</td><td class="sa-mono">' + fmtDate(a.last_verified_at) + '</td><td class="sa-mono">' + esc(a.last_error_code || "—") + "</td></tr>").join("") : '<tr><td colspan="6"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      "</tbody></table></div></div>";
  }
  function renderContentPublishing(d) {
    const s = d.summary;
    $("sa-content").innerHTML =
      '<div class="sa-kpi-grid">' +
        kpiCard("Total Posts", s.total_posts) + kpiCard("Scheduled Posts", s.scheduled_posts) +
        kpiCard("Published Posts", s.published_posts, "", statusBadge("published")) +
        kpiCard("Failed Publications", s.failed_publications, "", statusBadge(s.failed_publications > 0 ? "failed" : "ok")) +
        kpiCard("Video Render Queue", s.video_batches_pending, "Total batches: " + s.video_batches_total) +
      "</div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Recent Publications</h2></div><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>ID</th><th>Status</th><th>Scheduled For</th><th>Published At</th><th>Error</th></tr></thead><tbody>' +
      (d.publications.length ? d.publications.map(p => '<tr><td class="sa-mono">' + esc(p.id.slice(0, 12)) + "…</td><td>" + statusBadge(p.status) + '</td><td class="sa-mono">' + fmtDate(p.scheduled_for) + '</td><td class="sa-mono">' + fmtDate(p.published_at) + '</td><td class="sa-mono">' + esc(p.error_message || "—") + "</td></tr>").join("") : '<tr><td colspan="5"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      "</tbody></table></div></div>";
  }
  function renderSystemHealth(d) {
    $("sa-content").innerHTML =
      '<div class="sa-kpi-grid">' +
        kpiCard("Backend API", d.backend_api.status, d.backend_api.runtime + " · " + d.backend_api.node_version, statusBadge(d.backend_api.status)) +
        kpiCard("Supabase Database", d.supabase.status, "Query latency: " + d.supabase.latency_ms + " ms", statusBadge(d.supabase.status)) +
        kpiCard("Netlify Deploy", d.netlify_deploy.context, "Branch: " + (d.netlify_deploy.branch || "local") + " · Site: " + d.netlify_deploy.site_name) +
        kpiCard("Failed Automation Jobs", d.background_workers.failed_automation_jobs, "Recent runs: " + d.background_workers.recent_agent_runs, statusBadge(d.background_workers.failed_automation_jobs > 0 ? "warn" : "ok")) +
        kpiCard("Video Render Queue", d.video_rendering_queue.queued_or_processing + " active", "Failed: " + d.video_rendering_queue.failed + " · Total: " + d.video_rendering_queue.total_batches) +
        kpiCard("Storage Assets", d.storage_usage.content_assets_count + " assets", "Byte metering: " + d.storage_usage.exact_bytes_status) +
      "</div>" +
      '<div class="sa-grid-2">' +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Social Integration Health</h2></div><div class="sa-list">' +
          '<div class="sa-list-row"><span>Connected</span>' + statusBadge("connected") + " <strong>" + d.social_integration_health.connected + "</strong></div>" +
          '<div class="sa-list-row"><span>Expiring Tokens</span>' + statusBadge("expiring") + " <strong>" + d.social_integration_health.expiring + "</strong></div>" +
          '<div class="sa-list-row"><span>Reauth Required</span>' + statusBadge("reauthorization_required") + " <strong>" + d.social_integration_health.reauth_required + "</strong></div>" +
          '<div class="sa-list-row"><span>Error State</span>' + statusBadge("error") + " <strong>" + d.social_integration_health.error + "</strong></div>" +
        "</div></div>" +
        '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Scheduled Workers &amp; Schema Readiness</h2></div><div class="sa-list">' +
          d.background_workers.scheduled_functions.map(fn => '<div class="sa-list-row"><span class="sa-mono">' + esc(fn) + "</span>" + statusBadge("operational") + "</div>").join("") +
          '<div class="sa-list-row"><span>user_presence table</span>' + statusBadge(d.super_admin_schema.user_presence_ready ? "operational" : "pending") + "</div>" +
          '<div class="sa-list-row"><span>super_admin_audit_logs table</span>' + statusBadge(d.super_admin_schema.audit_logs_ready ? "operational" : "pending") + "</div>" +
        "</div></div>" +
      "</div>";
  }
  function renderAuditLogs(d) {
    $("sa-content").innerHTML =
      (!d.table_ready ? '<div class="sa-alert sa-alert-warn">super_admin_audit_logs table is pending migration 20261228010000_super_admin_control_center.sql.</div>' : "") +
      '<div class="sa-card"><div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Target</th><th>Outcome</th><th>Details</th></tr></thead><tbody>' +
      (d.logs.length ? d.logs.map(l => '<tr><td class="sa-mono">' + fmtDate(l.created_at) + "</td><td>" + esc(l.actor_email) + '</td><td class="sa-mono">' + esc(l.action) + '</td><td class="sa-mono">' + esc(l.target_type) + " " + esc(l.target_id || "") + "</td><td>" + statusBadge(l.outcome) + '</td><td class="sa-mono">' + esc(JSON.stringify(l.metadata || {})) + "</td></tr>").join("") : '<tr><td colspan="6"><div class="sa-empty">' + esc(t("common.noData")) + "</div></td></tr>") +
      "</tbody></table></div></div>";
  }
  function renderSettings(d) {
    const p = d.security_policy;
    $("sa-content").innerHTML =
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Super Admin Security Policy (Read-Only)</h2></div><div class="sa-list">' +
        '<div class="sa-list-row"><span>Authorized Owner Email</span><strong>' + esc(p.authorized_super_admin_email) + "</strong></div>" +
        '<div class="sa-list-row"><span>Public Super Admin Registration</span>' + statusBadge("denied") + "</div>" +
        '<div class="sa-list-row"><span>Max Session Lifetime</span><strong>' + Math.round(p.session_max_age_seconds / 3600) + " hours</strong></div>" +
        '<div class="sa-list-row"><span>Brute-Force Lockout</span><strong>' + p.brute_force_max_failures + " failures / " + p.brute_force_window_minutes + " min</strong></div>" +
        '<div class="sa-list-row"><span>Require app_metadata.super_admin</span><strong>' + (p.require_app_metadata_flag ? "Enabled" : "Optional (Env-controlled)") + "</strong></div>" +
        '<div class="sa-list-row"><span>Live Payments Flag</span><strong>' + (p.live_payments_enabled ? "Enabled" : "Disabled") + "</strong></div>" +
      "</div></div>" +
      '<div class="sa-card"><div class="sa-card-header"><h2 class="sa-card-title">Secure Password Provisioning Checklist</h2></div><ol style="margin:0;padding-left:20px;line-height:1.7;color:var(--sa-muted);font-size:0.9rem">' +
      d.provisioning_checklist.map(step => "<li>" + esc(step) + "</li>").join("") + "</ol></div>";
  }
  async function loadSection(section) {
    state.section = section; $("sa-page-title").textContent = t("nav." + section); renderSidebarNav(); renderLoading();
    let qs = "?section=" + encodeURIComponent(section);
    if (section === "users") {
      const q = state.usersQuery;
      qs += "&q=" + encodeURIComponent(q.q) + "&plan=" + encodeURIComponent(q.plan) + "&status=" + encodeURIComponent(q.status) + "&online=" + encodeURIComponent(q.online) + "&page=" + q.page;
    } else if (section === "workspaces") qs += "&page=" + state.workspacesQuery.page;
    else if (section === "social-accounts") qs += "&page=" + state.socialQuery.page;
    else if (section === "content-publishing") qs += "&page=" + state.contentQuery.page;
    else if (section === "audit-logs") qs += "&page=" + state.auditQuery.page;
    try {
      const data = await apiFetch("/.netlify/functions/super-admin-api" + qs);
      if (section === "overview") renderOverview(data);
      else if (section === "users") renderUsers(data);
      else if (section === "workspaces") renderWorkspaces(data);
      else if (section === "subscriptions") renderSubscriptions(data);
      else if (section === "finance") renderFinance(data);
      else if (section === "ai-costs") renderAiCosts(data);
      else if (section === "social-accounts") renderSocialAccounts(data);
      else if (section === "content-publishing") renderContentPublishing(data);
      else if (section === "system-health") renderSystemHealth(data);
      else if (section === "audit-logs") renderAuditLogs(data);
      else if (section === "settings") renderSettings(data);
    } catch (err) { if (state.actor) renderError(err.message || "Failed to load section."); }
  }
  document.addEventListener("click", (e) => {
    const langBtn = e.target.closest("[data-sa-lang]");
    if (langBtn) { state.lang = langBtn.getAttribute("data-sa-lang"); try { localStorage.setItem(LANG_KEY, state.lang); } catch {} applyLang(); return; }
    const navBtn = e.target.closest("[data-sa-section]");
    if (navBtn) { toggleDrawer(false); loadSection(navBtn.getAttribute("data-sa-section")); return; }
    const chartTab = e.target.closest("[data-sa-chart-period]");
    if (chartTab && state.lastFinanceData) {
      state.chartPeriod = chartTab.getAttribute("data-sa-chart-period");
      document.querySelectorAll("[data-sa-chart-period]").forEach(el => el.classList.toggle("is-active", el === chartTab));
      const wrap = $("sa-finance-chart-wrap"); if (wrap) wrap.innerHTML = renderFinanceChartSvg(state.lastFinanceData.charts[state.chartPeriod]);
      return;
    }
    const userDetailBtn = e.target.closest("[data-sa-user-detail]");
    if (userDetailBtn) { openUserDetailDrawer(userDetailBtn.getAttribute("data-sa-user-detail")); return; }
    const subBtn = e.target.closest("[data-sa-change-sub]");
    if (subBtn) { openChangeSubscriptionModal(subBtn.getAttribute("data-sa-change-sub"), subBtn.getAttribute("data-sa-cur-plan")); return; }
    const toggleUserBtn = e.target.closest("[data-sa-toggle-user]");
    if (toggleUserBtn) { openToggleUserModal(toggleUserBtn.getAttribute("data-sa-toggle-user"), toggleUserBtn.getAttribute("data-sa-next-status"), toggleUserBtn.getAttribute("data-sa-user-email")); return; }
    if (e.target.closest("[data-sa-close-modal]") || e.target.id === "sa-modal-backdrop") closeModal();
  });
  $("sa-open-drawer").onclick = () => toggleDrawer(true);
  $("sa-close-drawer").onclick = () => toggleDrawer(false);
  $("sa-drawer-backdrop").onclick = () => toggleDrawer(false);
  $("sa-refresh-btn").onclick = () => loadSection(state.section);
  $("sa-logout-btn").onclick = async () => {
    try { await apiFetch("/.netlify/functions/super-admin-auth", { method: "POST", body: JSON.stringify({ action: "logout" }) }); } catch {}
    saveToken(null); showAuthGate("");
  };
  $("sa-login-form").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("sa-login-btn"), errEl = $("sa-auth-error");
    errEl.hidden = true; btn.disabled = true;
    try {
      const data = await apiFetch("/.netlify/functions/super-admin-auth", { method: "POST", body: JSON.stringify({ action: "login", email: $("sa-email").value.trim(), password: $("sa-password").value }) });
      if (!data.authorized || !data.access_token) throw new Error("Invalid credentials.");
      saveToken(data.access_token); state.actor = data.user; state.sessionExpiresAt = data.expires_at; $("sa-password").value = ""; showAppShell();
    } catch (err) { errEl.textContent = err.message || "Invalid credentials."; errEl.hidden = false; }
    finally { btn.disabled = false; }
  };
  async function init() {
    applyLang();
    const existing = readStoredToken();
    if (!existing) { showAuthGate(""); return; }
    state.token = existing;
    try {
      const session = await apiFetch("/.netlify/functions/super-admin-auth", { method: "GET" });
      if (session && session.authorized && session.user) { state.actor = session.user; state.sessionExpiresAt = session.session_expires_at || null; showAppShell(); }
      else { saveToken(null); showAuthGate(""); }
    } catch { saveToken(null); showAuthGate(""); }
  }
  init();
})();
