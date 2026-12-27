"use strict";
// Brand Strategy / Brand OS self-signup and admin-only link checks.
// Runs the brand page scripts in a minimal DOM stub (same approach as test-marketing-self-signup.js).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");
const tick = () => new Promise(r => setTimeout(r, 0));
async function settle(n = 10) { for (let i = 0; i < n; i++) await tick(); }

function makeElement(id) {
  const listeners = {};
  return { id, value: "", innerHTML: "", textContent: "", hidden: false, disabled: false, autocomplete: "",
    classList: { toggle() {} }, querySelectorAll: () => [], querySelector: () => null,
    addEventListener(t, h) { (listeners[t] ||= []).push(h); },
    async dispatch(t, e = { preventDefault() {} }) { for (const h of listeners[t] || []) await h(e); } };
}

function loadPage(script, session, signUpResult) {
  const els = new Map();
  const $ = id => { if (!els.has(id)) els.set(id, makeElement(id)); return els.get(id); };
  const authCalls = [];
  const db = {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      signInWithPassword: async creds => { authCalls.push({ type: "signin", creds }); return { data: {}, error: null }; },
      signUp: async creds => { authCalls.push({ type: "signup", creds }); return signUpResult || { data: { session: null, user: { id: "new" } }, error: null }; },
      signOut: async () => ({})
    },
    from() { const q = { select() { return q; }, eq() { return q; }, then(res) { return Promise.resolve({ data: [], error: null }).then(res); } }; return q; },
    rpc: async () => ({ data: [], error: null })
  };
  const window = { supabase: { createClient: () => db }, AIVANTA_SUPABASE_URL: "https://supabase.test", AIVANTA_SUPABASE_KEY: "anon" };
  const location = { reload() {}, assign() {}, search: "" };
  window.location = location;
  const document = { documentElement: { classList: { add() {}, remove() {}, toggle() {} } }, getElementById: $, querySelectorAll: () => [], querySelector: () => null, createElement: makeElement, addEventListener() {} };
  const fetchStub = async () => ({ ok: true, status: 200, text: async () => "{}", json: async () => ({ clients: [] }) });
  const ctx = vm.createContext({ window, document, fetch: fetchStub, console, URL, URLSearchParams, location, setTimeout, clearTimeout, prompt: () => null });
  vm.runInContext(read("marketing-onboarding.js"), ctx);
  vm.runInContext(read(script), ctx);
  return { $, authCalls };
}

let checks = 0;
const ok = () => { checks++; };

(async () => {
  // 1. Markup: both brand pages offer account creation with the shared onboarding helper and legal links.
  for (const file of ["brand-strategy.html", "brand-os.html"]) {
    const html = read(file);
    assert.match(html, /id="signup-toggle"/, file + " should offer account creation"); ok();
    assert.match(html, /id="login-title"/); ok();
    assert.match(html, /id="login-submit"/); ok();
    assert.match(html, /marketing-onboarding\.js/, file + " should load the onboarding helper"); ok();
    assert.match(html, /href="\/privacy\.html"/); assert.match(html, /href="\/terms\.html"/); ok();
    assert.doesNotMatch(html, /service_role|SERVICE_ROLE/); ok();
  }

  for (const script of ["brand-strategy.js", "brand-os.js"]) {
    // 2. Signed-out visitor can switch to account creation and back.
    let p = loadPage(script, null);
    await settle();
    assert.equal(p.$("login").hidden, false);
    await p.$("signup-toggle").dispatch("click");
    assert.equal(p.$("login-submit").textContent, "Create account", script); ok();
    assert.equal(p.$("login-title").textContent, "Create your account"); ok();
    assert.equal(p.$("password").autocomplete, "new-password"); ok();
    await p.$("signup-toggle").dispatch("click");
    assert.equal(p.$("login-submit").textContent, "Sign in"); ok();

    // 3. Short password is rejected client-side; valid sign-up calls Supabase signUp once.
    p = loadPage(script, null);
    await settle();
    await p.$("signup-toggle").dispatch("click");
    p.$("email").value = "new@example.test"; p.$("password").value = "short";
    await p.$("login-form").dispatch("submit");
    assert.equal(p.authCalls.length, 0, script + ": short password must not reach signUp"); ok();
    assert.match(p.$("login-msg").textContent, /at least 8/); ok();
    p.$("password").value = "correct-horse";
    await p.$("login-form").dispatch("submit");
    assert.equal(p.authCalls.length, 1); ok();
    assert.equal(p.authCalls[0].type, "signup"); ok();
    assert.equal(p.authCalls[0].creds.email, "new@example.test"); ok();
    assert.match(p.$("login-msg").textContent, /Check your email/); ok();
    assert.equal(p.$("login-submit").textContent, "Sign in", "after unconfirmed sign-up the form returns to sign-in"); ok();

    // 4. Existing sign-in path unchanged.
    p = loadPage(script, null);
    await settle();
    p.$("email").value = "user@example.test"; p.$("password").value = "whatever-pass";
    await p.$("login-form").dispatch("submit");
    assert.equal(p.authCalls.length, 1); ok();
    assert.equal(p.authCalls[0].type, "signin", script + ": default submit is sign-in"); ok();
  }

  // 5. Normal-user pages do not link to admin-only Agent Manager / Platform pages.
  const adminLink = /href=["']\/?(agents|platform)(\.html)?["']|["']\/(agents|platform)\.html["']/;
  for (const file of ["index.html", "marketing-studio.html", "marketing-connections.html",
    "brand-strategy.html", "brand-os.html", "creative-studio.html", "home.js"]) {
    assert.doesNotMatch(read(file), adminLink, file + " must not link normal users to admin-only pages"); ok();
  }
  // The shared phone drawer intentionally lists every destination (including the admin-only
  // Agent Manager and Platform pages), so each such shared-menu entry must be clearly labeled
  // as admin-only, and the tablet/desktop horizontal navigation must not link to them at all.
  const menu = read("site-menu.js");
  const adminEntries = [...menu.matchAll(/\["\/(agents|platform)\.html", "([^"]*)"/g)];
  assert.ok(adminEntries.length >= 1, "shared menu admin entries must use the [href, label] tuple form"); ok();
  for (const [, page, label] of adminEntries) {
    assert.match(label, /Admin/, "site-menu.js entry for /" + page + ".html must be labeled as admin-only, got: " + label); ok();
  }
  const menuRefs = [...menu.matchAll(/["']\/?(agents|platform)(\.html)?["']/g)].length;
  assert.equal(menuRefs, adminEntries.length, "every site-menu.js reference to an admin-only page must be a labeled menu tuple"); ok();
  const desktopLinks = menu.match(/const desktopLinks = \[([\s\S]*?)\];/);
  assert.ok(desktopLinks, "tablet/desktop horizontal navigation link list must exist"); ok();
  assert.doesNotMatch(desktopLinks[1], /agents|platform/, "tablet/desktop horizontal navigation must not link normal users to admin-only pages"); ok();
  assert.match(read("index.html"), /id="modules"/, "homepage module anchor used by the platform overview link exists"); ok();

  console.log("PASS: Brand Strategy/Brand OS signup and admin-link checks (" + checks + "/" + checks + ")");
})().catch(e => { console.error(e); process.exit(1); });
