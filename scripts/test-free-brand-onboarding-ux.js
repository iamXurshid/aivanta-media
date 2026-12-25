"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const plans = fs.readFileSync("plans.html", "utf8");
const strategy = fs.readFileSync("brand-strategy.js", "utf8");

assert.equal((plans.match(/class="plan free-plan"/g) || []).length, 1, "Plans page must show exactly one Free plan card");
assert.match(plans, /1 editable Brand Profile/, "Free must clearly include one editable Brand Profile");
assert.match(plans, /AI strategy generation and publishing require a paid plan/, "Free AI exclusions must be explicit");
assert.match(plans, /Open free Brand Profile/, "Free CTA must direct users to the existing profile flow");
assert.match(strategy, /error\.code=p\.code\|\|null/, "API error code must be preserved for plan-limit messaging");
assert.match(strategy, /e\.code==="limit_exceeded"/, "brand limit response must have a dedicated UI message");
assert.match(strategy, /Select your existing brand from the list and edit\/save its profile/, "users at the Free brand limit must be guided to edit their existing brand");

console.log("Free brand onboarding UX checks passed.");
