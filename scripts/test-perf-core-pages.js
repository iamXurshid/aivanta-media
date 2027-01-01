"use strict";
// Performance regression checks for Phase 7 (core pages): static contracts + mocked backend signing.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

for (const f of ["content-calendar.html", "media-library.html", "content-manager.html", "content-planner.html"]) {
  const html = read(f);
  ok(/supabase-js@2" defer>/.test(html), f + ": supabase-js must be deferred");
  ok(/supabase-config\.js" defer>/.test(html), f + ": supabase-config must be deferred");
}
for (const f of ["marketing-studio.html", "workflow.html"]) {
  const html = read(f);
  const tail = html.slice(html.indexOf("supabase-js@2"));
  const tags = tail.match(/<script src="[^"]+"><\/script>/g) || [];
  ok(tags.length === 0, f + ": bottom scripts must all be deferred, found blocking: " + tags.join(", "));
}

const menu = read("site-menu.js");
ok(/function fetchPlanUsage\(/.test(menu) && /PLAN_USAGE_TTL_MS/.test(menu), "site-menu must share plan-usage-summary requests");
ok(!/await fetch\("\/\.netlify\/functions\/plan-usage-summary"/.test(menu), "site-menu must not call plan-usage-summary directly");
const i18n = read("i18n.js");
ok(/function readAccountPreference\(/.test(i18n) && /await readAccountPreference\(syncUserId\)/.test(i18n), "i18n must reuse the account locale read");

const cal = read("content-calendar.js");
ok(/const CELL_LIMIT = \d+;/.test(cal) && /data-more-day/.test(cal), "calendar month/week cells must cap items with +N more");
ok(/data-list-more/.test(cal), "calendar list view must page with Show more");
ok(/loading="lazy" decoding="async" width="28" height="28"/.test(cal), "calendar thumbnails must lazy-load with dimensions");
ok(/interactionsBound/.test(cal), "calendar must use delegated listeners");
ok(/seq !== loadSeq/.test(cal), "calendar must ignore stale responses");
ok(/calRetryBtn/.test(cal), "calendar must show a retry action on load error");

const ml = read("media-library.js");
ok(/const PAGE_SIZE = \d+;/.test(ml) && /mlLoadMoreBtn/.test(ml) && /IntersectionObserver/.test(ml), "media library must page with Load more + infinite scroll");
ok(/loading="lazy" decoding="async" width="320" height="200"/.test(ml), "media images must lazy-load with dimensions");
ok(/preload="metadata"/.test(ml), "video thumbnails must not preload full files");
ok(/setTimeout\(\(\) => loadLibrary\(\), 250\)/.test(ml), "media search must be debounced");
ok(/mlRetryBtn/.test(ml), "media library must show a retry action on load error");

const cm = read("content-manager.js");
ok(/data-more-rows/.test(cm) && /state\.posts\.slice\(0, visibleCount\)/.test(cm), "content manager must page rows");
ok(/\}, true\); \/\/ capture/.test(cm), "content manager change delegation must use capture");
ok(/cmRetryBtn/.test(cm), "content manager must show a retry action on load error");

const social = read("social.js");
ok(/\$\('openComposer'\)\?\.addEventListener/.test(social), "social openComposer must be optional");
ok(/if\(mobileNav\)mobileNav\.hidden/.test(social), "social mobile nav must be optional");
ok(/if\(\$\('notificationDot'\)\)/.test(social), "social notification dot must be optional");

const CLIENT_A = "c1110000-0000-0000-0000-000000000001";
const WS_A = "a1110000-0000-0000-0000-000000000001";
const USER_A = "11111111-1111-1111-1111-111111111111";

function makeRest(assetCount) {
  const db = {
    workspace_clients: [{ id: CLIENT_A, workspace_id: WS_A, name: "Client A", timezone: "Asia/Tashkent" }],
    workspace_members: [{ workspace_id: WS_A, user_id: USER_A, role: "owner" }],
    media_folders: [],
    brand_assets: Array.from({ length: assetCount }, (_, i) => ({
      id: "b1110000-0000-0000-0000-" + String(i + 1).padStart(12, "0"), client_id: CLIENT_A, asset_type: "product_image",
      title: "Asset " + i, status: "approved", storage_path: CLIENT_A + "/a" + i + ".png", provider: "user_upload",
      mime_type: "image/png", file_size_bytes: 1000, tags: [], created_at: "2027-01-01T00:00:00Z"
    }))
  };
  return async (pathStr, opts = {}) => {
    const [table, qs = ""] = pathStr.split("?");
    const params = new URLSearchParams(qs);
    let rows = db[table] || [];
    const cid = params.get("client_id");
    if (cid && cid.startsWith("eq.")) rows = rows.filter(r => r.client_id === cid.slice(3));
    const id = params.get("id");
    if (id && id.startsWith("eq.")) rows = rows.filter(r => r.id === id.slice(3));
    const wid = params.get("workspace_id");
    if (wid && wid.startsWith("eq.")) rows = rows.filter(r => r.workspace_id === wid.slice(3));
    return rows;
  };
}

async function runSigning(assetCount, batchMode) {
  const mediaLib = require("../netlify/functions/media-library.js");
  const calls = [];
  const handler = mediaLib._internals.createHandler({
    authenticate: async () => ({ user: { id: USER_A } }),
    rest: makeRest(assetCount),
    audit: async () => {},
    supabaseUrl: "https://mock.supabase.co",
    serviceKey: "mock-key",
    fetchImpl: async (url, opts) => {
      calls.push(url);
      const body = JSON.parse(opts.body || "{}");
      if (Array.isArray(body.paths)) {
        if (batchMode === "unsupported") return { ok: false, json: async () => ({}) };
        return { ok: true, json: async () => body.paths.map(p => ({ path: p, signedURL: "/object/sign/aivanta-creative-assets/" + p + "?token=batch" })) };
      }
      const p = decodeURIComponent(url.split("/object/sign/aivanta-creative-assets/")[1] || "");
      return { ok: true, json: async () => ({ signedURL: "/object/sign/aivanta-creative-assets/" + p + "?token=single" }) };
    }
  });
  const res = await handler({ httpMethod: "GET", queryStringParameters: { client_id: CLIENT_A } });
  assert.equal(res.statusCode, 200);
  return { calls, body: JSON.parse(res.body) };
}

(async () => {
  const batch = await runSigning(30, "ok");
  ok(batch.calls.length === 1, "30 previews must be signed with 1 batch Storage request, got " + batch.calls.length);
  ok(batch.body.assets.length === 30 && batch.body.assets.every(a => /token=batch$/.test(a.preview_url || "")), "batch signing must fill every preview_url");
  ok(batch.body.assets.every(a => a.preview_url.startsWith("https://mock.supabase.co/storage/v1/object/sign/")), "signed preview URLs must be absolute");

  const fallback = await runSigning(12, "unsupported");
  ok(fallback.calls.length === 13, "fallback must sign per path when batch is unsupported, got " + fallback.calls.length + " calls");
  ok(fallback.body.assets.every(a => /token=single$/.test(a.preview_url || "")), "fallback signing must still fill preview_url");

  console.log("PASS: Phase 7 performance regression checks passed (" + checks + " checks: deferred scripts, request coalescing, calendar/media/manager paging, lazy media, stale-response guards, retry states, social startup guards, batch signed URLs + fallback).");
})().catch(err => { console.error("FAIL:", err.message); process.exit(1); });
