// AIVANTA Marketing OS self-service onboarding.
// Account creation uses the existing Supabase Auth project (same as AIVANTA Social sign-up).
// Workspace creation uses the existing SECURITY DEFINER RPC public.aivanta_create_personal_workspace,
// which only ever acts for auth.uid() and makes that user the workspace owner.
// The first client is created through the existing social-account-manager create_client action,
// which requires an owner/admin/editor membership in the target workspace.
(() => {
  const MIN_PASSWORD = 8;

  function slugify(name) {
    const base = String(name || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    return base || "client";
  }

  async function loadMemberships(db, userId) {
    const { data, error } = await db.from("workspace_members").select("workspace_id,workspaces(id,name,slug)").eq("user_id", userId);
    if (error) throw error;
    return (data || []).map(item => item.workspaces).filter(Boolean);
  }

  // Returns the caller's workspaces, creating a personal workspace (owner = caller) when there are none.
  async function ensureWorkspace(db, session, workspaceName) {
    let workspaces = await loadMemberships(db, session.user.id);
    if (workspaces.length) return { workspaces, created: false };
    const name = String(workspaceName || "").trim().slice(0, 120) || "My Agency";
    const { error } = await db.rpc("aivanta_create_personal_workspace", { workspace_name: name });
    if (error) throw new Error("Could not create your workspace: " + error.message);
    workspaces = await loadMemberships(db, session.user.id);
    if (!workspaces.length) throw new Error("Workspace creation completed but membership could not be loaded. Refresh and try again.");
    return { workspaces, created: true };
  }

  async function listClients(session, workspaceId) {
    const response = await fetch("/.netlify/functions/social-account-manager?workspace_id=" + encodeURIComponent(workspaceId), {
      headers: { Authorization: "Bearer " + session.access_token }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not load clients.");
    return Array.isArray(payload.clients) ? payload.clients : [];
  }

  // Creates the first client only when the workspace has no clients yet, so retries never duplicate it.
  async function ensureFirstClient(session, workspaceId, clientName) {
    const existing = await listClients(session, workspaceId);
    if (existing.length) return { client: existing[0], created: false };
    const name = String(clientName || "").trim().slice(0, 160);
    if (name.length < 2) throw new Error("Enter a client or brand name with at least 2 characters.");
    const slug = slugify(name) + "-" + Math.random().toString(36).slice(2, 8);
    const response = await fetch("/.netlify/functions/social-account-manager", {
      method: "POST",
      headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create_client", workspace_id: workspaceId, name, slug, timezone: (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC").slice(0, 80) })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not create your first client.");
    return { client: payload.client, created: true };
  }

  function getOrigin() {
    if (typeof window !== "undefined" && window.location && /^https?:\/\//i.test(window.location.origin || "")) {
      return window.location.origin;
    }
    return "https://aivanta-news.netlify.app";
  }

  function getConfirmationRedirectUrl() {
    const origin = getOrigin();
    const pathname = (typeof window !== "undefined" && window.location && window.location.pathname) ? window.location.pathname : "/marketing-studio.html";
    return origin + pathname;
  }

  function getPasswordRecoveryRedirectUrl() {
    return getOrigin() + "/reset-password.html";
  }

  async function signUp(db, email, password) {
    const cleanEmail = String(email || "").trim();
    if (String(password || "").length < MIN_PASSWORD) throw new Error("Password must be at least 8 characters.");
    const { data, error } = await db.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        emailRedirectTo: getConfirmationRedirectUrl(),
        data: { display_name: cleanEmail.split("@")[0] }
      }
    });
    if (error) throw error;
    return { session: data?.session || null, needsConfirmation: !data?.session };
  }

  async function resetPassword(db, email) {
    const cleanEmail = String(email || "").trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error("Enter your email address first to receive a password reset link.");
    }
    const { error } = await db.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: getPasswordRecoveryRedirectUrl()
    });
    if (error) throw error;
    return { sent: true, redirectTo: getPasswordRecoveryRedirectUrl() };
  }

  window.AIVANTA_MARKETING_ONBOARDING = { slugify, loadMemberships, ensureWorkspace, listClients, ensureFirstClient, signUp, resetPassword, getConfirmationRedirectUrl, getPasswordRecoveryRedirectUrl };
})();
