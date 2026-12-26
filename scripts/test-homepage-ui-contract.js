"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");

const html = read("index.html");
const css = read("home.css");
const menu = read("site-menu.js");
const channels = html.match(/<ul class="channel-list">([\\s\\S]*?)<\\/ul>/i)?.[1] || "";
const channelCount = (channels.match(/<li>/g) || []).length;

assert.match(html, /<meta name="viewport"/i, "homepage must keep a mobile viewport");
assert.match(html, /class="skip-link"/, "homepage must keep a keyboard skip link");
assert.match(html, /class="hero-visual" aria-label=/, "workflow preview must have an accessible label");
assert.doesNotMatch(html, /three-scene\\.js|hero-orb|class="orb"/i, "homepage must not load the heavy 3D hero");
assert.doesNotMatch(html, /LinkedIn/i, "homepage must not advertise unsupported LinkedIn publishing");
assert.match(html, /<b>7<\\/b><span>social platforms supported<\\/span>/, "homepage platform count must match current supported destinations");
assert.equal(channelCount, 7, "homepage must show exactly seven supported social platforms");
for (const platform of ["Instagram", "Facebook", "YouTube", "TikTok", "Telegram", "Threads", "X"]) {
  assert.ok(channels.includes(platform), "homepage channel list missing " + platform);
}
assert.match(html, /AIVANTA supports Instagram, Facebook, Threads, TikTok, YouTube, X and Telegram\\./, "FAQ platform list must match current scope");
assert.doesNotMatch(css, /perspective:|rotateX\\(|rotateY\\(|transform-style:preserve-3d|hero-orb|orbitSpin/i, "homepage styles must remain 2D");
for (const breakpoint of ["980px", "760px", "480px"]) assert.ok(css.includes("@media(max-width:" + breakpoint + ")"), "missing responsive breakpoint " + breakpoint);
assert.match(css, /prefers-reduced-motion:reduce/, "homepage must respect reduced-motion preferences");
assert.doesNotMatch(menu, /AIVANTA supports Instagram, Facebook, Threads, TikTok, YouTube, LinkedIn/i, "translated FAQ must not advertise LinkedIn");
assert.ok(menu.includes("From idea to approved publishing"), "workflow preview translation source missing");
console.log("PASS: homepage is 2D, responsive, accessible, and lists the current seven supported platforms.");
