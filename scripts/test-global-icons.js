"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
const build=require("./build-public-site.js");
const pages=build.PUBLIC_FILES.filter(f=>/\.html$/i.test(f));
const sourcePages=fs.readdirSync(root).filter(file=>/\.html$/i.test(file)).sort();
assert.ok(sourcePages.length>0,"public HTML pages must exist");
assert.deepEqual([...pages].sort(),sourcePages,"all public pages must receive the icon system");
for(const page of ["workflow.html","profile.html","ai-usage.html","settings.html"])
 assert.ok(pages.includes(page),page+" must be included in the icon system checks");
for(const page of pages){
 const html=build.injectIconAssets(fs.readFileSync(path.join(root,page),"utf8"),page);
 assert.ok(html.includes('href="/icons.css"'),page+" must load the icon design system");
 assert.ok(html.includes('src="/icons.js"'),page+" must load the icon renderer");
 assert.equal((html.match(/href="\/icons\.css"/g)||[]).length,1,page+" must not duplicate icon CSS");
 assert.equal((html.match(/src="\/icons\.js"/g)||[]).length,1,page+" must not duplicate icon JS");
}
const js=fs.readFileSync(path.join(root,"icons.js"),"utf8");
const css=fs.readFileSync(path.join(root,"icons.css"),"utf8");
for(const name of ["instagram","facebook","threads","tiktok","youtube","telegram","sparkles","calendar","chart","shield"])
 assert.ok(js.includes(name+":"),"missing premium icon mapping: "+name);
assert.ok(js.includes("MutationObserver"),"dynamic interface elements must receive icons");
assert.ok(js.includes("data-admin-nav")&&js.includes("data-view"),"navigation icons must be semantic");
assert.ok(js.includes(".channel-list li i")&&js.includes(".side span"),"homepage platform strip and mock workspace must use vector icons");
assert.ok(js.includes(".readiness-mark")&&js.includes('"!":"warning"'),"readiness status marks must use semantic vector icons");
assert.ok(css.includes("#bda5ff")&&css.includes("prefers-reduced-motion"),"icons must use AIVANTA violet and respect reduced motion");
console.log("PASS: "+pages.length+" public pages load the unified AIVANTA icon system.");
