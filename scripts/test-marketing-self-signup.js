"use strict";

// Behavior tests for Marketing OS self-signup and first-workspace onboarding.
// - Account creation goes through Supabase Auth signUp (same as AIVANTA Social).
// - A signed-in user without a workspace can create their own workspace (owner) and first client.
// - Cross-tenant: onboarding never targets a workspace id supplied by the page, membership reads are
//   scoped to the signed-in user, and the server refuses client creation/listing in another workspace.
// Runs the browser scripts in a minimal DOM stub and the Netlify function against a mocked Supabase REST API.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function settle(predicate, rounds = 40) { for (let i = 0; i < rounds && !predicate(); i++) await tick(); }

function makeElement(id) {
  const listeners = {};
  return {
    id, value: "", _html: "", textContent: "", hidden: false, disabled: false, checked: false, autocomplete: "",
    get innerHTML() { return this._html; },
    set innerHTML(html) { this._html = String(html); const first = this._html.match(/<option value="([^"]*)"/); if (first) this.value = first[1]; },
    classList: { toggle() {} },
    addEventListener(type, handler) { (listeners[type] ||= []).push(handler); },
    scrollIntoView() {},
    async dispatch(type, event = { preventDefault() {} }) { for (const handler of listeners[type] || []) await handler(event); }
  };
}

// In-memory backend shared by the browser stubs.
function makeBackend(options = {}) {
  const state = {
    users: { "token-a": { id: "user-a", email: "a@example.test" }, "token-b": { id: "user-b", email: "b@example.test" } },
    memberships: options.memberships || [
      { workspace_id: "ws-b", user_id: "user-b", role: "owner", workspaces: { id: "ws-b", name: "B Agency", slug: "agency-b" } }
    ],
    clients: options.clients || [{ id: "client-b", workspace_id: "ws-b", name: "B Brand" }],
    calls: []
  };
  return state;
}

function browserFetch(state, token) {
  return async (input, options = {}) => {
    const url = String(input);
    const method = options.method || "GET";
    const body = options.body ? JSON.parse(options.body) : null;
    const bearer = String(options.headers?.Authorization || "").replace(/^Bearer\s+/i, "");
    state.calls.push({ url, method, body, bearer });
    const user = state.users[bearer];
    if (url.includes("social-account-manager")) {
      if (!user) return { ok: false, status: 401, json: async () => ({ error: "Sign in is required." }) };
      const memberOf = wid => state.memberships.find(m => m.workspace_id === wid && m.user_id === user.id);
      if (method === "GET") {
        const wid = new URL(url, "https://aivanta.test").searchParams.get("workspace_id");
        if (!memberOf(wid)) return { ok: false, status: 403, json: async () => ({ error: "Workspace access denied." }) };
        return { ok: true, status: 200, json: async () => ({ clients: state.clients.filter(c => c.workspace_id === wid), accounts: [] }) };
      }
      if (method === "POST" && body?.action === "create_client") {
        const m = memberOf(body.workspace_id);
        if (!m || !["owner", "admin", "editor"].includes(m.role)) return { ok: false, status: 403, json: async () => ({ error: "Workspace owner, admin or editor access is required." }) };
        const client = { id: "client-" + (state.clients.length + 1), workspace_id: body.workspace_id, name: body.name };
        state.clients.push(client);
        return { ok: true, status: 201, json: async () => ({ client }) };
      }
    }
    return { ok: true, status: 200, json: async () => ({ posts: [], publications: [], campaigns: [], articles: [], assets: [] }) };
  };
}

