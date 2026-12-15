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
  async function checkSession() {
    const { data, error } = await db.auth.getSession();
    if (error || !data.session) return showLogin(error?.message || "");
    session = data.session;
    const { data: admin, error: adminError } = await db.from("admin_users").select("user_id").eq("user_id", session.user.id).maybeSingle();
    if (adminError || !admin) { await db.auth.signOut(); return showLogin("This account is not authorized for the Agent Manager."); }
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
  function resetForm() {
    $("agent-form").reset(); $("agent-id").value = ""; $("temperature").value = "0.4"; $("retries").value = "2"; $("timeout").value = "90"; $("input-cost").value = "0"; $("output-cost").value = "0";
    $("form-title").textContent = "Create an agent"; $("save-agent").textContent = "Save agent";
  }
  function editAgent(id) {
    const a = agents.find(item => item.id === id); if (!a) return;
    $("agent-id").value = a.id; $("agent-name").value = a.name; $("agent-key").value = a.agent_key;
    $("agent-key").disabled = true; $("module").value = a.module; $("model").value = a.model || "gemini-2.5-flash";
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
    event.preventDefault(); $("login-message").textContent = "Signing in…";
    const { error } = await db.auth.signInWithPassword({ email:$("email").value.trim(), password:$("password").value });
    if (error) return $("login-message").textContent = error.message;
    await checkSession();
  });
  $("workspace").addEventListener("change", () => loadAll().catch(e => notice(e.message, true)));
  $("refresh").addEventListener("click", () => loadAll().catch(e => notice(e.message, true)));
  $("new-agent").addEventListener("click", () => { resetForm(); $("agent-key").disabled = false; });
  $("logout").addEventListener("click", async () => { await db.auth.signOut(); session = null; showLogin("Signed out."); });
  db.auth.onAuthStateChange((_event, next) => { session = next; if (!next) showLogin(); });
  checkSession().catch(e => showLogin(e.message));
})();