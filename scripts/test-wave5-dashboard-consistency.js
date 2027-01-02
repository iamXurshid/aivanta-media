"use strict";
// Wave 5 dashboard data consistency. Runs the real workspace-shell.js and
// marketing-studio.js in minimal DOM stubs, and the real marketing-readiness
// function against an in-memory database. No network or live services.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const shellSource = fs.readFileSync(path.join(ROOT, "workspace-shell.js"), "utf8");
const studioSource = fs.readFileSync(path.join(ROOT, "marketing-studio.js"), "utf8");
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
let passed = 0;
function ok(condition, message) { assert.ok(condition, message); passed++; }

// ---------- workspace-shell.js stub DOM ----------
function loadShell() {
  const elements = new Map();
  function makeElement(id) {
    const classes = new Set();
    const el = {
      id, _html: "", textContent: "", hidden: false, children: [], dataset: {},
      get innerHTML() { return this._html; },
      set innerHTML(html) {
        this._html = String(html);
        for (const [, found] of this._html.matchAll(/\sid="([^"]+)"/g)) if (!elements.has(found)) elements.set(found, makeElement(found));
      },
      classList: {
        toggle(name, force) { if (force === undefined ? !classes.has(name) : force) classes.add(name); else classes.delete(name); },
        remove(name) { classes.delete(name); }, add(name) { classes.add(name); }, contains(name) { return classes.has(name); }
      },
      setAttribute() {}, addEventListener() {}, appendChild(child) { this.children.push(child); if (child.id) elements.set(child.id, child); },
      insertBefore(child) { this.children.push(child); if (child.id) elements.set(child.id, child); },
      querySelector() { return makeElement("query"); }, closest() { return null; }
    };
    return el;
  }
  const $ = id => { if (!elements.has(id)) elements.set(id, makeElement(id)); return elements.get(id); };
  $("app");
  const registered = [];
  const window = { addEventListener() {}, AIVANTA_I18N: { register(rows) { registered.push(...rows); } } };
  const document = {
    readyState: "complete", body: {}, documentElement: { classList: { add() {} } },
    getElementById: id => elements.get(id) || null,
    createElement: () => makeElement(""),
    querySelectorAll: () => [],
    addEventListener() {}
  };
  const context = vm.createContext({ window, document, console, location: { hash: "" }, localStorage: { getItem: () => null, setItem() {} }, Date });
  vm.runInContext(shellSource, context, { filename: "workspace-shell.js" });
  const shell = window.AIVANTA_WORKSPACE_SHELL;
  shell.init({});
  return { shell, $, registered };
}

const baseData = {
  userId: "user-1", clientId: "cl-1", client: "Edu",
  posts: [{ id: "p1", title: "Post", status: "approved", created_at: "2026-12-28T10:00:00Z" }],
  campaigns: [],
  publications: [
    { id: "d1", post_id: "p1", platform: "tiktok", status: "failed" },
    { id: "d2", post_id: "p1", platform: "youtube", status: "failed" },
    { id: "d3", post_id: "p1", platform: "tiktok", status: "failed" },
    { id: "d4", post_id: "p1", platform: "youtube", status: "failed" }
  ],
  accounts: [
    { id: "a1", client_id: "cl-1", platform: "tiktok", account_name: "Edu TikTok", status: "connected", last_error_code: "PROVIDER_HTTP_401" },
    { id: "a2", client_id: "cl-1", platform: "youtube", account_name: "Edu YouTube", status: "connected", token_expires_at: "2026-12-01T00:00:00Z", last_error_code: "TOKEN_CREDENTIAL_DECRYPTION_FAILED" },
    { id: "a3", client_id: "cl-1", platform: "telegram", account_name: "Edu Telegram", status: "connected" },
    { id: "a4", client_id: "cl-2", platform: "facebook", account_name: "Other client", status: "connected" }
  ]
};

function metricValue(html, label) {
  const escaped = label.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
  const m = html.match(new RegExp("<small>" + escaped + "</small><b>([^<]*)</b>"));
  return m ? m[1] : null;
}

