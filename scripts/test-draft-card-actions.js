"use strict";

// Verifies that Marketing Studio draft cards render their Edit draft / Delete buttons
// and that the delegated click handlers act on those buttons.
// Runs marketing-studio.js in a minimal DOM stub, so no dependencies are required.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "marketing-studio.js"), "utf8");

function makeElement(id) {
  const listeners = {};
  return {
    id, value: "", _html: "", textContent: "", hidden: false, disabled: false, checked: false,
    // Mimic a <select>: assigning options selects the first one.
    get innerHTML() { return this._html; },
    set innerHTML(html) { this._html = String(html); const first = this._html.match(/<option value="([^"]*)"/); if (first) this.value = first[1]; },
    classList: { toggle() {} },
    addEventListener(type, handler) { (listeners[type] ||= []).push(handler); },
    scrollIntoView() {},
    async dispatch(type, event) { for (const handler of listeners[type] || []) await handler(event); }
  };
}

const elements = new Map();
const $ = id => { if (!elements.has(id)) elements.set(id, makeElement(id)); return elements.get(id); };

const draft = { id: "draft-1", title: "Saved draft title", content: "Saved draft body", content_type: "reel", campaign_id: "campaign-1",
  status: "draft", approval_status: "not_required", created_at: "2026-12-20T10:00:00.000Z" };
const queued = { id: "post-2", title: "Queued post", content: "Queued body", content_type: "post", campaign_id: null,
  status: "queued", approval_status: "approved", created_at: "2026-12-20T11:00:00.000Z" };

const requests = [];
let postsPayload = [draft, queued];

async function fetchStub(input, options = {}) {
  const url = String(input);
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  requests.push({ url, method, body });
  let payload = {};
  if (url.includes("social-account-manager")) payload = { clients: [{ id: "client-1", name: "Test Brand" }], accounts: [] };
  else if (url.includes("marketing-publisher") && method === "GET") {
    payload = { posts: postsPayload, publications: [{ id: "pub-1", post_id: "post-2", platform: "telegram", status: "queued" }] };
  } else if (url.includes("marketing-publisher") && method === "PATCH") {
    if (body.action === "delete_draft") postsPayload = postsPayload.filter(post => post.id !== body.post_id);
    payload = { message: "ok" };
  }
  return { ok: true, status: 200, json: async () => payload };
}

const query = {
  select() { return query; },
  eq() { return Promise.resolve({ data: [{ workspaces: { id: "workspace-1", name: "Workspace", slug: "workspace" } }], error: null }); }
};
const supabase = {
  createClient: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: "token", user: { id: "user-1", email: "u@example.test" } } }, error: null }) },
    from: () => query
  })
};

let confirmAnswer = true;
const windowEvents = new EventTarget();
const window = {
  supabase, AIVANTA_SUPABASE_URL: "https://supabase.test", AIVANTA_SUPABASE_KEY: "anon",
  addEventListener: windowEvents.addEventListener.bind(windowEvents),
  removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
  dispatchEvent: windowEvents.dispatchEvent.bind(windowEvents)
};
const authClasses = new Set();
const bodyClasses = new Set();
const documentEvents = new EventTarget();
const document = {
  getElementById: $, querySelectorAll: () => [], title: "Marketing Studio",
  addEventListener: documentEvents.addEventListener.bind(documentEvents),
  removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
  documentElement: { classList: { add: name => authClasses.add(name), remove: name => authClasses.delete(name), contains: name => authClasses.has(name) } },
  body: { classList: { add: name => bodyClasses.add(name), remove: name => bodyClasses.delete(name), contains: name => bodyClasses.has(name) } }
};
const loginVisits = [];
const location = {
  origin: "https://local.test", pathname: "/marketing-studio", search: "?youtube=connected&channel=Test%20Channel&keep=1", hash: "",
  reload() {}, assign: url => loginVisits.push(url), replace: url => loginVisits.push(url)
};
const replacedUrls = [];
const history = {
  state: null,
  replaceState(state, title, url) {
    replacedUrls.push(url);
    const parsed = new URL(url, location.origin);
    location.search = parsed.search;
    location.hash = parsed.hash;
    this.state = state;
  }
};
const browserErrors = [];
const context = vm.createContext({
  window, document, fetch: fetchStub, console: { ...console, error: (...args) => { browserErrors.push(args); console.error(...args); } },
  URL, URLSearchParams, Response, history,
  confirm: () => confirmAnswer,
  location,
  setTimeout, clearTimeout
});