function loadPage(pageScript, state, token, extra = {}) {
  const elements = new Map();
  const $ = id => { if (!elements.has(id)) { const el = makeElement(id); el.hidden = id === "onboarding" || id === "app"; elements.set(id, el); } return elements.get(id); };
  const authCalls = [];
  const session = token ? { access_token: token, user: state.users[token] } : null;
  const db = {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      signInWithPassword: async creds => { authCalls.push({ type: "signin", creds }); return { data: {}, error: null }; },
      signUp: async creds => { authCalls.push({ type: "signup", creds }); return extra.signUpResult || { data: { session: null, user: { id: "new" } }, error: null }; },
      signOut: async () => ({})
    },
    from(table) {
      assert.equal(table, "workspace_members");
      const filters = {};
      const query = {
        select() { return query; },
        eq(column, value) { filters[column] = value; return query; },
        then(resolve, reject) {
          state.calls.push({ url: "rest:workspace_members", filters: { ...filters } });
          const data = state.memberships.filter(m => m.user_id === filters.user_id).map(m => ({ workspace_id: m.workspace_id, workspaces: m.workspaces }));
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        }
      };
      return query;
    },
    async rpc(name, args) {
      state.calls.push({ url: "rpc:" + name, args });
      if (name !== "aivanta_create_personal_workspace") return { data: null, error: { message: "unknown function" } };
      const user = session.user;
      const existing = state.memberships.find(m => m.user_id === user.id);
      if (existing) return { data: [{ id: existing.workspace_id }], error: null };
      const ws = { id: "ws-" + user.id, name: args.workspace_name, slug: "agency-" + user.id };
      state.memberships.push({ workspace_id: ws.id, user_id: user.id, role: "owner", workspaces: ws });
      return { data: [{ id: ws.id, name: ws.name }], error: null };
    }
  };
  const redirects = [];
  const window = { supabase: { createClient: () => db }, AIVANTA_SUPABASE_URL: "https://supabase.test", AIVANTA_SUPABASE_KEY: "anon",
    location: undefined };
  const location = { reload() {}, assign(url) { redirects.push(url); }, replace(url) { redirects.push(url); }, search: "", pathname: "/" + pageScript.replace(/\.js$/, ".html"), hash: "" };
  window.location = location;
  const windowEvents = new EventTarget();
  window.addEventListener = windowEvents.addEventListener.bind(windowEvents);
  window.removeEventListener = windowEvents.removeEventListener.bind(windowEvents);
  window.dispatchEvent = windowEvents.dispatchEvent.bind(windowEvents);
  const classes = () => {
    const values = new Set();
    return { add: name => values.add(name), remove: name => values.delete(name), contains: name => values.has(name),
      toggle(name, force) { const enabled = force === undefined ? !values.has(name) : Boolean(force); if (enabled) values.add(name); else values.delete(name); return enabled; } };
  };
  const documentEvents = new EventTarget();
  const document = {
    getElementById: $, querySelectorAll: () => [],
    addEventListener: documentEvents.addEventListener.bind(documentEvents),
    removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    documentElement: { classList: classes() }, body: { classList: classes() }
  };
  const context = vm.createContext({
    window, document, fetch: browserFetch(state, token), console, URL, URLSearchParams, Response, Intl,
    confirm: () => true, location, setTimeout, clearTimeout
  });
  vm.runInContext(read("marketing-onboarding.js"), context, { filename: "marketing-onboarding.js" });
  vm.runInContext(read(pageScript), context, { filename: pageScript });
  return { $, authCalls, redirects, context, document, window, onboarding: window.AIVANTA_MARKETING_ONBOARDING, db, session };
}