(async () => {
  // Bug 1: loading shows a skeleton, not fake zeros; failures show an error state.
  {
    const { shell, $ } = loadShell();
    const initial = $("av-overview-summary").innerHTML;
    ok(initial.includes('data-dashboard-state="loading"') && initial.includes("Loading dashboard data"), "overview must show a loading state before data arrives");
    ok(!/<b>\d/.test(initial), "overview must not show numeric counts while loading: " + initial);
    shell.setData({ ...baseData, loadState: "loading" });
    ok($("av-overview-summary").innerHTML.includes('data-dashboard-state="loading"'), "overview stays in loading state while loadState is loading");
    ok($("av-calendar-board").innerHTML.includes('data-dashboard-state="loading"'), "calendar shows loading state");
    ok($("av-social-board").innerHTML.includes('data-dashboard-state="loading"'), "social accounts show loading state");
    shell.setData({ loadState: "error", loadError: "Request failed." });
    const failed = $("av-overview-summary").innerHTML;
    ok(failed.includes('data-dashboard-state="error"') && failed.includes("Dashboard data could not be loaded") && failed.includes("Request failed."), "overview must show an error state when loading fails");
    ok(!/<b>\d/.test(failed), "error state must not show zero counts");
    shell.setData({ ...baseData, loadState: "ready" });
    ok(!$("av-overview-summary").innerHTML.includes("data-dashboard-state"), "overview renders data once ready");
    ok(studioSource.includes('setDashboardLoadState("loading")') && studioSource.includes('setDashboardLoadState("error"'), "marketing-studio must drive loading and error states");
    ok(/catch \(error\) \{\s*setDashboardLoadState\("error", error\.message\);/.test(studioSource), "a failed workspace load must switch the dashboard to the error state");
  }

  // Bug 2: publish counts use the analytics source and say what is counted.
  {
    const { shell, $ } = loadShell();
    shell.setData({
      ...baseData, loadState: "ready",
      analytics: { period_days: 30, metrics: { total_destinations: 4, destinations_published: 0, destinations_failed: 4 } }
    });
    const html = $("av-overview-summary").innerHTML;
    ok(!html.includes("Total publishes"), "overview must not label all attempts as publishes");
    ok(html.includes("<small>Publish attempts</small><b>4</b>"), "overview shows publish attempts: " + html);
    ok(/<span>0<\/span> <span>successful<\/span>/.test(html) && /<span>4<\/span> <span>failed<\/span>/.test(html), "overview shows successful and failed counts from analytics");
    ok(html.includes("<span>Last 30 days</span>"), "overview states the analytics period");
    shell.setData({ analytics: null });
    const fallback = $("av-overview-summary").innerHTML;
    ok(fallback.includes("<small>Publish attempts</small><b>4</b>") && /<span>0<\/span> <span>successful<\/span>/.test(fallback) && /<span>4<\/span> <span>failed<\/span>/.test(fallback), "without analytics, attempts are split into successful and failed from publication status");
    ok(studioSource.includes("analytics:analyticsSummary"), "marketing-studio passes the analytics summary to the dashboard");
  }

  // Bug 3: broken or expired credentials are not counted as connected.
  {
    const { shell, $ } = loadShell();
    shell.setData({ ...baseData, loadState: "ready" });
    const overview = $("av-overview-summary").innerHTML;
    ok(metricValue(overview, "Connected accounts") === "1", "only the healthy Telegram account counts as connected, got " + metricValue(overview, "Connected accounts"));
    ok(overview.includes("Needs attention"), "overview notes accounts needing attention");
    shell.show("social");
    const social = $("av-social-board").innerHTML;
    const summary = social.match(/<div><b>(\d+)<\/b><span>Connected<\/span><\/div><div><b>(\d+)<\/b><span>Needs attention<\/span><\/div><div><b>(\d+)<\/b><span>Total<\/span>/);
    ok(summary && summary[1] === "1" && summary[2] === "2" && summary[3] === "3", "social summary counts healthy connections for the selected client only: " + social.slice(0, 300));
    const youtube = social.split("<article").find(card => card.includes("Edu YouTube")) || "";
    ok(youtube.includes("Reconnect required") && youtube.includes("has-attention"), "expired YouTube card says reconnect required");
    const tiktok = social.split("<article").find(card => card.includes("Edu TikTok")) || "";
    ok(tiktok.includes("Reconnect required"), "TikTok with PROVIDER_HTTP_401 says reconnect required");
    ok(!social.includes("Other client"), "accounts of other clients are not mixed into the selected client");
    ok(shell.accountIsConnected({ status: "connected" }) === true, "healthy connected account counts");
    ok(shell.accountIsConnected({ status: "reauthorization_required" }) === false, "reauthorization_required does not count");
    ok(shell.accountIsConnected({ status: "connected", token_expired: true }) === false, "expired token does not count");
  }

  // Bug 5: duplicated status badge.
  {
    ok(studioSource.includes("postStatusLabel(post)"), "post cards use a status label helper");
    ok(!studioSource.includes("esc(post.status) + ' · ' + esc(post.approval_status)"), "post cards must not print status and approval status unconditionally");
  }

  // Translations for new text.
  {
    const { registered } = loadShell();
    for (const key of ["Publish attempts", "successful", "failed", "Loading dashboard data…", "Dashboard data could not be loaded", "Needs attention"]) {
      const row = registered.find(r => r[0] === key);
      ok(row && row[1] && row[2], "missing UZ/RU translation for " + key);
    }
    for (const key of ["System check found problems", "System checks passed with warnings"]) ok(studioSource.includes('["' + key + '"'), "missing translation for " + key);
  }

  await studioChecks();
  await readinessChecks();
  console.log("Wave 5 dashboard consistency checks passed: " + passed);
})().catch(error => { console.error(error); process.exit(1); });

// ---------- marketing-studio.js stub DOM ----------
async function studioChecks() {
  function makeElement(id) {
    const listeners = {};
    return {
      id, value: "", _html: "", textContent: "", hidden: false, disabled: false, checked: false,
      get innerHTML() { return this._html; },
      set innerHTML(html) { this._html = String(html); const first = this._html.match(/<option value="([^"]*)"/); if (first) this.value = first[1]; },
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener(type, handler) { (listeners[type] ||= []).push(handler); },
      scrollIntoView() {},
      async dispatch(type, event) { for (const handler of listeners[type] || []) await handler(event); }
    };
  }
  const elements = new Map();
  const $ = id => { if (!elements.has(id)) elements.set(id, makeElement(id)); return elements.get(id); };
  const shellCalls = [];
  const healthy = { ok: true, ai_drafts_configured: true, publishing_storage_ready: true, creative_storage_ready: true, supported_connected_accounts_count: 1, unhealthy_accounts_count: 0, checks: [{ label: "Supabase server connection", status: "ok" }] };
  let readiness = healthy;
  const posts = [
    { id: "p1", title: "Approved post", content: "a", status: "approved", approval_status: "approved", created_at: "2026-12-28T10:00:00Z" },
    { id: "p2", title: "Queued post", content: "b", status: "queued", approval_status: "approved", created_at: "2026-12-28T10:00:00Z" }
  ];
  async function fetchStub(input) {
    const url = String(input);
    let payload = {};
    if (url.includes("social-account-manager")) payload = { clients: [{ id: "cl-1", name: "Edu" }], accounts: [] };
    else if (url.includes("marketing-publisher")) payload = { posts, publications: [] };
    else if (url.includes("marketing-analytics")) payload = { period_days: 30, metrics: { total_destinations: 4, destinations_published: 0, destinations_failed: 4 } };
    else if (url.includes("marketing-readiness")) payload = readiness;
    else if (url.includes("marketing-campaigns")) payload = { campaigns: [] };
    return { ok: true, status: 200, json: async () => payload };
  }
  const query = { select() { return query; }, eq() { return Promise.resolve({ data: [{ workspaces: { id: "ws-1", name: "Workspace", slug: "workspace" } }], error: null }); } };
  const supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "token", user: { id: "user-1", email: "u@example.test" } } }, error: null }) }, from: () => query }) };
  const window = {
    supabase, AIVANTA_SUPABASE_URL: "https://supabase.test", AIVANTA_SUPABASE_KEY: "anon",
    addEventListener() {},
    AIVANTA_WORKSPACE_SHELL: { init() {}, setData(data) { shellCalls.push(data); }, show() {}, renderAgents() {} }
  };
  const document = { readyState: "complete", getElementById: $, querySelectorAll: () => [], addEventListener() {}, documentElement: { classList: { add() {} } }, body: { classList: { add() {} } } };
  const context = vm.createContext({ window, document, fetch: fetchStub, console, URL, URLSearchParams, Response, location: { search: "", reload() {} }, history: {}, setTimeout, clearTimeout });
  vm.runInContext(studioSource, context, { filename: "marketing-studio.js" });
  for (let i = 0; i < 40 && !shellCalls.some(c => c.loadState === "ready"); i++) await tick();
  ok(shellCalls.some(c => c.loadState === "ready"), "dashboard becomes ready after the workspace loads");
  const firstReady = shellCalls.findIndex(c => c.loadState === "ready");
  ok(shellCalls.slice(0, firstReady).every(c => c.loadState !== "ready"), "no ready state before data loads");
  const ready = shellCalls[firstReady];
  ok(ready.analytics && ready.analytics.metrics.destinations_failed === 4 && ready.analytics.metrics.destinations_published === 0, "dashboard receives the analytics metrics");

  // Bug 5 rendered.
  const html = $("posts").innerHTML;
  const approved = html.split("<article").find(card => card.includes("Approved post")) || "";
  const badge = (approved.match(/<span class="status">([^<]*)<\/span>/) || [])[1];
  ok(badge === "approved", "approved/approved badge must render once, got " + badge);
  const queued = html.split("<article").find(card => card.includes("Queued post")) || "";
  ok(/<span class="status">queued · approved<\/span>/.test(queued), "different status and approval status stay visible together");

  // Bug 4 client message.
  readiness = { ...healthy, unhealthy_accounts_count: 2 };
  await $("run-readiness").dispatch("click", {});
  for (let i = 0; i < 20 && !$("load-msg").textContent.includes("Channel access"); i++) await tick();
  ok($("load-msg").textContent.startsWith("System check found problems") && $("load-msg").textContent.includes("Channel access") && !/supabase|table|netlify/i.test($("readiness-results").innerHTML), "failed checks must not be reported as passed: " + $("load-msg").textContent);
  readiness = { ...healthy, ok: false, supported_connected_accounts_count: 0 };
  await $("run-readiness").dispatch("click", {});
  for (let i = 0; i < 20 && !$("load-msg").textContent.includes("warnings"); i++) await tick();
  ok($("load-msg").textContent.startsWith("System checks passed with warnings"), "warnings are reported as warnings: " + $("load-msg").textContent);
  readiness = healthy;
  await $("run-readiness").dispatch("click", {});
  for (let i = 0; i < 20 && $("load-msg").textContent !== "System checks passed for the core Marketing OS."; i++) await tick();
  ok($("load-msg").textContent === "System checks passed for the core Marketing OS.", "healthy checks still report passed");
}