// Build a click event whose target is a button parsed out of the rendered posts markup.
function clickOn(attribute, value) {
  const html = $("posts").innerHTML;
  const match = html.match(new RegExp('<button[^>]*\\s' + attribute + '="' + value + '"[^>]*>'));
  assert.ok(match, 'Expected a rendered button with ' + attribute + '="' + value + '" in the posts list. Markup: ' + html);
  const dataset = {};
  for (const [, name, attrValue] of match[0].matchAll(/\s(data-[a-z-]+)="([^"]*)"/g)) {
    dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attrValue;
  }
  const button = { dataset, disabled: false, closest(selector) {
    const attr = selector.replace(/^\[|\]$/g, "");
    return Object.prototype.hasOwnProperty.call(dataset, attr.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())) ? button : null;
  } };
  return { target: button, button };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

(async () => {
  vm.runInContext(source, context, { filename: "marketing-studio.js" });
  for (let i = 0; i < 20 && !$("posts").innerHTML.includes("post-card"); i++) await tick();
  const html = $("posts").innerHTML;
  assert.ok(html.includes("post-card"), "Posts should render after boot. Markup: " + html);
  assert.deepEqual(browserErrors, [], "Browser startup should not log errors");
  assert.ok(authClasses.has("aivanta-auth-ready"), "Authenticated page becomes visible");
  assert.ok(bodyClasses.has("aivanta-workspace-active"), "Workspace is marked active");
  assert.equal($("youtube-result-msg").textContent, "YouTube connected successfully: Test Channel.");
  assert.deepEqual(replacedUrls, ["/marketing-studio?keep=1"]);
  window.dispatchEvent(new Event("aivanta:languagechange"));
  assert.equal($("posts").innerHTML, html, "Changing language preserves rendered draft cards");

  // 1. Draft cards expose Edit draft and Delete inside post-actions.
  const draftCard = html.split("<article").find(card => card.includes("Saved draft title"));
  assert.ok(draftCard, "Draft card should be rendered");
  const actions = (draftCard.match(/<div class="post-actions">([\s\S]*?)<\/div>/) || [])[1] || "";
  assert.match(actions, /data-draft-edit="draft-1"/, "Draft card post-actions should include the Edit draft button");
  assert.match(actions, /data-draft-delete="draft-1"/, "Draft card post-actions should include the Delete button");

  // 2. Non-draft cards do not get draft actions, and keep their existing actions.
  const queuedCard = html.split("<article").find(card => card.includes("Queued post"));
  assert.ok(queuedCard, "Queued card should be rendered");
  assert.doesNotMatch(queuedCard, /data-draft-(edit|delete)/, "Non-draft cards should not show draft actions");
  assert.match(queuedCard, /data-action="cancel" data-id="post-2"/, "Queued card should keep the Cancel queued action");

  // 3. Edit draft loads the draft into the composer.
  await $("posts").dispatch("click", clickOn("data-draft-edit", "draft-1"));
  assert.equal($("title").value, "Saved draft title");
  assert.equal($("content").value, "Saved draft body");
  assert.equal($("content-type").value, "reel");
  assert.equal($("campaign").value, "campaign-1");
  assert.equal($("publish-button").textContent, "Submit to channels");
  assert.match($("compose-msg").textContent, /Editing saved draft/);

  // Saving an edited draft updates that same draft instead of creating or publishing a post.
  const beforeSave = requests.length;
  $("content").value = "Edited draft body";
  await $("save-draft").dispatch("click", {});
  const saved = requests.slice(beforeSave).filter(r => r.method !== "GET");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].method, "PATCH");
  assert.ok(saved[0].url.includes("marketing-publisher"));
  assert.equal(saved[0].body.action, "update_draft");
  assert.equal(saved[0].body.post_id, "draft-1");
  assert.equal(saved[0].body.content, "Edited draft body");
  assert.equal($("publish-button").textContent, "Add to publishing queue");
  await $("posts").dispatch("click", clickOn("data-draft-edit", "draft-1"));

  // 4. Delete asks for confirmation, sends delete_draft, and refreshes the list.
  const before = requests.length;
  confirmAnswer = false;
  await $("posts").dispatch("click", clickOn("data-draft-delete", "draft-1"));
  assert.equal(requests.length, before, "Declining the confirmation should not delete the draft");

  confirmAnswer = true;
  await $("posts").dispatch("click", clickOn("data-draft-delete", "draft-1"));
  for (let i = 0; i < 20 && $("posts").innerHTML.includes("Saved draft title"); i++) await tick();
  const deletion = requests.slice(before).find(r => r.method === "PATCH" && r.body && r.body.action === "delete_draft");
  assert.ok(deletion, "Delete should send PATCH delete_draft");
  assert.equal(deletion.body.post_id, "draft-1");
  assert.ok(!$("posts").innerHTML.includes("Saved draft title"), "Deleted draft should disappear after refresh");

  console.log("Draft card actions test passed.");
})().catch(error => { console.error(error); process.exit(1); });
