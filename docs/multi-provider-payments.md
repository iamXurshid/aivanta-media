# AIVANTA multi-provider checkout

## User experience

The checkout API exposes three independent methods: Click, Payme Business and Stripe. A user selects one provider for each invoice; provider choice is not stored as a workspace restriction. Renewals can use a different provider.

## Payment lifecycle

- A workspace owner or admin creates a server-priced payment order. The server snapshots plan, amount, currency and billing period.
- Click and Payme receive UZS amounts; Stripe receives USD.
- Provider callbacks are signature/authentication checked and idempotent.
- Only a verified successful provider callback calls the service-role-only SQL RPC that marks the order paid and activates the workspace subscription.
- A browser redirect never activates a subscription.
- Click and Payme invoices expire after 30 minutes unless a provider transaction was prepared before expiry; those prepared transactions can finish safely. Stripe Checkout sessions expire after 23 hours.
- The first invoice includes activation + first month. A renewal invoice includes the monthly amount only.
- Active plan changes are rejected until a separate proration/upgrade flow is implemented.

## Required Netlify environment

Common local-provider conversion:
- `AIVANTA_USD_UZS_RATE`: administrator-maintained UZS per USD quote. No rate is guessed or fetched automatically. Store the quote used in each payment order before enabling live checkout.

Click:
- `CLICK_SERVICE_ID`
- `CLICK_MERCHANT_ID`
- `CLICK_SECRET_KEY`
- `CLICK_MERCHANT_USER_ID` (Merchant API user ID issued by Click; separate from `CLICK_MERCHANT_ID`)

Register callback URLs:
- `https://YOUR_DOMAIN/.netlify/functions/click-payment`

Payme Business:
- `PAYME_MERCHANT_ID`
- `PAYME_LOGIN` (login supplied by Payme Business technical support)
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

1. Apply migrations `202612220004`, `202612220005`, `202612220006`, `202612220011`, and `202612220012` through `202612220017` in the exact order documented in `docs/payment-staging-runbook.md`.
2. Configure and validate each provider merchant account and its test credentials.
3. Set and verify `AIVANTA_USD_UZS_RATE` with the finance owner; the quote is snapshotted into every order.
4. Configure the exact `PAYME_LOGIN` issued by Payme Business; do not assume a default login.
5. Complete sandbox callbacks, duplicate/replay tests and expiry-boundary tests.
6. Deploy functions and configure callback URLs in merchant dashboards.
7. Switch to live credentials only after test reconciliation and merchant onboarding.

## Administrator reconciliation workflow

- Open `/billing-admin.html` with an account present in `admin_users`.
- Choose **Run reconciliation scan** to inspect the latest 500 payment orders against provider transaction rows and immutable billing events.
- Findings are persisted in `aivanta_payment_reconciliation_incidents`, deduplicated by payment order and issue code, and recorded in the audit log.
- The scan flags paid orders missing references/events, stale pending invoices, performed provider transactions not reflected as paid, provider/amount mismatches, and cancelled transactions on paid orders.
- Repeated scans refresh the last-seen timestamp and reopen a finding if it reappears. Findings are not automatically marked resolved when they disappear from the scan window.
- Review each finding in the provider merchant dashboard and the underlying order evidence. This workflow does not mark invoices paid, activate subscriptions, cancel plans, or issue refunds.
- The dashboard supports an administrator-triggered scan. A Netlify Scheduled Function also runs the same bounded scan every 15 minutes (UTC) on published production deploys; scheduled functions do not run on deploy previews or branch deploys.
- The scheduled scan checks the latest 500 orders, batches related lookups, and logs a summary. It does not fetch merchant statements directly or call provider mutation APIs.

## Provider statement CSV import

- Open `/billing-admin.html` as an AIVANTA administrator and use **Import merchant CSV**.
- Select the provider, then upload a normalized CSV with these exact columns: `provider_transaction_id,order_code,amount_minor,currency,occurred_at,status`.
- `amount_minor` must be an integer in the currency's smallest unit (UZS tiyin or USD cents); currency is `uzs` or `usd`; status is `paid`, `pending`, `failed`, `cancelled` or `refunded`.
- Each import is limited to 1 MB and 500 rows. Provider + external transaction ID is the idempotency key, so repeated imports skip duplicates.
- Rows are compared with the matching AIVANTA order by provider, amount and currency. The result reports matched, unmatched, amount mismatch, currency mismatch and provider mismatch counts.
- Raw source fields, import batch, importing administrator and match evidence are retained in the private `aivanta_payment_statement_lines` table.
- Apply migration `202612220016_payment_statement_imports.sql` after migrations `202612220012` through `202612220015`.
- Apply migration `202612220017_click_cancel_transaction_safety.sql` after the Click callback safety changes; it atomically cancels only the exact prepared transaction bound to its pending order.
- This is a normalized CSV ingestion workflow, not a direct API connection to merchant dashboards. Export the statement from the provider and map its columns to the required schema before upload.
- Imported rows are evidence only. They never mark an order paid, activate a subscription, cancel an order or issue a refund.

