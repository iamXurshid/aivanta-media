const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
const read=p=>fs.readFileSync(path.join(root,p),"utf8");
const pages=[["brand-os.html","brand-os.js"],["brand-strategy.html","brand-strategy.js"],["creative-studio.html","creative-studio.js"],["marketing-connections.html","marketing-connections.js"],["marketing-studio.html","marketing-studio.js"],["agents.html","agents.js"],["billing-admin.html","billing-admin.js"],["checkout.html","checkout.js"],["social.html","social.js"],["admin.html","admin.js"],["platform.html","platform.js"]];
const css=read("auth-ui.css");
assert.ok(css.includes("html:not(.aivanta-auth-ready)"),"auth gate must hide protected page flash until session resolution");
const errorReleases={
  "brand-os.js": "boot().catch(e=>{document.documentElement.classList.add(\"aivanta-auth-ready\")",
  "brand-strategy.js": "boot().catch(e=>{document.documentElement.classList.add(\"aivanta-auth-ready\")",
  "creative-studio.js": "boot().catch(e=>{document.documentElement.classList.add(\"aivanta-auth-ready\")",
  "marketing-connections.js": "boot().catch(e=>{document.documentElement.classList.add(\"aivanta-auth-ready\")",
  "marketing-studio.js": "boot().catch(error => { document.documentElement.classList.add(\"aivanta-auth-ready\")",
  "agents.js": "function showLogin(message = \"\") { document.documentElement.classList.add(\"aivanta-auth-ready\")",
  "billing-admin.js": "showSession().catch(error => { document.documentElement.classList.add(\"aivanta-auth-ready\")",
  "checkout.js": "boot().catch(error=>{document.documentElement.classList.add(\"aivanta-auth-ready\")",
  "social.js": "boot().catch(error=>{document.documentElement.classList.add('aivanta-auth-ready')",
  "admin.js": "check().catch(error=>{document.documentElement.classList.add('aivanta-auth-ready')",
  "platform.js": "checkSession().catch(error => showLogin(error.message || 'Could not restore platform session.'))"
};
for(const [html,js] of pages){
  const source=read(js);
  assert.ok(read(html).includes('/auth-ui.css'),html+" must load shared auth first-paint styles");
  assert.ok(source.includes("aivanta-auth-ready"),js+" must release the auth loading gate");
  assert.ok(source.includes(errorReleases[js]),js+" must release the loading gate when startup fails");
}
console.log("PASS: authenticated routes do not flash the login form before session restoration.");
