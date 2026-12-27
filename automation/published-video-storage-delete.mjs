export async function deletePublishedVideoObject(base, key, objectPath, fetchImpl = fetch) {
  const origin = String(base || "").replace(/\\/+$/, "");
  if (!origin || !key || !objectPath) throw new Error("Video storage delete is not configured.");
  const response = await fetchImpl(origin + "/storage/v1/object/aivanta-videos", {
    method: "DELETE",
    redirect: "error",
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ prefixes: [objectPath] }),
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("Storage delete failed (HTTP " + response.status + "): " + detail.slice(0, 300));
  }
  return true;
}
