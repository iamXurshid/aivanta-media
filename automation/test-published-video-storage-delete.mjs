import assert from "node:assert/strict";
import { deletePublishedVideoObject } from "./published-video-storage-delete.mjs";

let request;
const fetchMock = async (url, options) => {
  request = { url, options };
  return { ok: true, status: 200, text: async () => "" };
};
assert.equal(await deletePublishedVideoObject(
  "https://project.supabase.co/", "service-role-test", "articles/a/clip.mp4", fetchMock
), true);
assert.equal(request.url, "https://project.supabase.co/storage/v1/object/aivanta-videos");
assert.equal(request.options.method, "DELETE");
assert.equal(request.options.redirect, "error");
assert.equal(request.options.headers.apikey, "service-role-test");
assert.equal(request.options.headers.Authorization, "Bearer service-role-test");
assert.deepEqual(JSON.parse(request.options.body), { prefixes: ["articles/a/clip.mp4"] });

await assert.rejects(() => deletePublishedVideoObject(
  "https://project.supabase.co", "service-role-test", "articles/a/clip.mp4",
  async () => ({ ok: false, status: 403, text: async () => "forbidden" })
), /Storage delete failed \(HTTP 403\)/);
await assert.rejects(() => deletePublishedVideoObject("", "key", "path", fetchMock), /not configured/);
console.log("Published video storage delete tests passed.");
