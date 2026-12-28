#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(root, rel), "utf8");

const indexHtml = read("index.html");
const studioHtml = read("marketing-studio.html");
const plansHtml = read("plans.html");
const billingHtml = read("billing.html");
const upgradeHtml = read("upgrade.html");
const netlifyToml = read("netlify.toml");
const i18nJs = read("i18n.js");

function extractHeaderNav(html, name) {
  const header = html.match(/<header[\s\S]*?<\/header>/i);
  assert.ok(header, name + " must contain a <header>");
  const nav = header[0].match(/<nav[\s\S]*?<\/nav>/i);
  assert.ok(nav, name + " header must contain a <nav>");
  return nav[0].replace(/\s+/g, " ").trim();
}

const indexNav = extractHeaderNav(indexHtml, "index.html");
const studioNav = extractHeaderNav(studioHtml, "marketing-studio.html");
const plansNav = extractHeaderNav(plansHtml, "plans.html");

assert.equal(indexNav, studioNav, "index.html header nav must match marketing-studio.html primary navigation");
assert.equal(indexNav, plansNav, "index.html header nav must match plans.html primary navigation");
assert.ok(!indexNav.includes("Brand Strategy") && !indexNav.includes("Brand OS") && !indexNav.includes(">Publishing<"),
  "index.html header nav must not retain legacy module labels");

for (const fromPath of ["/billing.html", "/billing", "/upgrade.html", "/upgrade"]) {
  const pattern = new RegExp(
    '\\[\\[redirects\\]\\]\\s*from\\s*=\\s*"' + fromPath.replace(".", "\\.") + '"\\s*to\\s*=\\s*"/plans\\.html"\\s*status\\s*=\\s*301\\s*force\\s*=\\s*true'
  );
  assert.ok(pattern.test(netlifyToml), "netlify.toml must 301 force-redirect " + fromPath + " to /plans.html");
}

for (const [name, html] of [["billing.html", billingHtml], ["upgrade.html", upgradeHtml]]) {
  assert.ok(html.includes('content="noindex,nofollow"'), name + " must remain noindex,nofollow");
  assert.ok(html.includes('http-equiv="refresh" content="0;url=/plans.html"'), name + " must include meta refresh to /plans.html");
  assert.ok(html.includes('window.location.replace("/plans.html")'), name + " must redirect clients to /plans.html");
  assert.ok(html.includes("This demo preview page has moved to Plans."), name + " must clearly disclose demo redirect status");
  assert.ok(html.includes('href="/plans.html"'), name + " must provide a direct link to /plans.html");
  assert.equal(extractHeaderNav(html, name), studioNav, name + " fallback header nav must match primary navigation");
}

for (const phrase of [
  "Demo preview moved.",
  "This demo preview page has moved to Plans. No real payments are processed here.",
  "Go to Plans →"
]) {
  assert.ok(i18nJs.includes('"' + phrase + '"'), "i18n.js missing UZ/RU/EN translation for: " + phrase);
}

console.log("PASS: homepage navigation matches primary menu and /billing.html & /upgrade.html safely redirect/disclose demo status.");
