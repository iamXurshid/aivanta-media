const TRACKING_PARAMS = /^(utm_[a-z0-9_]+|fbclid|gclid|dclid|gbraid|wbraid|mc_cid|mc_eid|ref_src)$/i;

export function canonicalizeArticleUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    if ((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) url.port = "";
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString();
  } catch {
    return "";
  }
}

export function normalizeArticleTitle(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&nbsp;/gi, " ")
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim().replace(/\s+/g, " ");
}

export function articleSlug(value, maxLength = 80) {
  return String(value || "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
}

export function extractArticleUrls(value) {
  if (Array.isArray(value)) return value.flatMap(extractArticleUrls).filter(Boolean);
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed !== value) return extractArticleUrls(parsed);
    } catch {}
    return [trimmed];
  }
  if (value && typeof value === "object") {
    if (typeof value.url === "string") return [value.url];
    if (typeof value.href === "string") return [value.href];
  }
  return [];
}

export function createArticleIdentityIndex(articles = []) {
  const urls = new Set();
  const titles = new Set();
  const slugs = new Set();
  for (const article of articles) {
    const slug = articleSlug(article?.slug || "", 100);
    if (slug) slugs.add(slug);
    const title = normalizeArticleTitle(article?.title);
    if (title) titles.add(title);
    for (const source of extractArticleUrls(article?.source_urls)) {
      const canonical = canonicalizeArticleUrl(source);
      if (canonical) urls.add(canonical);
    }
  }
  return { urls, titles, slugs };
}

export function isDuplicateArticle(candidate, index) {
  const slug = articleSlug(candidate?.slug || candidate?.title || "", 100);
  const title = normalizeArticleTitle(candidate?.title);
  const sourceUrls = extractArticleUrls(candidate?.source_urls)
    .map(canonicalizeArticleUrl).filter(Boolean);
  return Boolean(
    (slug && index.slugs.has(slug)) ||
    (title && index.titles.has(title)) ||
    sourceUrls.some(url => index.urls.has(url))
  );
}

export function addArticleToIdentityIndex(article, index) {
  const slug = articleSlug(article?.slug || article?.title || "", 100);
  const title = normalizeArticleTitle(article?.title);
  if (slug) index.slugs.add(slug);
  if (title) index.titles.add(title);
  for (const source of extractArticleUrls(article?.source_urls)) {
    const canonical = canonicalizeArticleUrl(source);
    if (canonical) index.urls.add(canonical);
  }
  return index;
}
