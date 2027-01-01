"use strict";
const assert = require("node:assert/strict");
const { evaluate } = require("./payment-env-preflight");

const empty = evaluate({});
assert.equal(empty.fx_rate_present, false);
assert.equal(empty.live_payments_enabled, false, "live payments default to disabled");
assert.equal(empty.providers.click.credentials_present, false);
assert.ok(empty.providers.click.missing.includes("CLICK_SECRET_KEY"));
assert.ok(empty.providers.payme.missing.includes("PAYME_LOGIN"));

const localReady = evaluate({
  AIVANTA_USD_UZS_RATE: "12500",
  CLICK_SERVICE_ID: "service", CLICK_MERCHANT_ID: "merchant",
  CLICK_SECRET_KEY: "test-secret", CLICK_MERCHANT_USER_ID: "user",
  PAYME_MERCHANT_ID: "merchant", PAYME_LOGIN: "login", PAYME_KEY: "sandbox-key"
});
assert.equal(localReady.providers.click.credentials_present, true);
assert.equal(localReady.providers.payme.credentials_present, true);
assert.equal(localReady.providers.stripe.credentials_present, false);
assert.equal(localReady.live_payments_enabled, false, "provider credentials do not enable live payments");
assert.equal(evaluate({ AIVANTA_LIVE_PAYMENTS_ENABLED: "true" }).live_payments_enabled, true);

const invalidRate = evaluate({
  AIVANTA_USD_UZS_RATE: "not-a-rate",
  CLICK_SERVICE_ID: "service", CLICK_MERCHANT_ID: "merchant",
  CLICK_SECRET_KEY: "test-secret", CLICK_MERCHANT_USER_ID: "user"
});
assert.equal(invalidRate.providers.click.credentials_present, false);
assert.ok(invalidRate.providers.click.missing.includes("AIVANTA_USD_UZS_RATE"));

assert.equal(JSON.stringify(localReady).includes("test-secret"), false, "preflight results must never expose secret values");
console.log("Payment staging environment preflight tests: 10 assertions passed.");