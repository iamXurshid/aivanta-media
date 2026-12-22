import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const htmlFiles = readdirSync(root).filter(name => name.endsWith(".html"));
const i18n = readFileSync(join(root, "i18n.js"), "utf8");
assert.ok(i18n.includes('const SUPPORTED = ["uz", "en", "ru"]'), "Uzbek, English and Russian must remain enabled");

const missing = htmlFiles.filter(file => !/src=["']\\/i18n\\.js["']/.test(readFileSync(join(root, file), "utf8")));
assert.deepEqual(missing, [], "Every public HTML page must load the shared translation engine");

const required = [
  "Billing (Demo) — AIVANTA", "Pricing (Demo) — AIVANTA", "Plans (Demo) — AIVANTA",
  "Checkout (Demo) — AIVANTA", "Upgrade (Demo) — AIVANTA", "Subscription (Demo) — AIVANTA",
  "Demo / test mode.", "Billing status", "Plans and pricing", "Monthly usage limits",
  "Checkout is disabled", "Subscription status", "This page is a preview."
];
for (const phrase of required) assert.ok(i18n.includes(phrase), "Missing translation source: " + phrase);

console.log("Site-wide i18n coverage: " + htmlFiles.length + " HTML pages load Uzbek, English and Russian translations.");
