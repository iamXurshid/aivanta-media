"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const plans = fs.readFileSync("plans.html", "utf8");
const strategy = fs.readFileSync("brand-strategy.js", "utf8");

assert.equal((plans.match(/class="plan free-plan"/g) || []).length, 1, "Plans page must show exactly one Free plan card");
assert.match(plans, /<li>10 AI texts \/ month<\/li>[\s\S]{0,120}<li>1 brand<\/li>/, "Free must clearly include the AI trial and one brand");
assert.match(plans, /AI images, videos and publishing are in the paid plans/, "Free AI exclusions must be explicit");
assert.match(plans, /href="\/marketing-studio\.html\?signup=1">Create free account/, "Free CTA must open the sign-up form");
assert.match(strategy, /error\.code=p\.code\|\|null/, "API error code must be preserved for plan-limit messaging");
assert.match(strategy, /e\.code==="limit_exceeded"/, "brand limit response must have a dedicated UI message");
assert.match(strategy, /Select your existing brand from the list and edit\/save its profile/, "users at the Free brand limit must be guided to edit their existing brand");

console.log("Free brand onboarding UX checks passed.");
