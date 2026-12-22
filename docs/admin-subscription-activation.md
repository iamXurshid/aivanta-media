# Administrator-confirmed subscription activation

This is a controlled manual activation/reconciliation path. It is not a checkout page, payment processor integration, or proof-of-payment verifier.

## Endpoint

`POST /.netlify/functions/admin-subscription-management`

Requires an authenticated AIVANTA administrator (the shared `authorize` gate).

Request:

```json
{
  "action": "activate",
  "workspace_id": "workspace UUID",
  "plan_id": "starter | growth | business",
  "payment_reference": "verified provider receipt / transaction reference",
  "period_end": "2027-01-22T00:00:00.000Z"
}
```

The administrator must independently verify the payment in the merchant/provider dashboard before calling this endpoint. The API does not contact or validate a payment provider.

## Safety

- Only Starter, Growth and Business can be activated; internal/grandfathered is not selectable.
- The shared admin authorization gate is required.
- A database row lock serializes activation for the workspace.
- The payment reference is unique per workspace; duplicate references are rejected.
- Every activation creates an immutable admin event and a normal audit event.
- The period end must be in the future and no more than 366 days away.
- No customer-facing checkout, recurring billing, automatic renewal, cancellation handling or payment webhook is enabled.
- Apply migration `202612220011_admin_subscription_activation.sql` only after the plan-usage dependency migrations have been reviewed and applied in the intended environment.
