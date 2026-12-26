import assert from "node:assert/strict";
import { getPublishedVideoObjectPath } from "./published-video-object-path.mjs";

const origin = "https://project.supabase.co";
const expected = "articles/2026/clip one.mp4";

assert.equal(getPublishedVideoObjectPath({ storage_path: expected }, origin), expected);
assert.equal(getPublishedVideoObjectPath({
  video_url: origin + "/storage/v1/object/public/aivanta-videos/articles/2026/clip%20one.mp4"
}, origin), expected);
assert.equal(getPublishedVideoObjectPath({}, origin), null);
assert.equal(getPublishedVideoObjectPath({ video_url: "" }, origin), null);

for (const video_url of [
  "https://evil.example/storage/v1/object/public/aivanta-videos/articles/clip.mp4",
  origin + "/storage/v1/object/public/aivanta-videos-evil/articles/clip.mp4",
  origin + "/storage/v1/object/public/aivanta-videos/../secrets/clip.mp4",
  origin + "/storage/v1/object/public/aivanta-videos/%2e%2e/secrets/clip.mp4",
  origin + "/storage/v1/object/public/aivanta-videos/articles/folder%2fclip.mp4",
  origin + "/storage/v1/object/public/aivanta-videos/articles/folder%5cclip.mp4",
  origin + "/storage/v1/object/public/aivanta-videos/articles/%ZZ.mp4",
  "http://project.supabase.co/storage/v1/object/public/aivanta-videos/articles/clip.mp4",
  origin + "/storage/v1/object/public/aivanta-videos/articles/clip.mp4#fragment",
  "https://user:pass@project.supabase.co/storage/v1/object/public/aivanta-videos/articles/clip.mp4"
]) {
  assert.throws(() => getPublishedVideoObjectPath({ video_url }, origin));
}
for (const storage_path of [
  "../secrets/clip.mp4",
  "articles/../clip.mp4",
  "articles/folder\\\\clip.mp4",
  "articles/folder/file.mov",
  "other/clip.mp4",
  "articles//clip.mp4"
]) {
  assert.throws(() => getPublishedVideoObjectPath({ storage_path }, origin));
}
console.log("Published video object path validation tests passed.");
