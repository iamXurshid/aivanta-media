"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const html=fs.readFileSync("marketing-studio.html","utf8");
const shell=fs.readFileSync("workspace-shell.js","utf8");
const css=fs.readFileSync("workspace-shell.css","utf8");
const studio=fs.readFileSync("marketing-studio.js","utf8");
const build=fs.readFileSync("scripts/build-public-site.js","utf8");
for(const asset of ["/workspace-shell.css","/workspace-shell.js"])assert.ok(html.includes(asset),"workspace shell asset must be loaded");
assert.ok(build.includes("workspace-shell.css")&&build.includes("workspace-shell.js"),"workspace shell assets must be included in the public deploy allowlist");
for(const [key,label] of [["overview","Home"],["content","Content"],["calendar","Schedule"],["agents","AI Assistant"],["social","Social accounts"],["analytics","Results"]]){
 assert.ok(shell.includes(key+': "'+label+'"') || shell.includes(key+':"'+label+'"'),"missing workspace navigation item: "+label);
 assert.ok(shell.includes('data-workspace-panel="'+key+'"'),"missing workspace panel: "+label);
}
for(const id of ["marketing-quick-actions","publishing-readiness","copilot-panel","campaign-panel","publishing-workflow","content-composer","recent-posts-panel","ai-social-crud-panel","analytics"])assert.ok(shell.includes('"'+id+'"'),"legacy workspace section must be mounted inside the new dashboard: "+id);
assert.match(shell,/function renderOverview\([\s\S]*?snapshot\.posts/,"overview must use live post data");
assert.match(shell,/function renderCalendar\([\s\S]*?snapshot\.publications/,"calendar must use real publishing records");
assert.match(shell,/function renderSocial\([\s\S]*?snapshot\.accounts/,"social accounts must use connected account data");
assert.match(shell,/function renderAgents\([\s\S]*?agents/,"AI Agents view must render workspace agents");
assert.match(shell,/data-calendar-filter/,"calendar must provide functional status filters");
assert.match(shell,/av-calendar-search/,"calendar must provide content search");
assert.match(shell,/calendarFilter === "scheduled"/,"scheduled filter must use scheduled publication state");
assert.match(shell,/calendarFilter\s*===\s*"drafts"/,"draft filter must use real post status");
assert.match(shell,/calendarFilter\s*===\s*"published"/,"published filter must use real publication status");
assert.match(studio,/if\(\$\("workspace"\)\.value!==workspaceId\)return/,"stale AI agent responses must not overwrite a newly selected workspace");
assert.match(css,/av-calendar-filters button\.is-active/,"calendar filters need an active visual state");
assert.match(studio,/call\("agent-manager","GET"/,"AI agents must load through the authenticated workspace API");
assert.match(studio,/show\("overview"\)/,"every authenticated boot must land on Overview");
assert.match(studio,/syncWorkspaceShell\(\)/,"workspace data refreshes must update dashboard views");
assert.match(css,/prefers-reduced-motion:reduce/,"workspace navigation must respect reduced motion");
assert.match(css,/@media\(max-width:680px\)/,"workspace navigation must be responsive");
console.log("Unified live workspace dashboard contract tests passed.");

assert.match(shell,/Recent activity/,"overview must show recent workspace activity");
assert.match(shell,/NEXT SCHEDULED POST/,"overview must show the next scheduled publication");
assert.match(shell,/snapshot\.publications/,"overview insights must use real publication records");
assert.match(shell,/snapshot\.campaigns/,"overview activity must use real campaign records");
assert.match(css,/av-overview-lower/,"overview activity panels must have responsive layout");
assert.match(css,/av-activity-row/,"overview activity rows must be styled");

assert.match(shell,/Recent AI activity/,"AI Agents view must show real execution history");
assert.match(shell,/run\.input_summary/,"agent run history must render task summaries");
assert.match(shell,/run\.total_tokens/,"agent run history must show token usage when available");
assert.match(studio,/\?resource=runs&workspace_id=/,"AI Agents view must request workspace-scoped run history");
assert.match(css,/av-agent-run-status\.is-failed/,"agent run history must distinguish failed runs");

assert.match(shell,/token_expired/,"Social Accounts must identify expired credentials");
assert.match(shell,/token_expiring_soon/,"Social Accounts must warn before credentials expire");
assert.match(shell,/Reconnect required/,"Social Accounts must label accounts requiring reauthorization");
assert.match(shell,/last_error_code/,"Social Accounts must show safe connection error codes");
assert.match(shell,/last_verified_at/,"Social Accounts must show last verification time");
assert.match(shell,/marketing-connections\.html/,"Social Accounts must provide a route to reconnect/manage accounts");
assert.match(css,/av-social-summary/,"Social Accounts health summary must be styled");
assert.match(css,/av-social-card\.has-attention/,"Social Accounts attention state must be visually distinct");

const connections=fs.readFileSync("marketing-connections.js","utf8");
assert.match(connections,/token_expiring_soon/,"Connections must warn before OAuth tokens expire");
assert.match(connections,/Connection issue · /,"Connections must show a safe provider error code when reconnect is required");
assert.match(connections,/Reconnect required/,"Connections must clearly identify reauthorization-required accounts");
