import { validateClientStoragePath } from "./video-render-storage-paths.mjs";

const BUCKET = "aivanta-creative-assets";

export async function deleteUnreferencedRenderOutput({
  base,
  key,
  clientId,
  assetId,
  objectPath,
  fetchImpl = fetch
}) {
  const origin = String(base || "").replace(/\\/+$/, "");
  if (!origin || !key || !assetId) throw new Error("Render output cleanup is not configured.");
  const safePath = validateClientStoragePath(clientId, objectPath);
  const assetUrl = origin + "/rest/v1/brand_assets?id=eq." + encodeURIComponent(assetId) +
    "&client_id=eq." + encodeURIComponent(clientId) + "&select=storage_path&limit=1";
  const lookup = await fetchImpl(assetUrl, {
    method: "GET",
    redirect: "error",
    headers: { apikey: key, Authorization: "Bearer " + key },
    signal: AbortSignal.timeout(15000)
  });
  if (!lookup.ok) throw new Error("Could not verify render output reference before cleanup (HTTP " + lookup.status + ").");
  const rows = await lookup.json();
  if ((rows || []).some(row => row.storage_path === safePath)) return false;

  const response = await fetchImpl(origin + "/storage/v1/object/" + BUCKET, {
    method: "DELETE",
    redirect: "error",
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ prefixes: [safePath] }),
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("Render output storage cleanup failed (HTTP " + response.status + "): " + detail.slice(0, 300));
  }
  return true;
}
