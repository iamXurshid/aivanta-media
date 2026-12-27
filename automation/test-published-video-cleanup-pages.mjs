import assert from "node:assert/strict";
import { iteratePublishedVideoPages } from "./published-video-cleanup-pages.mjs";

const calls = [];
const pages = [
  [{ job_id: "job-1" }, { job_id: "job-2" }],
  [{ job_id: "job-3" }, { job_id: "job-4" }],
  [{ job_id: "job-5" }]
];
const request = async path => {
  calls.push(path);
  const offset = Number(path.match(/&offset=(\d+)$/)?.[1]);
  return pages[offset / 2] ?? [];
};
const rows = [];
for await (const row of iteratePublishedVideoPages(request, "2026-12-01T00:00:00.000Z", 2)) rows.push(row);
assert.deepEqual(rows.map(row => row.job_id), ["job-1", "job-2", "job-3", "job-4", "job-5"]);
assert.deepEqual(calls.map(path => Number(path.match(/&offset=(\d+)$/)?.[1])), [0, 2, 4]);
assert.ok(calls.every(path => path.includes("platform=eq.youtube&status=eq.published")));
assert.ok(calls.every(path => path.includes("&order=published_at.asc,id.asc")));
assert.ok(calls.every(path => path.includes("published_at=lte.2026-12-01T00%3A00%3A00.000Z")));

let shortCalls = 0;
const shortRows = [];
for await (const row of iteratePublishedVideoPages(async () => {
  shortCalls++;
  return [{ job_id: "only-one" }];
}, "2026-12-01", 10)) shortRows.push(row);
assert.equal(shortCalls, 1);
assert.equal(shortRows.length, 1);

await assert.rejects(async () => {
  for await (const row of iteratePublishedVideoPages(async () => ({}), "2026-12-01", 10)) void row;
}, /must be an array/);
await assert.rejects(async () => {
  for await (const row of iteratePublishedVideoPages(async () => [], "2026-12-01", 0)) void row;
}, /page size must be between 1 and 1000/);
console.log("Published video cleanup pagination tests passed.");
