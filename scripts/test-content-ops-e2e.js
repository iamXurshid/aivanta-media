"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const pubDir = path.join(root, "site-publish");
const qaDir = process.env.AIVANTA_QA_DIR || path.join(os.tmpdir(), "aivanta-content-ops-qa");
fs.mkdirSync(qaDir, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".txt": "text/plain"
};

const CLIENT_ID = "c1110000-0000-0000-0000-000000000001";
const SVG_DATA_URI = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#14172b"/><circle cx="160" cy="100" r="54" fill="#7c5cff"/></svg>').toString("base64");

const state = {
  timezone: "Asia/Tashkent",
  folders: [{ id: "f1110000-0000-0000-0000-000000000001", client_id: CLIENT_ID, name: "Campaign Assets" }],
  assets: [
    { id: "a1110000-0000-0000-0000-000000000001", client_id: CLIENT_ID, asset_type: "product_image", media_kind: "user_image", title: "Spring Hero Banner.png", status: "approved", storage_path: CLIENT_ID + "/hero.png", preview_url: SVG_DATA_URI, mime_type: "image/png", file_size_bytes: 245760, width: 1080, height: 1080, tags: ["spring", "launch"], is_favorite: true, folder_id: "f1110000-0000-0000-0000-000000000001", created_at: "2027-01-01T08:00:00Z" },
    { id: "a1110000-0000-0000-0000-000000000002", client_id: CLIENT_ID, asset_type: "ad_creative", media_kind: "ai_image", title: "AI Purple Visual.webp", status: "approved", storage_path: CLIENT_ID + "/ai.webp", preview_url: SVG_DATA_URI, mime_type: "image/webp", file_size_bytes: 184320, width: 1080, height: 1350, tags: ["ai"], is_favorite: false, folder_id: null, created_at: "2027-01-01T09:00:00Z" }
  ],
  posts: [
    { id: "e1110000-0000-0000-0000-000000000001", client_id: CLIENT_ID, title: "New Year Launch Post", content: "Welcome 2027 with AIVANTA!", content_type: "post", status: "scheduled", effective_status: "scheduled", scheduled_at: "2027-01-03T10:00:00Z", hashtags: ["#aivanta", "#2027"], target_platforms: ["instagram", "telegram"], platforms: ["instagram", "telegram"], publications: [], attempts: [], created_at: "2027-01-01T07:00:00Z", updated_at: "2027-01-01T07:00:00Z" },
    { id: "e1110000-0000-0000-0000-000000000002", client_id: CLIENT_ID, title: "Product Demo Reel", content: "See how Content Ops works.", content_type: "reel", status: "draft", effective_status: "draft", scheduled_at: "2027-01-05T15:00:00Z", hashtags: ["#reel"], target_platforms: ["instagram", "tiktok"], platforms: ["instagram", "tiktok"], publications: [], attempts: [], created_at: "2027-01-01T08:00:00Z", updated_at: "2027-01-01T08:00:00Z" },
    { id: "e1110000-0000-0000-0000-000000000003", client_id: CLIENT_ID, title: "Q1 Announcement", content: "Big release ahead.", content_type: "post", status: "published", effective_status: "published", scheduled_at: "2027-01-01T09:00:00Z", hashtags: ["#launch"], target_platforms: ["linkedin"], platforms: ["linkedin"], publications: [{ id: "pub-1", platform: "linkedin", status: "published", published_at: "2027-01-01T09:01:00Z" }], attempts: [{ attempt_number: 1, outcome: "published", started_at: "2027-01-01T09:00:30Z" }], created_at: "2027-01-01T06:00:00Z", updated_at: "2027-01-01T09:01:00Z" }
  ],
  plans: []
};

