"use strict";

const { AsyncLocalStorage } = require("node:async_hooks");
const scope = new AsyncLocalStorage();
const PRODUCTION_ORIGIN = "https://aivanta-news.netlify.app";
const PREVIEW_ORIGIN = /^https:\/\/deploy-preview-[0-9]+--aivanta-news\.netlify\.app$/;
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:([0-9]{1,5}))?$/;

function getHeader(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name) return headers[key];
  }
  return "";
}

function isAllowedOrigin(origin, env = process.env, event = undefined) {
  if (typeof origin !== "string" || !origin) return false;
  if (origin === PRODUCTION_ORIGIN) return true;

  let context = String(env.AIVANTA_RUNTIME_CONTEXT || "").trim().toLowerCase();
  const host = String(getHeader(event && event.headers, "host") || "").trim().toLowerCase().replace(/:\d+$/, "");
  const previewHost = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?--aivanta-news\.netlify\.app$/.test(host);
  if (context === "production" && previewHost) context = "deploy-preview";

  if (LOCAL_ORIGIN.test(origin)) {
    const match = LOCAL_ORIGIN.exec(origin);
    if (match[3] && (Number(match[3]) < 1 || Number(match[3]) > 65535)) return false;
    // Only local development: explicit local configuration or a request to a local host.
    if (env.NETLIFY_DEV === "true") return true;
    if (["development", "local", "dev"].includes(context) && env.NETLIFY !== "true") return true;
    if (/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(String(getHeader(event && event.headers, "host") || "").trim().toLowerCase())) {
      return env.NETLIFY !== "true";
    }
    return !context && !env.NETLIFY && !env.AWS_LAMBDA_FUNCTION_NAME;
  }

  if (PREVIEW_ORIGIN.test(origin)) {
    return context !== "production";
  }
  return false;
}

function corsHeaders(event, env = process.env) {
  const origin = getHeader(event && event.headers, "origin");
  const result = { "Vary": "Origin" };
  if (isAllowedOrigin(origin, env, event)) result["Access-Control-Allow-Origin"] = origin;
  return result;
}

function applyCorsHeaders(headers, event, env = process.env) {
  const out = {};
  let hadCors = false;
  let vary = "";
  for (const [key, value] of Object.entries(headers || {})) {
    const lower = key.toLowerCase();
    if (lower === "access-control-allow-origin") { hadCors = true; continue; }
    if (lower === "access-control-allow-credentials") continue;
    if (lower === "vary") { vary = String(value || ""); continue; }
    out[key] = value;
  }
  if (!hadCors) return { ...(headers || {}) };
  const values = vary.split(",").map(v => v.trim()).filter(Boolean);
  if (!values.some(v => v.toLowerCase() === "origin" || v === "*")) values.push("Origin");
  out.Vary = values.join(", ");
  const origin = getHeader(event && event.headers, "origin");
  if (isAllowedOrigin(origin, env, event)) out["Access-Control-Allow-Origin"] = origin;
  return out;
}

function currentCors() {
  const current = scope.getStore();
  return current ? corsHeaders(current.event) : { "Vary": "Origin" };
}

function runWithCors(event, fn) {
  return scope.run({ event }, fn);
}

function applyCors(response, event, env = process.env) {
  if (!response || typeof response !== "object" ||
      (typeof Response !== "undefined" && response instanceof Response)) return response;
  let out = response;
  const entries = Object.keys(response.headers || {});
  if (entries.some(k => ["access-control-allow-origin", "access-control-allow-headers"].includes(k.toLowerCase()))) {
    const base = { ...response.headers };
    if (!entries.some(k => k.toLowerCase() === "access-control-allow-origin")) base["Access-Control-Allow-Origin"] = "";
    out = { ...response, headers: applyCorsHeaders(base, event, env) };
  }
  if (response.multiValueHeaders) {
    const multi = response.multiValueHeaders;
    if (Object.keys(multi).some(k => ["access-control-allow-origin", "access-control-allow-credentials"].includes(k.toLowerCase()))) {
      const cleaned = { ...multi };
      for (const k of Object.keys(cleaned)) {
        if (["access-control-allow-origin", "access-control-allow-credentials"].includes(k.toLowerCase())) delete cleaned[k];
      }
      out = { ...out, multiValueHeaders: cleaned };
    }
  }
  return out;
}

module.exports = { PRODUCTION_ORIGIN, isAllowedOrigin, corsHeaders, currentCors, runWithCors, applyCors };
