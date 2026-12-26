"use strict";

const assert = require("node:assert/strict");
const { validateYoutubeResumableUploadUrl } = require("../netlify/functions/_shared/youtube-resumable-url");

assert.equal(
  validateYoutubeResumableUploadUrl("https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc123"),
  "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc123"
);
for (const value of [
  "",
  "not a url",
  "http://www.googleapis.com/upload/youtube/v3/videos?upload_id=x",
  "https://attacker.example/upload/youtube/v3/videos?upload_id=x",
  "https://www.googleapis.com.evil.example/upload/youtube/v3/videos?upload_id=x",
  "https://user:pass@www.googleapis.com/upload/youtube/v3/videos?upload_id=x",
  "https://www.googleapis.com:8443/upload/youtube/v3/videos?upload_id=x",
  "https://www.googleapis.com/upload/drive/v3/files?upload_id=x",
  "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=x#fragment"
]) {
  assert.throws(() => validateYoutubeResumableUploadUrl(value), /invalid|untrusted/i);
}
console.log("YouTube resumable upload URL tests passed.");
