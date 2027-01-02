const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const { canPublish, eq } = require("./_shared/post-approval");
const { withObservability, logger, errorFields } = require("./_shared/observability");
const { normalizePostMedia, isCreativeMediaRef, signedAssetUrl } = require("./_shared/creative-media");
const { requireFeatureAccess } = require("./_shared/usage-limits");
const { platformOverrides, overridesHash } = require("./_shared/platform-text");

function bearer(event) {
  return event.headers?.authorization || event.headers?.Authorization || "";
}

async function membership(clientId, userId, write = false) {
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) + "&select=id,workspace_id,approval_required,status&limit=1");
  const client = clients?.[0];
  if (!client || client.status !== "active") return null;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = members?.[0]?.role;
  if (!role || (write && !["owner", "admin", "editor"].includes(role))) return null;
  return { ...client, role };
}

function parseBody(event) {
  try { return event.body ? JSON.parse(event.body) : {}; }
  catch { return null; }
}

function safePost(row) {
  return {
    id: row.id, client_id: row.client_id, campaign_id: row.campaign_id, title: row.title, content: row.content,
    media: row.media, platform_variants: row.platform_variants, platform_overrides: platformOverrides(row), overrides_hash: overridesHash(row), content_type: row.content_type,
    status: row.status, approval_status: row.approval_status, scheduled_at: row.scheduled_at || null, created_at: row.created_at,
    updated_at: row.updated_at
  };
}

// Adds short-lived preview links for Creative Studio media attached to this client's posts.
function safePreviewPath(clientId, path) {
  const value = String(path || "");
  return Boolean(value) && !value.includes("..") && !value.startsWith("/") && value.startsWith(clientId + "/");
}

async function withCreativePreviews(clientId, posts) {
  const ids = [...new Set(posts.flatMap(post => (Array.isArray(post.media) ? post.media : [])
    .filter(isCreativeMediaRef).map(item => String(item.asset_id || "").toLowerCase()))
    .filter(id => /^[0-9a-f-]{36}$/.test(id)))].slice(0, 100);
  if (!ids.length) return posts;
  let assets = [];
  try {
    assets = await rest("brand_assets?client_id=eq." + encodeURIComponent(clientId) + "&id=in.(" + ids.map(encodeURIComponent).join(",") +
      ")&select=id,client_id,status,storage_path,title&limit=100") || [];
  } catch { return posts; }
  const byId = new Map(assets.filter(a => a.client_id === clientId).map(a => [a.id, a]));
  const previews = new Map();
  await Promise.all([...byId.values()].map(async asset => {
    if (safePreviewPath(clientId, asset.storage_path)) {
      previews.set(asset.id, await signedAssetUrl(asset.storage_path, 3600).catch((signError) => {
        logger.category("storage_failure", "storage.signed_url_failed", { ...errorFields(signError), purpose: "creative_preview" }, "warn");
        return null;
      }));
    }
  }));
  return posts.map(post => ({
    ...post,
    media: Array.isArray(post.media) ? post.media.map(item => {
      if (!isCreativeMediaRef(item)) return item;
      const asset = byId.get(String(item.asset_id || "").toLowerCase());
      return { ...item, preview_url: asset ? previews.get(asset.id) || null : null, asset_status: asset ? asset.status : "missing" };
    }) : post.media
  }));
}

