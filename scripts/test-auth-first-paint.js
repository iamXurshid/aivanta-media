const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
const read=p=>fs.readFileSync(path.join(root,p),"utf8");
const pages=[["brand-os.html","brand-os.js"],["brand-strategy.html","brand-strategy.js"],["creative-studio.html","creative-studio.js"],["marketing-connections.html","marketing-connections.js"],["marketing-studio.html","marketing-studio.js"],["agents.html","agents.js"],["billing-admin.html","billing-admin.js"],["checkout.html","checkout.js"],["social.html","social.js"],["admin.html","admin.js"],["platform.html","platform.js"]];
const css=read("auth-ui.css");
assert.ok(css.includes("html:not(.aivanta-auth-ready)"),"auth gate must hide protected page flash until session resolution");
for(const [html,js] of pages){assert.ok(read(html).includes('/auth-ui.css'),html+" must load shared auth first-paint styles");assert.ok(read(js).includes("aivanta-auth-ready"),js+" must release the auth loading gate");}
console.log("PASS: authenticated routes do not flash the login form before session restoration.");
