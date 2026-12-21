(() => {
  const { createClient } = window.supabase;
  const db = createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY);
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let session = null, workspaceId = null, agents = [];

  function notice(message, error = false) { $("notice").textContent = message; $("notice").classList.toggle("error", error); }
  async function api(method, body, params = "") {
    const response = await fetch("/.netlify/functions/agent-manager" + params, {
      method, headers: { "Content-Type":"application/json", Authorization:"Bearer " + session.access_token },
      body: body ? JSON.stringify(body) : undefined
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Agent Manager request failed.");
    return payload;
  }
  function showLogin(message = "") { $("login-panel").hidden = false; $("app").hidden = true; $("login-message").textContent = message; }
  function explainAdminError(error) {
    const code = String(error?.code || ""), message = String(error?.message || "");
    if (code === "42P01" || code === "PGRST205" || /admin_users.*(not exist|schema cache)|relation .*admin_users/i.test(message)) return "admin_users jadvali topilmadi. Supabase’da admin_setup.sql sozlamasini tekshiring.";
    if (/permission denied|row-level security|policy/i.test(message)) return "admin_users ruxsatlari yoki RLS policy tekshiruvdan o‘tmadi.";
    return "Administrator ruxsatini tekshirib bo‘lmadi: " + message;
  }
  let authMode = "signin";
  function setAuthMode(mode) {
    authMode = mode === "signup" ? "signup" : "signin";
    $("login-panel").querySelector("h2").textContent = authMode === "signup" ? "Create administrator account" : "Administrator sign in";
    $("login-form").querySelector("button[type=submit]").textContent = authMode === "signup" ? "Create account ↗" : "Sign in ↗";
    $("auth-mode-toggle").textContent = authMode === "signup" ? "Already have an account? Sign in" : "Create a new account";
    $("password").autocomplete = authMode === "signup" ? "new-password" : "current-password";
    $("login-message").textContent = "";
  }
  $("auth-mode-toggle").addEventListener("click", () => setAuthMode(authMode === "signup" ? "signin" : "signup"));
  async function checkSession() {
    const { data, error } = await db.auth.getSession();
    if (error || !data.session) return showLogin(error?.message || "");
    session = data.session;
    const { data: admin, error: adminError } = await db.from("admin_users").select("user_id").eq("user_id", session.user.id).maybeSingle();
    if (adminError || !admin) { await db.auth.signOut(); return showLogin(adminError ? explainAdminError(adminError) : "Account mavjud, lekin Agent Manager uchun administrator ruxsati yo‘q. Signup bu huquqni avtomatik bermaydi."); }
    $("login-panel").hidden = true; $("app").hidden = false; $("welcome").textContent = session.user.email || "Administrator";
    await loadWorkspaces();
  }
  async function loadWorkspaces() {
    notice("Loading workspaces…");
    const { data, error } = await db.from("workspaces").select("id,name,slug").order("name");
    if (error) throw error;
    $("workspace").innerHTML = (data || []).map(w => '<option value="' + esc(w.id) + '">' + esc(w.name) + '</option>').join("");
    if (!data?.length) { notice("No workspace is linked to this account. Run the owner bootstrap SQL first.", true); return; }
    workspaceId = data[0].id;
    await loadAll();
  }
  async function loadAll() {
    workspaceId = $("workspace").value || workspaceId;
    if (!workspaceId) return;
    notice("Refreshing agents and execution history…");
    const [agentData, runData] = await Promise.all([
      api("GET", null, "?resource=agents&workspace_id=" + encodeURIComponent(workspaceId)),
      api("GET", null, "?resource=runs&workspace_id=" + encodeURIComponent(workspaceId))
    ]);
    agents = agentData.agents || [];
    renderAgents(); renderRuns(runData.runs || []);
    await loadSocialReviews();
    notice("Connected · " + agents.length + " agent(s) · " + (runData.runs || []).length + " recent run(s).");
  }
  function renderAgents() {
    $("agent-count").textContent = agents.length + " AGENTS";
    $("agent-list").innerHTML = agents.length ? agents.map(a => '<article class="agent-row"><div><div class="row-title">' + esc(a.name) + '</div><div class="row-sub">' + esc(a.module) + ' · ' + esc(a.model) + ' · <span class="status ' + esc(a.status) + '">' + esc(a.status) + '</span></div></div><div class="row-actions"><button class="secondary" data-edit="' + esc(a.id) + '">Edit</button><button class="secondary" data-toggle="' + esc(a.id) + '">' + (a.status === "active" ? "Pause" : "Activate") + '</button></div></article>').join("") : '<div class="empty">Create your first AI agent using the form.</div>';
    $("run-agent").innerHTML = agents.map(a => '<option value="' + esc(a.id) + '" ' + (a.status !== "active" ? "disabled" : "") + '>' + esc(a.name) + (a.status !== "active" ? " · inactive" : "") + '</option>').join("");
  }
  function renderRuns(runs) {
    $("run-list").innerHTML = runs.length ? runs.map(r => {
      const output = r.output_summary?.text || r.error_message || r.input_summary?.prompt || "";
      const tokens = r.total_tokens ? Number(r.total_tokens).toLocaleString() + " tokens" : "usage pending";
      const cost = r.cost_usd != null ? "$" + Number(r.cost_usd).toFixed(5) : "cost n/a";
      return '<article class="run-row"><div><div class="row-title">' + esc(r.status) + '</div><div class="row-sub">' + esc(new Date(r.created_at).toLocaleString()) + '</div><div class="row-sub">Attempt ' + esc(r.attempts || 0) + '/' + esc(r.max_attempts || 1) + '</div></div><div><div class="row-sub">' + esc(tokens) + ' · ' + esc(cost) + '</div><div class="run-output">' + esc(output.slice(0, 3500)) + '</div></div><span class="status ' + esc(r.status) + '">' + esc(r.status) + '</span></article>';
    }).join("") : '<div class="empty">No executions yet. Queue a task to start.</div>';
  }
  function reviewNotice(message, error = false) {
    $("review-notice").textContent = message;
    $("review-notice").classList.toggle("error", error);
  }
  async function socialApi(method, body) {
    const response = await fetch("/.netlify/functions/social-review", {
      method,
      headers: { "Content-Type":"application/json", Authorization:"Bearer " + session.access_token },
      body: body ? JSON.stringify(body) : undefined
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Social review request failed.");
    return payload;
  }
  function renderSocialReviews(items) {
    $("review-count").textContent = items.length + " NEED REVIEW";
    if (!items.length) {
      $("social-review-list").innerHTML = '<div class="empty">No unresolved social publications. The queue is clear.</div>';
      return;
    }
    $("social-review-list").innerHTML = items.map(item => {
      const platform = esc(item.platform);
      const status = esc(item.status);
      const jobId = esc(item.job_id);
      const claimed = item.claimed_at ? new Date(item.claimed_at).toLocaleString() : "Unknown";
      const age = item.claimed_at ? Math.max(0, Math.floor((Date.now() - Date.parse(item.claimed_at)) / 60000)) : 0;
      const stale = Boolean(item.is_stale);
      return '<article class="review-row" data-review-job="' + jobId + '" data-review-platform="' + platform + '">' +
        '<div class="review-summary"><div class="row-title">' + esc(item.title) + '</div><div class="row-sub">' + platform.toUpperCase() + ' · Job ' + jobId + '</div><div class="row-sub">Claimed ' + esc(claimed) + ' · ' + age + ' min ago</div>' +
        (item.error_message ? '<p class="review-error">' + esc(item.error_message) + '</p>' : '') +
        (item.permalink ? '<a class="review-link" href="' + esc(item.permalink) + '" target="_blank" rel="noopener noreferrer">Open platform post ↗</a>' : '') +
        '</div><div class="review-actions">' +
        '<label>Platform post ID <input data-external-id type="text" maxlength="300" placeholder="Post / video ID" autocomplete="off"></label>' +
        '<label>Permalink <input data-permalink type="url" maxlength="1000" placeholder="https://…" autocomplete="url"></label>' +
        '<button type="button" class="review-confirm" data-mark-published>Confirm published</button>' +
        '<label class="review-check"><input data-confirm-no-post type="checkbox" ' + (!stale ? 'disabled' : '') + '> I checked the platform and no post exists.</label>' +
        '<button type="button" class="secondary review-retry" data-release-retry ' + (!stale ? 'disabled' : '') + '>Release claim for retry</button>' +
        (!stale ? '<small class="review-wait">Retry unlocks after 15 minutes.</small>' : '') +
        '</div></article>';
    }).join("");
  }
  async function loadSocialReviews() {
    try {
      reviewNotice("Loading unresolved publications…");
      const result = await socialApi("GET");
      renderSocialReviews(result.items || []);
      reviewNotice((result.items || []).length + " unresolved publication(s).");
    } catch (error) {
      $("review-count").textContent = "UNAVAILABLE";
      $("social-review-list").innerHTML = '<div class="empty">Review queue unavailable. Apply the social publication idempotency migration, then refresh.</div>';
      reviewNotice(error.message, true);
    }
  }
  $("social-review-list").addEventListener("click", async (event) => {
    const row = event.target.closest("[data-review-job]");
    if (!row) return;
    const base = { job_id: row.dataset.reviewJob, platform: row.dataset.reviewPlatform };
    const mark = event.target.closest("[data-mark-published]");
    const release = event.target.closest("[data-release-retry]");
    if (mark) {
      const externalId = row.querySelector("[data-external-id]").value.trim();
      const permalink = row.querySelector("[data-permalink]").value.trim();
      if (!externalId && !permalink) return reviewNotice("Enter a platform post ID or permalink before confirming.", true);
      if (permalink && !/^https:\/\//i.test(permalink)) return reviewNotice("Permalink must start with https://.", true);
      mark.disabled = true;
      try {
        const result = await socialApi("POST", { ...base, action:"mark_published", external_id:externalId, permalink });
        reviewNotice(result.message || "Publication reconciled.");
        await loadAll();
      } catch (error) { reviewNotice(error.message, true); mark.disabled = false; }
    }
    if (release) {
      const confirmation = row.querySelector("[data-confirm-no-post]");
      if (!confirmation.checked) return reviewNotice("Confirm that you checked the platform and no post exists.", true);
      if (!window.confirm("This removes the duplicate-protection claim and allows another automatic publish attempt. Have you verified that no post exists on the platform?")) return;
      release.disabled = true;
      try {
        const result = await socialApi("POST", { ...base, action:"release_for_retry", confirm_no_post:true });
        reviewNotice(result.message || "Retry claim released.");
        await loadAll();
      } catch (error) { reviewNotice(error.message, true); release.disabled = false; }
    }
  });
  $("refresh-reviews").addEventListener("click", () => loadSocialReviews());
  function resetForm() {
    $("agent-form").reset(); $("agent-id").value = ""; $("temperature").value = "0.4"; $("retries").value = "2"; $("timeout").value = "90"; $("input-cost").value = "0"; $("output-cost").value = "0";
    $("form-title").textContent = "Create an agent"; $("save-agent").textContent = "Save agent";
  }
  function editAgent(id) {
    const a = agents.find(item => item.id === id); if (!a) return;
    $("agent-id").value = a.id; $("agent-name").value = a.name; $("agent-key").value = a.agent_key;
    $("agent-key").disabled = true; $("module").value = a.module;
    // Keep the agent's stored model selectable. Without this, a model missing from the
    // list (for example gemini-3.8-flash on managed agents) left the select empty and
    // saving the form silently replaced the stored model.
    const modelSelect = $("model"), storedModel = a.model || "gemini-2.5-flash";
    if (![...modelSelect.options].some(o => o.value === storedModel)) modelSelect.add(new Option(storedModel, storedModel));
    modelSelect.value = storedModel;
    $("description").value = a.description || ""; $("system-prompt").value = a.config?.system_prompt || "";
    $("temperature").value = a.config?.temperature ?? 0.4; $("input-cost").value = a.config?.input_cost_per_1m_usd ?? 0; $("output-cost").value = a.config?.output_cost_per_1m_usd ?? 0; $("retries").value = a.max_retries ?? 2;
    $("timeout").value = a.timeout_seconds ?? 90; $("form-title").textContent = "Edit " + a.name; $("save-agent").textContent = "Update agent";
    $("form-message").textContent = "";
  }
  $("agent-list").addEventListener("click", async (event) => {
    const edit = event.target.closest("[data-edit]"), toggle = event.target.closest("[data-toggle]");
    if (edit) return editAgent(edit.dataset.edit);
    if (toggle) {
      const a = agents.find(item => item.id === toggle.dataset.toggle); if (!a) return;
      try { await api("PATCH", { action:"update_agent", id:a.id, status:a.status === "active" ? "paused" : "active" }); await loadAll(); }
      catch (e) { notice(e.message, true); }
    }
  });
  $("agent-form").addEventListener("submit", async (event) => {
    event.preventDefault(); $("save-agent").disabled = true; $("form-message").textContent = "Saving…";
    const id = $("agent-id").value;
    const config = { system_prompt:$("system-prompt").value, temperature:Number($("temperature").value), input_cost_per_1m_usd:Number($("input-cost").value), output_cost_per_1m_usd:Number($("output-cost").value) };
    const base = { name:$("agent-name").value, module:$("module").value, model:$("model").value, description:$("description").value, config, max_retries:Number($("retries").value), timeout_seconds:Number($("timeout").value) };
    try {
      if (id) await api("PATCH", { action:"update_agent", id, ...base });
      else await api("POST", { action:"create_agent", workspace_id:workspaceId, agent_key:$("agent-key").value, ...base, system_prompt:$("system-prompt").value, temperature:Number($("temperature").value) });
      $("form-message").textContent = "Saved."; resetForm(); $("agent-key").disabled = false; await loadAll();
    } catch (e) { $("form-message").textContent = e.message; }
    finally { $("save-agent").disabled = false; }
  });
  $("run-form").addEventListener("submit", async (event) => {
    event.preventDefault(); $("run-button").disabled = true; $("run-message").textContent = "Adding task to queue…";
    try {
      const result = await api("POST", { action:"enqueue_run", agent_id:$("run-agent").value, prompt:$("run-prompt").value });
      $("run-message").textContent = result.message || "Task queued."; $("run-prompt").value = ""; await loadAll();
    } catch (e) { $("run-message").textContent = e.message; }
    finally { $("run-button").disabled = false; }
  });
  $("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = $("email").value.trim(), password = $("password").value;
    const submit = $("login-form").querySelector("button[type=submit]");
    submit.disabled = true;
    try {
      if (authMode === "signup") {
        if (password.length < 8) throw new Error("Parol kamida 8 ta belgidan iborat bo‘lishi kerak.");
        $("login-message").textContent = "Creating account…";
        const { data, error } = await db.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) throw error;
        if (!data.session) {
          setAuthMode("signin");
          $("login-message").textContent = "Hisob yaratildi. Emailingizni tasdiqlang, keyin kiring. Agent Manager uchun administrator ruxsati alohida beriladi.";
          return;
        }
        await checkSession();
        return;
      }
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
  $("workspace").addEventListener("change", () => loadAll().catch(e => notice(e.message, true)));
  $("refresh").addEventListener("click", () => loadAll().catch(e => notice(e.message, true)));
  $("new-agent").addEventListener("click", () => { resetForm(); $("agent-key").disabled = false; });
  $("logout").addEventListener("click", async () => { await db.auth.signOut(); session = null; showLogin("Signed out."); });
  db.auth.onAuthStateChange((_event, next) => { session = next; if (!next) showLogin(); });
  checkSession().catch(e => showLogin(e.message));
})();