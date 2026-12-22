const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

// AUD-07: /admin verifies admin_users before showDash() and preserves non-admin session
{
  const adminJs = read("admin.js");
  const adminHtml = read("admin.html");
  assert.match(adminJs, /from\(['"]admin_users['"]\)/, "admin.js must check admin_users before showing dashboard");
  assert.ok(adminHtml.includes('id="accessDenied"'), "admin.html must include accessDenied panel");
  const checkFn = adminJs.slice(adminJs.indexOf("async function check()"), adminJs.indexOf("async function showDash()"));
  assert.ok(!checkFn.includes("signOut("), "admin.js check() must not call signOut() for ordinary users");
  assert.ok(checkFn.includes("admin_users"), "admin.js check() must query admin_users");
}

// AUD-08 & AUD-15: /platform.html and /agents.html preserve ordinary user session and remove misleading admin signup
for (const [htmlFile, jsFile] of [["platform.html", "platform.js"], ["agents.html", "agents.js"]]) {
  const html = read(htmlFile);
  const js = read(jsFile);
  assert.ok(html.includes('id="access-denied"'), htmlFile + " must include #access-denied panel");
  assert.ok(!html.includes("Yangi administrator hisobi yaratish"), htmlFile + " must not show public admin signup button");
  assert.ok(!html.includes('id="auth-mode-toggle"'), htmlFile + " must not expose auth-mode-toggle signup");
  const checkStart = js.indexOf("async function checkSession()");
  const checkSnippet = js.slice(checkStart, checkStart + 900);
  assert.ok(!checkSnippet.includes("signOut("), jsFile + " checkSession() must not globally signOut() ordinary users");
  assert.ok(checkSnippet.includes("showAccessDenied("), jsFile + " checkSession() must show access denied state");
  assert.ok(!js.includes("db.auth.signUp("), jsFile + " must not expose admin self-signup");
}

// Server-side admin authorization guard verification
{
  const shared = read("netlify/functions/_shared/aivanta.js");
  assert.match(shared, /admin_users.*403|403.*Administrator access is required/s, "_shared/aivanta.js must enforce admin_users 403");
  const mod = read("netlify/functions/social-moderation.js");
  assert.match(mod, /admin_users/, "social-moderation.js must verify admin_users");
}

console.log("PASS: admin gate, session preservation, and public admin signup removal checks passed.");