(async () => {
  // ---------- Static checks: markup, legal links, no privileged keys ----------
  for (const file of ["marketing-studio.html", "marketing-connections.html", "creative-studio.html"]) {
    const html = read(file);
    assert.match(html, /id="signup-toggle"/, file + " should offer account creation");
    assert.match(html, /href="\/privacy\.html"/, file + " should link the privacy policy");
    assert.match(html, /href="\/terms\.html"/, file + " should link the terms of service");
    assert.match(html, /marketing-onboarding\.js/, file + " should load the onboarding helper");
  }
  assert.match(read("marketing-studio.html"), /id="onboarding-form"/, "Marketing Studio should contain the workspace onboarding form");
  for (const file of ["marketing-onboarding.js", "marketing-studio.js", "marketing-connections.js", "creative-studio.js"]) {
    assert.doesNotMatch(read(file), /service_role|SERVICE_ROLE/, file + " must not reference the service role");
  }
  const migration = read("supabase/migrations/202612180011_personal_workspace_onboarding.sql");
  assert.match(migration, /actor uuid := auth\.uid\(\)/, "Workspace RPC must derive the user from auth.uid()");
  assert.match(migration, /revoke all on function public\.aivanta_create_personal_workspace\(text\) from public, anon;/);
  assert.match(migration, /values \(new_workspace_id, actor, 'owner'\)/, "Workspace creator becomes owner");

  // ---------- 1. Signed-out visitor can switch to account creation ----------
  {
    const state = makeBackend();
    const page = loadPage("marketing-studio.js", state, null);
    await settle(() => false, 5);
    await page.$("signup-toggle").dispatch("click");
    assert.equal(page.$("login-submit").textContent, "Create account");
    assert.equal(page.$("password").autocomplete, "new-password");
    page.$("email").value = "new@example.test"; page.$("password").value = "short";
    await page.$("login-form").dispatch("submit");
    assert.equal(page.authCalls.length, 0, "Short passwords must not be sent to signUp");
    assert.match(page.$("login-msg").textContent, /at least 8/);
    page.$("password").value = "correct-horse";
    await page.$("login-form").dispatch("submit");
    assert.equal(page.authCalls.length, 1);
    assert.equal(page.authCalls[0].type, "signup");
    assert.equal(page.authCalls[0].creds.email, "new@example.test");
    assert.match(page.$("login-msg").textContent, /Check your email/, "Unconfirmed sign-up asks the user to confirm by email");
    assert.equal(page.$("login-submit").textContent, "Sign in");
    assert.equal(page.document.documentElement.classList.contains("aivanta-auth-ready"), true);
    assert.equal(page.document.body.classList.contains("aivanta-workspace-active"), false);
    assert.equal(page.$("app").hidden, true);
  }

  // ---------- 2. Signed-in user with no workspace sees onboarding, creates workspace + first client ----------
  {
    const state = makeBackend();
    const page = loadPage("marketing-studio.js", state, "token-a");
    await settle(() => page.$("onboarding").hidden === false);
    assert.equal(page.$("onboarding").hidden, false, "User without a workspace should see onboarding");
    assert.equal(page.$("app").hidden, true);

    page.$("onboarding-workspace").value = "A Studio";
    page.$("onboarding-client").value = "A Café Brand";
    await page.$("onboarding-form").dispatch("submit");
    await settle(() => page.redirects.length > 0);

    const rpc = state.calls.find(c => c.url === "rpc:aivanta_create_personal_workspace");
    assert.ok(rpc, "Onboarding should call the personal workspace RPC");
    assert.deepEqual(Object.keys(rpc.args), ["workspace_name"], "RPC call must not carry a user or workspace id");
    assert.equal(rpc.args.workspace_name, "A Studio");
    const created = state.memberships.find(m => m.user_id === "user-a");
    assert.ok(created && created.role === "owner", "New user becomes owner of the new workspace");
    const clientPost = state.calls.find(c => c.method === "POST" && c.body?.action === "create_client");
    assert.ok(clientPost, "Onboarding should create the first client");
    assert.equal(clientPost.body.workspace_id, "ws-user-a", "First client goes into the caller's own workspace");
    assert.equal(clientPost.bearer, "token-a", "Client creation uses the user's own access token");
    assert.equal(clientPost.body.name, "A Café Brand");
    assert.match(clientPost.body.slug, /^[a-z0-9]+([_-][a-z0-9]+)*$/, "Client slug must satisfy the database constraint");
    assert.equal(page.redirects.at(-1), "/brand-strategy.html?start=1", "A new customer continues with the 5 questions about the brand");
    assert.equal(page.$("onboarding").hidden, true);
    const back = loadPage("marketing-studio.js", state, "token-a");
    await settle(() => back.$("app").hidden === false);
    assert.equal(back.$("app").hidden, false, "Studio opens when the customer comes back");
    assert.equal(back.$("workspace").value, "ws-user-a");

    // Membership reads are always scoped to the signed-in user.
    for (const call of state.calls.filter(c => c.url === "rest:workspace_members")) assert.equal(call.filters.user_id, "user-a");
  }

  // ---------- 3. Retry after a partial failure does not duplicate the workspace or client ----------
  {
    const state = makeBackend();
    const page = loadPage("marketing-studio.js", state, "token-a");
    await settle(() => page.$("onboarding").hidden === false);
    await page.onboarding.ensureWorkspace(page.db, page.session, "A Studio"); // workspace created, client step failed earlier
    page.$("onboarding-workspace").value = "A Studio";
    page.$("onboarding-client").value = "A Brand";
    await page.$("onboarding-form").dispatch("submit");
    await page.$("onboarding-form").dispatch("submit");
    assert.equal(state.memberships.filter(m => m.user_id === "user-a").length, 1, "No duplicate workspace membership");
    assert.equal(state.clients.filter(c => c.workspace_id === "ws-user-a").length, 1, "No duplicate first client");
  }

  // ---------- 4. Cross-tenant: existing member is not moved and onboarding is not shown ----------
  {
    const state = makeBackend();
    const page = loadPage("marketing-studio.js", state, "token-b");
    await settle(() => page.$("app").hidden === false);
    assert.equal(page.$("app").hidden, false);
    assert.equal(page.$("onboarding").hidden, true, "Existing members should not see onboarding");
    assert.equal(state.calls.filter(c => c.url.startsWith("rpc:")).length, 0, "Existing members do not trigger workspace creation");
  }

  // ---------- 5. Cross-tenant: helper refuses to create a client in someone else's workspace ----------
  {
    const state = makeBackend();
    const page = loadPage("marketing-studio.js", state, "token-a");
    await settle(() => page.$("onboarding").hidden === false);
    await assert.rejects(() => page.onboarding.ensureFirstClient(page.session, "ws-b", "Hijack"), /denied|required/i);
    assert.equal(state.clients.filter(c => c.workspace_id === "ws-b").length, 1, "Foreign workspace gains no client");
    // ensureWorkspace returns only the caller's own workspaces.
    const result = await page.onboarding.ensureWorkspace(page.db, page.session, "A Studio");
    assert.deepEqual(result.workspaces.map(w => w.id), ["ws-user-a"]);
  }

  // ---------- 6. Connections and Creative Studio: sign-up toggle and redirect of workspace-less users ----------
  for (const script of ["marketing-connections.js", "creative-studio.js"]) {
    const state = makeBackend();
    const page = loadPage(script, state, null);
    await settle(() => false, 5);
    await page.$("signup-toggle").dispatch("click");
    assert.equal(page.$("login-submit").textContent, "Create account", script + " should switch to account creation");
    page.$("email").value = "new@example.test"; page.$("password").value = "correct-horse";
    await page.$("login-form").dispatch("submit");
    assert.equal(page.authCalls[0]?.type, "signup", script + " should call signUp");

    const state2 = makeBackend();
    const page2 = loadPage(script, state2, "token-a");
    await settle(() => page2.redirects.length > 0);
    assert.deepEqual(page2.redirects, ["/marketing-studio.html"], script + " should send users without a workspace to onboarding");
  }

  // ---------- 7. Server-side cross-tenant denial on the real social-account-manager function ----------
  {
    process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
    process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
    const originalFetch = global.fetch;
    const restCalls = [];
    global.fetch = async (input, options = {}) => {
      const url = String(input);
      restCalls.push({ url, method: options.method || "GET", body: options.body });
      const ok = data => ({ ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data });
      if (url.includes("/auth/v1/user")) {
        const bearer = String(options.headers?.Authorization || "").replace(/^Bearer\s+/i, "");
        if (bearer === "token-a") return ok({ id: "user-a" });
        if (bearer === "token-b") return ok({ id: "user-b" });
        return { ok: false, status: 401, text: async () => "{}", json: async () => ({}) };
      }
      if (url.includes("/rest/v1/workspace_members?")) {
        const wid = decodeURIComponent((url.match(/workspace_id=eq\.([^&]*)/) || [])[1] || "");
        const uid = decodeURIComponent((url.match(/user_id=eq\.([^&]*)/) || [])[1] || "");
        return ok(wid === "ws-b" && uid === "user-b" ? [{ role: "owner" }] : []);
      }
      if (url.includes("/rest/v1/workspace_clients") && (options.method || "GET") === "POST") {
        throw new Error("Client creation must use the atomic brand quota RPC");
      }
      if (url.endsWith("/rest/v1/rpc/aivanta_create_workspace_client")) {
        assert.equal(options.method, "POST");
        const body = JSON.parse(options.body);
        assert.deepEqual(body, {
          p_workspace_id: "ws-b", p_name: "B Second", p_slug: "b-second", p_timezone: "UTC",
          p_brand_profile: {}, p_approval_required: true, p_created_by: "user-b"
        });
        return ok({ ok: true, used: 2, limit: 3, client: {
          id: "client-new", workspace_id: body.p_workspace_id, name: body.p_name,
          slug: body.p_slug, timezone: body.p_timezone, brand_profile: body.p_brand_profile,
          approval_required: body.p_approval_required, created_by: body.p_created_by
        } });
      }
      if (url.includes("/rest/v1/workspace_clients")) return ok([{ id: "client-b", workspace_id: "ws-b", name: "B Brand" }]);
      return ok([]);
    };
    try {
      const { handler } = require("../netlify/functions/social-account-manager.js");
      const post = (token, body) => handler({ httpMethod: "POST", headers: token ? { authorization: "Bearer " + token } : {}, body: JSON.stringify(body) });
      const get = (token, query) => handler({ httpMethod: "GET", headers: token ? { authorization: "Bearer " + token } : {}, queryStringParameters: query });

      const clientWrites = () => restCalls.filter(c => c.method !== "GET" &&
        (c.url.endsWith("/rest/v1/workspace_clients") || c.url.endsWith("/rest/v1/rpc/aivanta_create_workspace_client")));
      let res = await post("token-a", { action: "create_client", workspace_id: "ws-b", name: "Intruder", slug: "intruder" });
      assert.equal(res.statusCode, 403, "User A must not create a client in B's workspace");
      assert.equal(clientWrites().length, 0, "Denied request must not insert");

      res = await get("token-a", { workspace_id: "ws-b" });
      assert.equal(res.statusCode, 403, "User A must not list B's clients");
      assert.doesNotMatch(res.body, /B Brand/);

      res = await post(null, { action: "create_client", workspace_id: "ws-b", name: "Anon", slug: "anon" });
      assert.equal(res.statusCode, 401, "Anonymous client creation is rejected");

      res = await post("token-a", { action: "create_client", workspace_id: "ws-user-a", name: "A Brand", slug: "a-brand" });
      assert.equal(res.statusCode, 403, "A workspace where the user has no membership is denied");

      assert.equal(clientWrites().length, 0, "Anonymous and cross-tenant requests must never call the creation RPC");
      res = await post("token-b", { action: "create_client", workspace_id: "ws-b", name: "B Second", slug: "b-second" });
      assert.equal(res.statusCode, 201, "The owner can still create clients in their own workspace");
      assert.equal(clientWrites().length, 1);
      assert.equal(JSON.parse(res.body).client.workspace_id, "ws-b");
    } finally {
      global.fetch = originalFetch;
    }
  }

  console.log("Marketing OS self-signup tests passed.");
})().catch(error => { console.error(error); process.exit(1); });
