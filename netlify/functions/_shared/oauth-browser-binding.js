"use strict";

// Ties an account connection to the browser that started it. The browser keeps a random
// value in an HttpOnly cookie, and the stored state hash covers both the state and that
// value, so a connection link opened in any other browser matches nothing.
const crypto = require("node:crypto");

const MAX_AGE_SECONDS = 600;

function cookieName(flow) {
  return "__Secure-aivanta_oauth_" + flow;
}

function boundStateHash(state, binding) {
  return crypto.createHash("sha256").update(state + "." + binding).digest("hex");
}

function cookie(flow, value, maxAge) {
  return cookieName(flow) + "=" + value + "; Path=/.netlify/functions/; Max-Age=" + maxAge + "; HttpOnly; Secure; SameSite=Lax";
}

function createBinding(flow, state) {
  const binding = crypto.randomBytes(32).toString("base64url");
  return { stateHash: boundStateHash(state, binding), setCookie: cookie(flow, binding, MAX_AGE_SECONDS) };
}

// Returns null when this browser did not start the connection.
function callbackStateHash(event, flow, state) {
  const header = String(event.headers?.cookie || event.headers?.Cookie || "");
  const prefix = cookieName(flow) + "=";
  const found = header.split(";").map(part => part.trim()).find(part => part.startsWith(prefix));
  const binding = found ? found.slice(prefix.length) : "";
  return /^[A-Za-z0-9_-]{43}$/.test(binding) ? boundStateHash(state, binding) : null;
}

function clearCookie(flow) {
  return cookie(flow, "", 0);
}

function withCookie(response, setCookie) {
  return { ...response, headers: { ...(response.headers || {}), "Set-Cookie": setCookie } };
}

module.exports = { createBinding, callbackStateHash, clearCookie, withCookie };