### Read-only Click Merchant payment status sync

- The billing admin **Sync Click** action checks up to 50 most recent Click provider transactions already recorded by AIVANTA. It uses the Click Merchant API `GET /payment/status/{service_id}/{payment_id}` lookup.
- Requires `CLICK_MERCHANT_USER_ID`, `CLICK_SERVICE_ID` and `CLICK_SECRET_KEY` on the server. The request uses the Click Merchant API `Auth` header: `user_id:sha1(unix_timestamp + secret_key):unix_timestamp`. The user ID is not the same as `CLICK_MERCHANT_ID`.
- Payment IDs are taken only from existing AIVANTA Click provider transaction records; no arbitrary IDs are accepted from the browser.
- Responses are checked against the stored payment ID, order reference when returned, amount and UZS currency, then saved to the private statement ledger as evidence. Repeated syncs update the same transaction row.
- API errors are reported per transaction. This is a per-payment status lookup, not a full Click merchant statement export.
- The action is read-only: it does not mark an AIVANTA order paid, activate a subscription, reverse a payment or issue a refund. Verified Click callbacks remain the activation path.

### Read-only Stripe Checkout status sync

- The billing admin **Sync Stripe** action retrieves the latest 50 AIVANTA Stripe Checkout Sessions that have a stored `provider_checkout_id`.
- Requires `STRIPE_SECRET_KEY` on the server. The key is never sent to the browser.
- Each session is checked against the stored Checkout Session ID, AIVANTA `order_code`, amount and currency.
- Session results are written to the private statement ledger as evidence. Repeated syncs update the same Stripe session row rather than creating duplicates.
- API failures are reported per order; successful sessions from the same batch are still retained.
- This action does not complete payment orders, activate subscriptions, refund charges or cancel invoices. Stripe webhooks remain the only automated activation path.
- Payme is not included in this admin-initiated pull sync: Payme Business Merchant API `GetStatement` is an inbound Payme-to-merchant method. AIVANTA already implements this method at `/.netlify/functions/payme-payment`, so Payme can request its statement from AIVANTA. The endpoint paginates in 500-row pages, batches linked order lookups, and refuses to silently truncate periods exceeding 10,000 transactions. It does not let AIVANTA pull an arbitrary provider-wide statement from Payme. For manual reconciliation, administrators can still import an exported Payme CSV.

## Subscription lifecycle

- Subscription periods do not renew automatically. A workspace owner/admin must create and pay a new monthly invoice.
- A paid subscription that reaches `current_period_end` without a verified renewal payment loses paid usage access. The usage reservation RPC does not roll the period forward for free.
- There is no activation fee (`activation_usd` is 0 in `netlify/functions/_shared/billing-plans.js`). If one is set again, an expired previously-paid subscription still renews at the monthly price without paying it twice.
- An active subscriber can select a different plan when creating the next-period invoice. The current plan remains active through its already-paid period; the selected plan takes effect only after its provider payment is verified.
- Plan changes are next-period changes only. Proration, immediate upgrades, saved-card auto-renewal and automatic charges are not supported.
- Workspace owners/admins can schedule cancellation at the paid-period end and reverse it before that date. Access remains active until the paid end.
- Unpaid renewals enter a three-day grace period (`past_due`); after the grace period, paid access is suspended. Verified renewal payment restores active status and clears pending cancellation/dunning fields.
- An hourly lifecycle worker writes deduplicated in-app renewal reminders seven, three and one day before period end, plus past-due/cancellation events. Transactional email delivery is not enabled by this release.
- Refund/reversal automation and Stripe customer portal are not included.
- Payme cancellation after Perform is returned for manual refund/reconciliation rather than silently revoking an already delivered subscription.
- Stripe remains unavailable for an Uzbekistan-registered merchant unless the business has a legitimate Stripe-supported-country entity/account.
