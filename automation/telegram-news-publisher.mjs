import { chooseArticleImage } from "./image-quality.mjs";
import { assertProductionSupabaseUrl } from "./production-supabase-origin.mjs";
// AIVANTA News: publish one fresh article per run as a 4-5 sentence summary + image + full link.
// Node 20; one scheduled run every 10 minutes (maximum six posts/hour).
const required = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GEMINI_API_KEY", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"];
for (const key of required) if (!process.env[key]) throw new Error("Missing required environment variable: " + key);
// Production-only: never publish to the real Telegram channel from a non-production Supabase project.
assertProductionSupabaseUrl("Telegram news publishing");

const supabase = process.env.SUPABASE_URL.replace(/\/+$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const telegramToken = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_CHAT_ID;
const headers = { apikey: serviceKey, Authorization: "Bearer " + serviceKey };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function supabaseRequest(path, options = {}) {
  const response = await fetch(supabase + "/rest/v1/" + path, {
    ...options,
    headers: { ...headers, Accept: "application/json", ...(options.headers || {}) },
    signal: AbortSignal.timeout(25000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error("Supabase " + response.status + ": " + body.slice(0, 700));
  return body ? JSON.parse(body) : null;
}

function cleanHtml(value = "") {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ").trim();
}

async function discoverImage(article) {
  const primaryImage = article.image_url && /^https?:\/\//i.test(article.image_url) ? article.image_url : null;
  const source = Array.isArray(article.source_urls) ? article.source_urls[0] : null;
  if (!source || !/^https?:\/\//i.test(source)) return chooseArticleImage(primaryImage, null);
  try {
    const response = await fetch(source, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; AIVANTA-NewsBot/1.0)" },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return chooseArticleImage(primaryImage, null);
    const html = (await response.text()).slice(0, 2_000_000);
    const tags = html.match(/<meta\b[^>]*>/gi) || [];
    for (const tag of tags) {
      const property = (tag.match(/(?:property|name)=["'](?:og:image|twitter:image)["']/i) || [])[0];
      if (!property) continue;
      const content = (tag.match(/content=["']([^"']+)["']/i) || [])[1];
      if (content) {
        const url = new URL(content, source).href;
        if (/^https?:\/\//i.test(url)) return chooseArticleImage(primaryImage, url);
      }
    }
    const link = (html.match(/<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i) || [])[1];
    return chooseArticleImage(primaryImage, link ? new URL(link, source).href : null);
  } catch (error) {
    console.warn("Could not discover article image:", error.message);
    return chooseArticleImage(primaryImage, null);
  }
}

async function makeSummary(article) {
  const text = [
    "Write an accurate 4-5 sentence English news summary for AIVANTA News.",
    "Use only facts supported by the supplied article. Do not add speculation, unsupported claims, or invented figures.",
    "Return only the summary text, exactly 4 or 5 sentences, no heading and no bullet points.",
    "Headline: " + article.title,
    "Excerpt: " + (article.excerpt || ""),
    "Article body: " + cleanHtml(article.body || "").slice(0, 9000),
    "Source URLs: " + (article.source_urls || []).join(", "),
  ].join("\n\n");
  const models = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
  let lastError = "Gemini did not return a summary.";
  for (const model of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(process.env.GEMINI_API_KEY),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text }] }],
              generationConfig: { temperature: 0.2, maxOutputTokens: 220 },
            }),
            signal: AbortSignal.timeout(30000),
          }
        );
        const raw = await response.text();
        if (response.ok) {
          const data = JSON.parse(raw);
          const summary = data.candidates?.[0]?.content?.parts?.map(part => part.text || "").join(" ").trim();
          if (summary) {
            const sentences = summary.match(/[^.!?]+[.!?]+(?=\s|$)/g) || [];
            if (sentences.length >= 4 && sentences.length <= 5) return summary;
            lastError = "Gemini summary did not contain exactly 4-5 sentences: " + summary;
            break;
          }
          lastError = "Gemini returned an empty summary.";
          break;
        }
        lastError = "Gemini HTTP " + response.status + ": " + raw.slice(0, 600);
        if (![408, 429, 500, 502, 503, 504].includes(response.status)) throw new Error(lastError);
        if (attempt < 2) await sleep(1500 * (attempt + 1));
      } catch (error) {
        lastError = error.message;
        if (attempt === 2) break;
        await sleep(1200 * (attempt + 1));
      }
    }
  }
  throw new Error(lastError);
}

