# AIVANTA payment staging and release runbook

## Scope

This runbook is for validating the merged payment implementation in an isolated staging environment before any production activation. It does not authorize production migration, deployment, or live merchant credentials.

## 1. Required migration order

Apply only to the staging Supabase project, in this order:

1. `202612220004_workspace_plan_usage_enforcement.sql`
2. `202612220005_atomic_brand_quota.sql`
3. `202612220006_release_confirmed_failed_usage.sql`
4. `202612220011_admin_subscription_activation.sql`
5. `202612220012_multi_provider_payments.sql`
6. `202612220013_click_prepare_idempotency.sql`
7. `202612220014_one_pending_payment_per_workspace.sql`
8. `202612220015_payment_reconciliation_incidents.sql`
9. `202612220016_payment_statement_imports.sql`
10. `202612220017_click_cancel_transaction_safety.sql`
11. `202612230001_subscription_expiry_and_renewal.sql`
12. `202612230002_subscription_cancellation_retention.sql`

Do not skip migrations or apply them out of order. Verify the migration history table after each batch. Never test these migrations against production first.

## 2. Staging environment variables

Live checkout has a separate fail-closed switch: `AIVANTA_LIVE_PAYMENTS_ENABLED` defaults to disabled. Provider credentials alone never enable checkout. Set it to `true` only in staging after merchant sandbox credentials are installed and the provider tests are ready; keep it unset/false in production until the separate production release approval gates below are met.

Set these in the staging Netlify site only. Never commit secret values or paste them into source files.

| Provider | Required variables |
|---|---|
| Shared local-currency pricing | `AIVANTA_USD_UZS_RATE` |
| Click | `CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY`, `CLICK_MERCHANT_USER_ID` |
| Payme Business | `PAYME_MERCHANT_ID`, `PAYME_LOGIN`, `PAYME_KEY` |
| Stripe test mode | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |

`AIVANTA_USD_UZS_RATE` must be an approved finance quote in UZS per USD. It is not fetched or guessed automatically. The rate is snapshotted on each invoice.

Click and Payme require genuine merchant sandbox credentials. Payme's `PAYME_KEY` must be the test key for sandbox. Stripe must be a genuine eligible merchant account; the backend checks the account country plus `charges_enabled` and `payouts_enabled`. Do not use borrowed accounts or false country details.

Optional Payme checkout URL override: `PAYME_CHECKOUT_BASE_URL`. The default is the Payme checkout host documented in `docs/multi-provider-payments.md`.

## 3. Environment preflight

Run the non-secret-leaking preflight in the staging environment:

```bash
node scripts/payment-env-preflight.js
PAYMENT_PREFLIGHT_REQUIRED_PROVIDERS=click,payme node scripts/payment-env-preflight.js
```

The script reports only whether required variable names are present and whether the explicit live-payment switch is enabled. It never prints secret values. It does not print secret values and does not prove that credentials are valid or that a merchant account is approved.

## 4. Automated checks

Run the same suites used by GitHub Actions:

```bash
node scripts/test-billing-calculations.js
node scripts/test-plan-usage-enforcement.js
node scripts/test-admin-subscription-activation.js
node scripts/test-admin-billing-reconciliation.js
node scripts/test-payment-statement-import.js
node scripts/test-multi-provider-payments.js
node scripts/test-payme-statement.js
node scripts/test-payment-callback-safety.js
node scripts/test-subscription-lifecycle.js
node --check netlify/functions/subscription-management.js
node --check netlify/functions/subscription-lifecycle-scheduled.js
node --check subscription.js
node scripts/test-billing-demo-pages.js
```

These tests mock provider/database boundaries. They do not replace sandbox transactions against Click, Payme or Stripe.

## 5. Provider sandbox acceptance

- Create test workspaces and test users. Confirm only workspace owners/admins can create invoices.
- Confirm the server calculates the invoice from the selected plan; client-supplied amounts are ignored.
- Complete a successful sandbox payment for each configured provider. Confirm only the verified callback marks the order paid and activates the subscription.
- Replay the same successful callback. Confirm no duplicate billing event or second activation occurs.
- Send an invalid signature/authentication value and an amount mismatch. Confirm neither can activate a subscription.
- For Click, test Prepare/Complete, a duplicate Complete, an unknown negative callback, and a late negative callback after a performed transaction.
- For Payme, test CreateTransaction, PerformTransaction, CheckPerformTransaction, CancelTransaction and bounded GetStatement pagination.
- For Stripe, test Checkout Session creation, signed webhook delivery, duplicate webhook delivery, wrong amount/currency and mismatched session/order references.
- Confirm browser return URLs never activate a subscription by themselves.
- Confirm an expired pending invoice cannot be reused and a workspace cannot have two pending invoices.
- Run the reconciliation scan and verify that findings are recorded without changing payment or subscription state.
- Import a provider CSV and verify it is evidence-only; it must not settle an order or activate a plan.
- Verify Click/Stripe status sync is read-only.

Record the provider transaction IDs, order codes, test timestamps and final subscription state in the staging test report. Do not record secret keys.

## 6. Production release gates

Production is a separate, explicit approval step. Before production:

1. Staging acceptance passes for every provider that will be enabled.
2. Finance approves the exact UZS/USD quote and the billing plan prices.
3. Merchant callback/webhook URLs are registered and signature verification is confirmed.
4. The production migration plan is reviewed and backed up.
5. Production credentials are added directly to the production secret manager by an authorized operator.
6. Production migrations are applied only after explicit approval.
7. The production deploy is performed only after explicit approval.

## 7. Subscription lifecycle acceptance

- A workspace owner/admin can schedule cancellation at the end of the paid period; members cannot.
- Cancellation keeps the current paid access active through `current_period_end` and does not refund or shorten the paid period.
- The owner/admin can reverse a scheduled cancellation before the paid period ends.
- The hourly lifecycle worker creates deduplicated in-app reminders seven, three and one day before the period end.
- An unpaid renewal moves the subscription to `past_due` and starts a three-day grace period anchored to the original paid period end.
- Usage reservations are allowed during grace and rejected once the grace period ends. No free month rollover is allowed.
- A verified payment extends the paid period, restores `active` status and clears cancellation/grace fields.
- An expired/cancelled workspace can renew through a new invoice; a previously activated workspace is not charged the activation fee again.
- Billing history notifications are visible only to workspace owners/admins. Transactional email delivery is not enabled by this release.
- Automatic card charging, refunds, proration and immediate mid-cycle plan changes are not supported.
- A paid provider callback is the automated activation path. The admin activation endpoint is a separate manual path and requires an administrator to verify the receipt independently.
- Reconciliation, statement import and provider status sync are evidence/review tools; they do not silently settle orders or refund customers.

## 8. Safe rollback

If staging tests fail, disable the affected provider by removing its staging credentials, keep the order and provider evidence rows for investigation, and use the admin reconciliation tools. Do not delete payment ledgers or manually rewrite paid order states. Production rollback is a separate approved operation.