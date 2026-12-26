import { assertProductionSupabaseUrl } from "./production-supabase-origin.mjs";
import { getPublishedVideoObjectPath } from "./published-video-object-path.mjs";
// Delete only the Supabase MP4 object after a confirmed YouTube publication is at least 24 hours old.
// Article rows, video_jobs, video_publications, YouTube IDs, permalinks and timestamps are retained.
const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !key) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
// Production-only: stop before any Supabase access if SUPABASE_URL is not the production project.
assertProductionSupabaseUrl("Published video cleanup");
const headers = { apikey: key, Authorization: `Bearer ${key}` };
async function request(path, options = {}) {
  const response = await fetch(`${base}/rest/v1/${path}`, { ...options, redirect: "error", headers: { ...headers, ...(options.headers || {}) }, signal: AbortSignal.timeout(30000) });
  const body = await response.text();
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${body.slice(0,500)}`);
  return body ? JSON.parse(body) : null;
}
async function main() {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const pubs = await request(`video_publications?platform=eq.youtube&status=eq.published&published_at=lte.${encodeURIComponent(cutoff)}&select=job_id,published_at,external_id,permalink&order=published_at.asc&limit=500`);
  let removed = 0;
  for (const pub of pubs) {
    const jobs = await request(`video_jobs?id=eq.${encodeURIComponent(pub.job_id)}&select=id,storage_path,video_url`);
    const job = jobs?.[0];
    let objectPath;
    try { objectPath = getPublishedVideoObjectPath(job, base); }
    catch (error) {
      console.warn("Refusing unexpected storage path for job", job?.id, error.message);
      continue;
    }
    if (!objectPath) continue;
    const del = await fetch(`${base}/storage/v1/object/aivanta-videos`, {
      method: "POST",
      redirect: "error",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [objectPath] }),
      signal: AbortSignal.timeout(30000),
    });
    if (!del.ok) {
      console.error("Storage delete failed; will retry next run", job.id, del.status, (await del.text()).slice(0,300));
      continue;
    }
    await request(`video_jobs?id=eq.${encodeURIComponent(job.id)}`, {
      method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ storage_path: null, video_url: null, updated_at: new Date().toISOString() }),
    });
    removed++;
    console.log("Removed expired MP4; kept article and YouTube publication metadata:", job.id, pub.external_id);
  }
  console.log(`Cleanup complete: ${removed} MP4 object(s) removed.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
