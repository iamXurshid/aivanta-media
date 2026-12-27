import assert from "node:assert/strict";
import { deleteUnreferencedRenderOutput } from "./video-render-output-cleanup.mjs";

const base = "https://example.supabase.co";
const key = "service-role-test";
const clientId = "123e4567-e89b-42d3-a456-426614174000";
const assetId = "asset-1";
const objectPath = clientId + "/video-renders/render.mp4";

async function response(status, payload) {
  return new Response(payload === undefined ? "" : JSON.stringify(payload), { status });
}

(async () => {
  const calls = [];
  const kept = await deleteUnreferencedRenderOutput({
    base, key, clientId, assetId, objectPath,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return response(200, [{ storage_path: objectPath }]);
    }
  });
  assert.equal(kept, false, "a referenced output must never be deleted");
  assert.equal(calls.length, 1, "referenced output needs only a lookup");

  const deletedCalls = [];
  const deleted = await deleteUnreferencedRenderOutput({
    base, key, clientId, assetId, objectPath,
    fetchImpl: async (url, options) => {
      deletedCalls.push({ url: String(url), options });
      if (options.method === "GET") return response(200, []);
      return response(200, {});
    }
  });
  assert.equal(deleted, true);
  assert.equal(deletedCalls.length, 2);
  assert.match(deletedCalls[0].url, /brand_assets\\?id=eq.asset-1&client_id=eq.123e4567-e89b-42d3-a456-426614174000/);
  assert.equal(deletedCalls[1].options.method, "DELETE");
  assert.equal(deletedCalls[1].url, base + "/storage/v1/object/aivanta-creative-assets");
  assert.equal(deletedCalls[1].options.redirect, "error");
  assert.deepEqual(JSON.parse(deletedCalls[1].options.body), { prefixes: [objectPath] });

  const failedLookupCalls = [];
  await assert.rejects(() => deleteUnreferencedRenderOutput({
    base, key, clientId, assetId, objectPath,
    fetchImpl: async (url, options) => { failedLookupCalls.push({ url: String(url), options }); return response(503, { message: "lookup unavailable" }); }
  }), /Could not verify render output reference/);
  assert.equal(failedLookupCalls.length, 1, "cleanup must stop after an unverifiable asset lookup");

  await assert.rejects(() => deleteUnreferencedRenderOutput({
    base, key, clientId, assetId,
    objectPath: clientId + "/../other-client/video.mp4",
    fetchImpl: async () => { throw new Error("fetch must not run for invalid paths"); }
  }), /Invalid|storage path|client/i);

  console.log("PASS: render output cleanup preserves referenced assets and deletes only verified unreferenced client-owned objects.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
