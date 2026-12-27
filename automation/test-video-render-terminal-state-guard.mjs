import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync(new URL("./video-render-worker.mjs", import.meta.url), "utf8");
const lease = readFileSync(new URL("./video-render-job-lease.cjs", import.meta.url), "utf8");

assert.match(
  worker,
  /patchRenderJobWithLease\(\{job:ownedJob,supabase,data:\{[\s\S]*?status:"completed"/,
  "successful terminal updates must use the attempt-fenced patch helper"
);
assert.match(
  worker,
  /patchRenderJobWithLease\(\{job:ownedJob,supabase,data:\{status:"failed"/,
  "failed terminal updates must use the attempt-fenced patch helper"
);
assert.match(
  worker,
  /if\(!completedJobUpdates\?\.length\)throw new Error/,
  "a worker must verify that its completion transition actually updated the running job"
);
assert.match(
  lease,
  /&status=eq\.running&started_at=eq\.\s*\+\s*encodeURIComponent\(job\.started_at\)/,
  "every job update must be fenced by running status and the exact attempt timestamp"
);
assert.match(
  lease,
  /&client_id=eq\.\s*\+\s*encodeURIComponent\(job\.client_id\)/,
  "every job update must remain client-scoped"
);
console.log("PASS: stale render workers cannot overwrite a job after another worker has transitioned its state.");
