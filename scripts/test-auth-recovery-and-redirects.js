const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

// Test marketing-onboarding.js signUp emailRedirectTo & resetPassword
async function run() {
  const ctx = {
    window: { location: { origin: "https://aivanta-news.netlify.app", pathname: "/marketing-connections.html" } },
    Intl,
    Math,
  };
  vm.runInNewContext(read("marketing-onboarding.js"), ctx);
  const onb = ctx.window.AIVANTA_MARKETING_ONBOARDING;
  assert.equal(typeof onb.signUp, "function");
  assert.equal(typeof onb.resetPassword, "function");

  let capturedSignUp = null;
  let capturedReset = null;
  const mockDb = {
    auth: {
      signUp: async (arg) => { capturedSignUp = arg; return { data: { session: null }, error: null }; },
      resetPasswordForEmail: async (email, opts) => { capturedReset = { email, opts }; return { data: {}, error: null }; },
    },
  };

  const res = await onb.signUp(mockDb, "user@example.com", "StrongPass123!");
  assert.equal(res.needsConfirmation, true);
  assert.equal(capturedSignUp.options.emailRedirectTo, "https://aivanta-news.netlify.app/marketing-connections.html");

  const resetRes = await onb.resetPassword(mockDb, "user@example.com");
  assert.equal(resetRes.sent, true);
  assert.equal(capturedReset.email, "user@example.com");
  assert.equal(capturedReset.opts.redirectTo, "https://aivanta-news.netlify.app/reset-password.html");

  await assert.rejects(() => onb.resetPassword(mockDb, ""), /Enter your email address/i);

  // Verify social.js sends emailRedirectTo and wires resetPasswordForEmail
  const socialJs = read("social.js");
  assert.ok(socialJs.includes("emailRedirectTo:location.origin+location.pathname"), "social.js signUp must pass emailRedirectTo");
  assert.ok(socialJs.includes("resetPasswordForEmail(email,{redirectTo:location.origin+'/reset-password.html'})"), "social.js must wire password recovery");

  // Verify UI buttons & reset-password page exist and are published
  assert.ok(read("marketing-connections.html").includes('id="forgot-password"'));
  assert.ok(read("marketing-studio.html").includes('id="forgot-password"'));
  assert.ok(read("social.html").includes('id="forgotPasswordBtn"'));
  assert.ok(read("reset-password.html").includes('id="update-form"'));
  assert.ok(read("reset-password.js").includes("db.auth.updateUser({ password: nextPassword })"));
  const buildPub = read("scripts/build-public-site.js");
  assert.ok(buildPub.includes("reset-password.html") && buildPub.includes("reset-password.js"));

  console.log("PASS: AUD-01 emailRedirectTo and AUD-02 password recovery checks passed.");
}

run().catch((err) => { console.error(err); process.exit(1); });
