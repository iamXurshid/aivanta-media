"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.AIVANTA_AI_CHAT_MOCK = "1";

const root = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(root, rel), "utf8");

const { createHandler, _internals } = require("../netlify/functions/ai-chat");
const { createSampleTrendsProvider } = require("../netlify/functions/_shared/trends-provider");

async function runFunctionTests() {
  let state = {
    userId: "user-1",
    role: "owner",
    approvalRequired: false,
    autopilotRow: null,
    todayScheduledCount: 0,
    createdPosts: [],
    createdPubs: [],
    audits: []
  };

  const mockAuth = async event => {
    const auth = event.headers?.authorization || event.headers?.Authorization || "";
    if (!auth.startsWith("Bearer ")) {
      return { error: { statusCode: 401, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "Unauthorized" }) } };
    }
    return { user: { id: state.userId } };
  };

  const mockRest = async (restPath, options = {}) => {
    if (restPath.startsWith("workspace_clients?")) {
      if (restPath.includes("client-other")) {
        return [{ id: "client-other", workspace_id: "ws-other", name: "Other Brand", approval_required: false, status: "active" }];
      }
      return [{ id: "client-1", workspace_id: "ws-1", name: "AIVANTA Brand", approval_required: state.approvalRequired, status: "active" }];
    }
    if (restPath.startsWith("workspace_members?")) {
      if (restPath.includes("ws-other")) return []; // cross-workspace denied
      return [{ role: state.role }];
    }
    if (restPath.startsWith("ai_autopilot_settings?")) {
      return state.autopilotRow ? [state.autopilotRow] : [];
    }
    if (restPath === "ai_autopilot_settings" && options.method === "POST") {
      state.autopilotRow = JSON.parse(options.body);
      return [state.autopilotRow];
    }
    if (restPath.startsWith("ai_chat_messages")) {
      return [];
    }
    if (restPath.startsWith("social_accounts?")) {
      return [
        { id: "acc-ig-1", platform: "instagram", account_name: "@aivanta", status: "active" },
        { id: "acc-tg-1", platform: "telegram", account_name: "@aivanta_ch", status: "active" }
      ];
    }
    if (restPath.startsWith("marketing_posts?") && (!options.method || options.method === "GET")) {
      return Array.from({ length: state.todayScheduledCount }, (_, i) => ({ id: "p-" + i, status: "scheduled" }));
    }
    if (restPath === "marketing_posts" && options.method === "POST") {
      const row = { id: "post-" + (state.createdPosts.length + 1), ...JSON.parse(options.body) };
      state.createdPosts.push(row);
      return [row];
    }
    if (restPath === "marketing_publications" && options.method === "POST") {
      const rows = JSON.parse(options.body);
      state.createdPubs.push(...rows);
      return rows;
    }
    return [];
  };

  const handler = createHandler({
    authenticate: mockAuth,
    rest: mockRest,
    audit: async (...args) => { state.audits.push(args); },
    requireFeatureAccess: async () => true,
    normalizePostMedia: async (_cid, m) => m || [],
    trendsProvider: createSampleTrendsProvider(),
    aiProvider: {
      name: "mock-test",
      async generate({ message }) {
        // Deliberately return an unsafe/disallowed action alongside a valid one
        return {
          reply: "Prepared draft for: " + message,
          actions: [
            { type: "publish_now", title: "Unsafe direct publish", caption: "Should be stripped" },
            { type: "exec_sql", title: "Unsafe SQL", caption: "DROP TABLE" },
            { type: "create_draft_post", title: "Safe draft", caption: "Hello world", networks: ["instagram", "invalid_net"], hashtags: ["aivanta"], category: "educational" }
          ]
        };
      }
    }
  });

  // 1. Auth required
  const r401 = await handler({ httpMethod: "GET", headers: {}, queryStringParameters: { client_id: "client-1" } });
  assert.equal(r401.statusCode, 401, "GET without token must return 401");

  // 2. Cross-workspace denied
  const rCross = await handler({
    httpMethod: "GET",
    headers: { Authorization: "Bearer tok" },
    queryStringParameters: { client_id: "client-other" }
  });
  assert.equal(rCross.statusCode, 404, "Cross-workspace client_id must be denied");

  // 3. GET returns default autopilot OFF + sample trends
  const rGet = await handler({
    httpMethod: "GET",
    headers: { Authorization: "Bearer tok" },
    queryStringParameters: { client_id: "client-1", locale: "uz" }
  });
  assert.equal(rGet.statusCode, 200);
  const getBody = JSON.parse(rGet.body);
  assert.equal(getBody.autopilot.enabled, false, "Autopilot must default to OFF");
  assert.equal(getBody.trends.is_sample, true, "Trends must be clearly marked as sample");

  // 4. Viewer cannot chat or execute actions
  state.role = "viewer";
  const rViewer = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({ action: "chat", client_id: "client-1", message: "Hi" })
  });
  assert.equal(rViewer.statusCode, 403, "Viewer role must be denied from running AI chat commands");

  // 5. Chat uses mock provider and strictly allowlists AI actions (strips publish_now & exec_sql)
  state.role = "owner";
  const rChat = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({ action: "chat", client_id: "client-1", message: "Write a post", locale: "uz" })
  });
  assert.equal(rChat.statusCode, 200);
  const chatBody = JSON.parse(rChat.body);
  assert.equal(chatBody.provider, "mock-test");
  assert.equal(chatBody.actions.length, 1, "Disallowed AI action types must be stripped");
  assert.equal(chatBody.actions[0].type, "create_draft_post");
  assert.deepEqual(chatBody.actions[0].networks, ["instagram"], "Unknown networks must be filtered out");
  assert.deepEqual(chatBody.actions[0].hashtags, ["#aivanta"]);

  // 5a. Provider/cost-guard HTTP status must survive the AI Chat response mapping.
  const statusErrorHandler = createHandler({
    authenticate: mockAuth,
    rest: mockRest,
    audit: async () => {},
    requireFeatureAccess: async () => true,
    trendsProvider: createSampleTrendsProvider(),
    aiProvider: {
      name: "status-error-test",
      async generate() {
        const error = new Error("Pricing is not configured.");
        error.status = 503;
        error.code = "AI_COST_RATES_NOT_CONFIGURED";
        throw error;
      }
    }
  });
  const rProviderStatus = await statusErrorHandler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({ action: "chat", client_id: "client-1", message: "Test provider status" })
  });
  assert.equal(rProviderStatus.statusCode, 503, "AI Chat must preserve provider error.status when statusCode is absent");
  assert.equal(JSON.parse(rProviderStatus.body).code, "AI_COST_RATES_NOT_CONFIGURED");

  // 6. Execute disallowed action type -> 400 ACTION_NOT_ALLOWED
  const rBadAct = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({
      action: "execute_action",
      client_id: "client-1",
      action_payload: { type: "publish_now", caption: "Nope" }
    })
  });
  assert.equal(rBadAct.statusCode, 400);
  assert.equal(JSON.parse(rBadAct.body).code, "ACTION_NOT_ALLOWED");

  // 7. Autopilot OFF -> default execute creates DRAFT ONLY (never publishes)
  const rDraft = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({
      action: "execute_action",
      client_id: "client-1",
      execution_mode: "approval_draft",
      action_payload: { type: "create_draft_post", title: "My draft", caption: "Draft caption" }
    })
  });
  assert.equal(rDraft.statusCode, 201);
  const draftBody = JSON.parse(rDraft.body);
  assert.equal(draftBody.mode, "draft");
  assert.equal(draftBody.post.status, "draft");
  assert.equal(draftBody.post.approval_status, "pending");

  // 8. Autopilot OFF -> execution_mode=autopilot MUST fail closed (403 AUTOPILOT_DISABLED)
  const rApOff = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({
      action: "execute_action",
      client_id: "client-1",
      execution_mode: "autopilot",
      action_payload: {
        type: "schedule_suggestion",
        title: "Auto post",
        caption: "Body",
        category: "educational",
        social_account_ids: ["acc-ig-1"],
        scheduled_at: "2027-01-02T10:00:00.000Z" // 15:00 Tashkent
      }
    })
  });
  assert.equal(rApOff.statusCode, 403);
  assert.equal(JSON.parse(rApOff.body).code, "AUTOPILOT_DISABLED");

  // 9. Editor cannot PATCH autopilot settings (RBAC)
  state.role = "editor";
  const rPatchEd = await handler({
    httpMethod: "PATCH",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({ client_id: "client-1", autopilot: { enabled: true } })
  });
  assert.equal(rPatchEd.statusCode, 403);
  assert.equal(JSON.parse(rPatchEd.body).code, "AUTOPILOT_ADMIN_REQUIRED");

  // 10. Enable autopilot as owner with strict limits
  state.role = "owner";
  state.autopilotRow = {
    id: "ap-1",
    workspace_id: "ws-1",
    client_id: "client-1",
    enabled: true,
    max_posts_per_day: 2,
    allowed_networks: ["instagram"],
    allowed_categories: ["educational"],
    quiet_hours_start: 22,
    quiet_hours_end: 8,
    timezone: "Asia/Tashkent",
    require_approval: true
  };

  // 10a. Quiet hours blocked (23:00 Tashkent = 18:00 UTC)
  const rQuiet = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({
      action: "execute_action",
      client_id: "client-1",
      execution_mode: "autopilot",
      action_payload: {
        type: "schedule_suggestion",
        caption: "Late post",
        category: "educational",
        social_account_ids: ["acc-ig-1"],
        scheduled_at: "2027-01-02T18:00:00.000Z"
      }
    })
  });
  assert.equal(rQuiet.statusCode, 403);
  assert.equal(JSON.parse(rQuiet.body).code, "AUTOPILOT_QUIET_HOURS");

  // 10b. Disallowed network blocked (telegram not in allowed_networks)
  const rNet = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({
      action: "execute_action",
      client_id: "client-1",
      execution_mode: "autopilot",
      action_payload: {
        type: "schedule_suggestion",
        caption: "TG post",
        category: "educational",
        social_account_ids: ["acc-tg-1"],
        scheduled_at: "2027-01-02T10:00:00.000Z"
      }
    })
  });
  assert.equal(rNet.statusCode, 403);
  assert.equal(JSON.parse(rNet.body).code, "AUTOPILOT_NETWORK_NOT_ALLOWED");

  // 10c. Cross-workspace social account blocked
  const rCrossAcc = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({
      action: "execute_action",
      client_id: "client-1",
      execution_mode: "autopilot",
      action_payload: {
        type: "schedule_suggestion",
        caption: "Stolen acc",
        category: "educational",
        social_account_ids: ["acc-foreign-99"],
        scheduled_at: "2027-01-02T10:00:00.000Z"
      }
    })
  });
  assert.equal(rCrossAcc.statusCode, 403);
  assert.equal(JSON.parse(rCrossAcc.body).code, "CROSS_WORKSPACE_ACCOUNT");

  // 10d. Daily limit reached blocked
  state.todayScheduledCount = 2;
  const rLim = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({
      action: "execute_action",
      client_id: "client-1",
      execution_mode: "autopilot",
      action_payload: {
        type: "schedule_suggestion",
        caption: "Over limit",
        category: "educational",
        social_account_ids: ["acc-ig-1"],
        scheduled_at: "2027-01-02T10:00:00.000Z"
      }
    })
  });
  assert.equal(rLim.statusCode, 403);
  assert.equal(JSON.parse(rLim.body).code, "AUTOPILOT_LIMIT_REACHED");

  // 10e. Editor blocked when workspace requires approval
  state.todayScheduledCount = 0;
  state.role = "editor";
  state.approvalRequired = true;
  const rEdAppr = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({
      action: "execute_action",
      client_id: "client-1",
      execution_mode: "autopilot",
      action_payload: {
        type: "schedule_suggestion",
        caption: "Editor auto",
        category: "educational",
        social_account_ids: ["acc-ig-1"],
        scheduled_at: "2027-01-02T10:00:00.000Z"
      }
    })
  });
  assert.equal(rEdAppr.statusCode, 403);
  assert.equal(JSON.parse(rEdAppr.body).code, "APPROVAL_REQUIRED_BY_WORKSPACE");

  // 10f. All rules pass -> schedules post + queues publication
  state.role = "owner";
  state.approvalRequired = false;
  state.todayScheduledCount = 0;
  const rOk = await handler({
    httpMethod: "POST",
    headers: { Authorization: "Bearer tok" },
    body: JSON.stringify({
      action: "execute_action",
      client_id: "client-1",
      execution_mode: "autopilot",
      action_payload: {
        type: "schedule_suggestion",
        title: "Approved auto post",
        caption: "Within all limits",
        category: "educational",
        social_account_ids: ["acc-ig-1"],
        scheduled_at: "2027-01-02T10:00:00.000Z" // 15:00 Tashkent
      }
    })
  });
  assert.equal(rOk.statusCode, 201);
  const okBody = JSON.parse(rOk.body);
  assert.equal(okBody.mode, "autopilot_scheduled");
  assert.equal(okBody.post.status, "scheduled");
  assert.equal(okBody.publications.length, 1);
  assert.equal(okBody.publications[0].status, "queued");
}

