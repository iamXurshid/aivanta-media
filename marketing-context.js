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
  window.AIVANTA_MARKETING_CONTEXT = Object.freeze({
    restoreWorkspace: (select, rows, userId) => restore(select, rows, userId),
    restoreClient: (select, rows, userId) => restore(select, rows, userId),
    rememberWorkspace,
    rememberClient,
    read: userId => ({ ...read(userId) })
  });
})();
