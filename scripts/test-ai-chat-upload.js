"use strict";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const creative = require("../netlify/functions/creative-studio");
const chat = require("../netlify/functions/ai-chat");

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const FOREIGN_ASSET = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const BASE = process.env.SUPABASE_URL;

let role = "owner";
let publicBucket = false;
let objects = new Map();
let assets = new Map();
let posts = [];
let storageCalls = [];
let deleted = [];

function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}
global.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  if (url.origin !== BASE) throw new Error("Unexpected external request: " + url.origin);
  const method = options.method || "GET";
  if (url.pathname === "/auth/v1/user") return response({ id: "user-1" });

  if (url.pathname === "/storage/v1/bucket/aivanta-creative-assets") {
    storageCalls.push(method + " " + url.pathname);
    return response({ id: "aivanta-creative-assets", public: publicBucket });
  }
  if (url.pathname.startsWith("/storage/v1/object/sign/aivanta-creative-assets/")) {
    return response({ signedURL: "/object/sign/private-preview" });
  }
  if (url.pathname === "/storage/v1/object/aivanta-creative-assets" && method === "DELETE") {
    for (const p of JSON.parse(options.body).prefixes) { deleted.push(p); objects.delete(p); }
    return response([]);
  }
  const prefix = "/storage/v1/object/aivanta-creative-assets/";
  if (url.pathname.startsWith(prefix)) {
    const p = decodeURIComponent(url.pathname.slice(prefix.length));
    storageCalls.push(method + " " + p);
    const obj = objects.get(p);
    if (!obj) return new Response(null, { status: 404 });
    return new Response(method === "HEAD" ? null : obj.bytes, {
      status: method === "GET" ? 206 : 200,
      headers: { "content-type": obj.mime, "content-length": String(obj.size || obj.bytes.length) }
    });
  }

  if (url.pathname.startsWith("/rest/v1/")) {
    const table = url.pathname.slice("/rest/v1/".length);
    const q = url.searchParams;
    const eq = key => q.has(key) && q.get(key).startsWith("eq.") ? q.get(key).slice(3) : undefined;
    const matches = row => ["id", "client_id", "workspace_id", "storage_path"].every(k => eq(k) === undefined || String(row[k]) === eq(k));
    if (table === "workspace_clients") {
      return response([
        { id: CLIENT, workspace_id: "ws-1", name: "Brand", status: "active", brand_profile: {} },
        { id: OTHER, workspace_id: "ws-2", name: "Other", status: "active", brand_profile: {} }
      ].filter(matches));
    }
    if (table === "workspace_members") return response(eq("workspace_id") === "ws-1" ? [{ role }] : []);
    if (table === "audit_events") return response([{}]);
    if (table === "brand_assets") {
      if (method === "POST") {
        const data = JSON.parse(options.body);
        const id = "aaaaaaaa-aaaa-4aaa-8aaa-" + String(assets.size + 1).padStart(12, "0");
        const row = { ...data, id };
        assets.set(id, row);
        return response([row], 201);
      }
      if (method === "PATCH") {
        const rows = [...assets.values()].filter(matches);
        rows.forEach(row => Object.assign(row, JSON.parse(options.body)));
        return response(rows);
      }
      return response([...assets.values()].filter(matches));
    }
    if (table === "marketing_posts" && method === "POST") {
      const row = { id: "post-" + (posts.length + 1), ...JSON.parse(options.body) };
      posts.push(row);
      return response([row], 201);
    }
    return response([]);
  }
  throw new Error("Unexpected mocked request: " + url.pathname);
};

async function call(handler, body, authenticated = true, method = "POST") {
  const r = await handler({
    httpMethod: method,
    headers: authenticated ? { authorization: "Bearer user-token" } : {},
    body: JSON.stringify({ client_id: CLIENT, ...body })
  });
  return { status: r.statusCode, data: r.body ? JSON.parse(r.body) : null };
}
function declaration(overrides = {}) {
  return { mime_type: "image/png", size_bytes: PNG.length, ...overrides };
}
function store(p, overrides = {}) {
  objects.set(p, { bytes: PNG, mime: "image/png", ...overrides });
}
async function prepare() {
  const r = await call(creative.handler, { action: "prepare_media_upload", ...declaration() });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}

