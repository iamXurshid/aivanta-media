"use strict";

const PROVIDERS = {
  click: ["CLICK_SERVICE_ID", "CLICK_MERCHANT_ID", "CLICK_SECRET_KEY", "CLICK_MERCHANT_USER_ID"],
  payme: ["PAYME_MERCHANT_ID", "PAYME_LOGIN", "PAYME_KEY"],
  stripe: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]
};

function evaluate(env = process.env) {
  const rate = Number(env.AIVANTA_USD_UZS_RATE || 0);
  const fxReady = Number.isFinite(rate) && rate > 0;
  const providers = Object.fromEntries(Object.entries(PROVIDERS).map(([provider, keys]) => {
    const missing = keys.filter(key => !String(env[key] || "").trim());
    const localCurrency = provider === "click" || provider === "payme";
    return [provider, { credentials_present: missing.length === 0 && (!localCurrency || fxReady), missing: [
      ...missing, ...(localCurrency && !fxReady ? ["AIVANTA_USD_UZS_RATE"] : [])
    ] }];
  }));
  const livePaymentsEnabled = String(env.AIVANTA_LIVE_PAYMENTS_ENABLED || "").trim().toLowerCase() === "true";
  return { fx_rate_present: fxReady, live_payments_enabled: livePaymentsEnabled, providers };
}

if (require.main === module) {
  const result = evaluate();
  process.stdout.write("live payments: " + (result.live_payments_enabled ? "enabled" : "disabled (safe default)") + "\\n");
  for (const [provider, state] of Object.entries(result.providers)) {
    process.stdout.write(provider + ": " + (state.credentials_present ? "environment variables present" : "not configured") +
      (state.missing.length ? " (missing: " + state.missing.join(", ") + ")" : "") + "\n");
  }
  const required = String(process.env.PAYMENT_PREFLIGHT_REQUIRED_PROVIDERS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  const unknown = required.filter(name => !Object.prototype.hasOwnProperty.call(result.providers, name));
  const missing = required.filter(name => result.providers[name] && !result.providers[name].credentials_present);
  if (unknown.length) {
    process.stderr.write("Unknown provider names: " + unknown.join(", ") + "\n");
    process.exitCode = 2;
  } else if (missing.length) {
    process.stderr.write("Required providers are not configured: " + missing.join(", ") + "\n");
    process.exitCode = 1;
  }
}

module.exports = { PROVIDERS, evaluate };