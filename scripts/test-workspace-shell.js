"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const html=fs.readFileSync("marketing-studio.html","utf8");
const shell=fs.readFileSync("workspace-shell.js","utf8");
const css=fs.readFileSync("workspace-shell.css","utf8");
const studio=fs.readFileSync("marketing-studio.js","utf8");
const build=fs.readFileSync("scripts/build-public-site.js","utf8");
for(const asset of ["/workspace-shell.css","/workspace-shell.js"])assert.ok(html.includes(asset),"workspace shell asset must be loaded");
assert.ok(build.includes("\\\"workspace-shell.css\\\"")&&build.includes("\\\"workspace-shell.js\\\""),"workspace shell assets must be included in the public deploy allowlist");
for(const [key,label] of [["overview","Overview"],["calendar","Content Calendar"],["agents","AI Agents"],["social","Social Accounts"],["analytics","Analytics"]]){
 assert.ok(shell.includes(key+':"'+label+'"'),"missing workspace navigation item: "+label);
 assert.ok(shell.includes('data-workspace-panel="'+key+'"'),"missing workspace panel: "+label);
}
for(const id of ["marketing-quick-actions","publishing-readiness","copilot-panel","campaign-panel","newsroom-panel","publishing-workflow","ai-social-crud-panel","analytics"])assert.ok(shell.includes('"'+id+'"'),"legacy workspace section must be mounted inside the new dashboard: "+id);
assert.match(shell,/function renderOverview\([\s\S]*?snapshot\.posts/,"overview must use live post data");
assert.match(shell,/function renderCalendar\([\s\S]*?snapshot\.publications/,"calendar must use real publishing records");
assert.match(shell,/function renderSocial\([\s\S]*?snapshot\.accounts/,"social accounts must use connected account data");
assert.match(shell,/function renderAgents\([\s\S]*?agents/,"AI Agents view must render workspace agents");
assert.match(studio,/call\("agent-manager","GET"/,"AI agents must load through the authenticated workspace API");
assert.match(studio,/show\("overview"\)/,"every authenticated boot must land on Overview");
assert.match(studio,/syncWorkspaceShell\(\)/,"workspace data refreshes must update dashboard views");
assert.match(css,/prefers-reduced-motion:reduce/,"workspace navigation must respect reduced motion");
assert.match(css,/@media\(max-width:680px\)/,"workspace navigation must be responsive");
console.log("Unified live workspace dashboard contract tests passed.");
