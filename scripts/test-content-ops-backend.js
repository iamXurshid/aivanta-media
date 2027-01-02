"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const mediaLib = require("../netlify/functions/media-library");
const contentOps = require("../netlify/functions/content-ops");

// Load the browser helper in an isolated VM to verify timezone conversions without a browser.
const browserContext = { window: {}, Intl, Date, URLSearchParams };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../content-ops-shared.js"), "utf8"), browserContext);
const contentOpsClient = browserContext.window.AIVANTA_CO;
assert.equal(contentOpsClient.localDateTimeToIso("2027-01-02", "10:00", "Asia/Tashkent"), "2027-01-02T05:00:00.000Z");
assert.equal(contentOpsClient.timeKeyInTz("2027-01-02T05:00:00.000Z", "Asia/Tashkent"), "10:00");
assert.equal(contentOpsClient.localDateTimeToIso("2027-01-02", "10:00", "Europe/London"), "2027-01-02T10:00:00.000Z");

const CLIENT_A = "c1110000-0000-0000-0000-000000000001";
const CLIENT_B = "c2220000-0000-0000-0000-000000000002";
const WS_A = "aaaa0000-0000-0000-0000-000000000001";
const WS_B = "bbbb0000-0000-0000-0000-000000000002";
const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_VIEWER = "33333333-3333-3333-3333-333333333333";
const ASSET_A = "a1110000-0000-0000-0000-000000000001";
const POST_A1 = "e1110000-0000-0000-0000-000000000001";
const POST_A2 = "e1110000-0000-0000-0000-000000000002";
const PLAN_A1 = "d1110000-0000-0000-0000-000000000001";

