"use strict";
// Regression test for the premium homepage redesign (feat/premium-homepage).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const html = read("index.html");
const css = read("home.css");
const js = read("home.js");

// 1. One decision per section, in the order a new customer asks: what, for whom, how, show me, why, where, price, questions.
const order = ["top", "for-whom", "how-it-works", "workspace-demo", "platform", "channels", "pricing", "faq"];
let prev = -1;
for (const id of order) {
  const idx = html.indexOf('id="' + id + '"');
  assert.ok(idx > prev, "homepage section missing or out of order: #" + id);
  prev = idx;
}
assert.ok(/<section class="cta wrap ph-final"/.test(html), "final CTA section missing");
assert.ok(/<footer class="wrap ph-footer"/.test(html), "footer missing");
assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, "homepage must have exactly one h1");
assert.equal((html.match(/href="\/marketing-studio\.html\?signup=1">Create free account/g) || []).length >= 2, true, "the hero and the final button must open the sign-up form");
assert.ok(!html.includes('href="/marketing-connections.html">Create free account'), "the sign-up button must not open the connections page");
const how = html.slice(html.indexOf('id="how-it-works"'), html.indexOf("</section>", html.indexOf('id="how-it-works"')));
assert.equal((how.match(/<li class="step">/g) || []).length, 4, "the homepage explains the product in 4 steps");
assert.ok(/AI[^<]*publishing[^<]*paid|paid plan/i.test(html), "the homepage must say what is paid");

// 2. Burger-only navigation: header has only the brand; shared site-menu assets are loaded, not forked.
const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
assert.ok(!/<nav[\s>]/.test(header), "homepage header must not contain separate navigation links");
assert.ok(!/class="actions"/.test(header), "homepage header must not contain a separate action bar");
assert.ok(html.includes('src="/site-menu.js"') && html.includes('href="/site-menu.css"'), "homepage must load the shared burger menu");
assert.ok(!/<aside(?![^>]*av-demo-sidebar)/.test(html), "homepage must not add a sidebar outside the demo mockup");

// 3. Pricing reuses existing plan data from plans.html (no invented prices).
const plans = read("plans.html");
for (const price of ["$0", "$49", "$99", "$249"]) {
  assert.ok(html.includes('<p class="ph-price">' + price + " "), "homepage pricing missing plan price " + price);
  assert.ok(plans.includes(price), "plans.html no longer lists " + price + "; update homepage pricing");
}
assert.ok(html.includes('href="/plans.html"'), "pricing teaser must link to the plans page");

// 4. No jargon / newsroom.
assert.ok(!/Marketing OS/i.test(html), "homepage must not use the jargon term Marketing OS");
assert.ok(!/newsroom/i.test(html), "homepage must not contain newsroom UI");

// 5. Motion and responsiveness.
assert.ok(css.includes("prefers-reduced-motion:reduce") || css.includes("prefers-reduced-motion: reduce"), "reduced motion must be respected");

// 6. i18n: every visible homepage string (outside the pre-existing interactive demo) has UZ and RU translations.
const rows = [];
const collect = src => { for (const m of src.matchAll(/\[\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*\]/g)) rows.push([JSON.parse('"' + m[1] + '"'), JSON.parse('"' + m[2] + '"'), JSON.parse('"' + m[3] + '"')]); };
collect(read("i18n.js"));
const sm = read("site-menu.js");
for (const name of ["ROWS", "HOME_ROWS"]) {
  const s = sm.indexOf("const " + name + " = [");
  const e = sm.indexOf("\n  ];", s);
  vm.runInNewContext(sm.slice(sm.indexOf("[", s), e + 5)).forEach(r => { if (Array.isArray(r)) rows.push(r); });
}
const hr = js.indexOf("const ROWS = ");
assert.ok(hr > 0, "home.js must register premium homepage translations");
JSON.parse(js.slice(hr + "const ROWS = ".length, js.indexOf(";\n", hr))).forEach(r => rows.push(r));
const norm = v => String(v || "").replace(/\s+/g, " ").trim();
const dict = new Map(rows.map(r => [norm(r[0]), r]));
let body = html.slice(html.indexOf("<body"));
const demoStart = body.indexOf('id="workspace-demo"');
const demoEnd = body.indexOf("</section>", demoStart);
body = body.slice(0, demoStart) + body.slice(demoEnd);
const texts = new Set();
for (const m of body.matchAll(/>([^<>]+)</g)) { const t = norm(m[1]); if (t && /[A-Za-z]{2,}/.test(t)) texts.add(t); }
for (const m of body.matchAll(/aria-label="([^"]+)"/g)) texts.add(norm(m[1]));
const skip = new Set(["AI", "VANTA", "AIVANTA", "IG", "Instagram", "Facebook", "YouTube", "TikTok", "Telegram", "Threads", "Space Grotesk", "FAQ"]);
const missing = [...texts].filter(t => !skip.has(t) && !(dict.get(t) && dict.get(t)[1] && dict.get(t)[2]));
assert.deepEqual(missing, [], "homepage strings missing UZ/RU translations: " + missing.join(" | "));
assert.ok(texts.size > 70, "expected the long homepage to contain many translatable strings");

console.log("PASS: premium homepage structure, burger-only header, plan prices and UZ/RU/EN translations (" + texts.size + " strings checked).");

// 7. Demo translations and non-overlapping desktop hero layout.
{
  const demoRows = [];
  const sourceHtml = read("index.html");
  const ds = sourceHtml.indexOf('<section class="preview wrap av-demo"');
  assert.ok(ds >= 0, "demo section exists");
  const demoHtml = sourceHtml.slice(ds, sourceHtml.indexOf("</section>", ds));
  for (const m of demoHtml.matchAll(/>([^<>]+)</g)) demoRows.push(norm(m[1]));
  const jsSource = js.slice(js.indexOf("const views={"), js.indexOf("  // The dynamic demo"));
  for (const m of jsSource.matchAll(/>([^<>\x60]+)</g)) {
    const t = norm(m[1]);
    if (t && !t.includes("${") && !t.includes("'") && !/[?{}]/.test(t)) demoRows.push(t);
  }
  demoRows.push("Overview", "Content calendar", "AI agents", "Analytics", "Previous month", "Next month",
    "e.g. Three simple ways to grow your business on social media…", "Sample audience reach chart",
    "{name} demo account connected. No real account was accessed.",
    "Previewing December {day}. Sample calendar event details are shown above.",
    "{name} opened in preview mode.", "Sample {format} idea generated. Ready for your review.");
  const proper = new Set(["AI", "VANTA", "AIVANTA", "Acme Studio", "Alex Morgan", "Instagram", "TikTok", "Telegram", "YouTube", "Facebook", "Threads"]);
  const missingDemo = [...new Set(demoRows)].filter(t => /[A-Za-z]{2,}/.test(t) && !proper.has(t) && !(dict.get(t) && dict.get(t)[1] && dict.get(t)[2]));
  assert.deepEqual(missingDemo, [], "demo strings missing UZ/RU translations: " + missingDemo.join(" | "));
  assert.ok(js.includes('window.addEventListener("aivanta:languagechange",translateDemo)'), "demo must update when the language changes");
  assert.ok(/@media\(min-width:1100px\)\{[\s\S]*\.ph-stage\{display:grid/.test(css), "desktop hero cards must use a separate-row grid");
  assert.ok(/\.ph-stage > \.ph-float-post\{\s*position:relative/.test(css), "desktop hero post card must stay in normal flow");
  console.log("PASS: interactive demo translations and desktop hero layout.");
}
