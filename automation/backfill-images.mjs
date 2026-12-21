import { assertProductionSupabaseUrl } from "./production-supabase-origin.mjs";
import { findArticleImage } from "./image-intelligence.mjs";

const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
// Production-only: stop before any Supabase access if SUPABASE_URL is not the production project.
assertProductionSupabaseUrl("Image backfill");
const apply = process.env.APPLY_IMAGES === "true";
const batchSize = Math.max(1, Math.min(50, Number.parseInt(process.env.IMAGE_BATCH_SIZE || "20", 10) || 20));
const headers = { apikey: key, Authorization: `Bearer ${key}` };
async function db(path, options = {}) {
  const response = await fetch(`${base}/rest/v1/${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Supabase HTTP ${response.status}: ${body.slice(0, 500)}`);
  return body ? JSON.parse(body) : null;
}
const articles = await db(`articles?select=id,slug,title,source_urls,image_url,image_credit,image_source_url,image_rights_status&status=eq.published&or=(image_url.is.null,image_url.eq.)&order=published_at.desc&limit=${batchSize}`);
console.log(`Image Intelligence: ${articles.length} published articles missing images. Mode: ${apply ? "APPLY" : "DRY RUN"}.`);
let found = 0, updated = 0;
for (const article of articles) {
  const image = await findArticleImage(article);
  if (!image) {
    console.log("No verified image endpoint:", article.slug);
    continue;
  }
  found++;
  console.log("Image found:", article.slug, new URL(image.url).hostname);
  if (!apply) continue;
  const rows = await db(`articles?id=eq.${encodeURIComponent(article.id)}&or=(image_url.is.null,image_url.eq.)`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({
      image_url: image.url,
      image_credit: image.credit,
      image_source_url: image.sourceUrl,
      image_rights_status: image.rightsStatus,
      image_checked_at: new Date().toISOString(),
    }),
  });
  if (rows?.length) updated++;
}
console.log(JSON.stringify({ inspected: articles.length, images_found: found, rows_updated: updated, apply }));