(async () => {
  for (const action of ["prepare_media_upload", "register_media_upload"]) {
    const r = await call(creative.handler, { action, ...declaration(), storage_path: CLIENT + "/uploads/a.png" }, false);
    assert.equal(r.status, 401, action + " requires authentication");
    const cross = await call(creative.handler, { action, client_id: OTHER, ...declaration(), storage_path: OTHER + "/uploads/a.png" });
    assert.equal(cross.status, 403, action + " denies another workspace");
    const wrong = await call(creative.handler, { action, ...declaration({ mime_type: "image/svg+xml" }), storage_path: CLIENT + "/uploads/a.svg" });
    assert.equal(wrong.status, 400);
    const large = await call(creative.handler, { action, ...declaration({ size_bytes: 100 * 1024 * 1024 + 1 }), storage_path: CLIENT + "/uploads/a.png" });
    assert.equal(large.status, 413);
    const empty = await call(creative.handler, { action, ...declaration({ size_bytes: 0 }), storage_path: CLIENT + "/uploads/a.png" });
    assert.equal(empty.status, 400);
  }
  const crossPath = await call(creative.handler, { action: "register_media_upload", ...declaration(), storage_path: OTHER + "/uploads/a.png" });
  assert.equal(crossPath.status, 403);
  const traversal = await call(creative.handler, { action: "register_media_upload", ...declaration(), storage_path: CLIENT + "/uploads/../a.png" });
  assert.equal(traversal.status, 400);
  role = "viewer";
  assert.equal((await call(creative.handler, { action: "prepare_media_upload", ...declaration() })).status, 403);
  role = "owner";
  assert.equal(storageCalls.length, 0, "invalid requests must not reach storage");

  publicBucket = true;
  assert.equal((await call(creative.handler, { action: "prepare_media_upload", ...declaration() })).status, 503, "public bucket must fail closed");
  publicBucket = false;

  const actualLarge = await prepare();
  store(actualLarge.storage_path, { size: 100 * 1024 * 1024 + 1 });
  assert.equal((await call(creative.handler, { action: "register_media_upload", ...declaration(), storage_path: actualLarge.storage_path })).status, 413);

  const actualWrong = await prepare();
  store(actualWrong.storage_path, { mime: "image/svg+xml" });
  assert.equal((await call(creative.handler, { action: "register_media_upload", ...declaration(), storage_path: actualWrong.storage_path })).status, 400);

  const spoofed = await prepare();
  store(spoofed.storage_path, { bytes: Buffer.from("<html>not an image</html>") });
  assert.equal((await call(creative.handler, { action: "register_media_upload", ...declaration(), storage_path: spoofed.storage_path })).status, 400);
  assert.equal(assets.size, 0);
  assert.equal(deleted.length, 3);

  const prepared = await prepare();
  assert.equal(prepared.bucket, "aivanta-creative-assets");
  assert.ok(prepared.storage_path.startsWith(CLIENT + "/uploads/"));
  store(prepared.storage_path);
  const regBody = { action: "register_media_upload", ...declaration(), storage_path: prepared.storage_path, title: "My image" };
  const registered = await call(creative.handler, regBody);
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const asset = registered.data.asset;
  assert.equal(asset.status, "review", "existing approval flow is preserved");
  assert.equal(asset.created_by, "user-1");
  assert.equal((await call(creative.handler, regBody)).data.asset.id, asset.id, "retry does not duplicate the asset");

  assets.set(FOREIGN_ASSET, { id: FOREIGN_ASSET, client_id: OTHER, title: "Foreign", status: "approved", storage_path: OTHER + "/uploads/f.png", metadata: { mime_type: "image/png" } });
  assets.get(FOREIGN_ASSET);

  let received = null;
  let calls = 0;
  const handler = chat.createHandler({
    aiProvider: {
      name: "mock",
      async generate(input) {
        calls++;
        received = input;
        return { reply: "Caption ready", actions: [{ type: "create_draft_post", title: "Caption", caption: "A caption", category: "product", media: [{ asset_id: FOREIGN_ASSET }] }] };
      }
    }
  });
  const chatBody = { action: "chat", message: "Write a caption", attachments: [{ asset_id: asset.id, url: "https://example.com/ignored", data: "ignored" }] };
  assert.equal((await call(handler, chatBody, false)).status, 401);
  const chatResult = await call(handler, chatBody);
  assert.equal(chatResult.status, 200, JSON.stringify(chatResult.data));
  assert.deepEqual(received.attachments, [{
    source: "creative_studio", asset_id: asset.id, type: "image", name: "My image",
    mime_type: "image/png", size_bytes: PNG.length, status: "review"
  }]);
  assert.equal(chatResult.data.actions[0].media[0].asset_id, asset.id);
  assert.equal((await call(handler, { ...chatBody, attachments: [{ asset_id: FOREIGN_ASSET }] })).status, 403);
  assert.equal((await call(handler, { ...chatBody, attachments: [{ ref: OTHER + "/uploads/f.png" }] })).status, 400);
  assert.equal(calls, 1, "rejected attachments must not reach the AI provider");

  const execute = media => call(handler, { action: "execute_action", action_payload: { type: "create_draft_post", caption: "A caption", media } });
  const media = [{ source: "creative_studio", asset_id: asset.id, type: "image" }];
  assert.equal((await execute(media)).status, 409, "unapproved media cannot be attached");
  assert.equal((await call(creative.handler, { asset_id: asset.id, status: "approved" }, true, "PATCH")).status, 200);
  const saved = await execute(media);
  assert.equal(saved.status, 201, JSON.stringify(saved.data));
  assert.equal(posts[0].media[0].asset_id, asset.id);
  assert.equal(posts[0].status, "draft");
  assert.equal((await execute([{ source: "creative_studio", asset_id: FOREIGN_ASSET, type: "image" }])).status, 400);

  const publisher = require("../netlify/functions/marketing-publisher");
  const publishedDraft = await call(publisher.handler, { intent: "draft", title: "Manual", content: "Manual caption", content_type: "post", media });
  assert.equal(publishedDraft.status, 201, JSON.stringify(publishedDraft.data));
  assert.equal(posts[posts.length - 1].media[0].asset_id, asset.id);

  // Exercise the browser transfer with a mocked XHR: user credentials, private bucket, progress.
  const js = fs.readFileSync(path.join(root, "ai-chat.js"), "utf8");
  const start = js.indexOf("  async function transferToPrivateStorage");
  const end = js.indexOf("  async function runUpload");
  assert.ok(start >= 0 && end > start);
  const seen = { headers: {}, progress: [] };
  class XHR {
    constructor() { this.upload = {}; }
    open(method, url) { seen.method = method; seen.url = url; }
    setRequestHeader(k, v) { seen.headers[k.toLowerCase()] = v; }
    send(body) {
      seen.body = body;
      this.upload.onprogress({ lengthComputable: true, loaded: 5, total: 10 });
      this.status = 200;
      this.onload();
    }
  }
  const session = { access_token: "user-token" };
  const context = {
    db: { auth: { getSession: async () => ({ data: { session }, error: null }) } },
    state: { session },
    window: { AIVANTA_SUPABASE_URL: BASE, AIVANTA_SUPABASE_KEY: "anon-test" },
    XMLHttpRequest: XHR,
    FormData
  };
  vm.createContext(context);
  vm.runInContext(js.slice(start, end), context);
  await context.transferToPrivateStorage(new Blob([PNG], { type: "image/png" }), prepared.storage_path, p => seen.progress.push(p));
  assert.equal(seen.method, "POST");
  assert.equal(seen.url, BASE + "/storage/v1/object/aivanta-creative-assets/" + prepared.storage_path);
  assert.equal(seen.headers.authorization, "Bearer user-token");
  assert.equal(seen.headers.apikey, "anon-test");
  assert.equal(seen.headers["x-upsert"], "false");
  assert.equal(seen.body.get("").type, "image/png");
  assert.equal(seen.progress.length, 1);

  console.log("PASS: mocked private media uploads, validation, workspace isolation, AI attachments, and publisher media.");
})().catch(err => { console.error(err); process.exit(1); });
