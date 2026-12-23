"use strict";

// Executed behavior tests for social publishing gaps: bounded automatic retry,
// Threads media readiness wait, X and LinkedIn media upload, and Meta refresh
// error classification. Supabase and every provider API are mocked; nothing is
// sent to a real platform.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const key = crypto.randomBytes(32);
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = key.toString("base64");
process.env.AIVANTA_MEDIA_HOSTS = "cdn.aivanta.test";
process.env.AIVANTA_PUBLISH_POLL_MS = "1";
process.env.LINKEDIN_API_VERSION = "202611";

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

function reply(body, status = 200, headers = {}) {
  return new Response(body === null ? null : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body), {
    status, headers: { "content-type": "application/json", ...headers }
  });
}

function parseBody(body) {
  if (!body) return null;
  if (typeof body === "string") { try { return JSON.parse(body); } catch { return body; } }
  if (body instanceof URLSearchParams) return Object.fromEntries(body.entries());
  return body;
}

const baseJob = {
  publication_id: "pub-1", client_id: "client-1", post_id: "post-1", social_account_id: "acct-1",
  platform: "telegram", attempt_number: 1, lease_token: "lease-1", content: "Launch post", title: "Launch",
  content_type: "post", platform_variant: {}, media: [], external_account_id: "ext-1", account_name: "Test"
};

