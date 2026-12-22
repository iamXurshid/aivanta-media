# AIVANTA AI provider cost guard — operator runbook

## What this protects

The scheduled Gemini agent worker must reserve estimated USD cost before it calls the provider. It settles the reservation using provider-reported token usage after a successful response. A timeout, network failure, HTTP 5xx, missing token metadata, or failed settlement keeps the reservation committed as uncertain until an operator reconciles it.

The database is the source of truth for both workspace budgets and model prices. Do not put price rates in agent configuration or browser code.

## Required configuration

This migration intentionally inserts no default budgets or provider prices. Until both records exist, the agent worker fails closed and does not call Gemini.

1. Confirm the official Gemini model input/output prices and unit (USD per 1,000,000 tokens) from the provider's current pricing page.
2. Decide the workspace monthly AI-provider budget with the workspace owner. Do not infer it from the subscription price.
3. Insert or update the model price in `public.ai_provider_model_rates` using the exact provider/model identifier used by the worker.
4. Insert or update the workspace budget in `public.workspace_ai_cost_budgets`.
5. Verify the values using a read-only query before enabling agent runs.

Example templates (replace every placeholder; never execute them unchanged):

```sql
insert into public.ai_provider_model_rates
  (provider, model, input_cost_per_1m_usd, output_cost_per_1m_usd, max_output_tokens, enabled)
values
  ('gemini', '<EXACT_MODEL_ID>', <INPUT_USD_PER_1M>, <OUTPUT_USD_PER_1M>, 2048, true)
on conflict (provider, model) do update set
  input_cost_per_1m_usd = excluded.input_cost_per_1m_usd,
  output_cost_per_1m_usd = excluded.output_cost_per_1m_usd,
  max_output_tokens = excluded.max_output_tokens,
  enabled = excluded.enabled,
  updated_at = now();

insert into public.workspace_ai_cost_budgets (workspace_id, monthly_budget_usd, enabled)
values ('<WORKSPACE_UUID>', <APPROVED_MONTHLY_BUDGET_USD>, true)
on conflict (workspace_id) do update set
  monthly_budget_usd = excluded.monthly_budget_usd,
  enabled = excluded.enabled,
  updated_at = now();
```

Apply the migration and test these statements only in an isolated Supabase test project first. Do not paste provider secrets into SQL or GitHub.

## Reconciliation

Inspect current-period events:

```sql
select workspace_id, reference_key, provider, model, reserved_usd, actual_usd,
       status, error_code, created_at, updated_at
from public.workspace_ai_cost_events
where period_start = date_trunc('month', now())
order by created_at desc;
```

- `reserved`: provider request may be in flight or worker stopped before recording an outcome.
- `uncertain`: provider may have processed/billed the request; keep the reservation until provider usage is verified.
- `settled`: actual provider-reported usage and cost were recorded.
- `released`: only use when a definitive provider rejection proves no generation charge occurred.

Do not manually release an uncertain event based only on a timeout or missing response. Use verified provider usage to settle it, or verified evidence of no charge to release it.

## Current scope and release gates

- This phase meters the scheduled Gemini `agent-worker` only.
- Creative Studio image/video/story, marketing AI, newsroom, and other direct provider calls still need the same reserve/settle/reconcile integration.
- There is no workspace budget/rate administration UI yet.
- Automated concurrent-reservation and migration tests against an isolated Supabase database are still required.
- This change does not enable live payments and does not alter production data.
