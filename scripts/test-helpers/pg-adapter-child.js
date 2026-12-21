"use strict";
// Child "instance": fresh Node process, empty module memory.
// Talks to an isolated local PostgreSQL (connection passed by the parent test) through a minimal
// PostgREST-subset adapter. Provider endpoints are local fakes with rotating tokens.
const { execFileSync } = require("node:child_process");
const REPO = require("node:path").resolve(__dirname, "..", "..");
const DB = process.env.GB23_DB;
if (!DB) { console.log(JSON.stringify({ ok: false, message: "GB23_DB is required" })); process.exit(1); }
const PSQL_BIN = process.env.GB23_PG_PSQL || "psql";
const PSQL = [...JSON.parse(process.env.GB23_PG_CONN || "[]"), "-d", DB, "-X", "-qAt", "-v", "ON_ERROR_STOP=1"];
function sql(q) { return execFileSync(PSQL_BIN, [...PSQL, "-c", q], { encoding: "utf8" }).trim(); }
const lit = (v) => v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'";
const COLS = new Set(["id","client_id","platform","status","auth_method","access_token_ciphertext","refresh_token_ciphertext","token_expires_at","refresh_expires_at","updated_at","last_error_code","refresh_lease_token","refresh_lease_expires_at"]);
function whereFrom(params) {
  const parts = [];
  for (const [k, v] of params) {
    if (["select","order","limit"].includes(k)) continue;
    if (!COLS.has(k)) throw new Error("adapter: unsupported column " + k);
    let m = /^eq\.(.*)$/s.exec(v);
    if (m) { parts.push(k + " = " + lit(m[1])); continue; }
    m = /^in\.\((.*)\)$/.exec(v);
    if (m) { parts.push(k + " in (" + m[1].split(",").map(lit).join(",") + ")"); continue; }
    if (v === "not.is.null") { parts.push(k + " is not null"); continue; }
    m = /^lt\.(.*)$/s.exec(v);
    if (m) { parts.push(k + " < " + lit(m[1])); continue; }
    throw new Error("adapter: unsupported filter " + k + "=" + v);
  }
  return parts.length ? " where " + parts.join(" and ") : "";
}
const jsonRes = (body, status = 200) => new Response(body === null ? "" : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const leaseEnabled = process.env.GB23_LEASE === "1";
// Clock-skew simulation: shift this instance's wall clock by GB23_CLOCK_OFFSET_MS.
const clockOffset = Number(process.env.GB23_CLOCK_OFFSET_MS || 0);
if (clockOffset) {
  const RealDate = Date;
  const realNow = RealDate.now.bind(RealDate);
  class ShiftedDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(realNow() + clockOffset); else super(...args); }
    static now() { return realNow() + clockOffset; }
  }
  globalThis.Date = ShiftedDate;
}
const mode = process.env.GB23_PROVIDER_MODE || "rotate_then_lose";
const delayMs = Number(process.env.GB23_PROVIDER_DELAY_MS || 50);
const failMarkerWrites = process.env.GB23_FAIL_MARKER_WRITES === "1";

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const method = String(init.method || "GET").toUpperCase();
  if (u.hostname === "api.x.com" || u.hostname === "open.tiktokapis.com") {
    const provider = u.hostname === "api.x.com" ? "x" : "tiktok";
    const sent = new URLSearchParams(String(init.body || "")).get("refresh_token");
    sql("insert into gb23_provider_calls(provider, sent_refresh, mode, pid) values (" + lit(provider) + "," + lit(sent) + "," + lit(mode) + "," + process.pid + ")");
    const active = sql("select active_refresh from gb23_provider_state where provider = " + lit(provider));
    await new Promise((r) => setTimeout(r, delayMs));
    if (mode === "429" || mode === "429_retry_after") {
      const hdrs = mode === "429_retry_after" && process.env.GB23_RETRY_AFTER ? { "Retry-After": process.env.GB23_RETRY_AFTER } : {};
      return new Response(JSON.stringify(provider === "tiktok" ? { error: "rate_limit_exceeded", error_description: "rate limit" } : { title: "Too Many Requests", status: 429 }), { status: 429, headers: { "Content-Type": "application/json", ...hdrs } });
    }
    if (sent !== active) return jsonRes({ error: "invalid_grant", error_description: "refresh token already rotated" }, 400);
    if (mode === "invalid_grant") return jsonRes({ error: "invalid_grant" }, 400);
    const next = "rt-" + provider + "-" + Date.now() + "-" + Math.random().toString(16).slice(2, 6);
    sql("update gb23_provider_state set active_refresh = " + lit(next) + ", rotations = rotations + 1 where provider = " + lit(provider));
    if (mode === "rotate_then_lose") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    if (mode === "rotate_then_503") return jsonRes({ error: "server_error" }, 503);
    if (mode === "rotate_then_hang") { setInterval(() => {}, 1000); await new Promise(() => {}); }
    return jsonRes({ access_token: "fresh-" + next, refresh_token: next, expires_in: 7200, refresh_expires_in: 86400, token_type: "bearer" }, 200);
  }
  if (u.hostname !== "avzwtwbwzbzsbaknpoxm.supabase.co") throw new Error("Unexpected host " + u.hostname);
  const path = u.pathname.replace("/rest/v1/", "");
  const params = [...u.searchParams];
  if (path.startsWith("rpc/")) {
    if (!leaseEnabled) return jsonRes({ code: "PGRST202", message: "Could not find the function in the schema cache" }, 404);
    const body = JSON.parse(init.body || "{}");
    const fn = path.slice(4);
    if (fn === "aivanta_claim_account_refresh") {
      const v = sql("select coalesce(public.aivanta_claim_account_refresh(" + lit(body.p_account_id) + "::uuid," + Number(body.p_lease_seconds || 60) + "," + lit(body.p_expected_access_ciphertext) + ")::text, '')");
      return jsonRes(v || null, 200);
    }
    if (fn === "aivanta_release_account_refresh") {
      const v = sql("select public.aivanta_release_account_refresh(" + lit(body.p_account_id) + "::uuid," + lit(body.p_lease_token) + "::uuid)");
      return jsonRes(v === "t", 200);
    }
    return jsonRes({ code: "PGRST202", message: "not found" }, 404);
  }
  if (path === "social_accounts") {
    if (method === "GET") {
      const sel = (u.searchParams.get("select") || "*").split(",").map((c) => c.trim());
      for (const c of sel) if (c !== "*" && !COLS.has(c)) throw new Error("adapter: bad select " + c);
      const order = u.searchParams.get("order") ? " order by " + u.searchParams.get("order").replace(/\.asc$/, " asc").replace(/\.desc$/, " desc") : "";
      const limit = u.searchParams.get("limit") ? " limit " + Number(u.searchParams.get("limit")) : "";
      const out = sql("select coalesce(json_agg(t), '[]'::json) from (select " + sel.join(",") + " from public.social_accounts" + whereFrom(params) + order + limit + ") t");
      return jsonRes(JSON.parse(out), 200);
    }
    if (method === "PATCH") {
      const patch = JSON.parse(init.body || "{}");
      const code = String(patch.last_error_code || "");
      if (failMarkerWrites && patch.status === undefined && code.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN") && !code.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_")) {
        return jsonRes({ message: "simulated db error" }, 500);
      }
      const sets = Object.entries(patch).map(([k, v]) => { if (!COLS.has(k)) throw new Error("adapter: bad patch col " + k); return k + " = " + lit(v); });
      const out = sql("with u as (update public.social_accounts set " + sets.join(", ") + whereFrom(params) + " returning *) select coalesce(json_agg(u), '[]'::json) from u");
      return jsonRes(JSON.parse(out), 200);
    }
  }
  throw new Error("adapter: unhandled " + method + " " + path);
};

