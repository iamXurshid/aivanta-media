(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const db = window.supabase.createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY);
  const tr = key => window.AIVANTA_I18N?.t?.(key) || key;
  let session = null;
  let workspaces = [];

  function message(value, error = false) {
    $("subscription-message").textContent = value;
    $("subscription-message").classList.toggle("error", error);
  }
  function headers() {
    return { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" };
  }
  async function api(method, workspaceId, payload) {
    const url = "/.netlify/functions/subscription-management" +
      (method === "GET" ? "?workspace_id=" + encodeURIComponent(workspaceId) : "");
    const response = await fetch(url, {
      method, headers: headers(), body: method === "POST" ? JSON.stringify({ workspace_id: workspaceId, ...payload }) : undefined
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Subscription request failed.");
    return data;
  }
  function date(value) {
    if (!value) return "—";
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return "—";
    return window.AIVANTA_I18N?.formatDate?.(parsed) || parsed.toLocaleString();
  }
  function text(key, vars) {
    return window.AIVANTA_I18N?.t?.(key, vars) || key.replace(/\{(\w+)\}/g, (whole, name) => vars[name] ?? whole);
  }
  function render(sub, notifications) {
    $("subscription-details").hidden = false;
    $("subscription-plan").textContent = String(sub.plan_id || "—").toUpperCase();
    $("subscription-status").textContent = String(sub.status || "unknown").replaceAll("_", " ");
    $("subscription-period").textContent = sub.plan_id === "free" ? "No billing period · Free forever" : date(sub.current_period_start) + " — " + date(sub.current_period_end);
    $("subscription-grace").textContent = sub.status === "past_due" ? date(sub.grace_period_end) : "Not applicable";
    $("subscription-cancel-state").textContent = sub.plan_id === "free" ? "Free plan · no cancellation or renewal required." : sub.cancel_at_period_end
      ? text("Cancellation scheduled. Access remains available until {date}.", { date: date(sub.current_period_end) })
      : "No cancellation is scheduled.";
    $("cancel-subscription").hidden = !(!sub.cancel_at_period_end && sub.status === "active" && new Date(sub.current_period_end) > new Date() && sub.plan_id !== "free" && !["internal", "free"].includes(sub.plan_id));
    $("reinstate-subscription").hidden = !(sub.cancel_at_period_end && sub.status === "active" && new Date(sub.current_period_end) > new Date());
    $("subscription-history").replaceChildren();
    if (!notifications.length) {
      const empty = document.createElement("p");
      empty.className = "hint";
      empty.textContent = "No billing lifecycle notifications yet.";
      $("subscription-history").append(empty);
    } else {
      for (const item of notifications) {
        const row = document.createElement("article");
        row.className = "bill-card";
        const title = document.createElement("b");
        title.textContent = String(item.notification_type || "billing update").replaceAll("_", " ");
        const detail = document.createElement("p");
        detail.textContent = "Period end: " + date(item.period_end) + " · " + date(item.created_at);
        row.append(title, detail);
        $("subscription-history").append(row);
      }
    }
    message("Subscription information loaded.");
  }
  async function load() {
    const id = $("subscription-workspace").value;
    if (!id) return;
    message("Loading subscription…");
    try {
      const data = await api("GET", id);
      render(data.subscription, data.notifications || []);
    } catch (error) { message(error.message, true); }
  }
  async function action(name) {
    const id = $("subscription-workspace").value;
    if (!id) return;
    if (name === "cancel" && !window.confirm(tr("Schedule cancellation at the end of the already-paid period? Access will remain until that date."))) return;
    if (name === "reinstate" && !window.confirm(tr("Remove the scheduled cancellation and keep the subscription active?"))) return;
    const reason = name === "cancel" ? $("cancellation-reason").value.trim() : "";
    $("cancel-subscription").disabled = true;
    $("reinstate-subscription").disabled = true;
    message(name === "cancel" ? "Scheduling cancellation…" : "Restoring subscription…");
    try {
      await api("POST", id, { action: name, reason });
      $("cancellation-reason").value = "";
      await load();
      message(name === "cancel" ? "Cancellation scheduled. Workspace access remains until the paid period ends." :
        "Cancellation reversed. Your paid subscription remains active.");
    } catch (error) { message(error.message, true); }
    finally {
      $("cancel-subscription").disabled = false;
      $("reinstate-subscription").disabled = false;
    }
  }
  async function boot() {
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    session = data.session;
    if (!session) {
      $("subscription-login").hidden = false;
      message("Sign in to manage a workspace subscription.");
      return;
    }
    const { data: memberships, error: memberError } = await db.from("workspace_members")
      .select("workspace_id,role,workspaces(id,name)").eq("user_id", session.user.id)
      .in("role", ["owner", "admin"]);
    if (memberError) throw memberError;
    workspaces = (memberships || []).map(x => x.workspaces).filter(Boolean);
    if (!workspaces.length) {
      message("No workspace where you have owner or admin access was found.", true);
      return;
    }
    $("subscription-workspace").innerHTML = "";
    for (const workspace of workspaces) {
      const option = document.createElement("option");
      option.value = workspace.id;
      option.textContent = workspace.name || "Workspace";
      $("subscription-workspace").append(option);
    }
    $("subscription-app").hidden = false;
    $("subscription-workspace").addEventListener("change", load);
    $("cancel-subscription").addEventListener("click", () => action("cancel"));
    $("reinstate-subscription").addEventListener("click", () => action("reinstate"));
    await load();
  }
  $("subscription-login-form").addEventListener("submit", async event => {
    event.preventDefault();
    message("Signing in…");
    const { error } = await db.auth.signInWithPassword({
      email: $("subscription-email").value.trim(),
      password: $("subscription-password").value
    });
    if (error) { message(error.message, true); return; }
    $("subscription-login").hidden = true;
    try { await boot(); } catch (err) { message(err.message, true); }
  });
  boot().catch(error => message(error.message || "Subscription page could not be initialized.", true));
})();
