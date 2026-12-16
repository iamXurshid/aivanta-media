const TRACKING_PARAMS = new Set([
  "fbclid", "gclid", "dclid", "mc_cid", "mc_eid", "ref_src", "igshid",
]);

export function canonicalizeSourceUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol)) return null;
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    if ((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) url.port = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(key) || TRACKING_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString();
  } catch {
    return null;
  }
}

export function normalizeStoryTitle(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function buildKnownStoryIndex(articles = []) {
  const urls = new Set();
  const titles = new Set();
  const slugs = new Set();
  for (const article of articles) {
    if (article.slug) slugs.add(String(article.slug).toLowerCase());
    const title = normalizeStoryTitle(article.title);
    if (title) titles.add(title);
    for (const source of Array.isArray(article.source_urls) ? article.source_urls : []) {
      const canonical = canonicalizeSourceUrl(source);
      if (canonical) urls.add(canonical);
    }
  }
  return { urls, titles, slugs };
}

export function isKnownStory(candidate, index) {
  const title = normalizeStoryTitle(candidate.title);
  const slug = String(candidate.slug || "").toLowerCase();
  const urls = (Array.isArray(candidate.source_urls) ? candidate.source_urls : [candidate.link])
    .map(canonicalizeSourceUrl)
    .filter(Boolean);
  return Boolean(
    (slug && index.slugs.has(slug)) ||
    (title && index.titles.has(title)) ||
    urls.some(url => index.urls.has(url))
  );
}

export function rememberStory(candidate, index) {
  const title = normalizeStoryTitle(candidate.title);
  if (title) index.titles.add(title);
  const slug = String(candidate.slug || "").toLowerCase();
  if (slug) index.slugs.add(slug);
  for (const source of Array.isArray(candidate.source_urls) ? candidate.source_urls : [candidate.link]) {
    const canonical = canonicalizeSourceUrl(source);
    if (canonical) index.urls.add(canonical);
  }
}
