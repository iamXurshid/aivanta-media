import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync(new URL("./video-render-worker.mjs", import.meta.url), "utf8");
const guardedTerminalUpdates = worker.match(/&status=eq\\.running/g) || [];

assert.ok(
  guardedTerminalUpdates.length >= 2,
  "both successful and failed terminal job updates must require the job to remain running"
);
assert.match(
  worker,
  /const completedJobUpdates=await supabase\\([\\s\\S]*?status:"completed"[\\s\\S]*?if\\(!completedJobUpdates\\?\\.length\\)throw new Error/,
  "a worker must verify that its completion transition actually updated the running job"
);
console.log("PASS: stale render workers cannot overwrite a job after another worker has transitioned its state.");