async function run() {
  // 1. Upload validation unit checks
  const badPath = mediaLib._internals.validateUploadInput(CLIENT_A, {
    storage_path: CLIENT_B + "/evil.png", mime_type: "image/png", file_size_bytes: 100
  });
  assert.ok(badPath.error, "must reject cross-client storage_path");

  const traversal = mediaLib._internals.validateUploadInput(CLIENT_A, {
    storage_path: CLIENT_A + "/../secret.png", mime_type: "image/png", file_size_bytes: 100
  });
  assert.ok(traversal.error, "must reject path traversal");

  const badMime = mediaLib._internals.validateUploadInput(CLIENT_A, {
    storage_path: CLIENT_A + "/shell.exe", mime_type: "application/x-msdownload", file_size_bytes: 100
  });
  assert.ok(badMime.error, "must reject disallowed MIME");

  const tooLarge = mediaLib._internals.validateUploadInput(CLIENT_A, {
    storage_path: CLIENT_A + "/huge.png", mime_type: "image/png", file_size_bytes: 25 * 1024 * 1024
  });
  assert.ok(tooLarge.error, "must reject image > 20 MB");

  const validUpload = mediaLib._internals.validateUploadInput(CLIENT_A, {
    storage_path: CLIENT_A + "/photo.webp", mime_type: "image/webp", file_size_bytes: 512000, width: 1080, height: 1350
  });
  assert.equal(validUpload.ok, true);

  // 2. Mock Supabase REST store for integration tests
  const db = {
    workspace_clients: [
      { id: CLIENT_A, workspace_id: WS_A, name: "Client A", timezone: "Asia/Tashkent" },
      { id: CLIENT_B, workspace_id: WS_B, name: "Client B", timezone: "UTC" }
    ],
    workspace_members: [
      { workspace_id: WS_A, user_id: USER_A, role: "owner" },
      { workspace_id: WS_A, user_id: USER_VIEWER, role: "viewer" }
    ],
    media_folders: [],
    brand_assets: [
      { id: ASSET_A, client_id: CLIENT_A, asset_type: "product_image", title: "Hero", status: "approved", storage_path: CLIENT_A + "/hero.png", provider: "user_upload", mime_type: "image/png", file_size_bytes: 102400, tags: ["launch"], is_favorite: true, metadata: {}, created_at: "2027-01-01T00:00:00Z" }
    ],
    marketing_posts: [
      { id: POST_A1, client_id: CLIENT_A, title: "Launch Post", content: "Hello", media: [], platform_variants: {}, content_type: "post", status: "draft", approval_status: "pending", scheduled_at: null, hashtags: ["#aivanta"], target_platforms: ["instagram"], created_at: "2027-01-01T01:00:00Z", updated_at: "2027-01-01T01:00:00Z" },
      { id: POST_A2, client_id: CLIENT_A, title: "Reel Idea", content: "Watch", media: [], platform_variants: {}, content_type: "reel", status: "scheduled", approval_status: "approved", scheduled_at: "2027-01-05T10:00:00Z", hashtags: ["#reel"], target_platforms: ["instagram", "tiktok"], created_at: "2027-01-01T02:00:00Z", updated_at: "2027-01-01T02:00:00Z" }
    ],
    marketing_publications: [],
    marketing_publication_attempts: [],
    social_accounts: [{ id: "acc-1", client_id: CLIENT_A, platform: "instagram", account_name: "@aivanta", status: "connected" }],
    content_plans: []
  };

  function mockRest(pathStr, opts = {}) {
    const [table, qs = ""] = pathStr.split("?");
    const params = new URLSearchParams(qs);
    const method = (opts.method || "GET").toUpperCase();
    const rows = db[table] || [];

    function matches(row) {
      for (const [k, v] of params.entries()) {
        if (["select", "order", "limit"].includes(k)) continue;
        if (v.startsWith("eq.")) {
          if (String(row[k]) !== v.slice(3)) return false;
        } else if (v.startsWith("in.(") && v.endsWith(")")) {
          const set = new Set(v.slice(4, -1).split(","));
          if (!set.has(String(row[k]))) return false;
        }
      }
      return true;
    }

    if (method === "GET") return Promise.resolve(rows.filter(matches));
    if (method === "POST") {
      const body = JSON.parse(opts.body);
      const item = { id: body.id || (table === "content_plans" ? PLAN_A1 : "99990000-0000-0000-0000-00000000000" + (rows.length + 1)), ...body, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      rows.push(item);
      return Promise.resolve([item]);
    }
    if (method === "PATCH") {
      const patch = JSON.parse(opts.body);
      const hit = rows.filter(matches);
      hit.forEach(r => Object.assign(r, patch));
      return Promise.resolve(hit);
    }
    if (method === "DELETE") {
      const keep = rows.filter(r => !matches(r));
      db[table] = keep;
      return Promise.resolve([]);
    }
    return Promise.resolve([]);
  }

  let currentUser = USER_A;
  const commonDeps = {
    authenticate: async () => ({ user: { id: currentUser } }),
    rest: mockRest,
    audit: async () => {},
    fetchImpl: async (url, opts = {}) => {
      if (opts.method === "HEAD") return new Response(null, { status: 200, headers: { "content-length": "5242880" } });
      if (opts.method === "GET") return new Response(Buffer.from("\0\0\0\x18ftypmp42\0\0\0\0", "latin1"), { status: 200 });
      return { ok: true, json: async () => ({ signedURL: "/object/sign/aivanta-creative-assets/signed?token=mock" }) };
    },
    supabaseUrl: "https://mock.supabase.co",
    serviceKey: "mock-key"
  };

  const mediaHandler = mediaLib._internals.createHandler(commonDeps);
  const opsHandler = contentOps._internals.createHandler({
    ...commonDeps,
    aiPlanGenerator: async (prompt, ctx) => ({
      provider: "mock_ai",
      items: contentOps._internals.buildDeterministicPlanItems(prompt, ctx.period_type, ctx.start_date, ctx.end_date, ctx.platform_targets, ctx.topics)
    })
  });

  // AI provider response normalization must preserve valid calendar dates/times
  // and safely clamp invalid/out-of-range values without making paid provider calls.
  const normalizedPlanItems = contentOps._internals.normalizeGeneratedPlanItems([
    { scheduled_date: "2027-01-06", scheduled_time: "18:45", platform: "youtube", content_type: "short", title: "Valid slot" },
    { scheduled_date: "2027-99-99", scheduled_time: "25:70", platform: "unknown", content_type: "unknown", title: "Invalid slot" },
    { scheduled_date: "2027-01-11", scheduled_time: "9:30", platform: "instagram", content_type: "post", title: "Out of range" }
  ], { start_date: "2027-01-04", end_date: "2027-01-10" });
  assert.equal(normalizedPlanItems[0].scheduled_date, "2027-01-06");
  assert.equal(normalizedPlanItems[0].scheduled_time, "18:45");
  assert.equal(normalizedPlanItems[0].platform, "youtube");
  assert.equal(normalizedPlanItems[1].scheduled_date, "2027-01-04");
  assert.equal(normalizedPlanItems[1].scheduled_time, "10:00");
  assert.equal(normalizedPlanItems[1].platform, "instagram");
  assert.equal(normalizedPlanItems[2].scheduled_date, "2027-01-04");
  assert.equal(normalizedPlanItems[2].scheduled_time, "10:00");


  // 3. Workspace isolation: User A cannot access Client B
  const deniedMedia = await mediaHandler({ httpMethod: "GET", queryStringParameters: { client_id: CLIENT_B } });
  assert.equal(deniedMedia.statusCode, 403, "User A must get 403 on Client B media");

  const deniedOps = await opsHandler({ httpMethod: "GET", queryStringParameters: { client_id: CLIENT_B, view: "overview" } });
  assert.equal(deniedOps.statusCode, 403, "User A must get 403 on Client B content ops");

  // 4. Role-based permission: Viewer can read, cannot write
  currentUser = USER_VIEWER;
  const viewerRead = await mediaHandler({ httpMethod: "GET", queryStringParameters: { client_id: CLIENT_A } });
  assert.equal(viewerRead.statusCode, 200);
  const viewerWrite = await mediaHandler({ httpMethod: "POST", body: JSON.stringify({ client_id: CLIENT_A, action: "rename", asset_id: ASSET_A, title: "Hacked" }) });
  assert.equal(viewerWrite.statusCode, 403, "Viewer role must be denied write access");
  currentUser = USER_A;

  // 5. Media Library CRUD: upload register, rename, duplicate, folder, bulk_download, delete
  const regRes = await mediaHandler({
    httpMethod: "POST",
    body: JSON.stringify({ client_id: CLIENT_A, action: "register_upload", storage_path: CLIENT_A + "/clip.mp4", mime_type: "video/mp4", file_size_bytes: 5242880, width: 1080, height: 1920, duration_seconds: 15.5, tags: ["reel", "promo"] })
  });
  assert.equal(regRes.statusCode, 201);
  const newAsset = JSON.parse(regRes.body).asset;
  assert.equal(newAsset.media_kind, "user_video");

  const dupRes = await mediaHandler({
    httpMethod: "POST",
    body: JSON.stringify({ client_id: CLIENT_A, action: "duplicate", asset_id: ASSET_A })
  });
  assert.equal(dupRes.statusCode, 201);

  const dlRes = await mediaHandler({
    httpMethod: "POST",
    body: JSON.stringify({ client_id: CLIENT_A, action: "bulk_download", asset_ids: [ASSET_A] })
  });
  assert.equal(dlRes.statusCode, 200);
  assert.equal(JSON.parse(dlRes.body).downloads.length, 1);

  // Draft status must remain draft even when a future date is present.
  const scheduledDraftRes = await opsHandler({
    httpMethod: "POST",
    body: JSON.stringify({
      client_id: CLIENT_A,
      action: "create_post",
      title: "Scheduled draft regression",
      content: "Must remain a draft",
      status: "draft",
      scheduled_at: "2027-01-08T14:00:00.000Z",
      target_platforms: ["instagram"]
    })
  });
  assert.equal(scheduledDraftRes.statusCode, 201);
  assert.equal(JSON.parse(scheduledDraftRes.body).post.status, "draft",
    "A draft must not be promoted to scheduled just because scheduled_at is set");
  // Keep the fixture count stable for the overview aggregation assertions below.
  db.marketing_posts = db.marketing_posts.filter(p => p.title !== "Scheduled draft regression");

  // 6. Content Ops: reschedule, duplicate, bulk operations
  const reschedRes = await opsHandler({
    httpMethod: "POST",
    body: JSON.stringify({ client_id: CLIENT_A, action: "reschedule_post", post_id: POST_A1, scheduled_at: "2027-01-08T14:00:00Z" })
  });
  assert.equal(reschedRes.statusCode, 200);
  assert.equal(JSON.parse(reschedRes.body).post.status, "scheduled");

  const bulkPlatRes = await opsHandler({
    httpMethod: "POST",
    body: JSON.stringify({ client_id: CLIENT_A, action: "bulk_platforms", post_ids: [POST_A1, POST_A2], mode: "add", platforms: ["telegram"] })
  });
  assert.equal(bulkPlatRes.statusCode, 200);
  assert.equal(JSON.parse(bulkPlatRes.body).affected_count, 2);

  // Empty content plans must be rejected rather than approved with zero posts.
  const emptyPlanRes = await opsHandler({
    httpMethod: "POST",
    body: JSON.stringify({
      client_id: CLIENT_A,
      action: "create_plan",
      period_type: "weekly",
      start_date: "2027-01-04",
      end_date: "2027-01-10",
      title: "Empty plan regression",
      plan_items: []
    })
  });
  assert.equal(emptyPlanRes.statusCode, 400);
  assert.match(JSON.parse(emptyPlanRes.body).error, /at least one post/i);

  // 7. AI Content Planning (mocked, NO paid calls, draft only until approved!)
  const aiPlanRes = await opsHandler({
    httpMethod: "POST",
    body: JSON.stringify({
      client_id: CLIENT_A,
      action: "generate_ai_plan",
      period_type: "weekly",
      start_date: "2027-01-04",
      end_date: "2027-01-10",
      prompt: "Keyingi hafta Instagram uchun 5 ta post va 3 ta Reel rejalashtir"
    })
  });
  assert.equal(aiPlanRes.statusCode, 201);
  const aiPlan = JSON.parse(aiPlanRes.body).plan;
  assert.equal(aiPlan.status, "draft", "AI plan must be saved as draft, never auto-published");
  assert.equal(aiPlan.plan_items.length, 8, "Expected 5 posts + 3 Reels = 8 plan items");

  // Approve plan → materializes draft posts
  const approveRes = await opsHandler({
    httpMethod: "POST",
    body: JSON.stringify({ client_id: CLIENT_A, action: "approve_plan", plan_id: aiPlan.id, create_drafts: true, schedule_items: false })
  });
  assert.equal(approveRes.statusCode, 200);
  const approved = JSON.parse(approveRes.body);
  assert.equal(approved.plan.status, "approved");
  assert.equal(approved.created_posts.length, 8);
  assert.ok(approved.created_posts.every(p => p.status === "draft"), "Approved plan items should default to draft");

  // 8. Dashboard Overview real DB aggregation
  const ovRes = await opsHandler({ httpMethod: "GET", queryStringParameters: { client_id: CLIENT_A, view: "overview" } });
  assert.equal(ovRes.statusCode, 200);
  const ov = JSON.parse(ovRes.body);
  assert.equal(ov.counts.total_content, 10);
  assert.equal(ov.counts.scheduled, 2);
  assert.equal(ov.counts.drafts, 8);
  assert.equal(ov.client_timezone, "Asia/Tashkent");
  assert.ok(ov.this_week_plan && ov.this_week_plan.id === aiPlan.id);

  // 9. Timezone validation
  const badTz = await opsHandler({ httpMethod: "POST", body: JSON.stringify({ client_id: CLIENT_A, action: "update_timezone", timezone: "Mars/Olympus" }) });
  assert.equal(badTz.statusCode, 400);
  const goodTz = await opsHandler({ httpMethod: "POST", body: JSON.stringify({ client_id: CLIENT_A, action: "update_timezone", timezone: "Europe/London" }) });
  assert.equal(goodTz.statusCode, 200);

  console.log("PASS: All 9 Content Operations Center backend unit & integration test groups passed (Media Library, Content Management, Calendar reschedule, Bulk Ops, AI Content Planning, Dashboard Overview, Workspace Isolation, RBAC, Timezone).");
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