// ---------- marketing-readiness function ----------
async function readinessChecks() {
  const TEST_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
  process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
  process.env.SUPABASE_URL = TEST_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-key";
  process.env.GEMINI_API_KEY = "gemini-test";
  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  let accounts = [];
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    assert.equal(url.origin, TEST_URL, "unexpected network request");
    assert.equal(options.method || "GET", "GET", "readiness must stay read-only");
    const reply = data => new Response(JSON.stringify(data), { status: 200 });
    if (url.pathname === "/auth/v1/user") return reply({ id: "admin-1" });
    if (url.pathname.endsWith("/workspace_clients") && url.searchParams.has("id")) return reply([{ id: "client-1", workspace_id: "ws-1", status: "active" }]);
    if (url.pathname.endsWith("/workspace_members")) return reply([{ role: "owner" }]);
    if (url.pathname.endsWith("/social_accounts")) {
      const connectedOnly = url.searchParams.get("status") === "eq.connected";
      return reply(connectedOnly ? accounts.filter(a => a.status === "connected") : accounts);
    }
    return reply([]);
  };
  const { handler } = require(path.join(ROOT, "netlify/functions/marketing-readiness.js"));
  const run = async () => JSON.parse((await handler({ httpMethod: "GET", headers: { authorization: "Bearer session" }, queryStringParameters: { client_id: "client-1" } })).body);

  accounts = [
    { id: "t", platform: "tiktok", status: "connected", last_error_code: "PROVIDER_HTTP_401" },
    { id: "y", platform: "youtube", status: "connected", last_error_code: "TOKEN_CREDENTIAL_DECRYPTION_FAILED" },
    { id: "g", platform: "telegram", status: "connected" }
  ];
  let report = await run();
  const credential = report.checks.find(c => c.id === "account-credentials");
  ok(credential && credential.status === "error", "readiness must flag broken stored credentials");
  ok(credential.detail.includes("tiktok (PROVIDER_HTTP_401)") && credential.detail.includes("youtube (TOKEN_CREDENTIAL_DECRYPTION_FAILED)"), "credential check names the failing platforms and codes: " + credential.detail);
  ok(report.ok === false, "readiness ok must be false when credential checks fail");
  ok(report.connected_accounts_count === 1 && report.supported_connected_accounts_count === 1, "readiness counts only healthy connected accounts");

  accounts = [{ id: "g", platform: "telegram", status: "connected" }];
  report = await run();
  ok(report.ok === true, "healthy accounts keep readiness ok");
  ok(report.checks.find(c => c.id === "account-credentials").status === "ok", "healthy credential check is ok");
}
