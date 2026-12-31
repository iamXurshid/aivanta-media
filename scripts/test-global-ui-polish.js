"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const build = require("./build-public-site.js");
const pages = build.PUBLIC_FILES.filter(file => /\.html$/i.test(file));
const rootHtml = fs.readdirSync(root).filter(f => /\.html$/i.test(f));
assert.equal(pages.length, rootHtml.length, "global UI polish must cover every public HTML route");
for (const page of pages) {
  const html = fs.readFileSync(path.join(root, page), "utf8");
  const published = build.injectUiPolishAssets(html, page);
  assert.ok(published.includes('href="/ui-polish.css"'), page + " must receive global UI polish CSS");
  assert.equal(published.split('href="/ui-polish.css"').length - 1, 1, page + " must not duplicate UI polish CSS");
}
const css = fs.readFileSync(path.join(root, "ui-polish.css"), "utf8");
for (const rule of [":focus-visible", "prefers-reduced-motion:reduce", "text-size-adjust:100%", "min-height:42px", "overflow-x:clip", "font-size:16px"]) {
  assert.ok(css.includes(rule), "missing global UX safeguard: " + rule);
}
assert.ok(css.includes("--av-focus-ring"), "focus treatment must use AIVANTA violet tokens");
assert.match(css, /@media\(max-width:760px\)[\s\S]*?:where\(input,select,textarea\)\{font-size:16px!important\}/, "mobile form controls must force 16px after page-level font shorthands to prevent iOS Safari auto-zoom");
console.log("PASS: all " + pages.length + " public pages receive consistent accessible controls, focus states and mobile layout safeguards.");
