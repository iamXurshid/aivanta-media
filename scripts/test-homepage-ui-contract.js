"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");

const html = read("index.html");
const css = read("home.css");
const menu = read("site-menu.js");
assert.ok(!fs.existsSync(path.join(root, "three-scene.js")), "obsolete Three.js hero bundle must be removed");
const i18n = read("i18n.js");
const start = html.indexOf('<ul class="channel-list">');
const end = html.indexOf("</ul>", start);
assert.ok(start >= 0 && end > start, "homepage channel list must exist");
const channels = html.slice(start, end);
const channelCount = channels.split("<li ").length - 1;

assert.ok(html.includes('<meta name="viewport"'), "homepage must keep a mobile viewport");
assert.ok(html.includes('class="skip-link"'), "homepage must keep a keyboard skip link");
assert.ok(html.includes('class="hero-visual" aria-label='), "workflow preview must have an accessible label");
assert.ok(html.includes("> PREVIEW</span>"), "static workflow illustration must be clearly labeled as a preview");
assert.ok(!html.includes("workflow-check"), "illustrative workflow steps must not imply real connected-account completion");
assert.ok(!html.includes("three-scene.js") && !html.includes("hero-orb") && !html.includes('class="orb"'), "homepage must not load the heavy 3D hero");
assert.ok(!html.includes("LinkedIn"), "homepage must not advertise unsupported LinkedIn publishing");
assert.ok(!/<b>7<\/b>|7 social platforms supported/.test(html), "the homepage must not promise all seven networks as open");
assert.equal((channels.match(/<em>(Open|Coming soon)<\/em>/g) || []).length, 7, "every network must say whether it is open");
assert.equal((channels.match(/class="is-soon"/g) || []).length, (channels.match(/<em>Coming soon<\/em>/g) || []).length, "a network that is not open must look that way");
assert.equal(channelCount, 7, "homepage must show exactly seven supported social platforms");
for (const platform of ["Instagram", "Facebook", "YouTube", "TikTok", "Telegram", "Threads", "X"]) {
  assert.ok(channels.includes(platform), "homepage channel list missing " + platform);
}
assert.ok(html.includes("AIVANTA is built for Instagram, Facebook, Threads, TikTok, YouTube, X and Telegram."), "FAQ platform list must match current scope");
for (const forbidden of ["perspective:", "rotateX(", "rotateY(", "transform-style:preserve-3d", "hero-orb", "orbitSpin"]) {
  assert.ok(!css.includes(forbidden), "homepage styles must remain 2D; found " + forbidden);
}
for (const breakpoint of ["980px", "760px", "480px"]) assert.ok(css.includes("@media(max-width:" + breakpoint + ")"), "missing responsive breakpoint " + breakpoint);
assert.ok(css.includes("prefers-reduced-motion:reduce"), "homepage must respect reduced-motion preferences");
assert.ok(!menu.includes("AIVANTA supports Instagram, Facebook, Threads, TikTok, YouTube, LinkedIn"), "translated FAQ must not advertise LinkedIn");
assert.ok(!i18n.includes("8 social platforms supported"), "stale eight-platform translation must be removed");
assert.ok(menu.includes("From idea to approved publishing"), "workflow preview translation source missing");
console.log("PASS: homepage is 2D, responsive, accessible, and lists the current seven supported platforms.");