(async () => {
  const action = process.env.GB23_ACTION || "refresh";
  const id = process.env.GB23_ACCOUNT_ID;
  try {
    if (action === "worker") {
      const w = require(REPO + "/netlify/functions/social-token-refresh");
      const res = await w.runWorker({ retryDelayMs: 0 });
      console.log(JSON.stringify({ ok: true, worker: JSON.parse(res.body) }));
      return;
    }
    const { refreshSocialAccountToken } = require(REPO + "/netlify/functions/_shared/oauth-token-refresh");
    const row = JSON.parse(sql("select row_to_json(t) from (select id,client_id,platform,status,auth_method,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,refresh_expires_at,last_error_code,updated_at from public.social_accounts where id = " + lit(id) + ") t"));
    if (process.env.GB23_READY_FILE) require("node:fs").writeFileSync(process.env.GB23_READY_FILE, "ready");
    if (process.env.GB23_START_AT) {
      const wait = Number(process.env.GB23_START_AT) - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    const out = await refreshSocialAccountToken(row, { retryDelayMs: 0, bypassInProcessLock: process.env.GB23_BYPASS_LOCK === "1" });
    console.log(JSON.stringify({ ok: true, refreshed: out.refreshed, skipped: Boolean(out.skipped) }));
  } catch (e) {
    console.log(JSON.stringify({ ok: false, code: e.code || null, status: e.status || null, kind: e.refreshErrorKind || null, errorCode: e.errorCode || null, message: String(e.message).slice(0, 160) }));
  }
})();
