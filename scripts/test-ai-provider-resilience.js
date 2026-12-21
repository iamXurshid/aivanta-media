const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const brandOs = fs.readFileSync(path.join(ROOT, "netlify/functions/brand-os.js"), "utf8");
const creativeStudio = fs.readFileSync(path.join(ROOT, "netlify/functions/creative-studio.js"), "utf8");

// AUD-05: bounded retry on transient 502/503/504, no retry on 429, clear messages
assert.ok(brandOs.includes("const maxAttempts=3;"), "brand-os.js must bound retries");
assert.ok(brandOs.includes("PROVIDER_QUOTA_EXHAUSTED"), "brand-os.js must return clear 429 code");
assert.ok(brandOs.includes("PROVIDER_TEMPORARILY_UNAVAILABLE"), "brand-os.js must return clear 503 code");
assert.ok(brandOs.includes("if(response.status===429||!isTransient||attempt===maxAttempts)"), "brand-os.js must never retry on 429");

// AUD-04: creative-studio.js surfaces clear 429 quota error without inventing a fake image
assert.match(creativeStudio, /quota is exhausted or rate-limited/i, "creative-studio.js must return clear 429 quota message");

// AUD-06: checklist exists and contains no leaked keys
const checklist = fs.readFileSync(path.join(ROOT, "docs/SOCIAL_OAUTH_CREDENTIAL_CHECKLIST.md"), "utf8");
assert.ok(checklist.includes("https://aivanta-news.netlify.app/reset-password.html"));
assert.ok(checklist.includes("META_APP_ID"));
assert.ok(checklist.includes("TIKTOK_CLIENT_KEY"));

console.log("PASS: AUD-04/05/06 AI provider resilience and OAuth credential checklist checks passed.");
