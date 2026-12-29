import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const root = process.cwd();
const htmlFiles = readdirSync(root).filter(name => name.endsWith(".html"));
const i18n = readFileSync(join(root, "i18n.js"), "utf8");
assert.ok(i18n.includes('const SUPPORTED = ["uz", "en", "ru"]'), "Uzbek, English and Russian must remain enabled");

// superadmin.html is the isolated, owner-only, noindex control center (draft PR #324). It ships its own
// UZ/EN/RU dictionary and language switch in superadmin.js. Loading the shared engine there would mount a
// second floating language switcher and read a different locale key (aivanta.locale.v1 vs aivanta_lang),
// so it is checked for its own three-language engine below instead of for src="/i18n.js".
const OWN_I18N_PAGES = new Set(["superadmin.html"]);
const missing = htmlFiles
  .filter(file => !OWN_I18N_PAGES.has(file))
  .filter(file => !readFileSync(join(root, file), "utf8").includes('src="/i18n.js"'));
assert.deepEqual(missing, [], "Every public HTML page must load the shared translation engine");

if (htmlFiles.includes("superadmin.html")) {
  const saHtml = readFileSync(join(root, "superadmin.html"), "utf8");
  const saJs = readFileSync(join(root, "superadmin.js"), "utf8");
  assert.match(saHtml, /<meta name="robots" content="noindex, nofollow, noarchive">/, "superadmin.html must stay noindex");
  assert.match(saHtml, /src="\/superadmin\.js"/, "superadmin.html must load its own translation engine superadmin.js");
  for (const lang of ["uz", "en", "ru"]) {
    assert.ok(saHtml.includes(`data-sa-lang="${lang}"`), `superadmin.html must offer the ${lang} language switch`);
  }
  const dictStart = saJs.indexOf("const DICT = {");
  assert.ok(dictStart >= 0, "superadmin.js must define its UZ/EN/RU dictionary");
  const dictKeys = {};
  for (const lang of ["en", "uz", "ru"]) {
    const langStart = saJs.indexOf(`\n    ${lang}: {`, dictStart);
    assert.ok(langStart >= 0, `superadmin.js dictionary must include ${lang}`);
    const langEnd = saJs.indexOf("\n    }", langStart);
    assert.ok(langEnd > langStart, `superadmin.js ${lang} dictionary block must be closed`);
    dictKeys[lang] = [...saJs.slice(langStart, langEnd).matchAll(/"([^"]+)":/g)].map(m => m[1]).sort();
    assert.ok(dictKeys[lang].length > 0, `superadmin.js ${lang} dictionary must not be empty`);
  }
  assert.deepEqual(dictKeys.uz, dictKeys.en, "superadmin.js uz dictionary must cover the same keys as en");
  assert.deepEqual(dictKeys.ru, dictKeys.en, "superadmin.js ru dictionary must cover the same keys as en");
  // Full superadmin translation contract: identical key sets, no empty values, referenced keys exist,
  // and no hardcoded English UI text left in superadmin.html / superadmin.js templates.
  execFileSync(process.execPath, [join(root, "scripts", "test-superadmin-i18n.js")], { stdio: "inherit" });
}

const required = [
  "Billing (Demo) — AIVANTA", "Pricing (Demo) — AIVANTA", "Plans (Demo) — AIVANTA",
  "Checkout (Demo) — AIVANTA", "Upgrade (Demo) — AIVANTA", "Subscription (Demo) — AIVANTA",
  "Demo / test mode.", "Billing status", "Plans and pricing", "Monthly usage limits",
  "Checkout is disabled", "Subscription status", "This page is a preview."
];
for (const phrase of required) assert.ok(i18n.includes(phrase), "Missing translation source: " + phrase);

const ownI18nCount = htmlFiles.filter(file => OWN_I18N_PAGES.has(file)).length;
console.log("Site-wide i18n coverage: " + (htmlFiles.length - ownI18nCount) + " HTML pages load the shared Uzbek, English and Russian translation engine" + (ownI18nCount ? "; " + ownI18nCount + " private page verified with its own UZ/EN/RU engine." : "."));
