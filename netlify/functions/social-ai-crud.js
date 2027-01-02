const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { reserveAiRequest, releaseUsage } = require("./_shared/usage-limits");
const { requestAiProviderWithCostGuard } = require("./_shared/ai-cost-guard");
"use strict";

// Social media rows live in brand_assets with metadata.source set by the social media endpoints.
// Brand OS / Creative Studio assets (logos, generated creatives) must not be listed, edited or deleted here.
const SOCIAL_MEDIA_SOURCES = new Set(["social_media_manager", "social_ai_crud"]);
function isSocialMediaAsset(row) {
  return Boolean(row && row.metadata && SOCIAL_MEDIA_SOURCES.has(row.metadata.source));
}

const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const { isTokenExpired, isTokenExpiringSoon } = require("./_shared/oauth-token-refresh");
const { BUCKET } = require("./_shared/creative-media");

// Stored social media lives under "<client_id>/social-media/...". Only delete paths inside that folder.
// Strict allowlist for stored social media deletes. Upload writes exactly
// "<client_id>/social-media/<uuid>.<ext>", so anything else is unsafe or ambiguous:
// percent-encoding (%2e, %252e, %2f), dot segments, extra folders, backslashes.
// Such a path is rejected and nothing is deleted.
function isStrictSocialStoragePath(clientId, path) {
  const value = String(path || "");
  // Small files are stored by the server in social-media/, larger ones by the browser in uploads/.
  const prefix = ["/social-media/", "/uploads/"].map(folder => String(clientId) + folder).find(p => value.startsWith(p));
  if (!prefix) return false;
  const name = value.slice(prefix.length);
  return /^[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9]+)?$/.test(name);
}

function safeSocialStoragePath(clientId, path) {
  const value = String(path || "");
  if (!value || value.includes("..") || value.startsWith("/") || /[\\\u0000-\u001f?#]/.test(value)) return false;
  return value.startsWith(String(clientId) + "/social-media/");
}

async function deleteStoredSocialFile(storagePath) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key || !storagePath) return false;
  const encoded = storagePath.split("/").map(encodeURIComponent).join("/");
  try {
    const response = await fetch(base + "/storage/v1/object/" + BUCKET + "/" + encoded, {
      method: "DELETE",
      headers: { apikey: key, Authorization: "Bearer " + key }
    });
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}

const CONTENT_TYPES = new Set(["post", "story", "reel", "short", "video", "carousel", "article"]);
const PLATFORMS = new Set(["instagram", "facebook", "threads", "tiktok", "youtube", "telegram", "x"]);
function selectDraftPlatforms(rawPlatforms, accounts) {
  const platformInput = Array.isArray(rawPlatforms)
    ? [...new Set(rawPlatforms.map(platform => String(platform).toLowerCase()).filter(Boolean))]
    : [];
  const unsupportedPlatforms = platformInput.filter(platform => !PLATFORMS.has(platform));
  if (unsupportedPlatforms.length) {
    return {
      error: {
        error: "Unsupported platform(s): " + unsupportedPlatforms.join(", ") + ".",
        unsupported_platforms: unsupportedPlatforms,
        supported_platforms: [...PLATFORMS]
      }
    };
  }
  const connectedPlatforms = [...new Set((accounts || [])
    .filter(account => account.status === "connected" && PLATFORMS.has(String(account.platform || "").toLowerCase()))
    .map(account => String(account.platform).toLowerCase()))];
  return {
    platforms: platformInput.length
      ? platformInput
      : connectedPlatforms.length
        ? connectedPlatforms
        : ["instagram"]
  };
}

const WRITE_ROLES = new Set(["owner", "admin", "editor"]);

function getModels() {
  return [...new Set([
    process.env.GEMINI_MODEL,
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite"
  ].filter(Boolean))];
}

function clean(value, max = 3000) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}

function parseJson(raw) {
  const text = String(raw || "").trim().replace(/^\uFEFF/, "")
    .replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try { return JSON.parse(text); } catch {}
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
  throw new Error("AI returned invalid JSON.");
}

