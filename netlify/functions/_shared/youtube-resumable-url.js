"use strict";

function validateYoutubeResumableUploadUrl(value) {
  let url;
  try {
    url = new URL(String(value || ""));
  } catch {
    throw new Error("YouTube returned an invalid resumable upload URL.");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "www.googleapis.com" ||
    (url.port && url.port !== "443") ||
    url.username ||
    url.password ||
    url.pathname !== "/upload/youtube/v3/videos" ||
    url.hash
  ) {
    throw new Error("YouTube returned an untrusted resumable upload URL.");
  }
  return url.toString();
}

module.exports = { validateYoutubeResumableUploadUrl };
