"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const menu = fs.readFileSync("site-menu.js", "utf8");
const menuCss = fs.readFileSync("site-menu.css", "utf8");
const endpoint = fs.readFileSync("netlify/functions/plan-usage-summary.js", "utf8");
const catalog = fs.readFileSync("netlify/functions/_shared/billing-plans.js", "utf8");
assert.match(menu, /\.netlify\/functions\/plan-usage-summary/);
assert.match(menu, /Authorization:\s*["']Bearer ["']\s*\+/);
assert.match(menu, /monthly_videos/);
assert.match(menu, /monthly_images/);
assert.match(menu, /monthly_stories/);
assert.match(menu, /avm-plan-usage/);
assert.match(menu, /workspace\.unlimited === true/);
assert.match(menu, /Limit unavailable/);
assert.doesNotMatch(menu, /unlimited\s*=\s*workspace\.unlimited\s*\|\|\s*limit\s*==\s*null/);
assert.match(menuCss, /\.avm-plan-usage/);
assert.match(endpoint, /workspace_members/);
assert.match(endpoint, /workspace_usage_events/);
assert.match(endpoint, /workspace_clients/);
assert.match(endpoint, /authenticate\(event\)/);
assert.match(catalog, /monthly_videos:\s*10/);
assert.match(catalog, /monthly_images:\s*50/);
assert.match(catalog, /monthly_stories:\s*30/);
assert.match(catalog, /brands:\s*1/);

// superadmin.html is an isolated owner-only control center and intentionally does not load public user navigation.
const htmlFiles = fs.readdirSync(".").filter(file => file.endsWith(".html") && file !== "superadmin.html");
const missing = htmlFiles.filter(file => {
  const html = fs.readFileSync(path.join(".", file), "utf8");
  return !html.includes("/site-menu.js") || !html.includes("/site-menu.css");
});
assert.deepEqual(missing, [], "Every root HTML page must load the global hamburger menu and its styles.");
console.log("Global plan usage menu checks passed for " + htmlFiles.length + " HTML pages.");