function safeAccount(row) {
  return {
    id: row.id,
    client_id: row.client_id,
    platform: row.platform,
    external_account_id: row.external_account_id,
    account_name: row.account_name,
    account_handle: row.account_handle,
    account_url: row.account_url,
    status: row.status,
    auth_method: row.auth_method,
    credential_label: row.credential_label,
    token_expires_at: row.token_expires_at,
    token_expired: isTokenExpired(row.token_expires_at),
    token_expiring_soon: isTokenExpiringSoon(row.token_expires_at),
    last_verified_at: row.last_verified_at,
    last_error_code: row.last_error_code
  };
}

function safePost(row) {
  return {
    id: row.id,
    client_id: row.client_id,
    campaign_id: row.campaign_id,
    title: row.title,
    content: row.content,
    content_type: row.content_type,
    status: row.status,
    approval_status: row.approval_status,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function validateOptionalUrl(raw) {
  if (raw === undefined) return { provided: false };
  const text = clean(raw, 500);
  if (!text) return { provided: true, value: null };
  let parsed;
  try { parsed = new URL(text); } catch { return { error: "account_url must be a valid http(s) URL." }; }
  if (!["https:", "http:"].includes(parsed.protocol)) {
    return { error: "account_url must start with https:// or http://." };
  }
  return { provided: true, value: parsed.toString().slice(0, 500) };
}

async function getClientAccess(clientId, userId, write = false) {
  if (!clientId) return null;
  const rows = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,name,slug,status,timezone,brand_profile,approval_required&limit=1");
  const client = rows?.[0];
  if (!client || client.status !== "active") return null;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = members?.[0]?.role;
  if (!role || (write && !WRITE_ROLES.has(role))) return null;
  return { ...client, role };
}

async function loadTenantContext(clientId) {
  const [accounts, posts, campaigns] = await Promise.all([
    rest("social_accounts?client_id=eq." + encodeURIComponent(clientId) +
      "&status=neq.disconnected&select=id,client_id,platform,external_account_id,account_name,account_handle,account_url,status,auth_method,credential_label,token_expires_at,last_verified_at,last_error_code&order=platform.asc"),
    rest("marketing_posts?client_id=eq." + encodeURIComponent(clientId) +
      "&select=id,client_id,campaign_id,title,content,content_type,status,approval_status,created_at,updated_at&order=created_at.desc&limit=20"),
    rest("marketing_campaigns?client_id=eq." + encodeURIComponent(clientId) +
      "&select=id,name,objective,status&order=created_at.desc&limit=10")
  ]);
  return {
    accounts: (accounts || []).map(safeAccount),
    posts: (posts || []).map(safePost),
    campaigns: campaigns || []
  };
}

async function callGeminiJson(prompt, workspaceId, action) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { ok: false, error: "AI is temporarily unavailable. Please try again later." };
  const requestKey = "social-ai:" + clean(action, 80) + ":" + require("node:crypto").randomUUID();
  await reserveAiRequest(workspaceId, requestKey);
  let lastError = "AI service unavailable.";
  let providerDispatched = false;
  for (const model of getModels()) {
    try {
      const guarded = await requestAiProviderWithCostGuard({
        workspaceId, model, prompt, maxOutputTokens: 2048,
        request: outputLimit => {
          providerDispatched = true;
          return fetch(
            "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(apiKey),
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.4, maxOutputTokens: outputLimit, responseMimeType: "application/json" }
              }),
              signal: AbortSignal.timeout(25000)
            }
          );
        }
      });
      const response = guarded.response;
      const payload = guarded.payload;
      if (!response.ok) {
        lastError = payload.error?.message || ("HTTP " + response.status);
        if (response.status === 404 || response.status === 429 ||
            (response.status === 400 && /model|not found|not available/i.test(lastError))) continue;
        return { ok: false, error: clean(lastError, 200) };
      }
      const raw = (payload.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("");
      const parsed = parseJson(raw);
      return { ok: true, data: parsed, model };
    } catch (error) {
      if (error.code === "AI_MODEL_RATE_NOT_CONFIGURED") {
        lastError = clean(error.message, 200);
        continue;
      }
      if (["COST_BUDGET_EXCEEDED", "BUDGET_NOT_CONFIGURED"].includes(error.code)) {
        if (!providerDispatched) await releaseUsage(workspaceId, "monthly_ai_requests", requestKey);
        throw error;
      }
      if (["COST_RESERVATION_FAILED", "COST_RESERVATION_DUPLICATE", "AI_COST_ALREADY_SETTLED", "AI_COST_RATES_NOT_CONFIGURED"].includes(error.code)) {
        if (!providerDispatched) await releaseUsage(workspaceId, "monthly_ai_requests", requestKey);
        throw error;
      }
      if (["AI_COST_OUTCOME_UNCERTAIN", "AI_COST_STATE_UPDATE_FAILED", "AI_COST_SETTLEMENT_FAILED", "AI_COST_UNCERTAIN_MARK_FAILED"].includes(error.code)) throw error;
      lastError = clean(error.message || "AI request failed.", 200);
    }
  }
  if (!providerDispatched) await releaseUsage(workspaceId, "monthly_ai_requests", requestKey);
  return { ok: false, error: lastError };
}

