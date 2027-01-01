"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"..");
const build=require("./build-public-site.js");
const htmlPages=build.PUBLIC_FILES.filter(file=>/\.html$/i.test(file));
const sourcePages=fs.readdirSync(root).filter(file=>/\.html$/i.test(file)).sort();
assert.ok(sourcePages.length>0,"public HTML pages must exist");
assert.deepEqual([...htmlPages].sort(),sourcePages,"all public routes must receive global motion assets");
for(const page of ["workflow.html","profile.html","ai-usage.html","settings.html"])
 assert.ok(htmlPages.includes(page),page+" must be included in the global motion checks");
for(const page of htmlPages){
  const source=fs.readFileSync(path.join(root,page),"utf8");
  const published=build.injectMotionAssets(source,page);
  assert.ok(published.includes('href="/motion.css"'),page+" must receive global motion CSS");
  assert.ok(published.includes('src="/motion.js"'),page+" must receive global motion JS");
  assert.equal((published.match(/href="\/motion\.css"/g)||[]).length,1,page+" must not duplicate motion CSS");
  assert.equal((published.match(/src="\/motion\.js"/g)||[]).length,1,page+" must not duplicate motion JS");
}
const css=fs.readFileSync(path.join(root,"motion.css"),"utf8");
const js=fs.readFileSync(path.join(root,"motion.js"),"utf8");
assert.ok(css.includes("@media(prefers-reduced-motion:reduce)"),"reduced-motion preferences must be honored");
assert.ok(css.includes(".av-motion-enabled [data-av-motion].is-visible"),"reveal state must be styled");
assert.ok(css.includes("button:not(:disabled):active"),"buttons need tactile press feedback");
assert.ok(css.includes("input:focus"),"forms need animated focus feedback");
assert.ok(js.includes("IntersectionObserver")&&js.includes("MutationObserver"),"initial and dynamically rendered cards need reveal animation");
assert.ok(js.includes("prefers-reduced-motion: reduce"),"motion must be disabled for reduced-motion users");
console.log(`PASS: all ${htmlPages.length} public pages receive accessible global motion, interactive feedback and dynamic reveal animations.`);
