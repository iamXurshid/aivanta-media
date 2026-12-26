"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const css = fs.readFileSync(path.join(root, "marketing-connections.css"), "utf8");
const pages = ["marketing-studio.html", "creative-studio.html", "brand-os.html"];
for (const page of pages) {
  const html = fs.readFileSync(path.join(root, page), "utf8");
  assert.ok(html.includes("marketing-connections.css"), page + " must load shared workspace styles");
}
assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.studio-grid,\s*\.brand-grid\s*\{\s*grid-template-columns:\s*minmax\(0,1fr\)!important/);
assert.match(css, /\.timeline-editor,.plan-scenes\{max-width:100%;overflow-x:auto\}/);
assert.match(css, /\.asset-grid\{grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,220px\),1fr\)\)\}/);
assert.match(css, /@media\(max-width:420px\)[\s\S]*?\.social-connect-card\{grid-template-columns:36px minmax\(0,1fr\)/);
console.log("PASS: Marketing Studio, Creative Studio and Brand OS stack paired panels on tablet/mobile and constrain dense editors.");
