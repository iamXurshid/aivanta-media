const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const { json, rest, authenticate, audit } = require("./_shared/aivanta");

function bearer(event) {
  return event.headers?.authorization || event.headers?.Authorization || "";
}
async function access(clientId, userId, write = false) {
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) + "&select=id,workspace_id,status&limit=1");
  const client = clients?.[0];
  if (!client || client.status !== "active") return null;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = members?.[0]?.role;
  if (!role || (write && !["owner", "admin", "editor"].includes(role))) return null;
  return { ...client, role };
}
function parseBody(event) {
  try { return event.body ? JSON.parse(event.body) : {}; } catch { return null; }
}
function safeUrl(value) {
  try { const u = new URL(String(value || "")); return u.protocol === "https:" && !u.username && !u.password ? u.href : ""; }
  catch { return ""; }
}
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });
  const auth = await authenticate(event);
  if (auth.error) return auth.error;
  const user = auth.user, body = parseBody(event);
  if (!body) return json(400, { error: "Request body must be valid JSON." });
  try {
    if (event.httpMethod === "GET") {
      const clientId = String(event.queryStringParameters?.client_id || "");
      if (!clientId || !(await access(clientId, user.id))) return json(404, { error: "Client not found or access denied." });
      const q = String(event.queryStringParameters?.q || "").trim().replace(/[^a-zA-Z0-9 _-]/g, "").slice(0, 80);
      const category = String(event.queryStringParameters?.category || "").trim().slice(0, 40);
      let filter = "status=eq.published&select=id,slug,title,excerpt,category,source_urls,image_url,published_at,created_at&order=published_at.desc.nullslast&limit=40";
      if (q) filter += "&or=" + encodeURIComponent("(title.ilike.*" + q.replace(/[%_*(),]/g, "") + "*,excerpt.ilike.*" + q.replace(/[%_*(),]/g, "") + "*)");
      if (category) filter += "&category=eq." + encodeURIComponent(category);
      const articles = await rest("articles?" + filter);
      const imports = await rest("newsroom_social_imports?client_id=eq." + encodeURIComponent(clientId) +
        "&select=article_id,marketing_post_id,created_at");
      const imported = new Map((imports || []).map(x => [x.article_id, x]));
      return json(200, { articles: (articles || []).map(a => ({
        id: a.id, slug: a.slug, title: a.title, excerpt: a.excerpt, category: a.category,
        image_url: safeUrl(a.image_url), published_at: a.published_at,
        source_url: "/article.html?slug=" + encodeURIComponent(a.slug),
        imported: imported.has(a.id), marketing_post_id: imported.get(a.id)?.marketing_post_id || null
      })) });
    }
    const clientId = String(body.client_id || ""), articleId = String(body.article_id || "");
    if (!clientId || !/^[0-9a-f-]{36}$/i.test(articleId)) return json(400, { error: "A valid client and article are required." });
    if (!(await access(clientId, user.id, true))) return json(404, { error: "Client not found or editor access denied." });
    const existing = await rest("newsroom_social_imports?client_id=eq." + encodeURIComponent(clientId) +
      "&article_id=eq." + encodeURIComponent(articleId) + "&select=marketing_post_id&limit=1");
    if (existing?.[0]) return json(200, { ok: true, already_imported: true, post_id: existing[0].marketing_post_id });
    const rows = await rest("articles?id=eq." + encodeURIComponent(articleId) +
      "&status=eq.published&select=id,title,excerpt,body,category,source_urls,image_url,published_at&limit=1");
    const article = rows?.[0];
    if (!article) return json(404, { error: "Published article not found." });
    const content = [article.excerpt, article.body].filter(Boolean).join("\n\n").slice(0, 10000);
    const image = safeUrl(article.image_url);
    const media = image ? [{ type: "image", url: image, alt: article.title }] : [];
    const posts = await rest("marketing_posts", { method: "POST", body: JSON.stringify({
      client_id: clientId, title: article.title.slice(0, 180), content,
      media, platform_variants: { newsroom: { article_id: article.id, category: article.category, source_urls: article.source_urls || [], source_path: "/article.html?slug=" + encodeURIComponent(article.slug || "") } },
      content_type: "article", status: "draft", approval_status: "pending", created_by: user.id
    }) });
    const post = posts?.[0];
    if (!post) throw new Error("Could not create the marketing draft.");
    try {
      await rest("newsroom_social_imports", { method: "POST", body: JSON.stringify({
        client_id: clientId, article_id: article.id, marketing_post_id: post.id, imported_by: user.id
      }) });
    } catch (error) {
      await rest("marketing_posts?id=eq." + encodeURIComponent(post.id), { method: "DELETE", prefer: "return=minimal" }).catch(() => {});
      if (error.status === 409) {
        const raced = await rest("newsroom_social_imports?client_id=eq." + encodeURIComponent(clientId) +
          "&article_id=eq." + encodeURIComponent(article.id) + "&select=marketing_post_id&limit=1");
        if (raced?.[0]) return json(200, { ok: true, already_imported: true, post_id: raced[0].marketing_post_id });
      }
      throw error;
    }
    await audit(user.id, "newsroom.article.imported", "marketing_post", post.id, { client_id: clientId, article_id: article.id });
    return json(201, { ok: true, post_id: post.id, title: post.title, message: "Article imported as a draft. Review and adapt it before approval." });
  } catch (error) {
    console.error("Newsroom integration failed:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, { error: error.status && error.status < 500 ? error.message : "Newsroom integration could not complete." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
