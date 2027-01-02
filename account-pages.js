(() => {
  "use strict";
  const page = document.body?.dataset?.accountPage || "";
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const TRANSLATIONS = [
    ["ACCOUNT · PROFILE", "AKKAUNT · PROFIL", "АККАУНТ · ПРОФИЛЬ"],
    ["ACCOUNT · AI USAGE", "AKKAUNT · AI FOYDALANISH", "АККАУНТ · ИСПОЛЬЗОВАНИЕ AI"],
    ["ACCOUNT · SETTINGS", "AKKAUNT · SOZLAMALAR", "АККАУНТ · НАСТРОЙКИ"],
    ["AI credits & balance", "AI kreditlari va balans", "AI-кредиты и баланс"],
    ["Cost & usage breakdown", "Xarajat va foydalanish taqsimoti", "Структура расходов и использования"],
    ["Generation history", "Yaratish tarixi", "История генераций"],
    ["Language & regional preferences", "Til va hudud sozlamalari", "Язык и региональные настройки"],
    ["Subscription & onboarding", "Obuna va qo‘llanma", "Подписка и обучение"],
    ["Share", "Ulush", "Доля"],
    ["Save profile", "Profilni saqlash", "Сохранить профиль"],
    ["Save settings", "Sozlamalarni saqlash", "Сохранить настройки"]
  ];
  const reg = () => window.AIVANTA_I18N?.register(TRANSLATIONS);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", reg, { once: true });
  else reg();

  const db = window.supabase?.createClient && window.AIVANTA_SUPABASE_URL && window.AIVANTA_SUPABASE_KEY
    ? window.supabase.createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY)
    : null;

  let session = null;

  async function api(fnPath, query = "") {
    const res = await fetch("/.netlify/functions/" + fnPath + query, {
      headers: { Authorization: "Bearer " + session.access_token }
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || "Request failed.");
    return payload;
  }

  async function initProfile() {
    const user = session.user;
    const meta = user.user_metadata || {};
    const email = user.email || "";
    const name = meta.full_name || meta.name || email.split("@")[0] || "AIVANTA User";
    $("pf-avatar").textContent = (name || email || "A").trim().charAt(0).toUpperCase();
    $("pf-display-name").textContent = name;
    $("pf-email").textContent = email;
    $("pf-name-input").value = meta.full_name || "";
    $("pf-role-input").value = meta.job_title || "";

    $("pf-form").addEventListener("submit", async e => {
      e.preventDefault();
      if (!$("pf-name-input").value.trim()) {
        $("pf-status").className = "ac-status is-error";
        $("pf-status").textContent = "Enter your name.";
        $("pf-name-input").focus();
        return;
      }
      const btn = $("pf-save-btn");
      btn.disabled = true;
      $("pf-status").textContent = "Saving profile…";
      try {
        const full_name = $("pf-name-input").value.trim();
        const job_title = $("pf-role-input").value.trim();
        const { error } = await db.auth.updateUser({ data: { full_name, job_title } });
        if (error) throw error;
        $("pf-display-name").textContent = full_name || email;
        $("pf-avatar").textContent = (full_name || email || "A").trim().charAt(0).toUpperCase();
        $("pf-status").className = "ac-status is-success";
        $("pf-status").textContent = "Profile updated.";
      } catch (err) {
        $("pf-status").className = "ac-status is-error";
        $("pf-status").textContent = err.message;
      } finally {
        btn.disabled = false;
      }
    });

    $("pf-logout").addEventListener("click", async () => {
      await db.auth.signOut();
      location.assign("/marketing-studio.html");
    });

    try {
      const { data: rows } = await db.from("workspace_members").select("role, workspaces(id, name)").eq("user_id", user.id);
      if (!rows?.length) {
        $("pf-workspaces").innerHTML = '<p class="ac-muted">No workspaces yet.</p>';
      } else {
        $("pf-workspaces").innerHTML = '<table class="ac-table"><thead><tr><th>Workspace</th><th>Role</th></tr></thead><tbody>' +
          rows.map(r => '<tr><td>' + esc(r.workspaces?.name || "Workspace") + '</td><td>' + esc(r.role || "member") + '</td></tr>').join("") +
          '</tbody></table>';
      }
    } catch (err) {
      $("pf-workspaces").innerHTML = '<p class="ac-status is-error">' + esc(err.message) + '</p>';
    }
  }

  async function initAiUsage() {
    let workspaces = [];
    const renderWorkspace = async ws => {
      if (!ws) return;
      const period = ws.current_period_end ? " · " + (window.AIVANTA_I18N?.t?.("Resets {date}", { date: window.AIVANTA_I18N.formatDate(ws.current_period_end, { time: false }) }) || "Resets " + new Date(ws.current_period_end).toLocaleDateString()) : "";
      $("au-plan-meta").textContent = ws.name + " · " + String(ws.plan_id || "free").toUpperCase() + " (" + String(ws.status || "active") + ")" + period;
      const metrics = [
        ["monthly_ai_requests", "AI requests"],
        ["monthly_images", "AI images"],
        ["monthly_videos", "AI videos"],
        ["monthly_stories", "Stories"],
        ["brands", "Brands"]
      ];
      $("au-kpis").innerHTML = metrics.map(([k, label]) => {
        const used = Number(ws.used?.[k] || 0);
        const limit = ws.limits?.[k];
        const unlimited = ws.unlimited === true;
        const valid = limit !== null && limit !== undefined && Number.isFinite(Number(limit));
        const pct = unlimited ? 10 : valid && Number(limit) > 0 ? Math.min(100, Math.round(used / Number(limit) * 100)) : 0;
        const remaining = unlimited ? "Unlimited" : valid ? Math.max(0, Number(limit) - used) + " left" : "Unavailable";
        return '<div class="ac-kpi"><small>' + esc(label) + '</small><b>' + (unlimited ? used + ' / ∞' : valid ? used + ' / ' + Number(limit) : used) + '</b><small style="margin-top:4px">' + esc(remaining) + '</small><div class="ac-bar"><span class="' + (pct >= 100 ? 'is-full' : '') + '" style="width:' + pct + '%"></span></div></div>';
      }).join("");

      const totalUnits = metrics.reduce((acc, [k]) => acc + Number(ws.used?.[k] || 0), 0);
      $("au-breakdown").innerHTML = '<table class="ac-table"><thead><tr><th>Category</th><th>Used</th><th>Limit</th><th>Share</th></tr></thead><tbody>' +
        metrics.map(([k, label]) => {
          const used = Number(ws.used?.[k] || 0);
          const limit = ws.unlimited ? "Unlimited" : (ws.limits?.[k] ?? "—");
          const share = totalUnits > 0 ? Math.round((used / totalUnits) * 100) + "%" : "0%";
          return '<tr><td>' + esc(label) + '</td><td>' + used + '</td><td>' + esc(limit) + '</td><td>' + share + '</td></tr>';
        }).join("") + '</tbody></table>';

      try {
        const bs = await api("brand-strategy", "?workspace_id=" + encodeURIComponent(ws.id));
        const clients = Array.isArray(bs.clients) ? bs.clients : [];
        $("au-client").innerHTML = clients.map(c => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join("");
        if (clients.length) await loadHistory(clients[0].id);
        else $("au-history").innerHTML = '<p class="ac-muted">No brands in this workspace yet.</p>';
      } catch (err) {
        $("au-history").innerHTML = '<p class="ac-status is-error">' + esc(err.message) + '</p>';
      }
    };

    const loadHistory = async clientId => {
      $("au-history").innerHTML = '<p class="ac-muted">Loading generation history…</p>';
      try {
        const cs = await api("creative-studio", "?client_id=" + encodeURIComponent(clientId));
        const assets = Array.isArray(cs.assets) ? cs.assets : [];
        if (!assets.length) {
          $("au-history").innerHTML = '<p class="ac-muted">No generated assets yet. Start in Create workflow.</p>';
          return;
        }
        $("au-history").innerHTML = '<table class="ac-table"><thead><tr><th>Asset</th><th>Type</th><th>Status</th></tr></thead><tbody>' +
          assets.slice(0, 12).map(a => '<tr><td>' + esc(a.title || "Untitled") + '</td><td>' + esc(a.asset_type || "media") + '</td><td>' + esc(a.status || "ready") + '</td></tr>').join("") +
          '</tbody></table>';
      } catch (err) {
        $("au-history").innerHTML = '<p class="ac-status is-error">' + esc(err.message) + '</p>';
      }
    };

    $("au-client").addEventListener("change", () => loadHistory($("au-client").value));
    $("au-workspace").addEventListener("change", () => renderWorkspace(workspaces[Number($("au-workspace").value)]));

    try {
      const summary = await api("plan-usage-summary");
      workspaces = Array.isArray(summary.workspaces) ? summary.workspaces : [];
      if (!workspaces.length) {
        $("au-kpis").innerHTML = '<p class="ac-muted">No active workspace subscription found.</p>';
        $("au-breakdown").innerHTML = '<p class="ac-muted">No usage data yet.</p>';
        $("au-history").innerHTML = '<p class="ac-muted">Create a workspace to track AI usage.</p>';
        return;
      }
      $("au-workspace").innerHTML = workspaces.map((w, i) => '<option value="' + i + '">' + esc(w.name) + '</option>').join("");
      await renderWorkspace(workspaces[0]);
    } catch (err) {
      $("au-status").className = "ac-status is-error";
      $("au-status").textContent = err.message;
    }
  }

  function initSettings() {
    const prefsKey = "aivanta_user_settings_v1:" + (session?.user?.id || "anon");
    let prefs = { tz: "Asia/Tashkent", autosave: true, confirmPublish: true };
    try { prefs = Object.assign(prefs, JSON.parse(localStorage.getItem(prefsKey) || "{}")); } catch (_) {}
    $("st-lang").value = window.AIVANTA_I18N?.getLanguage?.() || document.documentElement.lang || "uz";
    window.addEventListener("aivanta:languagechange", () => {
      $("st-lang").value = window.AIVANTA_I18N?.getLanguage?.() || document.documentElement.lang || "uz";
    });
    $("st-tz").value = prefs.tz;
    $("st-autosave").checked = Boolean(prefs.autosave);
    $("st-confirm-pub").checked = Boolean(prefs.confirmPublish);

    $("st-save").addEventListener("click", () => {
      const lang = $("st-lang").value;
      window.AIVANTA_I18N?.setLanguage?.(lang);
      const next = { tz: $("st-tz").value, autosave: $("st-autosave").checked, confirmPublish: $("st-confirm-pub").checked };
      try { localStorage.setItem(prefsKey, JSON.stringify(next)); } catch (_) {}
      $("st-status").className = "ac-status is-success";
      $("st-status").textContent = "Settings saved.";
    });
  }

  async function boot() {
    if (!db) {
      document.documentElement.classList.add("aivanta-auth-ready");
      $("login-msg").textContent = "The page could not connect. Refresh it and try again.";
      return;
    }
    const { data } = await db.auth.getSession();
    session = data?.session || null;
    if (!session) {
      $("login").hidden = false;
      $("app").hidden = true;
      document.documentElement.classList.add("aivanta-auth-ready");
      return;
    }
    $("login").hidden = true;
    $("app").hidden = false;
    document.documentElement.classList.add("aivanta-auth-ready");
    if (page === "profile") await initProfile();
    if (page === "ai-usage") await initAiUsage();
    if (page === "settings") initSettings();
  }

  $("login-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    $("login-msg").textContent = "Signing in…";
    const { error } = await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
    if (error) { $("login-msg").textContent = error.message; return; }
    boot().catch(err => { $("login-msg").textContent = err.message; });
  });

  boot().catch(err => {
    document.documentElement.classList.add("aivanta-auth-ready");
    $("login-msg").textContent = err.message;
  });
})();
