// AIVANTA Image Intelligence: extract publisher-supplied editorial images.
// Never invent image URLs or claim an image is licensed when the source does not say so.
const USER_AGENT = "AIVANTA-Newsroom/1.0 (+https://aivanta-news.netlify.app)";

function decode(value = "") {
  return String(value).replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
function safeHttps(value, base) {
  try {
    const url = new URL(decode(value.trim()), base);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "::1" || host.startsWith("10.") || host.startsWith("192.168.") || host.startsWith("169.254.")) return null;
    return url.href;
  } catch { return null; }
}
function metaContent(html, names) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const key = (tag.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i) || [])[1]?.toLowerCase();
    if (!names.includes(key)) continue;
    const value = (tag.match(/content\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (value) return decode(value);
  }
  return "";
}
async function usableImage(url) {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8", Range: "bytes=0-1023" },
      redirect: "follow",
      signal: AbortSignal.timeout(12000),
    });
    const finalUrl = safeHttps(response.url || url);
    const type = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
    const size = Number(response.headers.get("content-length") || 0);
    const ok = response.ok && finalUrl && /^image\/(jpeg|png|webp|avif)$/i.test(type) && (!size || size <= 20 * 1024 * 1024);
    await response.body?.cancel();
    return ok ? finalUrl : null;
  } catch { return null; }
}
export function imageFromRssItem(itemXml, articleUrl) {
  const patterns = [
    /<media:content\b[^>]*url=["']([^"']+)["'][^>]*>/i,
    /<media:thumbnail\b[^>]*url=["']([^"']+)["'][^>]*>/i,
    /<enclosure\b(?=[^>]*type=["']image\/)[^>]*url=["']([^"']+)["'][^>]*>/i,
  ];
  for (const pattern of patterns) {
    const match = itemXml.match(pattern);
    if (match?.[1]) {
      const url = safeHttps(match[1], articleUrl);
      if (url) return { url, credit: "RSS publisher feed", sourceUrl: articleUrl, rightsStatus: "unverified" };
    }
  }
  return null;
}
export async function findArticleImage(article) {
  const existing = safeHttps(article.image_url || "");
  if (existing && await usableImage(existing)) {
    return { url: existing, credit: article.image_credit || "Original publisher", sourceUrl: article.image_source_url || article.source_urls?.[0] || null, rightsStatus: article.image_rights_status || "unverified" };
  }
  for (const sourceUrl of (article.source_urls || []).slice(0, 3)) {
    const pageUrl = safeHttps(sourceUrl);
    if (!pageUrl) continue;
    try {
      const response = await fetch(pageUrl, {
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" },
        redirect: "follow",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok || !safeHttps(response.url || pageUrl)) continue;
      const html = (await response.text()).slice(0, 1_500_000);
      const candidate = metaContent(html, ["og:image", "og:image:url", "twitter:image", "twitter:image:src"]);
      const imageUrl = safeHttps(candidate, response.url || pageUrl);
      if (!imageUrl || !(await usableImage(imageUrl))) continue;
      const credit = metaContent(html, ["og:image:alt"]) || new URL(pageUrl).hostname;
      return { url: imageUrl, credit: credit.slice(0, 240), sourceUrl: pageUrl, rightsStatus: "unverified" };
    } catch (error) {
      console.warn("Image metadata lookup failed:", new URL(pageUrl).hostname, error.message);
    }
  }
  return null;
}
