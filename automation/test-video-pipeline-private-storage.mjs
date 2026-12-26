import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

const pipeline = fs.readFileSync(path.join(here, "video-pipeline.mjs"), "utf8");
const observability = fs.readFileSync(path.join(here, "agent-observability.mjs"), "utf8");

assert.match(pipeline, /return \{ storagePath \};/);
assert.match(pipeline, /video_url: null/);
assert.match(pipeline, /uploaded\.storagePath/);
assert.doesNotMatch(pipeline, /storage\/v1\/object\/public\/aivanta-videos/);
assert.doesNotMatch(pipeline, /uploaded\.videoUrl/);

const recordVideoAsset = observability.slice(observability.indexOf("export async function recordVideoAsset"));
assert.match(recordVideoAsset, /uploaded\?\.storagePath/);
assert.match(recordVideoAsset, /storage_path: uploaded\.storagePath/);
assert.doesNotMatch(recordVideoAsset, /public_url/);
assert.doesNotMatch(recordVideoAsset, /uploaded\.videoUrl/);

console.log("Private video pipeline contract tests passed.");