function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      // Local browser QA runs on 127.0.0.1, where the client config fails closed unless the build is a
      // dev build with a local Supabase override. Serve a test-only local override (never a real project).
      if (url.pathname === "/supabase-preview-config.js") {
        res.writeHead(200, { "Content-Type": "application/javascript" });
        res.end('window.AIVANTA_BUILD_CONTEXT = "development";\nwindow.AIVANTA_SUPABASE_OVERRIDE = { url: "http://127.0.0.1:54321", key: "sb_publishable_local_e2e_mock", local: true };\n');
        return;
      }
      if (url.pathname === "/.netlify/functions/media-library") {
        if (req.method === "GET") {
          const q = (url.searchParams.get("q") || "").toLowerCase();
          const list = q ? state.assets.filter(a => a.title.toLowerCase().includes(q)) : state.assets;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ assets: list, folders: state.folders, summary: { total_assets: state.assets.length, filtered_count: list.length, total_bytes: state.assets.reduce((s, a) => s + (a.file_size_bytes || 0), 0) } }));
          return;
        }
        let body = "";
        req.on("data", c => body += c);
        req.on("end", () => {
          const d = JSON.parse(body || "{}");
          if (d.action === "duplicate") {
            const src = state.assets.find(a => a.id === d.asset_id);
            if (src) state.assets.unshift({ ...src, id: "a1110000-0000-0000-0000-00000000009" + state.assets.length, title: src.title + " (Copy)" });
            res.writeHead(201, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ asset: state.assets[0] }));
            return;
          }
          if (d.action === "delete") state.assets = state.assets.filter(a => a.id !== d.asset_id);
          else if (d.action === "bulk_delete") { const set = new Set(d.asset_ids || []); state.assets = state.assets.filter(a => !set.has(a.id)); }
          else if (d.action === "create_folder") state.folders.push({ id: "f1110000-0000-0000-0000-00000000009" + state.folders.length, client_id: CLIENT_ID, name: d.name });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        });
        return;
      }

      if (url.pathname === "/.netlify/functions/content-ops") {
        if (req.method === "GET") {
          const view = url.searchParams.get("view") || "posts";
          res.writeHead(200, { "Content-Type": "application/json" });
          if (view === "overview") {
            res.end(JSON.stringify({
              counts: {
                total_content: state.posts.length,
                drafts: state.posts.filter(p => p.status === "draft").length,
                scheduled: state.posts.filter(p => p.status === "scheduled").length,
                published: state.posts.filter(p => p.status === "published").length,
                failed: state.posts.filter(p => p.status === "failed").length
              },
              upcoming_publications: state.posts.filter(p => p.status === "scheduled"),
              recent_activity: state.posts.slice(0, 5),
              platform_distribution: [{ platform: "instagram", count: 2 }, { platform: "telegram", count: 1 }, { platform: "tiktok", count: 1 }, { platform: "linkedin", count: 1 }],
              this_week_plan: state.plans[0] || null,
              client_timezone: state.timezone
            }));
            return;
          }
          if (view === "plans") { res.end(JSON.stringify({ plans: state.plans, client_timezone: state.timezone })); return; }
          if (view === "post_detail") {
            const p = state.posts.find(x => x.id === url.searchParams.get("post_id")) || state.posts[0];
            res.end(JSON.stringify({ post: p, client_timezone: state.timezone }));
            return;
          }
          res.end(JSON.stringify({ posts: state.posts, social_accounts: [], client_timezone: state.timezone }));
          return;
        }
        let body = "";
        req.on("data", c => body += c);
        req.on("end", () => {
          const d = JSON.parse(body || "{}");
          if (d.action === "update_timezone") state.timezone = d.timezone;
          else if (d.action === "create_post") {
            state.posts.unshift({ id: "e1110000-0000-0000-0000-00000000009" + state.posts.length, client_id: CLIENT_ID, title: d.title, content: d.content || "", content_type: "post", status: d.status || "draft", effective_status: d.status || "draft", scheduled_at: d.scheduled_at || null, hashtags: [], target_platforms: d.target_platforms || ["instagram"], platforms: d.target_platforms || ["instagram"], publications: [], attempts: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
          } else if (d.action === "reschedule_post") {
            const p = state.posts.find(x => x.id === d.post_id);
            if (p) { p.scheduled_at = d.scheduled_at; p.status = "scheduled"; p.effective_status = "scheduled"; }
          } else if (d.action === "generate_ai_plan") {
            const plan = {
              id: "d1110000-0000-0000-0000-00000000000" + (state.plans.length + 1),
              title: d.title || "Instagram Weekly Growth Plan",
              period_type: d.period_type || "weekly",
              start_date: d.start_date || "2027-01-04",
              end_date: d.end_date || "2027-01-10",
              goals: d.goals || "Growth",
              status: "draft",
              plan_items: [
                { scheduled_date: "2027-01-04", scheduled_time: "10:00", platform: "instagram", content_type: "post", title: "Post #1", caption_idea: "Draft caption 1", hashtags: ["#aivanta"] },
                { scheduled_date: "2027-01-05", scheduled_time: "18:00", platform: "instagram", content_type: "reel", title: "Reel #1", caption_idea: "Draft reel 1", hashtags: ["#reel"] }
              ]
            };
            state.plans.unshift(plan);
            res.writeHead(201, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ plan, provider: "mock_ai" }));
            return;
          } else if (d.action === "approve_plan") {
            const plan = state.plans.find(x => x.id === d.plan_id);
            if (plan) plan.status = "approved";
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ plan, created_posts: [{ id: "new-1" }, { id: "new-2" }] }));
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        });
        return;
      }

      const rel = url.pathname === "/" ? "/index.html" : url.pathname;
      const fullPath = path.join(pubDir, rel);
      if (!fullPath.startsWith(pubDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

async function runCdp() {
  const { server, port } = await startServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "aivanta-content-ops-chrome-"));
  const chrome = spawn("/usr/bin/google-chrome", [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    "about:blank"
  ], { stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32" });

  let chromeLog = "";
  let chromeError = null;
  chrome.stderr.on("data", chunk => {
    chromeLog = (chromeLog + chunk.toString()).slice(-8000);
  });
  chrome.on("error", err => { chromeError = err; });

  let ws;
  try {
    let targetWsUrl = "";
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (chromeError || chrome.exitCode !== null || chrome.signalCode !== null) break;
      try {
        const activePort = fs.readFileSync(path.join(profileDir, "DevToolsActivePort"), "utf8").split("\n")[0];
        const dbgPort = Number(activePort);
        if (Number.isInteger(dbgPort) && dbgPort > 0) {
          const list = await fetch(`http://127.0.0.1:${dbgPort}/json/list`, { signal: AbortSignal.timeout(1000) }).then(r => r.json());
          const page = list.find(t => t.type === "page" && t.webSocketDebuggerUrl);
          if (page) { targetWsUrl = page.webSocketDebuggerUrl; break; }
        }
      } catch {}
      await new Promise(r => setTimeout(r, 150));
    }
    assert.ok(targetWsUrl,
      `Chrome CDP failed to start (exit code: ${chrome.exitCode}, signal: ${chrome.signalCode}, error: ${chromeError ? chromeError.message : "none"}).\n${chromeLog}`);

    ws = new WebSocket(targetWsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    let msgId = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        errors.push(msg.params?.exceptionDetails?.text || "Runtime exception");
      }
    };

    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++msgId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await send("Page.enable");
    await send("Runtime.enable");

    const evalJs = async expr => {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || JSON.stringify(r.exceptionDetails));
      return r.result?.value;
    };

    // Pages render after their data arrives, so wait for the expected state instead of a fixed time.
    const evalUntil = async (expr, isReady, timeoutMs = 8000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const value = await evalJs(expr).catch(() => undefined);
        if (isReady(value) || Date.now() > deadline) return value;
        await new Promise(r => setTimeout(r, 100));
      }
    };

    const navigate = async (pagePath, width, height) => {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width <= 768 });
      await send("Page.navigate", { url: baseUrl + pagePath });
      await new Promise(r => setTimeout(r, 700));
      const seeded = await evalJs(`
        (() => {
          let changed = false;
          if (localStorage.getItem("aivanta_active_client_id") !== "${CLIENT_ID}") {
            localStorage.setItem("aivanta_active_client_id", "${CLIENT_ID}");
            changed = true;
          }
          if (!localStorage.getItem("sb-mock-auth-token")) {
            localStorage.setItem("sb-mock-auth-token", JSON.stringify({ access_token: "mock-jwt", user: { id: "11111111-1111-1111-1111-111111111111", email: "qa@aivanta.ai" }, expires_at: 1999999999 }));
            changed = true;
          }
          return changed;
        })()
      `);
      if (seeded) {
        await send("Page.reload");
        await new Promise(r => setTimeout(r, 900));
      }
    };

    const snap = async name => {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(qaDir, name), Buffer.from(data, "base64"));
    };

    // 1. Media Library E2E (1440px Desktop)
    await navigate("/media-library.html", 1440, 900);
    assert.equal(await evalUntil('document.querySelectorAll(".co-media-card").length', v => v === 2), 2, "Media Library should render 2 mock assets");
    await evalJs('document.querySelector("[data-open-preview]").click()');
    await new Promise(r => setTimeout(r, 250));
    assert.equal(await evalUntil('document.getElementById("mlPreviewModal").classList.contains("is-open")', v => v === true), true, "Preview modal must open");
    await evalJs('document.getElementById("mlDuplicateBtn").click()');
    await new Promise(r => setTimeout(r, 400));
    assert.equal(await evalUntil('document.querySelectorAll(".co-media-card").length', v => v === 3), 3, "Duplicate should add 3rd asset");
    assert.ok(await evalUntil('Boolean(document.querySelector(".avm-toggle"))', Boolean), "Burger menu toggle must exist on media-library.html");
    await snap("media-library-desktop-1440.png");

    // 2. Content Management + Bulk Operations E2E (1440px Desktop)
    await navigate("/content-manager.html", 1440, 900);
    assert.equal(await evalUntil('document.querySelectorAll("tbody tr").length', v => v === 3), 3, "Content Manager should render 3 posts");
    await evalJs('document.querySelectorAll("[data-sel]").forEach((cb,i)=>{ if(i<2){ cb.checked=true; cb.dispatchEvent(new Event("change")); } })');
    await new Promise(r => setTimeout(r, 200));
    assert.equal(await evalUntil('document.getElementById("cmBulkBar").classList.contains("is-visible")', v => v === true), true, "Bulk bar must appear on multi-select");
    await snap("content-manager-bulk-1440.png");
    await evalJs('document.querySelector("[data-detail]").click()');
    await new Promise(r => setTimeout(r, 350));
    assert.equal(await evalUntil('document.getElementById("cmDetailModal").classList.contains("is-open")', v => v === true), true, "Post detail modal must open");

    // 3. Content Calendar E2E (Month / Week / Day / List)
    await navigate("/content-calendar.html", 1440, 900);
    assert.ok((await evalUntil('document.querySelectorAll(".co-cal-cell").length', v => v >= 28)) >= 28, "Month view must render calendar cells");
    await snap("content-calendar-month-1440.png");
    await evalJs('document.querySelector(\'[data-cal-view="week"]\').click()');
    await new Promise(r => setTimeout(r, 200));
    assert.equal(await evalUntil('document.querySelectorAll(".co-cal-cell").length', v => v === 7), 7, "Week view must render 7 cells");
    await evalJs('document.querySelector(\'[data-cal-view="list"]\').click()');
    await new Promise(r => setTimeout(r, 200));
    assert.equal(await evalUntil('document.querySelectorAll("tbody tr").length', v => v === 3), 3, "List view must render 3 posts");

    // 4. Content Planner + AI Draft Plan E2E
    await navigate("/content-planner.html", 1440, 900);
    assert.ok(await evalUntil('Boolean(document.getElementById("cpSamplePromptBtn")?.onclick)', Boolean), "Planner buttons must be ready");
    await evalJs('document.getElementById("cpSamplePromptBtn").click()');
    await evalJs('document.getElementById("cpGenerateAiBtn").click()');
    await new Promise(r => setTimeout(r, 500));
    assert.equal(await evalUntil('document.querySelectorAll("#cpPlansList article").length', v => v === 1), 1, "AI Plan generator must render 1 draft plan card");
    await snap("content-planner-ai-1440.png");

    // 5. Dashboard real-data integration E2E
    await navigate("/marketing-studio.html", 1440, 900);
    const dashText = await evalUntil('document.getElementById("coDashboardSection")?.innerText || ""', v => Boolean(v) && v.includes("Jami kontent"));
    // The default language is Uzbek, so the section is checked by its Uzbek labels.
    assert.ok(dashText.includes("KONTENT MARKAZI") && dashText.includes("Jami kontent"), "Dashboard must render Content Operations Overview");
    await snap("dashboard-content-ops-1440.png");

    // 6. Workflow regression + Pick from Media Library button
    await navigate("/workflow.html?step=create", 1440, 900);
    assert.ok(await evalUntil('Boolean(document.getElementById("wfPickLibraryBtn"))', Boolean), "Workflow must have Pick from Media Library button");
    const attachedMediaId = await evalJs(`
      (() => {
        window.dispatchEvent(new CustomEvent("aivanta:library-media-selected", {
          detail: { id: "a1110000-0000-0000-0000-000000000001", title: "QA media", mime_type: "image/png", preview_url: "${SVG_DATA_URI}" }
        }));
        return window.AIVANTA_WORKFLOW?.getState()?.media?.id || "";
      })()
    `);
    assert.equal(attachedMediaId, "a1110000-0000-0000-0000-000000000001",
      "Selecting an asset from the Media Library must attach it to the actual Workflow state");

    // 7. Responsive checks at 1024, 768, and 390
    const viewports = [
      { label: "laptop-1024", w: 1024, h: 768, pages: ["/content-calendar.html", "/media-library.html"] },
      { label: "tablet-768", w: 768, h: 1024, pages: ["/content-calendar.html", "/media-library.html", "/content-manager.html"] },
      { label: "mobile-390", w: 390, h: 844, pages: ["/content-calendar.html", "/media-library.html", "/content-manager.html", "/content-planner.html"] }
    ];
    let responsiveChecks = 0;
    for (const vp of viewports) {
      for (const p of vp.pages) {
        await navigate(p, vp.w, vp.h);
        const overflow = await evalJs('document.documentElement.scrollWidth - window.innerWidth');
        assert.ok(overflow <= 2, `Horizontal overflow on ${p} at ${vp.w}px: ${overflow}px`);
        responsiveChecks++;
        if (vp.w === 390 && (p === "/content-calendar.html" || p === "/media-library.html")) {
          await snap(p.slice(1).replace(".html", "") + "-mobile-390.png");
        }
      }
    }

    assert.equal(errors.length, 0, "Uncaught browser errors: " + errors.join("; "));
    console.log(`PASS: Headless Chrome E2E & Responsive QA passed (6 functional flows + ${responsiveChecks} responsive checks at 1440/1024/768/390, 0 uncaught errors, 7 screenshots saved to ${qaDir}).`);
  } finally {
    try { ws?.close(); } catch {}
    try {
      if (process.platform !== "win32" && chrome.pid) process.kill(-chrome.pid, "SIGKILL");
      else chrome.kill("SIGKILL");
    } catch (err) {
      if (err.code !== "ESRCH") throw err;
    } finally {
      server.close();
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

runCdp().catch(err => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
