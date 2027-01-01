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

console.log("PASS: preview configuration, Social startup, and drawer focus regressions.");
