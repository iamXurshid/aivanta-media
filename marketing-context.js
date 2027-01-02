/* Shared, user-scoped client context for the AIVANTA Marketing OS.
 * Keeps the selected workspace and client consistent while navigating modules.
 * Only opaque IDs are stored; no profile data, credentials or tokens are persisted.
 */
(() => {
  const KEY = "aivanta.marketing-context.v1";
  function read(userId) {
    try {
      const value = JSON.parse(localStorage.getItem(KEY) || "null");
      return value && value.userId === userId ? value : {};
    } catch { return {}; }
  }
  function write(userId, patch) {
    if (!userId) return;
    try { localStorage.setItem(KEY, JSON.stringify({ ...read(userId), ...patch, userId })); }
    catch { /* Storage may be unavailable; module operation must still work. */ }
  }
  function restore(select, rows, id) {
    if (!select || !Array.isArray(rows)) return "";
    const preferred = read(id)[select.id === "workspace" ? "workspaceId" : "clientId"];
    const match = rows.find(row => row && row.id === preferred);
    if (match) select.value = match.id;
    return select.value || "";
  }
  function rememberWorkspace(userId, workspaceId) {
    write(userId, { workspaceId: workspaceId || "", clientId: "" });
  }
  function rememberClient(userId, workspaceId, clientId) {
    write(userId, { workspaceId: workspaceId || "", clientId: clientId || "" });
  }
  async function load(db, session, preferredWorkspaceId = "") {
    if (!db || !session?.user?.id || !session?.access_token) {
      throw new Error("Sign in required to load your workspace.");
    }
    const { data: memberships, error } = await db.from("workspace_members")
      .select("workspace_id, role, workspaces(id, name)")
      .eq("user_id", session.user.id);
    if (error) throw error;
    const workspaces = (memberships || []).map(row => row.workspaces).filter(Boolean);
    const active = read(session.user.id);
    const wantedWorkspaceId = preferredWorkspaceId || active.workspaceId;
    const selectedWorkspaceId = workspaces.some(w => w.id === wantedWorkspaceId)
      ? wantedWorkspaceId : workspaces[0]?.id || "";
    const selectedMembership = (memberships || []).find(row => row.workspace_id === selectedWorkspaceId);
    let clients = [];
    if (selectedWorkspaceId) {
      // Use the same workspace-scoped source as Marketing Studio; it is the
      // canonical API for the workspace's brands and connected accounts.
      const response = await fetch("/.netlify/functions/social-account-manager?workspace_id=" + encodeURIComponent(selectedWorkspaceId), {
        headers: { Authorization: "Bearer " + session.access_token }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not load workspace brands.");
      clients = Array.isArray(payload.clients) ? payload.clients : [];
    }
    const selectedClientId = clients.some(client => client.id === active.clientId)
      ? active.clientId : clients[0]?.id || "";
    write(session.user.id, { workspaceId: selectedWorkspaceId, clientId: selectedClientId });
    return {
      workspaces,
      clients,
      workspaceId: selectedWorkspaceId,
      clientId: selectedClientId,
      role: selectedMembership?.role || "viewer"
    };
  }
  window.AIVANTA_MARKETING_CONTEXT = Object.freeze({
    load,
    restoreWorkspace: (select, rows, userId) => restore(select, rows, userId),
    restoreClient: (select, rows, userId) => restore(select, rows, userId),
    rememberWorkspace,
    rememberClient,
    read: userId => ({ ...read(userId) })
  });
})();
