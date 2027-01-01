"use strict";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const creative = require("../netlify/functions/creative-studio");

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const BASE = process.env.SUPABASE_URL;

let role = "owner";
let publicBucket = false;
let objects = new Map();
let assets = new Map();
let storageCalls = [];
let deleted = [];

function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}
global.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  if (url.origin !== BASE) throw new Error("Unexpected external request: " + url.origin);
  const method = options.method || "GET";
  if (url.pathname === "/auth/v1/user") {
    if (new Headers(options.headers).get("authorization") !== "Bearer user-token") return response({ error: "invalid" }, 401);
    return response({ id: "user-1" });
  }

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
let sequence = 0;
function extension(mime) {
  return { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4" }[mime] || "png";
}
function upload(overrides = {}, stored = {}) {
  const mime = overrides.mime_type || "image/png";
  const p = CLIENT + "/uploads/33333333-3333-4333-8333-" + String(++sequence).padStart(12, "0") + "." + extension(mime);
  store(p, stored);
  return { storage_path: p, title: "Campaign media", ...declaration(), ...overrides };
}
async function expectStatus(action, body, status, authenticated = true) {
  const r = await call(creative.handler, { action, ...body }, authenticated);
  assert.equal(r.status, status, action + ": " + JSON.stringify(r));
  return r.data;
}

(async () => {
  const server = fs.readFileSync(path.join(root, "netlify/functions/creative-studio.js"), "utf8");
  const frontActions = new Set();
  for (const file of ["creative-studio.js", "marketing-studio.js"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    const actions = [...source.matchAll(/action\s*:\s*["']((?:prepare|register)_media_upload)["']/g)].map(m => m[1]);
    assert.ok(actions.includes("register_media_upload"), file + " must submit media registration");
    assert.ok(source.includes("creative-studio"), file + " must call creative-studio");
    assert.ok(source.includes("aivanta-creative-assets"), file + " must use the private media bucket");
    for (const action of actions) frontActions.add(action);
  }
  for (const [action, fn] of [["prepare_media_upload", "prepareUserMediaUpload"], ["register_media_upload", "registerUserMediaUpload"]]) {
    const block = server.indexOf('if(action==="' + action + '")');
    assert.ok(block > server.indexOf("const client=await getClient(clientId,user.id"), action + " must run after the workspace check");
    assert.ok(server.slice(block, block + 200).includes(fn + "("), action + " must call " + fn);
  }

  const formats = {
    "image/png": PNG,
    "image/jpeg": Buffer.from("ffd8ffe000104a464946000101000000", "hex"),
    "image/webp": Buffer.concat([Buffer.from("RIFF"), Buffer.from([8, 0, 0, 0]), Buffer.from("WEBPVP8 ")]),
    "video/mp4": Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from("ftypisom00000000")])
  };

  // Every upload action used by the current frontends must succeed on the server.
  for (const action of frontActions) {
    const body = upload();
    await expectStatus(action, body, action === "prepare_media_upload" ? 200 : 201);
  }
  for (const [mime, bytes] of Object.entries(formats)) {
    const decl = { mime_type: mime, size_bytes: bytes.length };
    const prepared = await expectStatus("prepare_media_upload", decl, 200);
    assert.equal(prepared.bucket, "aivanta-creative-assets");
    assert.ok(prepared.storage_path.startsWith(CLIENT + "/uploads/"));
    assert.ok(prepared.storage_path.endsWith("." + extension(mime)));
    store(prepared.storage_path, { bytes, mime });
    const body = { ...decl, storage_path: prepared.storage_path, title: "Uploaded media" };
    const saved = await expectStatus("register_media_upload", body, 201);
    assert.equal(saved.asset.client_id, CLIENT);
    assert.equal(saved.asset.status, "review");
    assert.equal(saved.asset.metadata.mime_type, mime);
    const repeated = await expectStatus("register_media_upload", body, 201);
    assert.equal(repeated.asset.id, saved.asset.id);
  }

  const deniedBody = upload();
  for (const action of ["prepare_media_upload", "register_media_upload"]) {
    const before = storageCalls.length;
    await expectStatus(action, deniedBody, 401, false);
    const invalid = await creative.handler({
      httpMethod: "POST", headers: { authorization: "Bearer invalid-token" },
      body: JSON.stringify({ client_id: CLIENT, action, ...deniedBody })
    });
    assert.equal(invalid.statusCode, 401);
    await expectStatus(action, { ...deniedBody, client_id: OTHER }, 403);
    role = "viewer";
    await expectStatus(action, deniedBody, 403);
    role = "owner";
    assert.equal(storageCalls.length, before, "Unauthorized requests must not access storage");

    for (const mime of ["image/svg+xml", "text/html", "application/octet-stream", "__proto__"]) {
      await expectStatus(action, { ...deniedBody, mime_type: mime }, 400);
    }
    for (const size of [0, -1, 1.5, "16"]) await expectStatus(action, { ...deniedBody, size_bytes: size }, 400);
    await expectStatus(action, { ...deniedBody, size_bytes: 100 * 1024 * 1024 + 1 }, 413);
    publicBucket = true;
    await expectStatus(action, deniedBody, 503);
    publicBucket = false;
  }

  const count = assets.size;
  const foreignPath = OTHER + "/uploads/foreign.png";
  store(foreignPath);
  await expectStatus("register_media_upload", { ...deniedBody, storage_path: foreignPath }, 403);
  await expectStatus("register_media_upload", { ...deniedBody, storage_path: CLIENT + "/uploads/../escape.png" }, 400);
  await expectStatus("register_media_upload", { ...deniedBody, storage_path: CLIENT + "/uploads/missing.png" }, 400);
  assert.ok(objects.has(foreignPath));

  const mismatches = [
    [upload({ mime_type: "image/jpeg" }), 400],
    [upload({}, { bytes: Buffer.from("<html>not an image</html>") }), 400],
    [upload({}, { size: 100 * 1024 * 1024 + 1 }), 413]
  ];
  // Stored metadata and bytes are checked independently of the frontend declaration.
  const wrongStoredType = { ...upload(), mime_type: "image/jpeg" };
  const storedMismatchPath = wrongStoredType.storage_path.replace(/\.png$/, ".jpg");
  objects.set(storedMismatchPath, objects.get(wrongStoredType.storage_path));
  objects.delete(wrongStoredType.storage_path);
  wrongStoredType.storage_path = storedMismatchPath;

  await expectStatus("register_media_upload", mismatches[0][0], 400); // wrong extension
  for (const [body, status] of [[wrongStoredType, 400], mismatches[1], mismatches[2]]) {
    await expectStatus("register_media_upload", body, status);
    assert.ok(deleted.includes(body.storage_path), "Invalid stored upload must be removed");
  }
  assert.equal(assets.size, count, "Rejected uploads must not create assets");
  console.log("PASS: Creative Studio media uploads, authentication, workspace isolation, validation, and frontend/server actions.");
})().catch(err => { console.error(err); process.exit(1); });