async function telegramSendPhoto(imageUrl, caption) {
  const form = new FormData();
  form.append("chat_id", chatId);
  form.append("photo", imageUrl);
  form.append("caption", caption);
  form.append("parse_mode", "HTML");
  const response = await fetch("https://api.telegram.org/bot" + telegramToken + "/sendPhoto", {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(45000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok || !data.result?.message_id) {
    throw new Error("Telegram sendPhoto " + response.status + ": " + JSON.stringify(data).slice(0, 900));
  }
  return data.result;
}

async function main() {
  // Read a bounded window, then choose the oldest article not yet published to Telegram.
  const articles = await supabaseRequest(
    "articles?status=eq.published&select=id,title,slug,excerpt,body,source_urls,image_url,published_at,category&order=published_at.desc&limit=200"
  );
  if (!articles.length) {
    console.log("No published articles are waiting for Telegram distribution.");
    return;
  }
  const published = await supabaseRequest(
    "telegram_article_publications?select=article_id,status,category&order=created_at.desc&limit=1000"
  );
  const handled = new Set(published.map(row => row.article_id));
  const recentPublished = published.filter(row => row.status === "published").slice(0, 12);
  const categoryCount = new Map();
  for (const row of recentPublished) {
    const category = ["AI", "Business", "Finance"].includes(row.category) ? row.category : "Technology";
    categoryCount.set(category, (categoryCount.get(category) || 0) + 1);
  }
  const pending = articles.slice().reverse().filter(item => !handled.has(item.id));
  const availableCategories = [...new Set(pending.map(item =>
    ["AI", "Business", "Finance"].includes(item.category) ? item.category : "Technology"
  ))];
  const leastPublishedCategory = availableCategories.sort((a, b) =>
    (categoryCount.get(a) || 0) - (categoryCount.get(b) || 0)
  )[0];
  const article = pending.find(item =>
    (["AI", "Business", "Finance"].includes(item.category) ? item.category : "Technology") === leastPublishedCategory
  );
  if (!article) {
    console.log("No unpublished Telegram articles in the current article window.");
    return;
  }

  // Claim before external send. A failed/ambiguous request is held for manual review,
  // preventing duplicate channel posts if Telegram accepted a request but its response was lost.
  const claim = await fetch(supabase + "/rest/v1/telegram_article_publications", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ article_id: article.id, category: article.category || "Technology", status: "sending", telegram_chat_id: chatId }),
    signal: AbortSignal.timeout(25000),
  });
  if (claim.status === 409) {
    console.log("Another run already claimed this article; skipping.");
    return;
  }
  if (!claim.ok) throw new Error("Could not claim article: " + claim.status + " " + (await claim.text()).slice(0, 500));

  try {
    const imageUrl = await discoverImage(article);
    if (!imageUrl) throw new Error("No article-specific image found; refusing to publish a text-only or unrelated-image post.");
    const summary = await makeSummary(article);
    const articleUrl = article.slug
      ? "https://aivanta-news.netlify.app/article.html?slug=" + encodeURIComponent(article.slug)
      : (Array.isArray(article.source_urls) ? article.source_urls[0] : null);
    if (!articleUrl) throw new Error("Article has no full article URL.");

    const escapeHtml = value => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const caption = "<b>" + escapeHtml(article.title) + "</b>\n\n"
      + escapeHtml(summary) + "\n\n"
      + '🔗 <a href="' + escapeHtml(articleUrl) + '">Read the full article</a>';
    if (caption.length > 1024) throw new Error("Telegram caption exceeds 1024 characters; refusing to truncate the summary.");

    const sent = await telegramSendPhoto(imageUrl, caption);
    const permalink = chatId.startsWith("@")
      ? "https://t.me/" + chatId.slice(1) + "/" + sent.message_id
      : null;
    await supabaseRequest("telegram_article_publications?article_id=eq." + encodeURIComponent(article.id), {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "published",
        telegram_message_id: sent.message_id,
        permalink,
        published_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        error_message: null,
      }),
    });
    console.log("Published Telegram news:", article.title, permalink || sent.message_id);
  } catch (error) {
    await supabaseRequest("telegram_article_publications?article_id=eq." + encodeURIComponent(article.id), {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "review_required",
        error_message: String(error.message || error).slice(0, 1200),
        updated_at: new Date().toISOString(),
      }),
    });
    throw error;
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
