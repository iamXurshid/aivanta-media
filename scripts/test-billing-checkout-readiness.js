"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");

const workspaceId = "11111111-1111-4111-8111-111111111111";
const calls = [];
const fetches = [];

function mockModule(relative, exports) {
  const filename = path.resolve(__dirname, "..", relative);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

mockModule("netlify/functions/_shared/aivanta.js", {
  json: (statusCode, body) => ({ statusCode, body: JSON.stringify(body) }),
  authenticate: async () => ({ user: { id: "test-user" } }),
  rest: async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith("workspace_members?")) return [{ role: "owner" }];
    if (url.startsWith("workspace_subscriptions?")) {
      return [{ plan_id: "free", status: "active", current_period_end: null, activated_at: null }];
    }
    if (url === "aivanta_payment_orders" && options.method === "POST") {
      return [{ ...JSON.parse(options.body), id: "test-order" }];
    }
    if (url.startsWith("aivanta_payment_orders?") && options.method === "PATCH") return [];
    if (url.startsWith("aivanta_payment_orders?")) return [];
    throw new Error("Unexpected mocked database call: " + url);
  }
});
mockModule("netlify/functions/_shared/runtime-supabase-guard.js", {
  withRuntimeGuard: handler => handler
});

global.fetch = async (url, options = {}) => {
  fetches.push(String(url));
  if (String(url) === "https://api.stripe.com/v1/account") {
    return { ok: true, json: async () => ({ charges_enabled: true, payouts_enabled: true, country: "US" }) };
  }
  if (String(url) === "https://api.stripe.com/v1/checkout/sessions" && options.method === "POST") {
    return { ok: true, json: async () => ({ id: "cs_test_mock", url: "https://checkout.stripe.com/test-mock" }) };
  }
  throw new Error("Unexpected network call: " + url);
};

const names = [
  "AIVANTA_USD_UZS_RATE", "CLICK_SERVICE_ID", "CLICK_MERCHANT_ID", "CLICK_SECRET_KEY",
  "CLICK_MERCHANT_USER_ID", "PAYME_MERCHANT_ID", "PAYME_LOGIN", "PAYME_KEY",
  "AIVANTA_LIVE_PAYMENTS_ENABLED",
  "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"
];
function configure(values = {}) {
  for (const name of names) delete process.env[name];
  Object.assign(process.env, values);
  calls.length = 0;
  fetches.length = 0;
}

const { handler } = require("../netlify/functions/payment-checkout");

async function getProviders() {
  const response = await handler({ httpMethod: "GET", queryStringParameters: { workspace_id: workspaceId } });
  assert.equal(response.statusCode, 200);
  return Object.fromEntries(JSON.parse(response.body).providers.map(p => [p.id, p.available]));
}
async function checkout(provider) {
  const response = await handler({
    httpMethod: "POST",
    body: JSON.stringify({ workspace_id: workspaceId, plan_id: "starter", provider })
  });
  return { status: response.statusCode, body: JSON.parse(response.body) };
}
function orders() {
  return calls.filter(c => c.url === "aivanta_payment_orders" && c.options.method === "POST")
    .map(c => JSON.parse(c.options.body));
}

(async () => {
  configure();
  assert.deepEqual(await getProviders(), { click: false, payme: false, stripe: false });
  for (const provider of ["click", "payme", "stripe"]) {
    const result = await checkout(provider);
    assert.equal(result.status, 503);
    assert.equal(result.body.code, "LIVE_PAYMENTS_DISABLED");
  }
  assert.equal(orders().length, 0);
  assert.equal(fetches.length, 0);

  for (const webhook of [undefined, "", "   "]) {
    const config = { STRIPE_SECRET_KEY: "mock-stripe-key" };
    if (webhook !== undefined) config.STRIPE_WEBHOOK_SECRET = webhook;
    configure(config);
    assert.equal((await getProviders()).stripe, false, "Stripe must not accept checkout without a webhook secret");
    const result = await checkout("stripe");
    assert.equal(result.status, 422);
    assert.equal(result.body.code, "PROVIDER_NOT_CONFIGURED");
    assert.equal(orders().length, 0);
  }

  configure({ STRIPE_SECRET_KEY: "mock-stripe-key", STRIPE_WEBHOOK_SECRET: "mock-webhook-secret" });
  assert.deepEqual(await getProviders(), { click: false, payme: false, stripe: false }, "credentials alone must not enable payments");
  const disabledStripe = await checkout("stripe");
  assert.equal(disabledStripe.status, 503);
  assert.equal(disabledStripe.body.code, "LIVE_PAYMENTS_DISABLED");
  assert.equal(orders().length, 0);
  assert.equal(fetches.length, 0, "disabled payments must not call Stripe");

  configure({ AIVANTA_LIVE_PAYMENTS_ENABLED: "true", STRIPE_SECRET_KEY: "mock-stripe-key", STRIPE_WEBHOOK_SECRET: "mock-webhook-secret" });
  assert.equal((await getProviders()).stripe, true);
  const stripe = await checkout("stripe");
  assert.equal(stripe.status, 200);
  assert.equal(stripe.body.amount_minor, 14800);
  assert.equal(orders().length, 1);

  configure({
    AIVANTA_LIVE_PAYMENTS_ENABLED: "true",
    AIVANTA_USD_UZS_RATE: "12000",
    CLICK_SERVICE_ID: "mock-service", CLICK_MERCHANT_ID: "mock-merchant", CLICK_SECRET_KEY: "mock-click",
    PAYME_MERCHANT_ID: "mock-payme", PAYME_LOGIN: "mock-login", PAYME_KEY: "mock-key"
  });
  assert.deepEqual(await getProviders(), { click: true, payme: true, stripe: false });
  const click = await checkout("click");
  assert.equal(click.status, 200);
  assert.equal(click.body.amount_minor, 148 * 12000 * 100);

  console.log("Billing checkout readiness tests passed.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
