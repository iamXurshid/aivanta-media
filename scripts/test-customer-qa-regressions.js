"use strict";
// Regressions for the customer QA list: plan times, manual plans, plan dialog,
// counted translations, Uzbek dates, and media references sent by the workflow.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const { _internals } = require("../netlify/functions/content-ops");

const CLIENT = "c1110000-0000-0000-0000-000000000001";
const PLAN = "d1110000-0000-0000-0000-000000000001";

async function contentPlans() {
  const plans = [], posts = [];
  const handler = _internals.createHandler({
    authenticate: async () => ({ user: { id: "u1" } }),
    json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }),
    audit: async () => {},
    rest: async (url, opts = {}) => {
      const table = url.split("?")[0];
      if (table === "workspace_clients") return [{ id: CLIENT, workspace_id: "w1", name: "Brand", timezone: "Asia/Tashkent" }];
      if (table === "workspace_members") return [{ role: "owner" }];
      const target = table === "content_plans" ? plans : posts;
      if (opts.method === "POST") { const row = { id: PLAN, ...JSON.parse(opts.body) }; target.push(row); return [row]; }
      if (opts.method === "PATCH") Object.assign(target[0], JSON.parse(opts.body));
      return target.slice(0, 1);
    }
  });
  const call = body => handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ client_id: CLIENT, ...body }) });
  const range = { period_type: "weekly", start_date: "2027-02-01", end_date: "2027-02-07" };

  assert.equal((await call({ action: "create_plan", ...range, platform_targets: {} })).statusCode, 400, "an empty manual plan is refused");
  const created = await call({ action: "create_plan", ...range, platform_targets: { instagram: 2 } });
  assert.ok(created.statusCode < 300, created.body);
  assert.equal(plans[0].plan_items.length, 2, "post counts become dated plan items");

  const approved = await call({ action: "approve_plan", plan_id: PLAN });
  assert.equal(approved.statusCode, 200, approved.body);
  assert.equal(plans[0].plan_items[0].scheduled_time, "10:00");
  assert.equal(posts[0].scheduled_at, "2027-02-01T05:00:00.000Z", "10:00 in Tashkent is 05:00 UTC");
  assert.equal(posts[0].status, "draft");
}

async function translations() {
  const opened = [];
  const locked = { code: "PLAN_UPGRADE_REQUIRED", error: "x", upgrade: { reason: "feature_not_included", feature: "Analytics" } };
  const element = () => ({ style: {}, dataset: {}, hidden: false, appendChild() {}, append() {}, addEventListener() {}, setAttribute() {}, querySelector: () => element(), querySelectorAll: () => [] });
  const document = {
    readyState: "complete", documentElement: { lang: "" }, head: element(),
    body: { ...element(), tagName: "BODY", childNodes: [], appendChild(node) { if (node.id === "aivanta-plan-upgrade") opened.push(node); } },
    createElement: element, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}
  };
  const window = {
    dispatchEvent() {}, addEventListener() {},
    fetch: async () => new Response(JSON.stringify(locked), { status: 402 })
  };
  class Element {}
  vm.runInNewContext(read("i18n.js"), {
    window, document, Element, Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 }, Response, Headers, Intl, Date, console, setTimeout,
    CustomEvent: class {}, MutationObserver: class { observe() {} disconnect() {} }, requestAnimationFrame: fn => fn(),
    localStorage: { getItem: () => "uz", setItem() {} }, location: { search: "" }
  });
  const i18n = window.AIVANTA_I18N;
  assert.equal(i18n.formatDate("2027-01-02T09:30:00Z", { timeZone: "Asia/Tashkent" }), "2-yanvar, 2027, 14:30");
  assert.equal(i18n.formatDate("2027-01-02T09:30:00Z", { timeZone: "Asia/Tashkent", day: false, time: false }), "Yanvar 2027");
  assert.equal(i18n.formatDate(""), "—");
  assert.equal(i18n.t("scheduled"), "rejalashtirilgan");
  assert.equal(i18n.t("PLAN"), "TARIF");

  const background = await window.fetch("/.netlify/functions/marketing-analytics?client_id=1");
  assert.equal(opened.length, 0, "a background page load must not open the plan dialog");
  assert.match((await background.json()).error, /tarif/i, "the panel still explains the limit");
  await window.fetch("/.netlify/functions/marketing-content", { method: "POST" });
  assert.equal(opened.length, 1, "a user action still opens the plan dialog");
}

function pages() {
  const workflow = read("workflow.js");
  assert.match(workflow, /source: "creative_studio", asset_id: state\.media\.id/, "workflow must send the canonical media reference");
  assert.ok(!workflow.includes("creative_asset_id: state.media.id"));
  assert.ok(!/\bprompt\(/.test(read("brand-strategy.js")), "no browser prompt for a new brand");
  const customerPages = ["marketing-connections.js", "marketing-connections.html", "checkout.js", "pricing.html", "plans.html"].map(read).join("\n");
  assert.ok(!/Netlify|[Mm]erchant (credentials|accounts)|encryption key/.test(customerPages), "customers must not see setup instructions");
}

(async () => {
  await contentPlans();
  await translations();
  pages();
  console.log("Customer QA regression checks passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
