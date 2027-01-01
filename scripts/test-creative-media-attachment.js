"use strict";

// Behavior tests for attaching Creative Studio assets to Marketing OS drafts
// and resolving them to signed URLs at publish time. Supabase is mocked.

const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.AIVANTA_MEDIA_HOSTS = "cdn.example.com";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER_CLIENT = "22222222-2222-4222-8222-222222222222";
const IMG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FOREIGN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REVIEW = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const AUDIO = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const TRAVERSAL = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const DRAFT = "99999999-9999-4999-8999-999999999999";

const assets = {
  [IMG]: { id: IMG, client_id: CLIENT, title: "Launch image", status: "approved", storage_path: CLIENT + "/img.png", asset_type: "ad_creative", metadata: { mime_type: "image/png" } },
  [VID]: { id: VID, client_id: CLIENT, title: "Final reel", status: "approved", storage_path: CLIENT + "/video-renders/final.mp4", asset_type: "other", metadata: { media_type: "video/mp4" } },
  [FOREIGN]: { id: FOREIGN, client_id: OTHER_CLIENT, title: "Other client image", status: "approved", storage_path: OTHER_CLIENT + "/x.png", asset_type: "ad_creative", metadata: { mime_type: "image/png" } },
  [REVIEW]: { id: REVIEW, client_id: CLIENT, title: "Unreviewed", status: "review", storage_path: CLIENT + "/r.png", asset_type: "ad_creative", metadata: { mime_type: "image/png" } },
  [AUDIO]: { id: AUDIO, client_id: CLIENT, title: "Music", status: "approved", storage_path: CLIENT + "/music/m.mp3", asset_type: "other", metadata: { media_type: "audio", mime_type: "audio/mpeg" } },
  [TRAVERSAL]: { id: TRAVERSAL, client_id: CLIENT, title: "Bad path", status: "approved", storage_path: CLIENT + "/../" + OTHER_CLIENT + "/x.png", asset_type: "ad_creative", metadata: { mime_type: "image/png" } }
};

let draftMedia = [];
const writes = [];
const signed = [];
const signedRequests = [];
const providerCalls = [];
let claimedJobs = [];
let workerLookup = false;
let originalWorkerMedia = [];
const rpcSubmissions = [];

function eq(url, key) {
  const m = new URL(url).searchParams.get(key);
  return m && m.startsWith("eq.") ? decodeURIComponent(m.slice(3)) : null;
}
function jsonResponse(body, status = 200) { return new Response(JSON.stringify(body), { status }); }

