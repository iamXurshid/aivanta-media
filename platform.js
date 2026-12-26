(() => {
  const { createClient } = window.supabase;
  const db = createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY);
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const pretty = (value) => String(value || "unknown").replace(/[_-]/g, " ");
  const setNotice = (message, error = false) => { $("notice").textContent = message; $("notice").classList.toggle("error", error); };

  async function checkSession() {
    const { data, error } = await db.auth.getSession();
    if (error) return showLogin(error.message);
    if (!data.session) return showLogin("");
    const { data: admin, error: adminError } = await db.from("admin_users").select("user_id").eq("user_id", data.session.user.id).maybeSingle();
    if (adminError || !admin) {
      return showAccessDenied(adminError ? explainAdminError(adminError) : "Your account is signed in, but does not have Platform Control administrator permissions. Your active session has been preserved.");
    }
    $("login-panel").hidden = true;
    if ($("access-denied")) $("access-denied").hidden = true;
    $("dashboard").hidden = false;
    document.documentElement.classList.add("aivanta-auth-ready");
    $("welcome").textContent = data.session.user.email || "Administrator";
    await loadDashboard();
  }

  function showLogin(message) {
    document.documentElement.classList.add("aivanta-auth-ready");
    $("login-panel").hidden = false;
    if ($("access-denied")) $("access-denied").hidden = true;
    $("dashboard").hidden = true;
    $("login-message").textContent = message;
  }
  function showAccessDenied(message) {
    document.documentElement.classList.add("aivanta-auth-ready");
    $("login-panel").hidden = true;
    $("dashboard").hidden = true;
    if ($("access-denied")) {
      $("access-denied").hidden = false;
      if ($("access-denied-message")) $("access-denied-message").textContent = message;
    } else {
      showLogin(message);
    }
  }
  function explainAdminError(error) {
    const code = String(error?.code || ""), message = String(error?.message || "");
    if (code === "42P01" || code === "PGRST205" || /admin_users.*(not exist|schema cache)|relation .*admin_users/i.test(message)) return "Administrator table is unavailable. Please contact the system owner.";
    if (/permission denied|row-level security|policy/i.test(message)) return "Administrator permission check failed. Your session has been preserved.";
    return "Unable to verify administrator access: " + message;
  }

  async function rows(table, select, limit = 8) {
    const { data, error } = await db.from(table).select(select).order("created_at", { ascending: false }).limit(limit);
    if (error) throw new Error(table + ": " + error.message);
    return data || [];
  }

  function renderRows(target, items, title, subtitle, statusField) {
    $(target).innerHTML = items.length ? items.map((item) => {
      const status = statusField ? item[statusField] : "";
      return '<div class="data-row"><div><div class="row-title">' + esc(title(item)) + '</div><div class="row-sub">' + esc(subtitle(item)) + '</div></div>' + (status ? '<span class="status ' + esc(status) + '">' + esc(pretty(status)) + '</span>' : "") + '</div>';
    }).join("") : '<div class="empty">Nothing here yet. Data will appear as modules are configured.</div>';
  }

  async function loadDashboard() {
    setNotice("Loading AIVANTA Core data…");
    try {
      const [workspaces, agents, runs, assets] = await Promise.all([
        rows("workspaces", "id,name,slug,status,created_at", 100),
        rows("ai_agents", "id,name,agent_key,module,status,created_at", 100),
        rows("agent_runs", "id,status,trigger_type,provider,model,created_at,agent_id", 8),
        rows("content_assets", "id,title,asset_type,status,created_at", 8)
      ]);
      $("workspaces-count").textContent = workspaces.length;
      $("agents-count").textContent = agents.length;
      $("runs-count").textContent = runs.length;
      $("assets-count").textContent = assets.length;
      renderRows("runs-list", runs, (r) => pretty(r.status), (r) => [pretty(r.trigger_type), r.provider, r.model].filter(Boolean).join(" · "), "status");
      renderRows("agents-list", agents, (a) => a.name, (a) => pretty(a.module) + " · " + a.agent_key, "status");
      renderRows("workspace-list", workspaces, (w) => w.name, (w) => w.slug, "status");
      setNotice("Connected · " + workspaces.length + " workspace(s) visible to this administrator.");
      $("last-updated").textContent = "Updated " + new Date().toLocaleTimeString();
    } catch (error) {
      setNotice(error.message + " · Apply the Core migration and owner bootstrap SQL, then refresh.", true);
    }
  }

  $("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = $("email").value.trim(), password = $("password").value;
    const submit = $("login-form").querySelector("button[type=submit]");
    submit.disabled = true;
    try {
      $("login-message").textContent = "Signing in…";
      const { error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await checkSession();
    } catch (error) {
      $("login-message").textContent = error.message || "Authentication failed.";
    } finally {
      submit.disabled = false;
    }
  });
  $("logout").addEventListener("click", async () => { await db.auth.signOut(); showLogin("Signed out."); });
  $("access-denied-logout")?.addEventListener("click", async () => { await db.auth.signOut(); showLogin("Signed out."); });
  $("refresh").addEventListener("click", loadDashboard);
  db.auth.onAuthStateChange((_event, session) => { if (!session) showLogin(""); });
  checkSession().catch(error => showLogin(error.message || 'Could not restore platform session.'));
})();