function buildFallbackDraft(client, brief, platforms) {
  const brandName = clean(client.brand_profile?.business_name || client.name, 80);
  const audience = clean(client.brand_profile?.target_audience || "your audience", 120);
  const topic = clean(brief || "Weekly brand update", 160);
  const title = clean(brandName + " — " + topic, 90);
  const caption = clean(
    topic + "\n\nTailored for " + audience + " from " + brandName + ".\n" +
    "Channels: " + platforms.join(", ") + ".\n\n" +
    "Edit this draft before submitting for approval.",
    1800
  );
  return {
    title,
    caption,
    cta: "Send us a message to learn more.",
    hashtags: [brandName.replace(/[^a-zA-Z0-9]/g, "") || "Brand", "SocialMedia", "Update"]
  };
}

function formatPostContent(draft) {
  const tags = Array.isArray(draft.hashtags) && draft.hashtags.length
    ? "\n\n" + draft.hashtags.map(tag => "#" + String(tag).replace(/^#+/, "")).join(" ")
    : "";
  const cta = draft.cta ? "\n\n" + draft.cta : "";
  return clean(draft.caption + cta + tags, 10000);
}

function sanitizeProposedAccountChanges(input, currentAccount) {
  const changes = {};
  if (Object.prototype.hasOwnProperty.call(input, "account_name")) {
    const name = clean(input.account_name, 160);
    if (!name) return { error: "account_name cannot be empty." };
    if (name !== currentAccount.account_name) changes.account_name = name;
  }
  if (Object.prototype.hasOwnProperty.call(input, "account_handle")) {
    const handle = clean(input.account_handle, 120) || null;
    if (handle !== (currentAccount.account_handle || null)) changes.account_handle = handle;
  }
  if (Object.prototype.hasOwnProperty.call(input, "account_url")) {
    const check = validateOptionalUrl(input.account_url);
    if (check.error) return { error: check.error };
    if (check.value !== (currentAccount.account_url || null)) changes.account_url = check.value;
  }
  if (Object.prototype.hasOwnProperty.call(input, "credential_label")) {
    const label = clean(input.credential_label, 100) || null;
    if (label !== (currentAccount.credential_label || null)) changes.credential_label = label;
  }
  return { changes };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });

  const auth = await authenticate(event);
  if (auth.error) return auth.error;
  const user = auth.user;

  try {
    if (event.httpMethod === "GET") {
      const clientId = clean(event.queryStringParameters?.client_id, 80);
      const client = await getClientAccess(clientId, user.id, false);
      if (!client) return json(404, { error: "Client not found or access denied." });
      const context = await loadTenantContext(clientId);
      return json(200, {
        ok: true,
        client: {
          id: client.id,
          workspace_id: client.workspace_id,
          name: client.name,
          timezone: client.timezone,
          approval_required: client.approval_required !== false,
          brand_profile: client.brand_profile || {}
        },
        ...context,
        approval_controls: {
          publishing_requires_approval: client.approval_required !== false,
          account_updates_require_confirmation: true,
          disconnect_requires_explicit_user_action: true,
          delete_requires_confirmation: true
        }
      });
    }

    let body;
    try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Request body must be valid JSON." }); }
    const action = clean(body.action, 60);
    const clientId = clean(body.client_id, 80);
    if (!action || !clientId) return json(400, { error: "action and client_id are required." });

    if (action === "read_overview") {
      const client = await getClientAccess(clientId, user.id, false);
      if (!client) return json(404, { error: "Client not found or access denied." });
      const context = await loadTenantContext(clientId);
      return json(200, {
        ok: true,
        client: {
          id: client.id,
          workspace_id: client.workspace_id,
          name: client.name,
          timezone: client.timezone,
          approval_required: client.approval_required !== false,
          brand_profile: client.brand_profile || {}
        },
        ...context
      });
    }

    const client = await getClientAccess(clientId, user.id, true);
    if (!client) return json(404, { error: "Client not found or write access denied." });

    if (action === "ai_create_draft") {
      const brief = clean(body.brief, 1200);
      if (brief.length < 3) return json(400, { error: "Provide a brief describing what the AI should draft." });
      const contentType = CONTENT_TYPES.has(String(body.content_type || "post")) ? String(body.content_type || "post") : "post";
      const context = await loadTenantContext(clientId);
      const platformSelection = selectDraftPlatforms(body.platforms, context.accounts);
      if (platformSelection.error) return json(400, platformSelection.error);
      const platforms = platformSelection.platforms;
      const campaignId = clean(body.campaign_id, 80) || null;
      if (campaignId && !context.campaigns.some(c => c.id === campaignId)) {
        return json(400, { error: "Selected campaign does not belong to this client." });
      }

      const prompt = [
        "You are AIVANTA AI Social Media Manager. Create a single personalized social media draft for this exact client.",
        "Never invent facts, prices, or promises that conflict with the brand restrictions.",
        "Return strict JSON only: {\"title\":\"...\",\"caption\":\"...\",\"cta\":\"...\",\"hashtags\":[\"...\",\"...\",\"...\"]}.",
        "Client: " + JSON.stringify({
          name: client.name,
          brand_profile: client.brand_profile || {},
          connected_accounts: context.accounts.map(a => ({ platform: a.platform, account_name: a.account_name, account_handle: a.account_handle, status: a.status }))
        }),
        "Target platforms: " + platforms.join(", "),
        "Content type: " + contentType,
        "User brief: " + brief
      ].join("\n\n");


      const ai = await callGeminiJson(prompt, client.workspace_id, action);
      let draft;
      let model = ai.model || "Rules-based fallback";
      let fallback = false;
      if (ai.ok && ai.data && clean(ai.data.title, 90) && clean(ai.data.caption, 1800)) {
        draft = {
          title: clean(ai.data.title, 90),
          caption: clean(ai.data.caption, 1800),
          cta: clean(ai.data.cta || "", 180),
          hashtags: Array.isArray(ai.data.hashtags)
            ? ai.data.hashtags.map(x => clean(x, 40).replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean).slice(0, 8)
            : []
        };
      } else {
        draft = buildFallbackDraft(client, brief, platforms);
        fallback = true;
        model = "Rules-based fallback";
      }

      const now = new Date().toISOString();
      const createdRows = await rest("marketing_posts", {
        method: "POST",
        body: JSON.stringify({
          client_id: clientId,
          campaign_id: campaignId,
          title: draft.title,
          content: formatPostContent(draft),
          media: [],
          platform_variants: { target_platforms: platforms, ai_generated: !fallback, model },
          content_type: contentType,
          status: "draft",
          approval_status: "pending",
          created_by: user.id,
          created_at: now,
          updated_at: now
        })
      });
      const post = createdRows?.[0];
      if (!post) throw new Error("Draft could not be saved.");
      await audit(user.id, "marketing.ai_crud.draft_created", "marketing_post", post.id, {
        client_id: clientId,
        platforms,
        model,
        fallback
      });
      return json(201, {
        ok: true,
        post: safePost(post),
        draft,
        model,
        fallback,
        published: false,
        message: "AI draft created and saved for review. Nothing has been published."
      });
    }

    if (action === "ai_update_draft") {
      const postId = clean(body.post_id, 80);
      const instruction = clean(body.instruction, 1200);
      if (!postId || instruction.length < 3) {
        return json(400, { error: "post_id and an update instruction are required." });
      }
      const postRows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
        "&client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,campaign_id,title,content,content_type,status,approval_status,created_at,updated_at&limit=1");
      const existing = postRows?.[0];
      if (!existing || existing.status !== "draft" || existing.approval_status !== "pending") {
        return json(404, { error: "Editable pending draft not found for this client." });
      }

      const prompt = [
        "You are AIVANTA AI Social Media Manager. Update this existing social media draft following the user's instruction while respecting the client's brand voice and restrictions.",
        "Return strict JSON only: {\"title\":\"...\",\"content\":\"...\"}.",
        "Client: " + JSON.stringify({ name: client.name, brand_profile: client.brand_profile || {} }),
        "Current draft: " + JSON.stringify({ title: existing.title, content: existing.content, content_type: existing.content_type }),
        "Instruction: " + instruction
      ].join("\n\n");


      const ai = await callGeminiJson(prompt, client.workspace_id, action);
      let nextTitle = existing.title;
      let nextContent = existing.content;
      let model = ai.model || "Rules-based fallback";
      let fallback = false;
      if (ai.ok && ai.data && clean(ai.data.content, 10000)) {
        nextTitle = clean(ai.data.title || existing.title, 160);
        nextContent = clean(ai.data.content, 10000);
      } else {
        nextTitle = clean(body.title || existing.title, 160);
        nextContent = clean(body.content || (existing.content + "\n\n[Revision note: " + instruction + "]"), 10000);
        fallback = true;
        model = "Rules-based fallback";
      }

      const updatedRows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) + "&client_id=eq." + encodeURIComponent(clientId) + "&status=eq.draft&approval_status=eq.pending", {
        method: "PATCH",
        body: JSON.stringify({
          title: nextTitle,
          content: nextContent,
          updated_at: new Date().toISOString()
        }),
        prefer: "return=representation"
      });
      const updated = updatedRows?.[0];
      if (!updated) return json(409, { error: "Draft changed while it was being updated. Reload it and try again." });
      await audit(user.id, "marketing.ai_crud.draft_updated", "marketing_post", postId, {
        client_id: clientId,
        model,
        fallback
      });
      return json(200, {
        ok: true,
        post: safePost(updated),
        model,
        fallback,
        message: "Draft updated. It remains in pending review until you approve or submit it."
      });
    }

    if (action === "ai_manage_account") {
      const accountId = clean(body.account_id, 80);
      if (!accountId) return json(400, { error: "account_id is required." });
      const rows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
        "&client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,platform,external_account_id,account_name,account_handle,account_url,status,auth_method,credential_label,token_expires_at,last_verified_at,last_error_code&limit=1");
      const account = rows?.[0];
      if (!account) return json(404, { error: "Connected account not found for this client." });

      let candidateChanges = null;
      let model = "Direct settings";
      let fallback = false;

      if (body.changes && typeof body.changes === "object" && !Array.isArray(body.changes)) {
        candidateChanges = body.changes;
      } else {
        const instruction = clean(body.instruction, 600);
        if (instruction.length < 3) {
          return json(400, { error: "Provide either changes or an AI instruction for updating account display settings." });
        }
        const prompt = [
          "You are AIVANTA AI Social Media Manager. Suggest safe display-setting updates for this connected social account based on the user's instruction.",
          "You may ONLY return keys from: account_name, account_handle, account_url, credential_label. Never return tokens, secrets, platform, or external_account_id.",
          "Return strict JSON only.",
          "Client: " + JSON.stringify({ name: client.name, brand_profile: client.brand_profile || {} }),
          "Current account: " + JSON.stringify(safeAccount(account)),
          "Instruction: " + instruction
        ].join("\n\n");
  
      const ai = await callGeminiJson(prompt, client.workspace_id, action);
        if (ai.ok && ai.data && typeof ai.data === "object") {
          candidateChanges = ai.data;
          model = ai.model;
        } else {
          candidateChanges = {
            account_name: clean(client.brand_profile?.business_name ? (client.brand_profile.business_name + " · " + account.platform.toUpperCase()) : account.account_name, 160),
            credential_label: clean("Managed for " + client.name, 100)
          };
          model = "Rules-based fallback";
          fallback = true;
        }
      }

      const { changes, error } = sanitizeProposedAccountChanges(candidateChanges, account);
      if (error) return json(400, { error });
      const updatedFields = Object.keys(changes);
      if (!updatedFields.length) {
        return json(200, {
          ok: true,
          requires_approval: false,
          applied: false,
          account: safeAccount(account),
          proposed_changes: {},
          message: "No changes needed; stored account settings already match."
        });
      }

      if (body.confirmed !== true) {
        return json(200, {
          ok: true,
          requires_approval: true,
          applied: false,
          account: safeAccount(account),
          proposed_changes: changes,
          updated_fields: updatedFields,
          model,
          fallback,
          message: "Approval required: review these proposed account setting changes and confirm to apply."
        });
      }

      const patch = { ...changes, updated_at: new Date().toISOString() };
      const updatedRows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) + "&client_id=eq." + encodeURIComponent(clientId), {
        method: "PATCH",
        body: JSON.stringify(patch),
        prefer: "return=representation"
      });
      const updated = updatedRows?.[0];
      if (!updated) return json(409, { error: "Account changed while settings were being updated. Reload and try again." });
      await audit(user.id, "marketing.ai_crud.account_updated", "social_account", accountId, {
        client_id: clientId,
        platform: account.platform,
        updated_fields: updatedFields,
        confirmed: true
      });
      return json(200, {
        ok: true,
        requires_approval: false,
        applied: true,
        account: safeAccount(updated),
        updated_fields: updatedFields,
        model,
        fallback,
        message: "Confirmed account settings applied."
      });
    }

    if (action === "ai_request_sensitive_action") {
      const operation = clean(body.operation, 60);
      if (operation === "publish_draft") {
        return json(200, {
          ok: true,
          requires_approval: true,
          blocked_by_approval_gate: true,
          approval_required: client.approval_required !== false,
          message: "AI cannot publish directly. Submit and approve this draft in Marketing Studio so existing approval controls are enforced."
        });
      }
      if (operation === "disconnect_account") {
        return json(200, {
          ok: true,
          requires_approval: true,
          blocked_by_approval_gate: true,
          message: "AI cannot disconnect social accounts automatically. Confirm disconnection manually in Marketing Connections."
        });
      }
      if (operation === "delete_draft") {
        const postId = clean(body.post_id, 80);
        if (!postId) return json(400, { error: "post_id is required." });
        const postRows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
          "&client_id=eq." + encodeURIComponent(clientId) +
          "&select=id,title,status,approval_status&limit=1");
        const existing = postRows?.[0];
        if (!existing || existing.status !== "draft" || existing.approval_status !== "pending") {
          return json(404, { error: "Editable pending draft not found for this client." });
        }
        if (body.confirmed !== true) {
          return json(200, {
            ok: true,
            requires_approval: true,
            deleted: false,
            post: existing,
            message: "Approval required: confirm deletion of this pending draft before it is removed."
          });
        }
        const deletedRows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
          "&client_id=eq." + encodeURIComponent(clientId) + "&status=eq.draft&approval_status=eq.pending", {
          method: "DELETE",
          prefer: "return=representation"
        });
        if (!Array.isArray(deletedRows) || deletedRows.length !== 1) {
          return json(409, { error: "Draft changed before it could be deleted. Reload and try again." });
        }
        await audit(user.id, "marketing.ai_crud.draft_deleted", "marketing_post", postId, { client_id: clientId, confirmed: true });
        return json(200, { ok: true, requires_approval: false, deleted: true, post_id: postId, message: "Confirmed pending draft deleted." });
      }
      return json(400, { error: "Unsupported sensitive operation." });
    }

    if (action === "ai_list_media") {
      const accountId = clean(body.social_account_id, 80);
      const rows = await rest("brand_assets?client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,asset_type,title,status,storage_path,public_url,metadata,created_at,updated_at&order=created_at.desc&limit=60");
      const media = (rows || []).filter(isSocialMediaAsset).filter(r => !accountId || r.metadata?.social_account_id === accountId).map(r => ({
        id: r.id,
        client_id: r.client_id,
        asset_type: r.asset_type,
        title: r.title,
        status: r.status,
        public_url: r.public_url || null,
        social_account_id: r.metadata?.social_account_id || null,
        platform: r.metadata?.platform || null,
        media_type: r.metadata?.media_type || "image",
        alt_text: r.metadata?.alt_text || null,
        caption: r.metadata?.caption || null,
        created_at: r.created_at
      }));
      return json(200, { ok: true, client_id: clientId, media });
    }

    if (action === "ai_create_media") {
      const accountId = clean(body.social_account_id, 80);
      let account = null;
      if (accountId) {
        const accRows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
          "&client_id=eq." + encodeURIComponent(clientId) + "&select=id,platform,account_name,status&limit=1");
        account = accRows?.[0] || null;
        if (!account) return json(404, { error: "Connected social account not found for this client." });
      }
      const mediaUrl = clean(body.media_url, 2000);
      if (!mediaUrl) return json(400, { error: "An https:// media_url is required for AI media registration." });
      let parsedUrl;
      try { parsedUrl = new URL(mediaUrl); } catch { return json(400, { error: "media_url must be a valid https:// URL." }); }
      if (parsedUrl.protocol !== "https:") return json(400, { error: "media_url must use https://." });

      const brief = clean(body.brief || body.title || "Social media visual", 600);
      const mediaType = body.media_type === "video" ? "video" : "image";
      const prompt = [
        "You are AIVANTA AI Social Media Manager. Create a clean title, accessible alt_text, and short social caption for this media asset.",
        "Return strict JSON only: {\"title\":\"...\",\"alt_text\":\"...\",\"caption\":\"...\"}.",
        "Client: " + JSON.stringify({ name: client.name, brand_profile: client.brand_profile || {} }),
        "Target account: " + JSON.stringify(account || { platform: body.platform || "social" }),
        "Brief: " + brief
      ].join("\n\n");

      const ai = await callGeminiJson(prompt, client.workspace_id, action);
      const title = clean((ai.ok && ai.data?.title) || body.title || brief, 160);
      const altText = clean((ai.ok && ai.data?.alt_text) || body.alt_text || (title + " for " + client.name), 400);
      const caption = clean((ai.ok && ai.data?.caption) || body.caption || brief, 2000);
      const now = new Date().toISOString();

      const created = await rest("brand_assets", {
        method: "POST",
        body: JSON.stringify({
          client_id: clientId,
          asset_type: "other",
          title,
          status: "approved",
          storage_path: null,
          public_url: parsedUrl.toString(),
          provider: "ai_media_crud",
          metadata: {
            source: "social_ai_crud",
            social_asset_type: mediaType === "video" ? "social_video" : "social_image",
            social_account_id: account?.id || null,
            platform: account?.platform || clean(body.platform, 40) || null,
            media_type: mediaType,
            mime_type: mediaType === "video" ? "video/mp4" : "image/jpeg",
            alt_text: altText,
            caption
          },
          created_by: user.id,
          created_at: now,
          updated_at: now
        })
      });
      const asset = created?.[0];
      if (!asset) throw new Error("Media asset could not be saved.");
      await audit(user.id, "marketing.ai_crud.media_created", "brand_asset", asset.id, {
        client_id: clientId,
        social_account_id: account?.id || null,
        model: ai.ok ? ai.model : "Rules-based fallback"
      });
      return json(201, {
        ok: true,
        media: asset,
        model: ai.ok ? ai.model : "Rules-based fallback",
        fallback: !ai.ok,
        message: "AI media asset created and saved for this client."
      });
    }

    if (action === "ai_update_media") {
      const assetId = clean(body.asset_id || body.id, 80);
      const instruction = clean(body.instruction, 800);
      if (!assetId || instruction.length < 3) return json(400, { error: "asset_id and instruction are required." });
      const rows = await rest("brand_assets?id=eq." + encodeURIComponent(assetId) +
        "&client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,title,status,public_url,storage_path,metadata&limit=1");
      const existing = rows?.[0];
      if (!existing || !isSocialMediaAsset(existing)) return json(404, { error: "Media asset not found for this client." });

      const prompt = [
        "You are AIVANTA AI Social Media Manager. Update the title, alt_text, and caption of this media asset based on the user's instruction.",
        "Return strict JSON only: {\"title\":\"...\",\"alt_text\":\"...\",\"caption\":\"...\"}.",
        "Client: " + JSON.stringify({ name: client.name, brand_profile: client.brand_profile || {} }),
        "Current media: " + JSON.stringify({ title: existing.title, alt_text: existing.metadata?.alt_text || "", caption: existing.metadata?.caption || "" }),
        "Instruction: " + instruction
      ].join("\n\n");

      const ai = await callGeminiJson(prompt, client.workspace_id, action);
      const nextTitle = clean((ai.ok && ai.data?.title) || body.title || existing.title, 160);
      const nextAlt = clean((ai.ok && ai.data?.alt_text) || body.alt_text || existing.metadata?.alt_text || "", 400) || null;
      const nextCaption = clean((ai.ok && ai.data?.caption) || body.caption || existing.metadata?.caption || instruction, 2000) || null;
      const nextMeta = { ...(existing.metadata || {}), alt_text: nextAlt, caption: nextCaption };
      const patched = await rest("brand_assets?id=eq." + encodeURIComponent(assetId) + "&client_id=eq." + encodeURIComponent(clientId), {
        method: "PATCH",
        body: JSON.stringify({ title: nextTitle, metadata: nextMeta, updated_at: new Date().toISOString() }),
        prefer: "return=representation"
      });
      if (!patched?.[0]) return json(409, { error: "Media asset changed while it was being updated. Reload and try again." });
      await audit(user.id, "marketing.ai_crud.media_updated", "brand_asset", assetId, {
        client_id: clientId,
        model: ai.ok ? ai.model : "Rules-based fallback"
      });
      return json(200, {
        ok: true,
        media: patched[0],
        model: ai.ok ? ai.model : "Rules-based fallback",
        fallback: !ai.ok,
        message: "AI updated media metadata."
      });
    }

    if (action === "ai_delete_media") {
      const assetId = clean(body.asset_id || body.id, 80);
      if (!assetId) return json(400, { error: "asset_id is required." });
      const rows = await rest("brand_assets?id=eq." + encodeURIComponent(assetId) +
        "&client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,title,status,storage_path,metadata&limit=1");
      const existing = rows?.[0];
      if (!existing || !isSocialMediaAsset(existing)) return json(404, { error: "Media asset not found for this client." });
      if (body.confirmed !== true) {
        return json(200, {
          ok: true,
          requires_approval: true,
          deleted: false,
          asset: { id: existing.id, title: existing.title, status: existing.status },
          message: "Approval required: confirm deletion of this media asset before it is removed."
        });
      }
      // Reject unsafe or ambiguous stored paths before deleting the row, so nothing is half-deleted.
      if (existing.storage_path && !isStrictSocialStoragePath(clientId, existing.storage_path)) {
        return json(409, { error: "Stored file path is not a recognized social media file. Nothing was deleted.", code: "UNSAFE_STORAGE_PATH" });
      }
      const deletedRows = await rest("brand_assets?id=eq." + encodeURIComponent(assetId) +
        "&client_id=eq." + encodeURIComponent(clientId) + "&metadata->>source=in.(social_media_manager,social_ai_crud)", {
        method: "DELETE",
        prefer: "return=representation"
      });
      if (!Array.isArray(deletedRows) || deletedRows.length !== 1) {
        return json(409, { error: "Media asset changed before it could be deleted. Reload and try again." });
      }
      // Remove the stored file too, as the media manager delete already does. Linked media has no stored file.
      const storageDeleted = existing.storage_path ? await deleteStoredSocialFile(existing.storage_path) : true;
      await audit(user.id, "marketing.ai_crud.media_deleted", "brand_asset", assetId, { client_id: clientId, confirmed: true, storage_deleted: storageDeleted });
      return json(200, {
        ok: true, requires_approval: false, deleted: true, asset_id: assetId,
        storage_cleanup_pending: !storageDeleted,
        message: storageDeleted ? "Confirmed media asset deleted." : "Media record deleted; stored file cleanup is pending."
      });
    }

    return json(400, { error: "Unsupported action." });
  } catch (error) {
    console.error("Social AI CRUD failed:", error.message);
    const status = error.status && error.status < 600 ? error.status : 500;
    return json(status, { error: status < 500 || status === 503 ? clean(error.message, 220) : "AI social media action failed.", code: error.code || undefined, upgrade: error.upgrade || undefined });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.__test = { selectDraftPlatforms };
exports.handler = withRuntimeGuard(exports.handler);