function runPageAndMigrationTests() {
  const html = read("ai-chat.html");
  const js = read("ai-chat.js");
  const css = read("ai-chat.css");
  const menuJs = read("site-menu.js");
  const mig = read("supabase/migrations/20270101124000_ai_chat_and_autopilot.sql");

  // Burger-only nav & preview config order
  assert.ok(html.includes('/site-menu.css') && html.includes('/site-menu.js') && html.includes('/i18n.js'), "ai-chat.html must include global burger nav and i18n");
  assert.ok(!/<aside[^>]*class=["'][^"']*(?:av-workspace-nav|side-rail|admin-sidebar)/i.test(html), "ai-chat.html must not contain a permanent sidebar");
  const prevIdx = html.indexOf('/supabase-preview-config.js');
  const cfgIdx = html.indexOf('/supabase-config.js');
  assert.ok(prevIdx > 0 && prevIdx < cfgIdx, "supabase-preview-config.js must load before supabase-config.js");

  // Two modes + quick chips + attach + autopilot dialog
  for (const id of ['id="tab-assistant"', 'id="tab-manual"', 'id="panel-assistant"', 'id="panel-manual"', 'id="aic-thread"', 'id="aic-chat-file"', 'id="aic-ap-dialog"', 'id="ap-enabled"']) {
    assert.ok(html.includes(id), "ai-chat.html missing element: " + id);
  }
  for (const chip of ['data-chip="week_plan"', 'data-chip="trends"', 'data-chip="caption"', 'data-chip="schedule"']) {
    assert.ok(html.includes(chip), "ai-chat.html missing quick-command chip: " + chip);
  }

  // 3-language i18n (UZ/RU/EN)
  assert.ok(js.includes("Bu hafta uchun 5 ta post rejasi") && js.includes("План из 5 постов на эту неделю") && js.includes("5-post plan for this week"), "ai-chat.js must include UZ/RU/EN translations");
  assert.ok(js.includes("AIVANTA_I18N?.register"), "ai-chat.js must register translations with AIVANTA_I18N");
  assert.ok(css.includes("--aic-violet"), "ai-chat.css must use AIVANTA black/violet theme tokens");

  // Burger menu has AIVANTA AI as first item in WORKFLOW
  const wfIdx = menuJs.indexOf('title: "WORKFLOW"');
  const aiIdx = menuJs.indexOf('href: "/ai-chat.html", label: "AIVANTA AI"');
  const createIdx = menuJs.indexOf('href: "/workflow.html?step=create", label: "Create"');
  assert.ok(wfIdx > 0 && aiIdx > wfIdx && aiIdx < createIdx, "AIVANTA AI must be the first item of WORKFLOW in site-menu.js");

  // Migration version convention and ordering
  const migrations = fs.readdirSync(path.join(root, "supabase/migrations")).filter(f => f.endsWith(".sql")).sort();
  const migrationName = "20270101124000_ai_chat_and_autopilot.sql";
  assert.match(migrationName, /^\d{14}_ai_chat_and_autopilot\.sql$/);
  assert.ok(migrations.includes(migrationName), "AI chat migration must exist");
  assert.ok(migrations.indexOf(migrationName) < migrations.indexOf("20270101170000_ai_chat_autopilot_rls_optimization.sql"), "RLS optimization must follow the original AI chat migration");
  assert.ok(migrations.indexOf("20270101170000_ai_chat_autopilot_rls_optimization.sql") < migrations.indexOf("20270101180000_seed_gemini_runtime_rates.sql"), "Gemini rate seed must follow the RLS optimization");
  const aiChatServer = read("netlify/functions/ai-chat.js");
  assert.ok(aiChatServer.includes("prompt,") && aiChatServer.includes("request: async (outputLimit) =>"), "AI Chat must use the current provider cost-guard contract");
  assert.ok(!aiChatServer.includes("promptText: prompt") && !aiChatServer.includes("runProvider:"), "AI Chat must not use the retired provider cost-guard arguments");
  assert.ok(aiChatServer.includes("AI_COST_OUTCOME_UNCERTAIN"), "AI Chat must not automatically retry an ambiguous provider outcome");
  assert.ok(aiChatServer.includes("gemini-3.1-flash-lite") && aiChatServer.includes("gemini-3.8-flash"), "AI Chat must use current Gemini fallback models");
  assert.ok(!migrations.includes("202701010001_ai_chat_and_autopilot.sql"), "old 12-digit migration filename must be removed");

  // Render every action type and status in all three languages.
  const vm = require("node:vm");
  const currentLanguage = "uz";
  const labelStart = js.indexOf("  const ACTION_TYPE_LABELS =");
  const labelEnd = js.indexOf("  function renderThread()");
  assert.ok(labelStart >= 0 && labelEnd > labelStart);
  const expected = {
    create_draft_post: ["Create draft post", "Post qoralamasini yaratish", "Создать черновик поста"],
    write_caption: ["Write caption", "Tavsif yozish", "Написать описание"],
    suggest_hashtags: ["Suggested hashtags", "Tavsiya etilgan xeshteglar", "Рекомендуемые хэштеги"],
    content_plan_week: ["Weekly content plan", "Haftalik kontent rejasi", "Недельный контент-план"],
    schedule_suggestion: ["Schedule suggestion", "Joylash vaqti bo‘yicha taklif", "Предложение времени публикации"],
    trend_ideas: ["Trend ideas", "Trend g‘oyalari", "Идеи на основе трендов"]
  };
  // Load the actual page script with the actual shared i18n implementation.
  const listeners = {};
  const fakeElement = () => ({ hidden: false, value: "", textContent: "", innerHTML: "", dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, querySelectorAll() { return []; }, appendChild() {} });
  const elements = {};
  const getElement = id => elements[id] || (elements[id] = fakeElement());
  const context = {
    console, URLSearchParams, URL, Date, WeakMap, CustomEvent: class {},
    location: { search: "?demo=1", pathname: "/ai-chat.html" },
    localStorage: { getItem() { return currentLanguage; }, setItem() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame() { return 0; },
    setTimeout() { return 0; },
    fetch: async () => { throw new Error("Network disabled in test"); },
    document: {
      readyState: "loading", documentElement: { classList: { add() {} } },
      body: null, title: "",
      getElementById: getElement,
      querySelector(selector) { return selector.startsWith("#") ? getElement(selector.slice(1)) : null; },
      querySelectorAll() { return []; },
      addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
      createElement: fakeElement
    }
  };
  context.window = context;
  context.addEventListener = (name, fn) => { (listeners[name] ||= []).push(fn); };
  context.dispatchEvent = event => { (listeners[event.type] || []).forEach(fn => fn(event)); };
  context.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };
  vm.createContext(context);
  vm.runInContext(read("i18n.js"), context);
  vm.runInContext(js, context);
  const translationsStart = js.indexOf("  const TRANSLATIONS =");
  const translationsEnd = js.indexOf("  const t =");
  context.AIVANTA_I18N.register(vm.runInContext(js.slice(translationsStart, translationsEnd) + "\nTRANSLATIONS;", context));

  // Render cards using the page's registered translations.
  const cardContext = {
    t: key => context.AIVANTA_I18N.t(key),
    esc: v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    Date
  };
  cardContext.uploadedAssets = new Map();
  vm.createContext(cardContext);
  vm.runInContext(js.slice(labelStart, labelEnd), cardContext);
  for (const [index, language] of ["en", "uz", "ru"].entries()) {
    context.AIVANTA_I18N.setLanguage(language, { persist: false });
    for (const [type, labels] of Object.entries(expected)) {
      const card = vm.runInContext("renderActionCard", cardContext)({ id: "a", type, status: "pending_approval" }, 0, 0);
      assert.ok(card.includes('>' + labels[index] + '</span>'), language + " action type: " + type + " => " + card);
      const pending = ["Pending approval", "Tasdiq kutilmoqda", "Ожидает одобрения"][index];
      assert.ok(card.includes('>' + pending + '</span>'), language + " pending status");
    }
    const states = [
      [{ status: "approved" }, ["Approved (Draft)", "Tasdiqlandi (Qoralama)", "Одобрено (Черновик)"]],
      [{ status: "approved", executed_mode: "autopilot_scheduled" }, ["Scheduled (Autopilot)", "Rejalashtirildi (Avtopilot)", "Запланировано (Автопилот)"]],
      [{ status: "scheduled" }, ["Scheduled (Autopilot)", "Rejalashtirildi (Avtopilot)", "Запланировано (Автопилот)"]],
      [{ status: "rejected" }, ["Rejected", "Rad etildi", "Отклонено"]]
    ];
    for (const [state, labels] of states) {
      const card = vm.runInContext("renderActionCard", cardContext)({ id: "a", type: "create_draft_post", ...state }, 0, 0);
      assert.ok(card.includes('>' + labels[index] + '</span>'), language + " status: " + state.status);
    }
  }

  // Migration has RLS and workspace isolation
  assert.ok(mig.includes("ALTER TABLE public.ai_chat_messages ENABLE ROW LEVEL SECURITY;"));
  assert.ok(mig.includes("ALTER TABLE public.ai_autopilot_settings ENABLE ROW LEVEL SECURITY;"));
  assert.ok(mig.includes("enabled boolean NOT NULL DEFAULT false"));
  assert.ok(mig.includes("REVOKE ALL ON public.ai_chat_messages FROM anon;"));
  assert.ok(mig.includes("REVOKE ALL ON public.ai_autopilot_settings FROM anon;"));
}

(async () => {
  await runFunctionTests();
  runPageAndMigrationTests();
  console.log("PASS: AI Chat function (auth, cross-workspace, allowlist, autopilot fail-closed limits, RBAC, mock provider, sample trends), page, i18n, burger nav, and RLS migration tests passed.");
})().catch(err => {
  console.error("FAIL:", err);
  process.exit(1);
});
