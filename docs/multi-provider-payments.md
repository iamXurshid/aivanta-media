# AIVANTA multi-provider checkout

## User experience

The checkout API exposes three independent methods: Click, Payme Business and Stripe. A user selects one provider for each invoice; provider choice is not stored as a workspace restriction. Renewals can use a different provider.

## Payment lifecycle

- A workspace owner or admin creates a server-priced payment order. The server snapshots plan, amount, currency and billing period.
- Click and Payme receive UZS amounts; Stripe receives USD.
- Provider callbacks are signature/authentication checked and idempotent.
- Only a verified successful provider callback calls the service-role-only SQL RPC that marks the order paid and activates the workspace subscription.
- A browser redirect never activates a subscription.
- Payment orders expire after 30 minutes.
- The first invoice includes activation + first month. A renewal invoice includes the monthly amount only.
- Active plan changes are rejected until a separate proration/upgrade flow is implemented.

## Required Netlify environment

Common local-provider conversion:
- `AIVANTA_USD_UZS_RATE`: administrator-maintained UZS per USD quote. No rate is guessed or fetched automatically. Store the quote used in each payment order before enabling live checkout.

Click:
- `CLICK_SERVICE_ID`
- `CLICK_MERCHANT_ID`
- `CLICK_SECRET_KEY`

Register callback URLs:
- `https://YOUR_DOMAIN/.netlify/functions/click-payment`

Payme Business:
- `PAYME_MERCHANT_ID`
- `PAYME_KEY` (cashbox key; use the test key in sandbox)
- optional `PAYME_CHECKOUT_BASE_URL` (default `https://checkout.paycom.uz/`)

Register Merchant API endpoint:
- `https://YOUR_DOMAIN/.netlify/functions/payme-payment`

Stripe:
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`

Register webhook endpoint:
- `https://YOUR_DOMAIN/.netlify/functions/stripe-webhook`
- Subscribe to `checkout.session.completed` and `checkout.session.async_payment_succeeded`.

Stripe availability caveat:
- Stripe's current supported merchant-country list does not include Uzbekistan. The API checks the actual Stripe account country and requires charges and payouts enabled. A Stripe account from a supported country may be used only where the business has a legitimate eligible legal entity, tax ID, address and bank account. Do not use false country details or borrowed accounts.

## Deployment / release gates

1. Apply migration `202612220012_multi_provider_payments.sql` after the plan-usage and admin-subscription migrations.
2. Configure and validate each provider's own merchant account and test credentials.
3. Set and verify `AIVANTA_USD_UZS_RATE` with the finance owner; the quote is snapshotted into every order.\n4. Configure `PAYME_LOGIN` using the exact login issued by Payme Business; do not assume a default login.\n5. Confirm the one-pending-invoice-per-workspace behavior and provider duplicate/replay cases.
4. Complete provider sandbox callbacks and duplicate/replay tests.
5. Deploy functions and configure callback URLs in merchant dashboards.
6. Switch to live credentials only after test reconciliation and merchant onboarding.

## Current boundaries

- This implementation uses one-time monthly invoices. A renewal can be paid through any enabled provider; it does not yet save cards or automatically charge monthly.
- Refund/reversal automation and Stripe customer portal are not included.
- Payme cancellation after Perform is returned for manual refund/reconciliation rather than silently revoking an already delivered subscription.
- Stripe remains unavailable for an Uzbekistan-registered merchant unless the business has a legitimate Stripe-supported-country entity/account.
- No production migration or deployment is performed by this PR.
