"use strict";

function mediaHostAllowlist(env = process.env) {
  const hosts = (env.AIVANTA_MEDIA_HOSTS || "")
    .split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  try {
    if (env.SUPABASE_URL) hosts.push(new URL(env.SUPABASE_URL).hostname.toLowerCase());
  } catch {}
  return new Set(hosts);
}

function assertAllowedPublishMediaUrl(source, label = "media", env = process.env) {
  let url;
  try { url = new URL(String(source || "")); }
  catch { throw Object.assign(new Error("Invalid " + label + " URL."), { status: 422 }); }

  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    throw Object.assign(new Error(label + " URL must be HTTPS and must not contain embedded credentials."), { status: 422 });
  }
  if (!mediaHostAllowlist(env).has(url.hostname.toLowerCase())) {
    throw Object.assign(new Error(label + " host is not allowlisted. Configure AIVANTA_MEDIA_HOSTS for your public media CDN."), { status: 422 });
  }
  return url;
}

module.exports = { mediaHostAllowlist, assertAllowedPublishMediaUrl };