async function runWorker({ job = {}, account = {}, provider }) {
  const calls = [];
  const fullJob = { ...baseJob, ...job };
  const accountRow = {
    id: "acct-1", client_id: "client-1", platform: fullJob.platform, status: "connected", auth_method: "oauth",
    access_token_ciphertext: encrypt({ access_token: "tok", user_id: "u1", scope: "tweet.read tweet.write users.read" }),
    refresh_token_ciphertext: null, token_expires_at: null, refresh_expires_at: null, ...account
  };
  global.fetch = async (input, options = {}) => {
    const url = String(input);
    const method = options.method || "GET";
    calls.push({ url, method, body: parseBody(options.body), headers: options.headers || {} });
    if (url.includes("/rest/v1/rpc/aivanta_claim_marketing_publications")) return reply([fullJob]);
    if (url.includes("/rest/v1/workspace_clients?")) return reply([{ id: "client-1", status: "active", approval_required: false }]);
    if (url.includes("/rest/v1/marketing_posts?id=eq.post-1&client_id=eq.client-1")) return reply([{ id: "post-1", status: "approved", approval_status: "not_required" }]);
    if (url.includes("/rest/v1/social_accounts?") && method === "GET") return reply([accountRow]);
    if (url.includes("/rest/v1/marketing_publications?post_id=eq.post-1&status=not.eq.published")) return reply([]);
    if (url.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) {
      return reply({ code: "PGRST202", message: "Could not find the function public.aivanta_claim_account_refresh in the schema cache" }, 404);
    }
    if (url.includes("/rest/v1/")) return reply([]);
    const handled = await provider(url, method, options);
    if (handled) return handled;
    throw new Error("Unexpected fetch: " + method + " " + url);
  };
  for (const mod of ["../netlify/functions/marketing-publish-worker.js", "../netlify/functions/_shared/aivanta.js", "../netlify/functions/_shared/oauth-token-refresh.js"]) {
    delete require.cache[require.resolve(mod)];
  }
  const worker = require("../netlify/functions/marketing-publish-worker.js");
  const response = await worker.handler();
  const publicationPatch = calls.find(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_publications?id=eq.pub-1"));
  const attemptPatch = calls.find(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_publication_attempts?"));
  const accountPatch = calls.find(c => c.method === "PATCH" && c.url.includes("/rest/v1/social_accounts?"));
  return { response, body: JSON.parse(response.body), calls, publicationPatch, attemptPatch, accountPatch };
}

const passed = [];
function ok(name) { passed.push(name); console.log("  ok - " + name); }

async function retryTests() {
  // Temporary token refresh failure (nothing sent to the platform) is re-queued with backoff.
  let r = await runWorker({
    job: { platform: "x", attempt_number: 1 },
    account: { token_expires_at: new Date(Date.now() - 60000).toISOString(), refresh_token_ciphertext: encrypt({ refresh_token: "r" }) },
    provider: async (url) => {
      if (url === "https://api.x.com/2/oauth2/token") return reply({ error: "temporarily_unavailable" }, 503);
      throw new Error("Provider must not be called: " + url);
    }
  });
  assert.equal(r.publicationPatch.body.status, "queued");
  assert.ok(Date.parse(r.publicationPatch.body.next_attempt_at) > Date.now() + 60000, "retry must be delayed");
  assert.equal(r.attemptPatch.body.outcome, "failed", "attempt outcome must satisfy the DB check constraint");
  assert.equal(r.body.results[0].status, "retry_scheduled");
  assert.ok(!r.calls.some(c => c.url.startsWith("https://api.x.com/2/tweets")));
  ok("temporary refresh failure on attempt 1 is re-queued with a delay");

  // Same failure on the last allowed attempt becomes a definite failure.
  r = await runWorker({
    job: { platform: "x", attempt_number: 3 },
    account: { token_expires_at: new Date(Date.now() - 60000).toISOString(), refresh_token_ciphertext: encrypt({ refresh_token: "r" }) },
    provider: async (url) => {
      if (url === "https://api.x.com/2/oauth2/token") return reply({ error: "temporarily_unavailable" }, 503);
      throw new Error("Provider must not be called: " + url);
    }
  });
  assert.equal(r.publicationPatch.body.status, "failed");
  assert.match(r.publicationPatch.body.last_error_message, /Automatic retries exhausted after 3 attempts/);
  assert.equal(r.body.results[0].status, "failed");
  ok("temporary failure stops retrying at the attempt limit");

  // Rate limit is a definite rejection: safe to retry.
  r = await runWorker({
    job: { platform: "x", attempt_number: 2 },
    provider: async (url) => url === "https://api.x.com/2/tweets" ? reply({ title: "Too Many Requests" }, 429) : null
  });
  assert.equal(r.publicationPatch.body.status, "queued");
  const delay = Date.parse(r.publicationPatch.body.next_attempt_at) - Date.now();
  assert.ok(delay > 8 * 60000 && delay <= 10 * 60000 + 5000, "second retry uses the longer backoff, got " + delay);
  ok("HTTP 429 is retried with a longer backoff");

  // Permanent rejection is not retried.
  r = await runWorker({
    job: { platform: "x" },
    provider: async (url) => url === "https://api.x.com/2/tweets" ? reply({ detail: "Duplicate content" }, 400) : null
  });
  assert.equal(r.publicationPatch.body.status, "failed");
  ok("permanent 4xx rejection is not retried");

  // Server error on the publish call has an unclear outcome: review, never auto-retry.
  r = await runWorker({
    job: { platform: "x" },
    provider: async (url) => url === "https://api.x.com/2/tweets" ? reply({ title: "Server error" }, 503) : null
  });
  assert.equal(r.publicationPatch.body.status, "review_required");
  assert.equal(r.publicationPatch.body.next_attempt_at, null);
  ok("5xx on the publish call goes to review_required, not retry");

  // Network failure during the publish call: unclear outcome.
  r = await runWorker({
    job: { platform: "x" },
    provider: async (url) => { if (url === "https://api.x.com/2/tweets") throw new TypeError("fetch failed"); return null; }
  });
  assert.equal(r.publicationPatch.body.status, "review_required");
  ok("network failure during publish goes to review_required");

  // 401 is never retried and still marks the account for reconnection.
  r = await runWorker({
    job: { platform: "x" },
    provider: async (url) => url === "https://api.x.com/2/tweets" ? reply({ title: "Unauthorized" }, 401) : null
  });
  assert.equal(r.publicationPatch.body.status, "failed");
  assert.equal(r.accountPatch.body.status, "reauthorization_required");
  ok("401 is not retried and marks reauthorization_required");
}

async function threadsTests() {
  const threadsAccount = { access_token_ciphertext: encrypt({ access_token: "th", user_id: "th-user" }) };
  const media = [{ url: "https://cdn.aivanta.test/a.jpg", type: "image" }];

  let checks = 0;
  let r = await runWorker({
    job: { platform: "threads", media }, account: threadsAccount,
    provider: async (url, method) => {
      if (url.endsWith("/th-user/threads") && method === "POST") return reply({ id: "container-1" });
      if (url.includes("/container-1?fields=status")) { checks++; return reply({ status: checks < 3 ? "IN_PROGRESS" : "FINISHED" }); }
      if (url.endsWith("/th-user/threads_publish")) return reply({ id: "th-post-1" });
      if (url.includes("/th-post-1?fields=id,permalink")) return reply({ id: "th-post-1", permalink: "https://www.threads.net/p/1" });
      return null;
    }
  });
  assert.equal(r.publicationPatch.body.status, "published");
  const publishIndex = r.calls.findIndex(c => c.url.endsWith("/threads_publish"));
  const lastCheck = r.calls.map(c => c.url.includes("fields=status")).lastIndexOf(true);
  assert.equal(checks, 3);
  assert.ok(lastCheck < publishIndex, "status must be checked before publishing");
  ok("Threads waits for FINISHED before publishing media");

  checks = 0;
  r = await runWorker({
    job: { platform: "threads", media }, account: threadsAccount,
    provider: async (url, method) => {
      if (url.endsWith("/th-user/threads") && method === "POST") return reply({ id: "container-2" });
      if (url.includes("/container-2?fields=status")) { checks++; return reply({ status: "IN_PROGRESS" }); }
      if (url.endsWith("/threads_publish")) throw new Error("must not publish while processing");
      return null;
    }
  });
  assert.equal(checks, 10, "bounded wait");
  assert.equal(r.publicationPatch.body.status, "queued", "not published, so a bounded retry is safe");
  assert.equal(r.publicationPatch.body.last_error_code, "THREADS_MEDIA_NOT_READY");
  ok("Threads never publishes media that is still processing; timeout schedules a bounded retry");

  r = await runWorker({
    job: { platform: "threads", media }, account: threadsAccount,
    provider: async (url, method) => {
      if (url.endsWith("/th-user/threads") && method === "POST") return reply({ id: "container-3" });
      if (url.includes("/container-3?fields=status")) return reply({ status: "ERROR", error_message: "bad media" });
      if (url.endsWith("/threads_publish")) throw new Error("must not publish failed media");
      return null;
    }
  });
  assert.equal(r.publicationPatch.body.status, "failed");
  ok("Threads container ERROR fails without publishing or retrying");

  r = await runWorker({
    job: { platform: "threads" }, account: threadsAccount,
    provider: async (url, method) => {
      if (url.endsWith("/th-user/threads") && method === "POST") return reply({ id: "container-4" });
      if (url.includes("fields=status")) throw new Error("text posts do not need a status wait");
      if (url.endsWith("/threads_publish")) return reply({ id: "th-post-4" });
      if (url.includes("/th-post-4?fields")) return reply({});
      return null;
    }
  });
  assert.equal(r.publicationPatch.body.status, "published");
  ok("Threads text posts publish without a media wait");
}

async function xMediaTests() {
  const withMedia = { access_token_ciphertext: encrypt({ access_token: "tok", scope: "tweet.read tweet.write users.read media.write offline.access" }) };
  const image = [{ url: "https://cdn.aivanta.test/a.png", type: "image", mime_type: "image/png" }];

  let r = await runWorker({
    job: { platform: "x", media: image }, account: withMedia,
    provider: async (url, method, options) => {
      if (url === "https://cdn.aivanta.test/a.png") return reply(Buffer.from("png-bytes"), 200, { "content-type": "image/png" });
      if (url === "https://api.x.com/2/media/upload") {
        const body = JSON.parse(options.body);
        assert.equal(body.media_category, "tweet_image");
        assert.equal(Buffer.from(body.media, "base64").toString(), "png-bytes");
        return reply({ data: { id: "m-1" } });
      }
      if (url === "https://api.x.com/2/tweets") {
        assert.deepEqual(JSON.parse(options.body).media, { media_ids: ["m-1"] });
        return reply({ data: { id: "x-1" } });
      }
      return null;
    }
  });
  assert.equal(r.publicationPatch.body.status, "published", JSON.stringify(r.publicationPatch.body));
  ok("X uploads an image and attaches its media ID to the post");

  r = await runWorker({
    job: { platform: "x", media: image },
    provider: async (url) => { if (url.startsWith("https://api.x.com") || url.startsWith("https://cdn")) throw new Error("must not call " + url); return null; }
  });
  assert.equal(r.publicationPatch.body.status, "failed");
  assert.match(r.publicationPatch.body.last_error_message, /media permission/);
  ok("X refuses media when the connection lacks the media scope");

  let statusChecks = 0;
  r = await runWorker({
    job: { platform: "x", media: [{ url: "https://cdn.aivanta.test/v.mp4", type: "video", mime_type: "video/mp4" }] }, account: withMedia,
    provider: async (url, method) => {
      if (url === "https://cdn.aivanta.test/v.mp4") return reply(Buffer.alloc(1024, 1), 200, { "content-type": "video/mp4" });
      if (url === "https://api.x.com/2/media/upload/initialize") return reply({ data: { id: "v-1" } });
      if (url === "https://api.x.com/2/media/upload/v-1/append") return reply(null, 204);
      if (url === "https://api.x.com/2/media/upload/v-1/finalize") return reply({ data: { id: "v-1", processing_info: { state: "pending", check_after_secs: 1 } } });
      if (url.startsWith("https://api.x.com/2/media/upload?command=STATUS")) { statusChecks++; return reply({ data: { processing_info: { state: statusChecks < 2 ? "in_progress" : "succeeded" } } }); }
      if (url === "https://api.x.com/2/tweets") return reply({ data: { id: "x-2" } });
      return null;
    }
  });
  assert.equal(r.publicationPatch.body.status, "published", JSON.stringify(r.publicationPatch.body));
  assert.equal(statusChecks, 2);
  ok("X uploads a video in chunks and waits for processing before posting");

  r = await runWorker({
    job: { platform: "x", media: image }, account: withMedia,
    provider: async (url) => {
      if (url === "https://cdn.aivanta.test/a.png") return reply(Buffer.from("png"), 200, { "content-type": "image/png" });
      if (url === "https://api.x.com/2/media/upload") return reply({ title: "Internal" }, 500);
      if (url === "https://api.x.com/2/tweets") throw new Error("must not post after failed upload");
      return null;
    }
  });
  assert.equal(r.publicationPatch.body.status, "queued", "upload failure happens before posting, so retry is safe");
  ok("X media upload 5xx is retried because no post was created");

  r = await runWorker({
    job: { platform: "x", media: [{ url: "https://evil.test/a.png", type: "image" }] }, account: withMedia,
    provider: async (url) => { if (!url.includes("supabase.test")) throw new Error("must not fetch " + url); return null; }
  });
  assert.equal(r.publicationPatch.body.status, "failed");
  assert.match(r.publicationPatch.body.last_error_message, /allowlisted/);
  ok("X media download refuses hosts that are not allowlisted");
}

async function linkedinTests() {
  const li = { access_token_ciphertext: encrypt({ access_token: "li", user_id: "member-1" }) };
  const image = [{ url: "https://cdn.aivanta.test/a.jpg", type: "image", mime_type: "image/jpeg", title: "Alt" }];
  let r = await runWorker({
    job: { platform: "linkedin", media: image }, account: li,
    provider: async (url, method, options) => {
      if (url === "https://cdn.aivanta.test/a.jpg") return reply(Buffer.from("jpg"), 200, { "content-type": "image/jpeg" });
      if (url === "https://api.linkedin.com/rest/images?action=initializeUpload") {
        assert.equal(JSON.parse(options.body).initializeUploadRequest.owner, "urn:li:person:member-1");
        return reply({ value: { uploadUrl: "https://www.linkedin.com/dms-uploads/abc", image: "urn:li:image:abc" } });
      }
      if (url === "https://www.linkedin.com/dms-uploads/abc") { assert.equal(method, "PUT"); return reply(null, 201); }
      if (url === "https://api.linkedin.com/rest/posts") {
        assert.deepEqual(JSON.parse(options.body).content, { media: { id: "urn:li:image:abc", altText: "Alt" } });
        return reply(null, 201, { "x-restli-id": "urn:li:share:1" });
      }
      return null;
    }
  });
  assert.equal(r.publicationPatch.body.status, "published", JSON.stringify(r.publicationPatch.body));
  assert.equal(r.publicationPatch.body.external_post_id, "urn:li:share:1");
  ok("LinkedIn uploads an image and creates a post with the image URN");

  r = await runWorker({
    job: { platform: "linkedin", media: image }, account: li,
    provider: async (url) => {
      if (url === "https://cdn.aivanta.test/a.jpg") return reply(Buffer.from("jpg"), 200, { "content-type": "image/jpeg" });
      if (url.includes("initializeUpload")) return reply({ value: { uploadUrl: "https://attacker.test/upload", image: "urn:li:image:abc" } });
      throw new Error("must not upload to " + url);
    }
  });
  assert.equal(r.publicationPatch.body.status, "failed");
  assert.match(r.publicationPatch.body.last_error_message, /unexpected upload host/);
  ok("LinkedIn refuses an upload URL outside linkedin.com");

  r = await runWorker({
    job: { platform: "linkedin", media: [{ url: "https://cdn.aivanta.test/v.mp4", type: "video" }] }, account: li,
    provider: async () => null
  });
  assert.equal(r.publicationPatch.body.status, "failed");
  assert.match(r.publicationPatch.body.last_error_message, /video upload is not enabled/);
  ok("LinkedIn video is still refused with a clear message");

  r = await runWorker({ job: { platform: "linkedin" }, account: li, provider: async (url, method, options) => {
    if (url === "https://api.linkedin.com/rest/posts") { assert.equal(JSON.parse(options.body).content, undefined); return reply(null, 201, { "x-restli-id": "urn:li:share:2" }); }
    return null;
  } });
  assert.equal(r.publicationPatch.body.status, "published");
  ok("LinkedIn text-only posts are unchanged");
}

async function metaRefreshTests() {
  for (const mod of ["../netlify/functions/meta-token-refresh.js", "../netlify/functions/_shared/aivanta.js", "../netlify/functions/_shared/oauth-token-refresh.js"]) delete require.cache[require.resolve(mod)];
  const { isPermanentMetaRefreshFailure, ensureFreshAccountCredentials } = require("../netlify/functions/_shared/oauth-token-refresh.js");
  const meta = require("../netlify/functions/meta-token-refresh.js");

  assert.equal(isPermanentMetaRefreshFailure(400, { error: { code: 190, type: "OAuthException", message: "Invalid OAuth access token." } }), true);
  assert.equal(isPermanentMetaRefreshFailure(400, { error: { code: 4, message: "Application request limit reached" } }), false);
  assert.equal(isPermanentMetaRefreshFailure(400, { error: { code: 2, is_transient: true } }), false);
  assert.equal(isPermanentMetaRefreshFailure(500, { error: { code: 190 } }), false);
  assert.equal(isPermanentMetaRefreshFailure(429, {}), false);
  assert.equal(isPermanentMetaRefreshFailure(400, {}), false);
  assert.equal(isPermanentMetaRefreshFailure(400, { error: { code: 100, error_subcode: 463 } }), true);
  ok("Meta refresh classifier separates token failures from temporary errors");

  const scenarios = [
    { name: "temporary 400 rate limit", status: 400, body: { error: { code: 4, message: "limit" } }, expect: "temporary" },
    { name: "503", status: 503, body: {}, expect: "temporary" },
    { name: "invalid token 190", status: 400, body: { error: { code: 190, type: "OAuthException" } }, expect: "permanent" },
    { name: "success", status: 200, body: { access_token: "new", expires_in: 5184000 }, expect: "refreshed" }
  ];
  for (const s of scenarios) {
    const patches = [];
    global.fetch = async (input, options = {}) => {
      const url = String(input);
      if (url.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) return reply({ code: "PGRST202", message: "refresh lease RPC is not installed" }, 404);
      if (url.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") return reply([{ id: "ig-1", client_id: "c", access_token_ciphertext: encrypt({ access_token: "ig", login_type: "instagram_login" }), token_expires_at: new Date(Date.now() + 3 * 86400000).toISOString() }]);
      if (url.includes("/rest/v1/social_accounts?") && options.method === "PATCH") { patches.push(JSON.parse(options.body)); return reply([]); }
      if (url.startsWith("https://graph.instagram.com/refresh_access_token")) return reply(s.body, s.status);
      throw new Error("Unexpected " + url);
    };
    await meta.runWorker();
    if (s.expect === "temporary") {
      assert.equal(patches[0].status, undefined, s.name);
      assert.equal(patches[0].last_error_code, "META_TOKEN_REFRESH_TEMPORARY_FAILURE", s.name);
    } else if (s.expect === "permanent") {
      assert.equal(patches[0].status, "reauthorization_required", s.name);
    } else {
      assert.equal(patches[0].status, "connected", s.name);
    }
    ok("daily Meta refresh: " + s.name + " -> " + s.expect);
  }

  for (const [platform, host, grant] of [["threads", "graph.threads.net", "th_refresh_token"], ["instagram", "graph.instagram.com", "ig_refresh_token"]]) {
    for (const s of [
      { status: 400, body: { error: { code: 2, is_transient: true } }, permanent: false },
      { status: 400, body: { error: { code: 190, type: "OAuthException" } }, permanent: true }
    ]) {
      const patches = [];
      const row = { id: "a", client_id: "c", platform, status: "connected", auth_method: "oauth", access_token_ciphertext: encrypt({ access_token: "t", login_type: "instagram_login" }), refresh_token_ciphertext: null, token_expires_at: new Date(Date.now() - 60000).toISOString(), refresh_expires_at: null };
      global.fetch = async (input, options = {}) => {
        const url = String(input);
        if (url.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) return reply({ code: "PGRST202", message: "refresh lease RPC is not installed" }, 404);
        if (url.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") return reply([row]);
        if (url.includes("/rest/v1/social_accounts?")) { patches.push(JSON.parse(options.body)); return reply([]); }
        if (url.startsWith("https://" + host + "/refresh_access_token")) { assert.ok(url.includes(grant)); return reply(s.body, s.status); }
        throw new Error("Unexpected " + url);
      };
      await assert.rejects(() => ensureFreshAccountCredentials({ social_account_id: "a", client_id: "c", platform }), e => e.status === (s.permanent ? 401 : 424));
      assert.equal(patches[0].status, s.permanent ? "reauthorization_required" : undefined);
      ok("publish-time " + platform + " refresh HTTP " + s.status + " code " + s.body.error.code + " permanent=" + s.permanent);
    }
  }
}

(async () => {
  const original = global.fetch;
  try {
    await retryTests();
    await threadsTests();
    await xMediaTests();
    await linkedinTests();
    await metaRefreshTests();
  } finally {
    global.fetch = original;
  }
  console.log("Social publishing gaps behavior tests passed: " + passed.length);
})().catch(error => { console.error(error); process.exit(1); });
