"use strict";
const assert = require("node:assert/strict");
const Module = require("node:module");

let dataset = [];
const calls = { statement: 0, orderBatches: 0 };
async function mockRest(path) {
  if (path.startsWith("aivanta_payment_provider_transactions?")) {
    calls.statement++;
    const offset = Number(path.match(/&offset=(\\d+)/)?.[1] || 0);
    const limit = Number(path.match(/&limit=(\\d+)/)?.[1] || 1000);
    return dataset.slice(offset, offset + limit);
  }
  if (path.startsWith("aivanta_payment_orders?id=in.(")) {
    calls.orderBatches++;
    const ids = path.match(/id=in\\.\\((.*?)\\)&select=/)?.[1] || "";
    return ids.split(",").filter(Boolean).map(id => ({
      id: decodeURIComponent(id),
      order_code: "ORDER-" + decodeURIComponent(id)
    }));
  }
  throw new Error("Unexpected database query: " + path);
}

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === "./_shared/runtime-supabase-guard") {
    return { withRuntimeGuard: handler => handler };
  }
  if (request === "./_shared/aivanta") {
    return { json: (statusCode, body) => ({ statusCode, body }), rest: mockRest };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const paymePath = require.resolve("../netlify/functions/payme-payment");
delete require.cache[paymePath];
const payme = require("../netlify/functions/payme-payment");
Module._load = originalLoad;

process.env.PAYME_LOGIN = "test-login";
process.env.PAYME_KEY = "test-key";
const authorization = "Basic " + Buffer.from("test-login:test-key").toString("base64");

function makeRows(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: "internal-" + index,
    provider_transaction_id: "provider-" + index,
    amount_minor: 125000,
    provider_created_at: 1700000000000 + index,
    perform_time: 1700000001000 + index,
    cancel_time: 0,
    state: 2,
    reason: null,
    payment_order_id: "order-" + index
  }));
}
async function invoke(params) {
  return payme.handler({
    httpMethod: "POST",
    headers: { authorization },
    body: JSON.stringify({ id: 7, method: "GetStatement", params })
  });
}

(async () => {
  dataset = makeRows(600);
  calls.statement = 0;
  calls.orderBatches = 0;
  const response = await invoke({ from: 1699999999999, to: 1700000009999 });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.result.transactions.length, 600);
  assert.equal(response.body.result.transactions[0].account.order_id, "ORDER-order-0");
  assert.equal(response.body.result.transactions[599].id, "provider-599");
  assert.equal(calls.statement, 2, "600 transactions must be read in two pages");
  assert.equal(calls.orderBatches, 6, "600 order references must be fetched in six batches of 100");

  dataset = makeRows(10001);
  calls.statement = 0;
  calls.orderBatches = 0;
  const overflow = await invoke({ from: 1699999999999, to: 1700000019999 });
  assert.equal(overflow.body.error.code, -32400, "oversized statements must fail explicitly");
  assert.equal(calls.orderBatches, 0, "oversized statements must fail before loading order references");

  const invalid = await invoke({ from: 1700000000000.5, to: 1700000001000 });
  assert.equal(invalid.body.error.code, -31008, "fractional timestamps must be rejected");

  console.log("Payme GetStatement integration checks: pagination, batching, overflow and timestamp validation passed.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
