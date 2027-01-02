"use strict";
// Guards the rules that keep buttons, table cells and labels readable on narrow screens.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const cssFiles = fs.readdirSync(root).filter(name => name.endsWith(".css"));

// 1. Cells and page containers never break words letter by letter.
const polish = read("ui-polish.css");
for (const [rule, selector] of polish.matchAll(/([^{}]+)\{[^{}]*overflow-wrap:\s*anywhere[^{}]*\}/g)) {
  assert.ok(!/(^|[\s,(])(th|td|main|button|\.shell|\.wrap|\.container)([\s,)]|$)/.test(selector), "overflow-wrap:anywhere must not apply to " + rule.trim().slice(0, 80));
}
assert.match(polish, /overflow-wrap:normal;word-break:normal/, "buttons and badges must not break inside a word");
assert.match(polish, /color-scheme:dark/, "native date and file controls must follow the dark theme");

// 2. Text stays readable: nothing below 10px.
for (const name of cssFiles) {
  const css = read(name);
  for (const match of css.matchAll(/font(?:-size)?:[^;{}]*?\b(\d+(?:\.\d+)?)px/g)) {
    assert.ok(Number(match[1]) >= 10, name + " has text smaller than 10px: " + match[0]);
  }
}

// 3. Fonts always end with a generic family, so a blocked web font does not fall back to serif.
for (const name of cssFiles.concat("index.html")) {
  const bad = read(name).match(/font(?:-family)?:[^;{}]*["'](?:Space Grotesk|DM Sans)["']\s*[;}]/);
  assert.equal(bad, null, name + " needs a generic font fallback: " + (bad && bad[0]));
}

// 4. Inline grids on the planner fit a 320px screen.
assert.ok(!/minmax\(3\d\dpx,1fr\)/.test(read("content-planner.html")), "planner columns must use min(100%, …)");

// 5. Content tables turn into labelled cards on tablets and phones.
for (const name of ["content-manager.js", "content-calendar.js", "content-planner.js"]) {
  const js = read(name);
  assert.ok(js.includes("co-table-cards"), name + " must use the card layout");
  assert.ok(js.includes("data-label="), name + " must label its cells");
}
assert.match(read("content-ops.css"), /\.co-table-cards/, "content-ops.css must style the card layout");

// 6. Interface labels inside people's posts are translated, their own words are not.
const i18n = read("i18n.js");
assert.match(i18n, /const UI_LABEL = "\[data-i18n-ui\]/, "i18n.js must define the interface label selector");
assert.ok(read("social.js").includes("data-i18n-ui"), "post buttons must be marked as interface labels");
const seen = new Set();
for (const match of i18n.matchAll(/^ {4}(\["(?:[^"\\]|\\.)*",\s*"(?:[^"\\]|\\.)*",\s*"(?:[^"\\]|\\.)*"\]),?$/gm)) {
  const [en, uz, ru] = JSON.parse(match[1]);
  assert.ok(en.trim() && uz.trim() && ru.trim(), "translation row is incomplete: " + en);
  const count = text => (text.match(/\{\w+\}/g) || []).sort().join();
  assert.equal(count(uz), count(en), "Uzbek placeholders differ: " + en);
  assert.equal(count(ru), count(en), "Russian placeholders differ: " + en);
  seen.add(en);
}
assert.ok(seen.size > 1000, "i18n.js rows were not parsed");

console.log("Layout safety checks passed (" + cssFiles.length + " style sheets, " + seen.size + " translation rows).");
