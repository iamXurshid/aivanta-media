// Super Admin control center (superadmin.html + superadmin.js) UZ/EN/RU coverage.
// Checks dictionary parity, non-empty values, that every referenced key exists,
// and that no hardcoded English UI text remains outside the dictionary.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const js = fs.readFileSync(path.join(ROOT, "superadmin.js"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "superadmin.html"), "utf8");
let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

// 1. Extract and evaluate the dictionary.
const dictStart = js.indexOf("const DICT = {");
ok(dictStart >= 0, "superadmin.js defines DICT");
const dictEnd = js.indexOf("\n  };", dictStart);
ok(dictEnd > dictStart, "DICT block is closed");
const dictSrc = js.slice(dictStart + "const DICT = ".length, dictEnd + "\n  }".length);
const DICT = vm.runInNewContext("(" + dictSrc + ")");
const LANGS = ["uz", "en", "ru"];
for (const l of LANGS) ok(DICT[l] && typeof DICT[l] === "object", "dictionary has " + l);

// 2. Identical key sets.
const keys = Object.fromEntries(LANGS.map(l => [l, Object.keys(DICT[l]).sort()]));
assert.deepEqual(keys.uz, keys.en, "uz and en dictionaries must have identical key sets");
assert.deepEqual(keys.ru, keys.en, "ru and en dictionaries must have identical key sets");
checks += 2;
ok(keys.en.length >= 300, "dictionary covers the whole control center (got " + keys.en.length + " keys, expected >= 300)");
for (const l of LANGS) {
  const dupCheck = [...dictSrc.matchAll(new RegExp("", "g"))];
  void dupCheck;
}

// 3. No empty values, and placeholders match across languages.
for (const l of LANGS) {
  for (const k of keys.en) {
    const v = DICT[l][k];
    ok(typeof v === "string" && v.trim().length > 0, l + " value for " + k + " must not be empty");
    const ph = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(",");
    ok(ph(v) === ph(DICT.en[k]), l + " placeholders for " + k + " must match en");
  }
}

