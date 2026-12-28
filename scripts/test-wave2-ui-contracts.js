"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { PUBLIC_FILES } = require("./build-public-site");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

for (const asset of ["onboarding-wizard.css", "onboarding-wizard.js", "ui-states.js", "ai-agent-ui.js", "creative-video-workspace.js"]) {
  assert.ok(PUBLIC_FILES.includes(asset), asset + " must be in PUBLIC_FILES");
  assert.ok(fs.existsSync(path.join(ROOT, asset)), asset + " must exist on disk");
}

const uiPolish = read("ui-polish.css");
for (const cls of [".av-state-loading", ".av-state-empty", ".av-state-error", ".av-state-success", "--av-purple", "@media(max-width:760px)"]) {
  assert.ok(uiPolish.includes(cls), "ui-polish.css missing " + cls);
}

const siteMenuCss = read("site-menu.css");
assert.ok(/760px/.test(siteMenuCss), "site-menu.css must define 760px mobile breakpoint");

const ms = read("marketing-studio.html");
for (const id of ['id="ai-marketing-agent-panel"', 'id="av-agent-form"', 'id="av-agent-queue"', 'id="unified-social-inbox"', 'id="workspace-team-settings"', 'data-open-onboarding-wizard']) {
  assert.ok(ms.includes(id), "marketing-studio.html missing " + id);
}

const cs = read("creative-studio.html");
for (const id of ['id="video-editing-workspace"', 'id="av-video-ratio"', 'id="av-video-trim-in"', 'id="av-video-subtitle"', 'id="av-video-queue-btn"']) {
  assert.ok(cs.includes(id), "creative-studio.html missing " + id);
}

const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const agents = read("agents.html");
const billingAdmin = read("billing-admin.html");
assert.ok(agents.includes("access-denied"), "agents.html must preserve #access-denied gate");
assert.strictEqual(emojiRe.test(agents), false, "agents.html must not contain emoji icons");
assert.strictEqual(emojiRe.test(billingAdmin), false, "billing-admin.html must not contain emoji icons");
assert.strictEqual(/perspective\(|rotate3d|three\.js/i.test(agents), false, "agents.html must not contain 3D effects");
assert.strictEqual(/perspective\(|rotate3d|three\.js/i.test(billingAdmin), false, "billing-admin.html must not contain 3D effects");

for (const page of ["index.html", "marketing-studio.html", "creative-studio.html", "brand-os.html", "plans.html"]) {
  const html = read(page);
  const navMatch = html.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/i);
  if (navMatch) {
    assert.strictEqual(/newsroom/i.test(navMatch[0]), false, page + " primary nav must not contain Newsroom link");
  }
}

console.log("PASS test-wave2-ui-contracts (all 7 UI/UX contract suites verified)");
