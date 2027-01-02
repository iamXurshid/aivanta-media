"use strict";
// The first steps of a new customer: try AI for free, join the waitlist, one order of steps, honest results.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");

process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
process.env.AIVANTA_RUNTIME_CONTEXT = "production";
delete process.env.AIVANTA_LIVE_PAYMENTS_ENABLED;

async function waitlist() {
  const rows = [];
  let down = false;
  global.fetch = async (url, options = {}) => {
    const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, text: async () => JSON.stringify(body), json: async () => body });
    assert.match(String(url), /\/rest\/v1\/plan_waitlist/);
    if (down) return reply(500, { message: "database is down" });
    if ((options.method || "GET") === "GET") return reply(200, []);
    const row = JSON.parse(options.body);
    if (rows.some(r => r.email === row.email && r.plan_id === row.plan_id)) return reply(409, { code: "23505", message: "duplicate key value" });
    rows.push(row);
    return reply(201, [row]);
  };
  const { handler, _internals } = require("../netlify/functions/plan-waitlist");
  const post = (body, ip) => handler({ httpMethod: "POST", headers: { "x-nf-client-connection-ip": ip }, body: JSON.stringify(body) });
  const info = JSON.parse((await handler({ httpMethod: "GET", headers: {} })).body);
  assert.deepEqual(info, { payments_open: false, usd_uzs: null });

  const first = await post({ email: " Buyer@Example.com ", plan_id: "growth", locale: "ru" }, "10.0.0.1");
  assert.equal(first.statusCode, 201);
  assert.deepEqual(rows, [{ email: "buyer@example.com", plan_id: "growth", locale: "ru" }]);
  const again = await post({ email: "buyer@example.com", plan_id: "growth" }, "10.0.0.1");
  assert.deepEqual([again.statusCode, again.body], [first.statusCode, first.body], "the answer must not reveal who is already on the list");
  assert.equal(rows.length, 1);
  for (const bad of [{ email: "not-an-email", plan_id: "growth" }, { email: "a@b.uz", plan_id: "free" }, { email: "a@b.uz", plan_id: "gold" }, {}]) {
    assert.equal((await post(bad, "10.0.0.2")).statusCode, 400);
  }
  assert.equal(rows.length, 1);
  const codes = [];
  for (let i = 0; i < 7; i += 1) codes.push((await post({ email: "v" + i + "@example.com", plan_id: "starter" }, "10.0.0.3")).statusCode);
  assert.deepEqual(codes, [201, 201, 201, 201, 201, 429, 429], "one visitor cannot flood the list");
  const log = console.error; console.error = () => {};
  down = true;
  assert.equal((await post({ email: "late@example.com", plan_id: "starter" }, "10.0.0.4")).statusCode, 503, "a failure must not look like success");
  console.error = log;

  assert.equal(_internals.paymentsOpen({ STRIPE_SECRET_KEY: "x", STRIPE_WEBHOOK_SECRET: "y" }), false, "keys alone do not open payment");
  assert.equal(_internals.usdUzsRate({ AIVANTA_USD_UZS_RATE: "12500" }), 12500);
  assert.equal(_internals.usdUzsRate({ AIVANTA_USD_UZS_RATE: "abc" }), null);
}

function checklist() {
  const source = read("workspace-shell.js");
  const start = source.indexOf("function getChecklistState");
  assert.ok(start > 0);
  let depth = 0, end = source.indexOf("{", start);
  for (; end < source.length; end += 1) { if (source[end] === "{") depth += 1; if (source[end] === "}" && --depth === 0) break; }
  const body = source.slice(start, end + 1);
  const run = (snapshot, visited) => {
    const context = { scopedAccounts: () => snapshot.accounts || [], accountIsConnected: a => a.status === "connected", snapshot: { posts: [], publications: [], accounts: [], ...snapshot }, hasVisitedResults: () => visited };
    const result = vm.runInNewContext("(" + body + ")()", context);
    return JSON.parse(JSON.stringify(result.steps)).map(step => [step.id, Boolean(step.done)]);
  };
  assert.deepEqual(run({}, false).map(s => s[0]), ["brand", "create", "connect", "schedule", "results"]);
  assert.ok(run({}, true).every(s => !s[1]), "opening the results page is not a result");
  const done = run({
    brandProfile: { description: "Shoes", target_audience: "Parents" },
    accounts: [{ status: "connected" }],
    posts: [{ status: "published", content: "x", scheduled_at: "2026-01-01T00:00:00Z" }],
    publications: [{ status: "published", scheduled_at: "2026-01-01T00:00:00Z" }]
  }, true);
  assert.ok(done.every(s => s[1]), "a published post completes the list: " + JSON.stringify(done));
}

function texts() {
  const writer = read("netlify/functions/marketing-content.js");
  for (const field of ["topic", "tone", "language", "objective", "target_platforms"]) assert.ok(writer.includes("body." + field), "the AI writer must use the chosen " + field);
  const shell = read("marketing-studio.js");
  assert.ok(shell.includes("brandProfile:"), "the checklist needs the saved brand profile");
  const targets = read("onboarding-tutorial.js");
  const order = ["3. Brand", "4. First AI post", "6. Social network", "7. Schedule or publish"].map(s => targets.indexOf(s));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), "the guide must follow the same order as the checklist");
}

waitlist().then(() => { checklist(); texts(); console.log("PASS: free AI trial, waitlist and the order of first steps."); })
  .catch(error => { console.error(error); process.exit(1); });