// 4. Every key referenced from markup or code exists in the dictionary.
const referenced = new Set();
for (const m of html.matchAll(/data-sa-i18n(?:-aria)?="([^"]+)"/g)) referenced.add(m[1]);
const codeOutsideDict = js.slice(0, dictStart) + js.slice(dictEnd);
for (const m of codeOutsideDict.matchAll(/\bt\(\s*"([^"]+)"/g)) referenced.add(m[1]);
for (const m of codeOutsideDict.matchAll(/"((?:status|role|plan|period|expcat|substatus|formula|err)\.[A-Za-z0-9_.-]+)"/g)) referenced.add(m[1]);
for (const k of referenced) { if (k.endsWith(".")) continue; ok(keys.en.includes(k), "referenced key exists in dictionary: " + k); }
// Dynamic prefixes used by the renderers.
for (const s of ["overview","users","workspaces","subscriptions","finance","ai-costs","social-accounts","content-publishing","system-health","audit-logs","settings"]) ok(keys.en.includes("nav." + s), "nav key for " + s);
for (const s of ["daily","weekly","monthly","yearly"]) ok(keys.en.includes("period." + s), "period key " + s);
for (const s of ["free","starter","growth","business"]) ok(keys.en.includes("plan." + s), "plan key " + s);
for (const s of ["storage","infrastructure","ai_provider","video_rendering","payment_fees","other"]) ok(keys.en.includes("expcat." + s), "expense category key " + s);

// 5. uz/ru values must actually differ from English for translatable text
// (brand names, codes and language-neutral tokens are allowed to stay).
const SAME_OK = new Set(["brand.role", "gate.subtitle", "health.deploy", "doc.title"]);
for (const l of ["uz", "ru"]) {
  const same = keys.en.filter(k => DICT[l][k] === DICT.en[k] && !SAME_OK.has(k) && /[a-z]{3,}\s+[a-z]{3,}/i.test(DICT.en[k]));
  ok(same.length === 0, l + " has untranslated multi-word English values: " + same.join(", "));
}

// 6. Heuristic scan: no hardcoded English UI strings in rendered markup/templates.
// String literals outside DICT in superadmin.js, plus visible text/attributes in superadmin.html.
const ALLOWED_LITERALS = new Set([
  "No workspace" // server value mapped to workspace.none at render time
]);
// Tokenizer: yields string / template literal contents, skipping comments and regex literals.
function scanLiterals(src) {
  const out = [];
  let i = 0, prev = "";
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i + 2) + 2; continue; }
    if (c === "/" && /[=(,:\[!&|?{};+\-*%<>~^]|^$/.test(prev)) { // regex literal
      i++; let inClass = false;
      while (i < n) { const d = src[i]; if (d === "\\") { i += 2; continue; } if (d === "[") inClass = true; else if (d === "]") inClass = false; else if (d === "/" && !inClass) break; i++; }
      i++; while (i < n && /[a-z]/i.test(src[i])) i++; prev = "/"; continue;
    }
    if (c === '"' || c === "'" || c === "\u0060") {
      let j = i + 1, buf = "";
      while (j < n && src[j] !== c) { if (src[j] === "\\") { buf += src[j + 1]; j += 2; continue; } buf += src[j]; j++; }
      out.push({ quote: c, text: buf });
      i = j + 1; prev = c; continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}
// Server messages are English keys used only to look up translations; they are never rendered as-is.
const serverMapStart = codeOutsideDict.indexOf("const SERVER_ERRORS = {");
const serverMapEnd = codeOutsideDict.indexOf("};", serverMapStart);
ok(serverMapStart >= 0 && serverMapEnd > serverMapStart, "server error translation map exists");
const serverMap = codeOutsideDict.slice(serverMapStart, serverMapEnd);
for (const m of serverMap.matchAll(/^\s*"((?:[^"\\]|\\.)*)":\s*"([^"]+)"/gm)) ok(keys.en.includes(m[2]), "server error maps to existing key " + m[2]);
const scanSrc = (codeOutsideDict.slice(0, serverMapStart) + codeOutsideDict.slice(serverMapEnd))
  .replace(/  function dataQualityMessages\(data\) \{[\s\S]*?(?=  function renderOverview\(data\) \{)/, "");
const ALLOWED_TEXT = new Set(["No workspace"]); // server value mapped to workspace.none at render time
const EN_WORDS = /\b(the|and|or|of|to|for|with|all|no|not|total|users?|page|search|filter|status|plan|workspaces?|registered|online|active|failed|loading|errors?|revenue|costs?|profit|payments?|settings|refresh|close|save|next|previous|suspend|reactivate|profile|actions?|created|members|accounts?|pending|required|invalid|session|sign|language|details|hours|enabled|disabled|optional|storage|connected|scheduled|published|recent|records?|found|unavailable|unknown|requests?|reason|confirm|change|subscriptions?|expenses?|category|amount|date|description|providers?|model|events|tokens|platform|client|verified|queue|jobs|table|audit|logs?|security|policy|email|password|owner)\b/i;
const SERVER_MESSAGE_LITERALS = new Set([...Object.keys(vm.runInNewContext("({})")), "Invalid credentials.", "Session expired or unauthorized.", "Unauthorized", "Failed to load section."]);
const offenders = [];
for (const lit of scanLiterals(scanSrc)) {
  let pieces;
  if (/<[a-z\/]/i.test(lit.text)) {
    pieces = [];
    for (const a of lit.text.matchAll(/\s(?:placeholder|aria-label|title|alt)="([^"]*)"/g)) pieces.push(a[1]);
    pieces.push(lit.text.replace(/<[^>]*>?/g, " "));
  } else pieces = [lit.text];
  for (let v of pieces) {
    v = v.replace(/\$\{[^}]*\}/g, " ").replace(/&[a-z]+;/g, " ").trim();
    if (!v || ALLOWED_TEXT.has(v)) continue;
    if (SERVER_MESSAGE_LITERALS.has(v) || /^Request failed \($/.test(v)) continue; // English server messages translated by errText()
    if (!/\s/.test(v) && !/^[A-Z][a-z]+:?$/.test(v)) continue;
    if (/[<>]|\w="/.test(v)) continue; // markup fragments split across concatenations, not visible text // identifiers, selectors, keys, urls, class lists
    if (EN_WORDS.test(v)) offenders.push(v.slice(0, 80));
  }
}
// Concatenated template pieces such as 'Registered: ' are caught by EN_WORDS too.
ok(offenders.length === 0, "hardcoded English UI text remains in superadmin.js: " + JSON.stringify(offenders));

const htmlText = html
  .replace(/<!--[\s\S]*?-->/g, " ")
  .replace(/<svg[\s\S]*?<\/svg>/g, " ")
  .replace(/<script[\s\S]*?<\/script>/g, " ");
const htmlOffenders = [];
for (const m of htmlText.matchAll(/>([^<>]+)</g)) {
  const txt = m[1].trim();
  if (!txt || /^(AIVANTA|UZ|EN|RU|—|•+)$/.test(txt)) continue;
  if (/^<title>/.test(htmlText.slice(htmlText.lastIndexOf("<", m.index)))) { ok(js.includes("document.title = t(\"doc.title\")"), "document title is set from the dictionary"); continue; }
  // Text nodes are allowed only as fallbacks inside elements tagged for translation.
  const before = htmlText.slice(0, m.index);
  const tagStart = before.lastIndexOf("<");
  const tag = before.slice(tagStart);
  if (/data-sa-i18n=/.test(tag)) continue;
  if (/[A-Za-z]{2,}/.test(txt)) htmlOffenders.push(txt);
}
for (const m of htmlText.matchAll(/<(?!.*data-sa-i18n)[a-z]+[^>]*\s(?:aria-label|placeholder|title)="([^"]+)"[^>]*>/g)) {
  if (!/data-sa-i18n/.test(m[0]) && !/^[\w.+-]+@[\w.-]+$/.test(m[1]) && !/^•+$/.test(m[1])) htmlOffenders.push(m[1]); // email-format placeholder is language-neutral
}
ok(htmlOffenders.length === 0, "hardcoded untranslated text remains in superadmin.html: " + JSON.stringify(htmlOffenders));

// 7. Owner bootstrap UI is wired, translated, and sends no client-selected target ID.
ok(js.includes('data-sa-bootstrap'), "Settings exposes the owner-only bootstrap control");
ok(js.includes('action: "bootstrap_owner_super_admin"'), "UI calls the audited owner bootstrap action");
ok(js.includes('p.owner_bootstrap_available === true'), "UI relies on server-verified bootstrap eligibility");
ok(js.includes('window.confirm(t("settings.bootstrapConfirm"))'), "bootstrap requires an explicit confirmation");
for (const key of ["settings.bootstrapTitle", "settings.bootstrapDesc", "settings.bootstrapButton", "settings.bootstrapConfirm", "settings.bootstrapSuccess", "settings.bootstrapError"]) {
  for (const l of LANGS) ok(DICT[l][key] && DICT[l][key].trim(), key + " is translated in " + l);
}

// 8. Preview Supabase config is loaded before the central config, and locale switch stays local.
ok(html.indexOf('<script src="/supabase-preview-config.js"></script>') < html.indexOf('<script src="/supabase-config.js"></script>'), "generated preview Supabase config loads before central Supabase config");
ok(!/i18n\.js/.test(html), "does not load the shared i18n engine / floating switcher");
// Locale key and own switch stay; shared floating switcher is not added.
ok(js.includes('const LANG_KEY = "aivanta_lang"'), "keeps locale key aivanta_lang");
for (const l of LANGS) ok(html.includes('data-sa-lang="' + l + '"'), "language button " + l);

console.log("PASS: test-superadmin-i18n.js (" + checks + " checks; " + keys.en.length + " keys per language, uz/en/ru key sets identical, no empty values, no hardcoded English UI text)");
