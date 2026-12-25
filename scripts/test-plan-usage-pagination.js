"use strict";
const assert = require("node:assert/strict");
const { __test } = require("../netlify/functions/plan-usage-summary");

async function main() {
  const source = Array.from({ length: 1201 }, (_, id) => ({ id: String(id).padStart(4, "0"), units: 1 }));
  const calls = [];
  const rows = await __test.fetchAllRows("workspace_usage_events?workspace_id=eq.demo", "id.asc", 500, 10, async query => {
    calls.push(query);
    const params = new URL("https://local.test/?" + query.split("?")[1]).searchParams;
    const offset = Number(params.get("offset"));
    const limit = Number(params.get("limit"));
    return source.slice(offset, offset + limit);
  });
  assert.equal(rows.length, 1201, "all pages must be included in the usage total");
  assert.equal(calls.length, 3, "three pages should be fetched");
  assert.match(calls[0], /order=id\.asc/);
  assert.match(calls[0], /offset=0/);
  assert.match(calls[1], /offset=500/);
  assert.match(calls[2], /offset=1000/);

  await assert.rejects(
    () => __test.fetchAllRows("workspace_usage_events?workspace_id=eq.demo", "id.asc", 500, 2,
      async () => Array.from({ length: 500 }, () => ({ units: 1 }))),
    /safe pagination ceiling/,
    "a full final page must fail closed because more rows may exist"
  );
  await assert.rejects(
    () => __test.fetchAllRows("workspace_usage_events?workspace_id=eq.demo", "id.asc", 10, 2, async () => null),
    /invalid page/,
    "invalid database responses must not be treated as zero usage"
  );
  console.log("Plan usage pagination checks passed.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
