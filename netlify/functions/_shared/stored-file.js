"use strict";

// Reads what is really stored in the private bucket, so that a media record is never
// created from the browser's description of a file alone.

function contentMatches(buffer, mime) {
  if (buffer.length < 12) return false;
  if (mime === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === "image/webp") return buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP";
  if (mime === "video/mp4") return buffer.toString("latin1", 4, 8) === "ftyp";
  if (mime === "audio/mpeg") return buffer.toString("latin1", 0, 3) === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
  if (mime === "audio/wav" || mime === "audio/x-wav") return buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WAVE";
  return false;
}

async function readHead(response, length = 16) {
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < length) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).subarray(0, length);
}

// Returns { size } for a file that exists and matches its declared type, otherwise { error, status }.
async function verifyStoredFile({ fetchImpl, supabaseUrl, serviceKey, bucket, path, mime, maxBytes }) {
  const url = supabaseUrl.replace(/\/+$/, "") + "/storage/v1/object/" + bucket + "/" + path.split("/").map(encodeURIComponent).join("/");
  const headers = { apikey: serviceKey, Authorization: "Bearer " + serviceKey };
  const info = await fetchImpl(url, { method: "HEAD", headers });
  if (!info.ok) {
    return info.status >= 500
      ? { error: "The uploaded file could not be checked. Please try again.", status: 503 }
      : { error: "The uploaded file was not found. Please upload it again.", status: 400 };
  }
  const size = Number(info.headers.get("content-length") || 0);
  if (!Number.isSafeInteger(size) || size <= 0) return { error: "The uploaded file is empty. Please upload it again.", status: 400 };
  if (size > maxBytes) return { error: "The uploaded file is too large.", status: 413 };
  const sample = await fetchImpl(url, { method: "GET", headers: { ...headers, Range: "bytes=0-15" } });
  if (!sample.ok || !sample.body) return { error: "The uploaded file could not be checked. Please try again.", status: 503 };
  if (!contentMatches(await readHead(sample), mime)) {
    return { error: "The file content does not match its type. Please upload another file.", status: 400 };
  }
  return { size };
}

module.exports = { contentMatches, verifyStoredFile };