const TARGET_PLATFORMS = new Set(["instagram", "facebook", "telegram", "tiktok", "youtube", "threads", "x"]);

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST", "PATCH"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });

  const auth = await authenticate(event);
  if (auth.error) return auth.error;
  const user = auth.user;
  const body = parseBody(event);
  if (!body) return json(400, { error: "Request body must be valid JSON." });

  try {
    if (event.httpMethod === "GET") {
      const clientId = String(event.queryStringParameters?.client_id || "");
      if (!clientId || !(await membership(clientId, user.id, false))) return json(404, { error: "Client not found or access denied." });
      const rows = await rest("marketing_posts?client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,campaign_id,title,content,media,platform_variants,content_type,status,approval_status,scheduled_at,created_at,updated_at&order=created_at.desc&limit=100");
      const ids = (rows || []).map(row => row.id);
      let publications = [];
      if (ids.length) publications = await rest("marketing_publications?post_id=in.(" + ids.map(encodeURIComponent).join(",") +
        ")&select=id,post_id,social_account_id,platform,scheduled_at,status,external_post_id,permalink,published_at,last_error_code,last_error_message&order=created_at.desc");
      const posts = await withCreativePreviews(clientId, (rows || []).map(row => safePost(row)));
      return json(200, { posts, publications });
    }

    if (event.httpMethod === "POST") {
      const clientId = String(body.client_id || "");
      if (!clientId) return json(400, { error: "Select a brand before saving this post." });
      const access = await membership(clientId, user.id, true);
      if (!access) return json(404, { error: "Client not found or you do not have editor access." });
      if (body.intent !== "draft") await requireFeatureAccess(access.workspace_id, "social_publishing");

      if (body.intent === "draft") {
        const title = String(body.title || "").trim().slice(0, 180);
        const content = String(body.content || "").trim();
        const contentType = String(body.content_type || "post");
        if (!content || content.length > 10000) return json(400, { error: "Draft content is required and must be under 10,000 characters." });
        if (!["post", "story", "reel", "short", "video", "carousel", "article"].includes(contentType)) return json(400, { error: "Unsupported content type." });
        const campaignId = body.campaign_id ? String(body.campaign_id) : null;
        if (campaignId) {
          const campaign = await rest("marketing_campaigns?id=eq." + encodeURIComponent(campaignId) + "&client_id=eq." + encodeURIComponent(clientId) + "&select=id&limit=1");
          if (!campaign?.[0]) return json(400, { error: "Selected campaign does not belong to this client." });
        }
        const media = await normalizePostMedia(clientId, body.media);
        const targets = Array.isArray(body.target_platforms)
          ? [...new Set(body.target_platforms.map(p => String(p).toLowerCase()))].filter(p => TARGET_PLATFORMS.has(p)) : [];
        const rows = await rest("marketing_posts", { method: "POST", headers: { Prefer: "return=representation" },
          body: JSON.stringify({ client_id: clientId, campaign_id: campaignId, title, content, media, content_type: contentType, status: "draft", approval_status: "pending", created_by: user.id, ...(targets.length ? { target_platforms: targets } : {}) }) });
        const saved = rows?.[0];
        if (!saved) throw new Error("Draft could not be saved.");
        await audit(user.id, "marketing.draft.created", "marketing_post", saved.id, { client_id: clientId });
        return json(201, { post: safePost(saved), publications: [], message: "Draft saved. Nothing has been queued or published." });
      }
      const title = String(body.title || "").trim().slice(0, 180);
      const content = String(body.content || "").trim();
      const contentType = String(body.content_type || "post");
      const accountIds = Array.isArray(body.account_ids) ? [...new Set(body.account_ids.map(String))].slice(0, 10) : [];
      if (!content || content.length > 10000) return json(400, { error: "Content is required and must be under 10,000 characters." });
      if (!["post", "story", "reel", "short", "video", "carousel", "article"].includes(contentType)) return json(400, { error: "Unsupported content type." });
      if (!accountIds.length) return json(400, { error: "Select at least one connected social account." });
      if (accountIds.length > 1) await requireFeatureAccess(access.workspace_id, "multi_account_management");
      const accounts = await rest("social_accounts?id=in.(" + accountIds.map(encodeURIComponent).join(",") +
        ")&client_id=eq." + encodeURIComponent(clientId) + "&status=eq.connected&select=id,platform,external_account_id");
      if ((accounts || []).length !== accountIds.length) return json(400, { error: "One or more selected accounts are not connected to this client." });
      const scheduledAt = body.scheduled_at ? new Date(body.scheduled_at) : null;
      if (body.scheduled_at && (!scheduledAt || Number.isNaN(scheduledAt.getTime()))) return json(400, { error: "Invalid schedule date." });
      if (scheduledAt && scheduledAt.getTime() <= Date.now()) return json(400, { error: "Schedule time must be in the future." });
      const media = await normalizePostMedia(clientId, body.media);
      for (const item of media) {
        if (isCreativeMediaRef(item)) continue;
        let mediaUrl;
        try { mediaUrl = new URL(String(item?.url || "")); } catch { return json(400, { error: "Each media item needs a valid public HTTPS URL." }); }
        if (mediaUrl.protocol !== "https:" || !mediaUrl.hostname || mediaUrl.username || mediaUrl.password) return json(400, { error: "Media URLs must use public HTTPS addresses." });
        if (!["image", "photo", "video"].includes(String(item.type || ""))) return json(400, { error: "Unsupported media type." });
      }
      const campaignId = body.campaign_id ? String(body.campaign_id) : null;
      if (campaignId) {
        const campaign = await rest("marketing_campaigns?id=eq." + encodeURIComponent(campaignId) +
          "&client_id=eq." + encodeURIComponent(clientId) + "&select=id&limit=1");
        if (!campaign?.[0]) return json(400, { error: "Selected campaign does not belong to this client." });
      }
      const needsApproval = Boolean(access.approval_required);
      const postRows = await rest("marketing_posts", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          client_id: clientId, campaign_id: campaignId, title, content,
          media,
          platform_variants: body.platform_variants && typeof body.platform_variants === "object" ? body.platform_variants : {},
          content_type: contentType,
          status: needsApproval ? "in_review" : (scheduledAt ? "scheduled" : "approved"),
          approval_status: needsApproval ? "pending" : "not_required",
          created_by: user.id
        })
      });
      const post = postRows?.[0];
      if (!post) throw new Error("Post could not be created.");
      const publicationRows = accounts.map(account => ({
        client_id: clientId, post_id: post.id, social_account_id: account.id,
        platform: account.platform, scheduled_at: scheduledAt?.toISOString() || null,
        status: needsApproval ? "awaiting_approval" : "queued",
        idempotency_key: post.id + ":" + account.id, created_by: user.id
      }));
      const publications = await rest("marketing_publications", {
        method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(publicationRows)
      });
      if (!Array.isArray(publications) || publications.length !== publicationRows.length) {
        const createdIds = (publications || []).map(row => row?.id).filter(Boolean);
        if (createdIds.length) {
          await rest("marketing_publications?id=in.(" + createdIds.map(encodeURIComponent).join(",") + ")&post_id=eq." +
            encodeURIComponent(post.id) + "&client_id=eq." + encodeURIComponent(clientId), {
            method: "DELETE", prefer: "return=minimal"
          }).catch(() => {});
        }
        await rest("marketing_posts?id=eq." + encodeURIComponent(post.id) + "&client_id=eq." + encodeURIComponent(clientId), {
          method: "PATCH",
          body: JSON.stringify({ status: "draft", approval_status: "pending", updated_at: new Date().toISOString() }),
          prefer: "return=minimal"
        }).catch(() => {});
        return json(503, { error: "The post was saved as a draft because not all selected destinations could be queued. Review it before retrying." });
      }
      await audit(user.id, "marketing.post.created", "marketing_post", post.id, {
        client_id: clientId, destination_count: accounts.length, approval_required: needsApproval
      });
      return json(201, { post: safePost(post), publications, message: needsApproval
        ? "Post created and sent for client approval. It will not publish until approved."
        : "Post queued for the selected channels." });
    }

    const action = String(body.action || "");
    const postId = String(body.post_id || "");

    if (["update_draft", "delete_draft", "submit_draft"].includes(action)) {
      const rows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) + "&select=id,client_id,status,approval_status&limit=1");
      const draft = rows?.[0];
      const access = draft && await membership(draft.client_id, user.id, true);
      if (!draft || !access || draft.status !== "draft" || draft.approval_status !== "pending") return json(404, { error: "Editable draft not found." });
      if (action === "submit_draft") await requireFeatureAccess(access.workspace_id, "social_publishing");
      if (action === "delete_draft") {
        const deleted = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
          "&client_id=eq." + encodeURIComponent(draft.client_id) + "&status=eq.draft&approval_status=eq.pending", {
          method: "DELETE", prefer: "return=representation"
        });
        if (!Array.isArray(deleted) || deleted.length !== 1) {
          return json(409, { error: "Draft changed before it could be deleted. Refresh and try again." });
        }
        await audit(user.id, "marketing.draft.deleted", "marketing_post", postId, { client_id: draft.client_id });
        return json(200, { ok: true, action });
      }
      const title = String(body.title || "").trim().slice(0, 180);
      const content = String(body.content || "").trim();
      const contentType = String(body.content_type || "post");
      if (!content || content.length > 10000) return json(400, { error: "Draft content is required and must be under 10,000 characters." });
      if (!["post", "story", "reel", "short", "video", "carousel", "article"].includes(contentType)) return json(400, { error: "Unsupported content type." });
      const campaignId = body.campaign_id ? String(body.campaign_id) : null;
      if (campaignId) {
        const campaign = await rest("marketing_campaigns?id=eq." + encodeURIComponent(campaignId) + "&client_id=eq." + encodeURIComponent(draft.client_id) + "&select=id&limit=1");
        if (!campaign?.[0]) return json(400, { error: "Selected campaign does not belong to this client." });
      }
      const media = await normalizePostMedia(draft.client_id, body.media);
      if (action === "update_draft") {
        const updatedDrafts = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
          "&client_id=eq." + encodeURIComponent(draft.client_id) + "&status=eq.draft&approval_status=eq.pending", {
          method: "PATCH",
          body: JSON.stringify({ title, content, content_type: contentType, campaign_id: campaignId, media, updated_at: new Date().toISOString() }),
          prefer: "return=representation"
        });
        if (!Array.isArray(updatedDrafts) || updatedDrafts.length !== 1) {
          return json(409, { error: "Draft changed before the update could be saved. Refresh and try again." });
        }
        await audit(user.id, "marketing.draft.updated", "marketing_post", postId, { client_id: draft.client_id });
        return json(200, { ok: true, action, message: "Draft updated." });
      }
      const accountIds = Array.isArray(body.account_ids) ? [...new Set(body.account_ids.map(String))].slice(0, 10) : [];
      if (!accountIds.length) return json(400, { error: "Select at least one connected account before submitting this draft." });
      if (accountIds.length > 1) await requireFeatureAccess(access.workspace_id, "multi_account_management");
      const accounts = await rest("social_accounts?id=in.(" + accountIds.map(encodeURIComponent).join(",") + ")&client_id=eq." + encodeURIComponent(draft.client_id) + "&status=eq.connected&select=id,platform");
      if ((accounts || []).length !== accountIds.length) return json(400, { error: "One or more selected accounts are not connected to this client." });
      const scheduledAt = body.scheduled_at ? new Date(body.scheduled_at) : null;
      if (body.scheduled_at && (!scheduledAt || Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now())) return json(400, { error: "Schedule time must be in the future." });
      const needsApproval = Boolean(access.approval_required);
      let created;
      try {
        const submitted = await rest("rpc/aivanta_submit_marketing_draft", {
          method: "POST",
          body: JSON.stringify({
            p_post_id: postId,
            p_client_id: draft.client_id,
            p_user_id: user.id,
            p_title: title,
            p_content: content,
            p_content_type: contentType,
            p_campaign_id: campaignId,
            p_media: media,
            p_account_ids: accountIds,
            p_scheduled_at: scheduledAt?.toISOString() || null,
            p_needs_approval: needsApproval
          })
        });
        created = Array.isArray(submitted?.publications) ? submitted.publications : [];
      } catch (rpcError) {
        if (rpcError.status !== 404) throw rpcError;
        // Safe fallback when migration 202612200003 has not been applied yet:
        // create publications while post is still a pending draft (unclaimable by worker),
        // then transition the post and roll back publications if the transition fails.
        const publications = accounts.map(account => ({
          client_id: draft.client_id, post_id: postId, social_account_id: account.id,
          platform: account.platform, scheduled_at: scheduledAt?.toISOString() || null,
          status: needsApproval ? "awaiting_approval" : "queued",
          idempotency_key: postId + ":" + account.id, created_by: user.id
        }));
        created = await rest("marketing_publications", {
          method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(publications)
        });
        try {
          const transitioned = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) + "&client_id=eq." + encodeURIComponent(draft.client_id) + "&status=eq.draft&approval_status=eq.pending", {
            method: "PATCH",
            body: JSON.stringify({
              title, content, content_type: contentType, campaign_id: campaignId, media,
              status: needsApproval ? "in_review" : (scheduledAt ? "scheduled" : "approved"),
              approval_status: needsApproval ? "pending" : "not_required",
              updated_at: new Date().toISOString()
            }),
            prefer: "return=representation"
          });
          if (!Array.isArray(transitioned) || transitioned.length !== 1) {
            throw new Error("Draft changed before submission could be completed.");
          }
        } catch (patchError) {
          const createdIds = (created || []).map(row => row?.id).filter(Boolean);
          if (createdIds.length) {
            await rest("marketing_publications?id=in.(" + createdIds.map(encodeURIComponent).join(",") + ")&post_id=eq." + encodeURIComponent(postId), {
              method: "DELETE", prefer: "return=minimal"
            }).catch(() => {});
          }
          throw patchError;
        }
      }
      await audit(user.id, "marketing.draft.submitted", "marketing_post", postId, { client_id: draft.client_id, destination_count: accounts.length, approval_required: needsApproval });
      return json(200, { ok: true, action, publications: created, message: needsApproval ? "Draft submitted for approval. It will not publish until approved." : "Draft submitted to the selected channels." });
    }
    if (action === "retry") {
      const publicationId = String(body.publication_id || "");
      if (!publicationId) return json(400, { error: "publication_id is required." });
      const rows = await rest("marketing_publications?id=eq." + encodeURIComponent(publicationId) +
        "&select=id,post_id,client_id,social_account_id,status&limit=1");
      const publication = rows?.[0];
      const access = publication && await membership(publication.client_id, user.id, true);
      if (!publication || !access) return json(404, { error: "Publication not found or access denied." });
      await requireFeatureAccess(access.workspace_id, "social_publishing");
      if (publication.status !== "failed") return json(409, { error: "Only definite failures can be retried. Ambiguous outcomes require reconciliation." });
      const account = await rest("social_accounts?id=eq." + encodeURIComponent(publication.social_account_id) +
        "&client_id=eq." + encodeURIComponent(publication.client_id) + "&select=status&limit=1");
      if (account?.[0]?.status !== "connected") return json(409, { error: "Reconnect this social account before retrying." });
      const post = await rest("marketing_posts?id=eq." + encodeURIComponent(publication.post_id) + "&client_id=eq." + encodeURIComponent(publication.client_id) + "&select=approval_status&limit=1");
      if (!canPublish({ approval_status: post?.[0]?.approval_status, approval_required: Boolean(access.approval_required) })) return json(409, { error: "Post approval is required before retrying." });
      const retried = await rest("marketing_publications?id=eq." + encodeURIComponent(publicationId) +
        "&client_id=eq." + encodeURIComponent(publication.client_id) + "&status=eq.failed", {
        method: "PATCH",
        body: JSON.stringify({ status: "queued", next_attempt_at: null, last_error_code: null, last_error_message: null, updated_at: new Date().toISOString() }),
        prefer: "return=representation"
      });
      if (!Array.isArray(retried) || retried.length !== 1) return json(409, { error: "Publication changed before retry could be queued. Refresh and try again." });
      await audit(user.id, "marketing.publication.retry_queued", "marketing_publication", publicationId, { client_id: publication.client_id });
      return json(200, { ok: true, action: "retry" });
    }
    if (!postId) return json(400, { error: "post_id is required." });
    const found = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
      "&select=id,client_id,title,content,platform_variants,status,approval_status,updated_at&limit=1");
    const post = found?.[0];
    const access = post && await membership(post.client_id, user.id, true);
    if (!post || !access) return json(404, { error: "Post not found or access denied." });
    if (["approve","schedule"].includes(action)) await requireFeatureAccess(access.workspace_id, "social_publishing");

    if (action === "approve") {
      if (!["owner", "admin"].includes(access.role)) {
        return json(403, { error: "Only a workspace owner or admin can approve posts.", code: "APPROVAL_ROLE_REQUIRED" });
      }
      if (post.approval_status !== "pending") return json(409, { error: "This post is not awaiting approval." });
      // Another wording for one channel must be seen by the approver before it can be approved.
      const reviewedHash = overridesHash(post);
      if (reviewedHash && body.overrides_hash !== reviewedHash) {
        return json(409, {
          error: "This post uses different text on some channels. Refresh the page, review that text and approve again.",
          code: "PLATFORM_TEXT_REVIEW_REQUIRED", platform_overrides: platformOverrides(post), overrides_hash: reviewedHash
        });
      }
      const approvedRows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
        "&client_id=eq." + encodeURIComponent(post.client_id) + "&approval_status=eq.pending" +
        (post.updated_at ? eq("updated_at", post.updated_at) : ""), {
        method: "PATCH", body: JSON.stringify({ approval_status: "approved", status: "approved", approved_by: user.id, approved_at: new Date().toISOString(), ...(reviewedHash ? { approved_overrides_hash: reviewedHash } : {}), updated_at: new Date().toISOString() }),
        prefer: "return=representation"
      });
      if (!Array.isArray(approvedRows) || approvedRows.length !== 1) return json(409, { error: "Post changed before approval. Review it again." });
      await rest("marketing_publications?post_id=eq." + encodeURIComponent(postId) + "&status=eq.awaiting_approval", {
        method: "PATCH", body: JSON.stringify({ status: "queued", updated_at: new Date().toISOString() }), prefer: "return=minimal"
      });
    } else if (action === "reject") {
      const rejectedRows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
        "&client_id=eq." + encodeURIComponent(post.client_id) + "&approval_status=eq.pending", {
        method: "PATCH", body: JSON.stringify({ approval_status: "rejected", status: "rejected", updated_at: new Date().toISOString() }), prefer: "return=representation"
      });
      if (!Array.isArray(rejectedRows) || rejectedRows.length !== 1) return json(409, { error: "Post changed before rejection. Review it again." });
      await rest("marketing_publications?post_id=eq." + encodeURIComponent(postId) + "&client_id=eq." + encodeURIComponent(post.client_id) + "&status=eq.awaiting_approval", {
        method: "PATCH", body: JSON.stringify({ status: "cancelled", updated_at: new Date().toISOString() }), prefer: "return=minimal"
      });
    } else if (action === "cancel") {
      const cancelled = await rest("marketing_publications?post_id=eq." + encodeURIComponent(postId) +
        "&client_id=eq." + encodeURIComponent(post.client_id) + "&status=in.(queued,awaiting_approval)", {
        method: "PATCH", body: JSON.stringify({ status: "cancelled", updated_at: new Date().toISOString() }), prefer: "return=representation"
      });
      if (!Array.isArray(cancelled) || !cancelled.length) return json(409, { error: "There are no queued publications left to cancel." });
    } else if (action === "schedule") {
      const when = new Date(body.scheduled_at);
      if (!body.scheduled_at || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) return json(400, { error: "Choose a future schedule time." });
      if (post.approval_status === "rejected") return json(409, { error: "Rejected content cannot be scheduled." });
      const scheduled = await rest("marketing_publications?post_id=eq." + encodeURIComponent(postId) +
        "&client_id=eq." + encodeURIComponent(post.client_id) + "&status=in.(queued,awaiting_approval)", {
        method: "PATCH", body: JSON.stringify({ scheduled_at: when.toISOString(), updated_at: new Date().toISOString() }), prefer: "return=representation"
      });
      if (!Array.isArray(scheduled) || !scheduled.length) return json(409, { error: "There are no queued publications left to schedule." });
    } else return json(400, { error: "Unsupported action." });

    await audit(user.id, "marketing.post." + action, "marketing_post", postId, { client_id: post.client_id });
    return json(200, { ok: true, action });
  } catch (error) {
    console.error("Marketing publisher API failed:", error.message);
    logger.category("publishing_failure", "publishing.request_failed", { ...errorFields(error), method: event.httpMethod },
      error.status && error.status < 500 ? "warn" : "error");
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? error.message : "Marketing publishing request failed.",
      code: error.code || undefined, upgrade: error.upgrade || undefined
    });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withObservability("marketing-publisher", withRuntimeGuard(exports.handler), { serverErrorCategory: "publishing_failure" });
