"use strict";

// Wave 5.3: social media visibility rules, anonymous denial, owner/follower access,
// old public URL compatibility, and the social-media-url function (mocked fetch, no network).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const lib = require("../netlify/functions/_shared/social-media-privacy");

const AUTHOR = "11111111-1111-1111-1111-111111111111";
const FOLLOWER = "22222222-2222-2222-2222-222222222222";
const STRANGER = "33333333-3333-3333-3333-333333333333";

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log("[PASS] " + name); }
  catch (e) { failures.push(name); console.error("[FAIL] " + name + " — " + e.message); }
}

function post(visibility, extra = {}) {
  return {
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    author_id: AUTHOR,
    status: "published",
    visibility,
    media_path: AUTHOR + "/m.jpg",
    media_url: null,
    media_thumbnail_url: "storage://aivanta-social/" + AUTHOR + "/c.jpg",
    ...extra
  };
}

(async () => {
  await test("visibility rules match social_posts SELECT policy", () => {
    const { canViewSocialPost } = lib;
    assert.equal(canViewSocialPost(post("public"), null, false), true);
    assert.equal(canViewSocialPost(post("followers"), null, false), false);
    assert.equal(canViewSocialPost(post("private"), null, false), false);
    assert.equal(canViewSocialPost(post("public", { status: "draft" }), STRANGER, true), false);
    assert.equal(canViewSocialPost(post("public", { status: "hidden" }), null, false), false);
    assert.equal(canViewSocialPost(post("private", { status: "draft" }), AUTHOR, false), true);
    assert.equal(canViewSocialPost(post("followers"), FOLLOWER, true), true);
    assert.equal(canViewSocialPost(post("followers"), STRANGER, false), false);
    assert.equal(canViewSocialPost(post("private"), FOLLOWER, true), false);
    assert.equal(canViewSocialPost(post("weird"), STRANGER, true), false);
  });

  await test("anon cannot get followers-only or private media", () => {
    for (const v of ["followers", "private"]) {
      const d = lib.authorizeSocialMedia(post(v), "media", null, false);
      assert.equal(d.allowed, false, v);
      assert.equal(d.reason, "not_visible");
      const t = lib.authorizeSocialMedia(post(v), "thumbnail", null, false);
      assert.equal(t.allowed, false, v + " thumbnail");
    }
    assert.equal(lib.authorizeSocialMedia(post("public"), "media", null, false).allowed, true);
  });

  await test("owner can get own followers-only and private media", () => {
    for (const v of ["followers", "private"]) {
      const d = lib.authorizeSocialMedia(post(v), "media", AUTHOR, false);
      assert.equal(d.allowed, true, v);
      assert.equal(d.path, AUTHOR + "/m.jpg");
    }
    assert.equal(lib.authorizeSocialMedia(post("private"), "thumbnail", AUTHOR, false).path, AUTHOR + "/c.jpg");
  });

  await test("follower can see followers-only media but not private media", () => {
    assert.equal(lib.authorizeSocialMedia(post("followers"), "media", FOLLOWER, true).allowed, true);
    assert.equal(lib.authorizeSocialMedia(post("followers"), "thumbnail", FOLLOWER, true).allowed, true);
    assert.equal(lib.authorizeSocialMedia(post("private"), "media", FOLLOWER, true).allowed, false);
    assert.equal(lib.authorizeSocialMedia(post("followers"), "media", STRANGER, false).allowed, false);
    assert.equal(lib.authorizeSocialMedia(post("followers", { status: "draft" }), "media", FOLLOWER, true).allowed, false);
  });

  await test("old URL compatibility maps stored public/sign URLs and storage:// refs to a path", () => {
    const f = lib.socialMediaPathFromValue;
    const p = AUTHOR + "/legacy cover.jpg";
    assert.equal(f(AUTHOR + "/a.jpg"), AUTHOR + "/a.jpg");
    assert.equal(f("storage://aivanta-social/" + AUTHOR + "/c.jpg"), AUTHOR + "/c.jpg");
    assert.equal(f("https://proj.supabase.co/storage/v1/object/public/aivanta-social/" + AUTHOR + "/legacy%20cover.jpg"), p);
    assert.equal(f("https://proj.supabase.co/storage/v1/object/sign/aivanta-social/" + AUTHOR + "/s.mp4?token=abc"), AUTHOR + "/s.mp4");
    assert.equal(f("https://proj.supabase.co/storage/v1/object/authenticated/aivanta-social/" + AUTHOR + "/s.mp4"), AUTHOR + "/s.mp4");
    assert.equal(f("https://cdn.example.com/x.jpg"), null);
    assert.equal(f("https://proj.supabase.co/storage/v1/object/public/other-bucket/x.jpg"), null);
    assert.equal(f(AUTHOR + "/../" + STRANGER + "/x.jpg"), null);
    assert.equal(f(AUTHOR + "/%2e%2e/x.jpg"), null);
    assert.equal(f(""), null);
    assert.equal(f(null), null);
    // legacy row: media_path empty, media_url holds the old public URL
    const legacy = post("public", { media_path: null, media_url: "https://proj.supabase.co/storage/v1/object/public/aivanta-social/" + AUTHOR + "/old.jpg" });
    assert.equal(lib.authorizeSocialMedia(legacy, "media", null, false).path, AUTHOR + "/old.jpg");
  });

  await test("a post cannot expose an object in another user's folder", () => {
    const steal = post("public", { author_id: STRANGER, media_path: AUTHOR + "/private.jpg" });
    const d = lib.authorizeSocialMedia(steal, "media", null, false);
    assert.equal(d.allowed, false);
    assert.equal(d.reason, "foreign_path");
  });

  await test("social.js inline parser behaves exactly like the shared module", () => {
    const src = fs.readFileSync(path.join(root, "social.js"), "utf8");
    const start = src.indexOf("  const socialMediaPathFromValue=value=>{");
    const end = src.indexOf("  const thumbnailPathFromUrl=socialMediaPathFromValue;");
    assert.ok(start > 0 && end > start, "inline parser not found");
    const ctx = { URL, decodeURIComponent };
    vm.createContext(ctx);
    vm.runInContext(src.slice(start, end) + "\nthis.f = socialMediaPathFromValue;", ctx);
    const samples = [
      AUTHOR + "/a.jpg", "storage://aivanta-social/" + AUTHOR + "/c.jpg",
      "https://proj.supabase.co/storage/v1/object/public/aivanta-social/" + AUTHOR + "/legacy%20cover.jpg",
      "https://proj.supabase.co/storage/v1/object/sign/aivanta-social/" + AUTHOR + "/s.mp4?token=abc",
      "https://proj.supabase.co/storage/v1/object/authenticated/aivanta-social/" + AUTHOR + "/s.mp4",
      "https://cdn.example.com/x.jpg", "https://proj.supabase.co/storage/v1/object/public/other-bucket/x.jpg",
      AUTHOR + "/../x.jpg", AUTHOR + "/%2e%2e/x.jpg", "", null, undefined, 42, "/aivanta-social/x", "ftp://x/y"
    ];
    for (const s of samples) assert.equal(ctx.f(s), lib.socialMediaPathFromValue(s), "mismatch for " + String(s));
    assert.doesNotMatch(src, /getPublicUrl\(/);
    assert.match(src, /window\.AIVANTA_SOCIAL_MEDIA_SERVER_SIGNING!==true/);
  });

  // ---- function tests with mocked fetch ----
  const fnPath = path.join(root, "netlify/functions/social-media-url.js");
  function loadHandler(db) {
    const calls = [];
    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      calls.push({ u, method: opts.method || "GET" });
      const ok = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
      if (u.includes("/auth/v1/user")) {
        const tok = String(opts.headers.Authorization || "").replace("Bearer ", "");
        return db.tokens[tok] ? ok({ id: db.tokens[tok] }) : ok({}, 401);
      }
      if (u.includes("/rest/v1/social_posts")) {
        const id = decodeURIComponent((u.match(/id=eq\.([^&]+)/) || [])[1] || "");
        return ok(db.posts.filter((p) => p.id === id));
      }
      if (u.includes("/rest/v1/social_follows")) {
        const follower = decodeURIComponent((u.match(/follower_id=eq\.([^&]+)/) || [])[1] || "");
        const following = decodeURIComponent((u.match(/following_id=eq\.([^&]+)/) || [])[1] || "");
        return ok(db.follows.some(([a, b]) => a === follower && b === following) ? [{ follower_id: follower }] : []);
      }
      if (u.includes("/storage/v1/object/sign/aivanta-social/")) {
        const p = u.split("/storage/v1/object/sign/aivanta-social/")[1];
        return ok({ signedURL: "/object/sign/aivanta-social/" + p + "?token=mock" });
      }
      return ok({}, 404);
    };
    delete require.cache[require.resolve(fnPath)];
    delete require.cache[require.resolve(path.join(root, "netlify/functions/_shared/aivanta.js"))];
    const mod = require(fnPath);
    return { handler: mod._handler, calls };
  }

  const P = (id, visibility, extra = {}) => post(visibility, { id, ...extra });
  const db = {
    tokens: { "tok-author": AUTHOR, "tok-follower": FOLLOWER, "tok-stranger": STRANGER },
    posts: [
      P("a0000000-0000-4000-8000-000000000001", "public"),
      P("a0000000-0000-4000-8000-000000000002", "followers"),
      P("a0000000-0000-4000-8000-000000000003", "private"),
      P("a0000000-0000-4000-8000-000000000004", "private", { media_path: null, media_url: "https://proj.supabase.co/storage/v1/object/public/aivanta-social/" + AUTHOR + "/legacy.jpg" })
    ],
    follows: [[FOLLOWER, AUTHOR]]
  };
  const req = (post_id, token, kind) => ({ httpMethod: "POST", headers: token ? { authorization: "Bearer " + token } : {}, body: JSON.stringify({ post_id, kind }) });

  const savedEnv = { ...process.env };
  const savedFetch = global.fetch;
  process.env.SUPABASE_URL = "https://test-project.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-key";
  process.env.AIVANTA_RUNTIME_CONTEXT = "production";
  // runtime guard expects the production project URL; emulate by pointing at the prod ref host without any real key.
  process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";

  try {
    await test("function: anon gets signed URL for Everyone post, never a public URL", async () => {
      const { handler } = loadHandler(db);
      const r = await handler(req("a0000000-0000-4000-8000-000000000001"));
      assert.equal(r.statusCode, 200, r.body);
      const body = JSON.parse(r.body);
      assert.match(body.url, /\/storage\/v1\/object\/sign\/aivanta-social\//);
      assert.doesNotMatch(body.url, /\/object\/public\//);
      assert.equal(body.expires_in, 300);
      assert.equal(r.headers["Cache-Control"], "no-store");
    });
    await test("function: anon is denied followers-only and private media", async () => {
      const { handler, calls } = loadHandler(db);
      for (const id of ["a0000000-0000-4000-8000-000000000002", "a0000000-0000-4000-8000-000000000003"]) {
        const r = await handler(req(id));
        assert.equal(r.statusCode, 404, id);
      }
      const t = await handler(req("a0000000-0000-4000-8000-000000000002", null, "thumbnail"));
      assert.equal(t.statusCode, 404);
      assert.equal(calls.filter((c) => c.u.includes("/object/sign/")).length, 0, "must not sign denied media");
    });
    await test("function: stranger is denied, follower gets followers-only, owner gets private", async () => {
      const { handler } = loadHandler(db);
      assert.equal((await handler(req("a0000000-0000-4000-8000-000000000002", "tok-stranger"))).statusCode, 404);
      assert.equal((await handler(req("a0000000-0000-4000-8000-000000000002", "tok-follower"))).statusCode, 200);
      assert.equal((await handler(req("a0000000-0000-4000-8000-000000000003", "tok-follower"))).statusCode, 404);
      assert.equal((await handler(req("a0000000-0000-4000-8000-000000000003", "tok-author"))).statusCode, 200);
    });
    await test("function: legacy public URL stored in media_url is served as a signed URL, visibility still enforced", async () => {
      const { handler } = loadHandler(db);
      assert.equal((await handler(req("a0000000-0000-4000-8000-000000000004"))).statusCode, 404);
      const r = await handler(req("a0000000-0000-4000-8000-000000000004", "tok-author"));
      assert.equal(r.statusCode, 200, r.body);
      assert.match(JSON.parse(r.body).url, /\/object\/sign\/aivanta-social\/11111111-1111-1111-1111-111111111111\/legacy\.jpg/);
    });
    await test("function: invalid token is rejected, invalid post_id is rejected", async () => {
      const { handler } = loadHandler(db);
      assert.equal((await handler(req("a0000000-0000-4000-8000-000000000001", "bad"))).statusCode, 401);
      assert.equal((await handler(req("nope"))).statusCode, 400);
    });
  } finally {
    global.fetch = savedFetch;
    for (const k of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "AIVANTA_RUNTIME_CONTEXT"]) {
      if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k];
    }
  }

  await test("migration revision has no auth schema reference in storage policy DDL", () => {
    const sql = fs.readFileSync(path.join(root, "supabase/migrations/20261229100000_social_media_private_storage.sql"), "utf8");
    const policy = sql.slice(sql.indexOf("\nCREATE POLICY"), sql.indexOf("\nCOMMENT ON POLICY"));
    assert.doesNotMatch(policy, /auth\./i);
    assert.match(sql, /set public = false|SET public = false/);
    assert.match(policy, /storage\.foldername\(storage\.objects\.name\)/);
    const rb = fs.readFileSync(path.join(root, "supabase/rollback/rollback_20261229100000_social_media_private_storage.sql"), "utf8");
    assert.doesNotMatch(rb, /auth\./i);
    assert.match(rb, /social media is publicly readable/);
  });

  console.log("\nWave 5.3 social media privacy: " + passed + " passed, " + failures.length + " failed");
  if (failures.length) process.exitCode = 1;
})();