global.fetch = async (input, options = {}) => {
  const url = String(input);
  const method = options.method || "GET";
  if (url.includes("/auth/v1/user")) return jsonResponse({ id: "user-1" });
  if (url.includes("/rest/v1/workspace_clients")) {
    const id = eq(url, "id");
    if (id !== CLIENT) return jsonResponse([]);
    return jsonResponse([{ id: CLIENT, workspace_id: "ws-1", approval_required: false, status: "active" }]);
  }
  if (url.includes("/rest/v1/workspace_members")) return jsonResponse([{ role: "editor" }]);
  if (url.includes("/rest/v1/workspace_subscriptions")) return jsonResponse([{ plan_id: "business", status: "active", grace_period_end: null }]);
  if (url.includes("/rest/v1/brand_assets")) {
    const id = eq(url, "id");
    const clientId = eq(url, "client_id");
    const inList = new URL(url).searchParams.get("id");
    let rows = Object.values(assets);
    if (id) rows = rows.filter(a => a.id === id);
    else if (inList && inList.startsWith("in.(")) {
      const ids = inList.slice(4, -1).split(",").map(decodeURIComponent);
      rows = rows.filter(a => ids.includes(a.id));
    }
    if (clientId) rows = rows.filter(a => a.client_id === clientId);
    return jsonResponse(rows);
  }
  if (url.includes("/storage/v1/object/sign/")) {
    signed.push(url);
    signedRequests.push({ url, body: options.body ? JSON.parse(options.body) : null });
    const path = url.split("/storage/v1/object/sign/")[1];
    return jsonResponse({ signedURL: "/object/sign/" + path + "?token=fresh" });
  }
  if (url.includes("/rest/v1/marketing_posts")) {
    if (method === "POST") {
      const body = JSON.parse(options.body);
      writes.push({ table: "marketing_posts", method, body });
      return jsonResponse([{ id: DRAFT, ...body }], 201);
    }
    if (method === "PATCH") {
      const body = JSON.parse(options.body);
      writes.push({ table: "marketing_posts", method, body });
      return jsonResponse([{ id: DRAFT, client_id: CLIENT, status: "draft", approval_status: "pending", ...body }]);
    }
    if (url.includes("select=*") && workerLookup && claimedJobs[0]) {
      const job = claimedJobs[0];
      return jsonResponse([{ id: DRAFT, client_id: CLIENT, status: "approved", approval_status: "not_required", content: job.content, title: job.title, content_type: job.content_type, media: originalWorkerMedia, platform_variants: { [job.platform]: job.platform_variant || {} } }]);
    }
    // Publish worker re-reads the post's approval state (Copilot approval gate); submitted posts are not_required here.
    if (url.includes("approved_at")) return jsonResponse([{ id: DRAFT, status: "approved", approval_status: "not_required", approved_at: null }]);
    if (url.includes("id=eq." + DRAFT)) return jsonResponse([{ id: DRAFT, client_id: CLIENT, status: "draft", approval_status: "pending" }]);
    return jsonResponse([{ id: DRAFT, client_id: CLIENT, title: "Draft", content: "Hello", media: draftMedia, content_type: "post", status: "draft", approval_status: "pending", created_at: "2026-12-20T00:00:00Z" }]);
  }
  if (url.includes("/rest/v1/marketing_publications")) {
    if (method === "GET" && workerLookup && url.includes("&post_id=eq." + DRAFT) && claimedJobs[0]) {
      const job = claimedJobs[0];
      return jsonResponse([{ id: job.publication_id, post_id: job.post_id, client_id: job.client_id, social_account_id: job.social_account_id, platform: job.platform, scheduled_at: null, status: "publishing", lease_token: job.lease_token }]);
    }
    if (method === "POST") { writes.push({ table: "marketing_publications", method, body: JSON.parse(options.body) }); return jsonResponse([{ id: "pub-1" }], 201); }
    if (method === "PATCH" && url.includes("lease_token=eq.lease")) {
      const patch = JSON.parse(options.body);
      writes.push({ table: "marketing_publications", method, body: patch });
      return jsonResponse([{ id: "pub-1", status: patch.status }]);
    }
    return jsonResponse([]);
  }
  if (url.includes("/rest/v1/social_accounts")) return jsonResponse([{ id: "acc-1", client_id: CLIENT, platform: "telegram", status: "connected", auth_method: "bot_token", external_account_id: "@chan" }]);
  // Atomic draft submission RPC (migration 202612200003): records the submitted post fields like the old PATCH did.
  if (url.includes("/rest/v1/rpc/aivanta_submit_marketing_draft")) {
    const body = JSON.parse(options.body);
    rpcSubmissions.push(body);
    writes.push({ table: "marketing_posts", method: "RPC", body: { title: body.p_title, content: body.p_content, content_type: body.p_content_type, campaign_id: body.p_campaign_id, media: body.p_media } });
    return jsonResponse({ publications: [{ id: "pub-1" }] });
  }
  if (url.includes("/rest/v1/audit_events")) return jsonResponse([], 201);
  if (url.includes("/rest/v1/rpc/aivanta_claim_marketing_publications")) {
    workerLookup = true;
    originalWorkerMedia = structuredClone(claimedJobs[0]?.media || []);
    return jsonResponse(claimedJobs);
  }
  if (url.includes("/rest/v1/marketing_publication_attempts")) return jsonResponse([]);
  if (url.includes("api.telegram.org")) {
    providerCalls.push({ url, body: JSON.parse(options.body) });
    return jsonResponse({ ok: true, result: { message_id: 5 } });
  }
  throw new Error("Unexpected fetch: " + method + " " + url);
};

const publisher = require("../netlify/functions/marketing-publisher");
const worker = require("../netlify/functions/marketing-publish-worker");

