// AIVANTA article-image quality gate.
// Reject obvious brand/feed placeholders; do not claim semantic image understanding.
const PLACEHOLDER_PATTERNS = [
  /google[-_ ]?news/i,
  /gstatic\.com\/.*(?:logo|icon)/i,
  /favicon/i,
  /placeholder/i,
  /default[-_ ]?image/i,
  /no[-_ ]?image/i,
  /logo[-_ ]?(?:news|feed|rss)/i,
  /rss[-_ ]?icon/i,
  /spacer\.gif/i,
];

export function isUsableArticleImage(url) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!/\.(?:jpe?g|png|webp|avif)(?:$|[?#])/i.test(parsed.pathname + parsed.search)) {
    // Many CDN image URLs have extensionless paths; allow them unless clearly an icon.
    if (PLACEHOLDER_PATTERNS.some(pattern => pattern.test(url))) return false;
  }
  return !PLACEHOLDER_PATTERNS.some(pattern => pattern.test(url));
}

export function chooseArticleImage(primaryUrl, discoveredUrl) {
  if (isUsableArticleImage(primaryUrl)) return primaryUrl;
  if (isUsableArticleImage(discoveredUrl)) return discoveredUrl;
  return null;
}
