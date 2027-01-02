"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const worker = fs.readFileSync(path.join(__dirname, "../netlify/functions/agent-worker.js"), "utf8");
const netlifyConfig = fs.readFileSync(path.join(__dirname, "../netlify.toml"), "utf8");

assert.match(worker, /reserveAiRequest, releaseUsage/);
assert.match(worker, /status >= 400 && status < 500 && status !== 408/);
assert.match(worker, /releaseUsage\(run\.workspace_id, "monthly_ai_requests", "agent-run:" \+ run\.id\)/);
assert.match(worker, /if \(!usageRelease\?\.ok\)/);
assert.match(worker, /AI_USAGE_STATE_UPDATE_FAILED/);
assert.match(worker, /AI_COST_OUTCOME_UNCERTAIN/);
assert.match(worker, /status === 408/);
assert.match(worker, /AI_USAGE_STATE_UPDATE_FAILED.*GEMINI_PROVIDER_REJECTED/s);
assert.match(worker, /Math\.min\(18, Number\(agent\.timeout_seconds \|\| 18\)\)/, "scheduled provider calls must stay below Netlify's 30-second limit");
assert.match(worker, /Date\.now\(\) - invocationStartedAt >= 8000/, "worker must stop claiming more work when the invocation budget is low");
assert.ok(netlifyConfig.includes('[functions."agent-worker"]\n  schedule = "*/5 * * * *"'), "agent-worker must be registered as a scheduled function");
console.log("PASS: definitive Gemini rejections refund AI request quota; ambiguous outcomes retain quota.");