function call(method, body, query) {
  return publisher.handler({ httpMethod: method, headers: { authorization: "Bearer t" }, body: body ? JSON.stringify(body) : undefined, queryStringParameters: query });
}
function lastPostWrite() { return writes.filter(w => w.table === "marketing_posts").at(-1); }

(async () => {
  // 1. Saving a draft with a Creative Studio asset stores a canonical reference, not a URL.
  let res = await call("POST", { client_id: CLIENT, intent: "draft", content: "Launch day", media: [{ asset_id: IMG, source: "creative_studio", url: "https://evil.example/x.png", storage_path: OTHER_CLIENT + "/x.png" }] });
  assert.equal(res.statusCode, 201, res.body);
  assert.deepEqual(lastPostWrite().body.media, [{ source: "creative_studio", asset_id: IMG, type: "image", mime_type: "image/png", title: "Launch image" }]);

  // 2. Video asset gets type video.
  res = await call("POST", { client_id: CLIENT, intent: "draft", content: "Reel", media: [{ asset_id: VID }] });
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(lastPostWrite().body.media[0].type, "video");
  assert.equal(lastPostWrite().body.media[0].mime_type, "video/mp4");

  // 3. Manual public URL path is unchanged.
  const manual = [{ url: "https://cdn.example.com/video.mp4", type: "video", mime_type: "video/mp4" }];
  res = await call("POST", { client_id: CLIENT, intent: "draft", content: "Manual", media: manual });
  assert.equal(res.statusCode, 201, res.body);
  assert.deepEqual(lastPostWrite().body.media, manual);
  res = await call("POST", { client_id: CLIENT, content: "Manual", content_type: "post", account_ids: ["acc-1"], media: manual });
  assert.equal(res.statusCode, 201, res.body);
  assert.deepEqual(lastPostWrite().body.media, manual);
  res = await call("POST", { client_id: CLIENT, content: "Bad", content_type: "post", account_ids: ["acc-1"], media: [{ url: "http://cdn.example.com/a.png", type: "image" }] });
  assert.equal(res.statusCode, 400, "manual URL validation must still reject non-HTTPS");

  // 4. Tenant isolation and eligibility checks.
  let before = writes.length;
  for (const [assetId, status] of [[FOREIGN, 400], [REVIEW, 409], [AUDIO, 409], [TRAVERSAL, 409], ["not-a-uuid", 400]]) {
    res = await call("POST", { client_id: CLIENT, intent: "draft", content: "x", media: [{ asset_id: assetId }] });
    assert.equal(res.statusCode, status, assetId + " -> " + res.body);
  }
  res = await call("PATCH", { action: "update_draft", post_id: DRAFT, content: "x", media: [{ asset_id: FOREIGN }] });
  assert.equal(res.statusCode, 400, res.body);
  res = await call("PATCH", { action: "submit_draft", post_id: DRAFT, content: "x", account_ids: ["acc-1"], media: [{ asset_id: FOREIGN }] });
  assert.equal(res.statusCode, 400, res.body);
  res = await call("POST", { client_id: CLIENT, content: "x", content_type: "post", account_ids: ["acc-1"], media: [{ asset_id: REVIEW }] });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(writes.length, before, "rejected attachments must not write posts or publications");

  // 5. Updating and submitting a draft keep the asset reference.
  res = await call("PATCH", { action: "update_draft", post_id: DRAFT, content: "edited", media: [{ asset_id: IMG }] });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(lastPostWrite().body.media[0].asset_id, IMG);
  res = await call("PATCH", { action: "submit_draft", post_id: DRAFT, content: "edited", account_ids: ["acc-1"], media: [{ asset_id: VID }] });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(lastPostWrite().body.media[0].asset_id, VID);
  assert.equal(lastPostWrite().body.media[0].url, undefined, "no expiring URL is stored on the post");
  assert.equal(rpcSubmissions.length, 1, "draft submission goes through the atomic RPC");
  assert.equal(rpcSubmissions[0].p_media[0].asset_id, VID, "atomic submission stores the Creative Studio reference");

  // 5b. Same submission when the atomic RPC is not available yet (404) uses the rollback-safe fallback PATCH.
  const baseFetch = global.fetch;
  global.fetch = async (input, options = {}) => String(input).includes("/rest/v1/rpc/aivanta_submit_marketing_draft")
    ? jsonResponse({ message: "Not found" }, 404) : baseFetch(input, options);
  try {
    res = await call("PATCH", { action: "submit_draft", post_id: DRAFT, content: "edited", account_ids: ["acc-1"], media: [{ asset_id: IMG }] });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(lastPostWrite().method, "PATCH");
    assert.equal(lastPostWrite().body.media[0].asset_id, IMG);
    assert.equal(lastPostWrite().body.media[0].url, undefined);
  } finally { global.fetch = baseFetch; }

  // 6. Direct create accepts an approved asset of this client.
  res = await call("POST", { client_id: CLIENT, content: "Direct", content_type: "post", account_ids: ["acc-1"], media: [{ asset_id: IMG }] });
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(lastPostWrite().body.media[0].source, "creative_studio");

  // 7. Listing posts adds a preview link for attached assets of this client only.
  draftMedia = [{ source: "creative_studio", asset_id: IMG, type: "image" }, { url: "https://cdn.example.com/a.png", type: "image" }];
  res = await call("GET", null, { client_id: CLIENT });
  assert.equal(res.statusCode, 200, res.body);
  const listed = JSON.parse(res.body).posts[0].media;
  assert.match(listed[0].preview_url, /^https:\/\/avzwtwbwzbzsbaknpoxm\.supabase\.co\/storage\/v1\/object\/sign\/aivanta-creative-assets\/11111111-1111-4111-8111-111111111111\/img\.png\?token=fresh$/);
  assert.equal(listed[0].asset_status, "approved");
  assert.deepEqual(listed[1], draftMedia[1]);

  // 8. Worker signs the asset at delivery and sends that URL to the provider.
  const crypto = require("node:crypto");
  const key = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY, "base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify({ bot_token: "bot", chat_id: "@chan" })), cipher.final()]);
  const ciphertext = ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), enc.toString("base64")].join(".");
  claimedJobs = [{ publication_id: "pub-1", client_id: CLIENT, post_id: DRAFT, social_account_id: "acc-1", platform: "telegram", attempt_number: 1, lease_token: "lease", content: "Hi", title: "", content_type: "post", platform_variant: {}, media: [{ source: "creative_studio", asset_id: IMG, type: "image", url: "https://expired.example/old-signed-link" }], external_account_id: "@chan", credentials_ciphertext: ciphertext }];
  res = await worker.handler();
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).results[0].status, "published", res.body);
  assert.equal(providerCalls.length, 1);
  assert.match(providerCalls[0].url, /sendPhoto$/);
  assert.match(providerCalls[0].body.photo, /\/object\/sign\/aivanta-creative-assets\/11111111-1111-4111-8111-111111111111\/img\.png\?token=fresh$/);
  assert.notEqual(providerCalls[0].body.photo, "https://expired.example/old-signed-link", "worker must never reuse a stale signed URL saved with a creative reference");
  assert.equal(signedRequests.at(-1).body.expiresIn, 6 * 60 * 60, "worker must mint a fresh six-hour signed URL at delivery time");

  // 9. Worker refuses media that is no longer approved, or belongs to another client, before contacting the provider.
  for (const assetId of [REVIEW, FOREIGN]) {
    claimedJobs[0].media = [{ source: "creative_studio", asset_id: assetId, type: "image" }];
    writes.length = 0;
    res = await worker.handler();
    const result = JSON.parse(res.body).results[0];
    assert.equal(result.status, "failed", JSON.stringify(result));
    const finishPatch = writes.find(w => w.table === "marketing_posts");
    assert.equal(providerCalls.length, 1, "provider must not be called for unavailable media");
    void finishPatch;
  }

  // 10. Worker leaves manual URLs untouched.
  claimedJobs[0].media = manual;
  res = await worker.handler();
  assert.equal(JSON.parse(res.body).results[0].status, "published", res.body);
  assert.equal(providerCalls.length, 2);
  assert.equal(providerCalls[1].body.video, manual[0].url);

  console.log("Creative Studio media attachment tests passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
