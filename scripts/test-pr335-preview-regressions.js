"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");
const { PUBLIC_FILES } = require("./build-public-site.js");

// Every public page that loads the Supabase config must first load the preview config.
for (const f of PUBLIC_FILES.filter(f => f.endsWith(".html"))) {
  const html = read(f);
  const config = html.indexOf('src="/supabase-config.js"');
  if (config < 0) continue;
  const preview = html.indexOf('src="/supabase-preview-config.js"');
  assert.ok(preview >= 0 && preview < config, f + " must load /supabase-preview-config.js before /supabase-config.js");
}

// Removing the legacy Social sidebar must not stop Social from starting.
const social = read("social.js");
assert.ok(social.includes("$('openComposer')?.addEventListener('click'"), "removed Social sidebar composer button must be optional");
assert.ok(read("social.html").includes('id="mobileCreate"'), "Social must retain the header create button");

// The drawer must be visible as soon as it opens so its initial focus succeeds.
const css = read("site-menu.css");
assert.match(css, /\.avm-panel\.is-open\s*\{[^}]*visibility:\s*visible;[^}]*visibility 0s;/);
assert.ok(read("site-menu.js").includes("if (!panel.contains(document.activeElement))"), "Tab must return focus to the open drawer");

assert.ok(social.includes("const mobileNav=document.querySelector('.mobile-nav');if(mobileNav)"), "removed Social mobile navigation must be optional");
assert.ok(read("account-pages.js").includes('window.addEventListener("aivanta:languagechange"'), "Settings language selector must follow language changes");


// AI video title is saved per user and restored with the workflow draft.
{
  const vm = require("node:vm");
  const wf = read("workflow.js");
  const extract = (start, end) => {
    const a = wf.indexOf(start), b = wf.indexOf(end, a);
    assert.ok(a >= 0 && b > a, "missing workflow code: " + start);
    return wf.slice(a, b);
  };
  const listeners = {};
  const elements = {};
  const storage = new Map();
  const ctx = {
    document: { documentElement: { lang: "uz" } },
    window: { AIVANTA_I18N: { getLanguage: () => "uz" } },
    location: { search: "" },
    localStorage: {
      getItem: k => storage.has(k) ? storage.get(k) : null,
      setItem: (k, v) => storage.set(k, v)
    },
    setTimeout, clearTimeout, console
  };
  ctx.$ = id => elements[id] || (elements[id] = {
    value: "", textContent: "",
    addEventListener: (name, fn) => { listeners[id + ":" + name] = fn; }
  });
  vm.createContext(ctx);
  vm.runInContext(
    'let session={user:{id:"one"}}; let saveTimer=null; let autosaveLabel="";\n' +
    extract("  const defaultState =", "  function setStatus") +
    extract("  function updateAutosaveLabel", "  async function api") +
    extract('  $("wf-ai-video-title")', '  $("wf-ai-video-form")'),
    ctx
  );
  const input = ctx.$("wf-ai-video-title");
  input.value = "My saved video";
  listeners["wf-ai-video-title:input"]({ target: input });
  assert.equal(JSON.parse(storage.get("aivanta_workflow_draft_v1:one")).aiVideoTitle, "My saved video");
  assert.equal(ctx.$("wf-autosave-text").textContent.startsWith("Saqlandi · "), true);
  vm.runInContext('state=defaultState(); assertRestore(); function assertRestore(){restoreDraft();}', ctx);
  assert.equal(vm.runInContext("state.aiVideoTitle", ctx), "My saved video");
  storage.set("aivanta_workflow_draft_v1:one", JSON.stringify({ step: "create" }));
  vm.runInContext("restoreDraft()", ctx);
  assert.equal(vm.runInContext("state.aiVideoTitle", ctx), "");
  assert.ok(wf.includes('if ($("wf-ai-video-title")) $("wf-ai-video-title").value = typeof state.aiVideoTitle === "string" ? state.aiVideoTitle : "";'));
  assert.equal((wf.match(/if \(\$\("wf-ai-video-title"\)\) \$\("wf-ai-video-title"\)\.value = "";/g) || []).length, 2);
}

console.log("PASS: preview configuration, Social startup, drawer focus, and AI video title persistence regressions.");
