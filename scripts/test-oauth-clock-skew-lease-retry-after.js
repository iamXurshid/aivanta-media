"use strict";
// Clock skew, lease expiry and X/TikTok 429 Retry-After tests for the OAuth refresh recovery marker.
// ISOLATED LOCAL PostgreSQL only; throwaway database; separate Node processes as instances.
// No network, no Supabase, no real providers. SKIPPED (exit 2) if no local PostgreSQL is available.
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const path = require("node:path");
const { resolveLocalPostgres, createThrowawayDatabase } = require("./test-helpers/local-postgres");
const REPO = path.resolve(__dirname, "..");
const ADAPTER = path.join(__dirname, "test-helpers", "pg-adapter-child.js");
const pg = resolveLocalPostgres();
if (!pg.available) {
  console.log("SKIPPED clock-skew/lease/Retry-After test: no isolated local PostgreSQL available (" + pg.reason + "). This is NOT a pass.");
  process.exit(2);
}
const db = createThrowawayDatabase(pg, "aivanta_clockskew_" + process.pid);
console.log("Local PostgreSQL: " + pg.source + "; throwaway database " + db.name);
const sql = (q) => db.sql(q);
process.on("exit", () => { db.drop(); pg.stop(); });
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY || crypto.randomBytes(32).toString("base64");
const shared = require(REPO + "/netlify/functions/_shared/oauth-token-refresh");
const { encryptCredentialBundle } = shared;
const lit = (v) => v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'";
const clientId = sql("insert into public.workspace_clients default values returning id");

function seed(platform, refresh) {
  const acc = encryptCredentialBundle({ access_token: platform + "-access-v1", provider: platform });
  const ref = encryptCredentialBundle({ refresh_token: refresh });
  sql("update gb23_provider_state set active_refresh = " + lit(refresh) + ", rotations = 0 where provider = " + lit(platform));
  return sql("insert into public.social_accounts(client_id, platform, access_token_ciphertext, refresh_token_ciphertext, token_expires_at, status, auth_method) values (" +
    lit(clientId) + "," + lit(platform) + "," + lit(acc) + "," + lit(ref) + ", now() + interval '5 minutes', 'connected', 'oauth') returning id");
}
const row = (id) => JSON.parse(sql("select row_to_json(t) from (select status, last_error_code, refresh_lease_token, refresh_lease_expires_at, updated_at from public.social_accounts where id = " + lit(id) + ") t"));
const calls = (platform) => Number(sql("select count(*) from gb23_provider_calls where provider = " + lit(platform)));
const resetCalls = () => sql("truncate gb23_provider_calls");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function child(env) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [ADAPTER], {
      env: { ...process.env, GB23_PG_PSQL: pg.psql, GB23_PG_CONN: JSON.stringify(pg.conn), GB23_DB: db.name,
        AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: "https://avzwtwbwzbzsbaknpoxm.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "local-test-only", X_CLIENT_ID: "local-fake", X_CLIENT_SECRET: "local-fake",
        TIKTOK_CLIENT_KEY: "local-fake", TIKTOK_CLIENT_SECRET: "local-fake", ...env }
    });
    let out = "", err = "";
    c.stdout.on("data", (d) => { out += d; });
    c.stderr.on("data", (d) => { err += d; });
    c.on("exit", (code, signal) => {
      const line = out.trim().split("\n").filter(Boolean).pop();
      let parsed = null;
      try { parsed = JSON.parse(line); } catch { parsed = { ok: false, parse: line, stderr: err.slice(-400) }; }
      resolve({ ...parsed, exitCode: code, signal, pid: c.pid });
    });
    if (env.GB23_KILL_AFTER_MS) setTimeout(() => { try { c.kill("SIGKILL"); } catch {} }, Number(env.GB23_KILL_AFTER_MS));
  });
}

const results = [];
async function check(name, fn) {
  try { await fn(); results.push([name, "PASS"]); console.log("PASS", name); }
  catch (e) { results.push([name, "FAIL"]); console.log("FAIL", name, "-", String(e.message).split("\n").slice(0, 4).join(" | ")); }
}
function observations(name, text) { results.push([name, "OBSERVED"]); console.log("OBSERVED", name, "-", text); }

// Kill an instance in the middle of the provider call so a fresh intent marker stays in the DB.
async function leaveFreshIntent(platform, lease) {
  resetCalls();
  const id = seed(platform, platform + "-refresh-v1");
  const a = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate_then_hang", GB23_KILL_AFTER_MS: 2500, GB23_LEASE: lease });
  assert.equal(a.signal, "SIGKILL", JSON.stringify(a));
  assert.ok(String(row(id).last_error_code).startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_"), row(id).last_error_code);
  assert.equal(calls(platform), 1);
  return id;
}

(async () => {
  // ---------------- Clock skew (current implementation uses instance clocks) ----------------
  for (const platform of ["x", "tiktok"]) {
    await check(`S1 ${platform}: reader clock correct -> fresh intent treated as in flight, no provider call`, async () => {
      const id = await leaveFreshIntent(platform, "0");
      const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
      assert.equal(b.code, "OAUTH_REFRESH_IN_PROGRESS", JSON.stringify(b));
      assert.equal(calls(platform), 1);
    });

    await check(`S2 ${platform}: reader clock 120 s AHEAD -> fresh intent looks stale`, async () => {
      const id = await leaveFreshIntent(platform, "0");
      const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_CLOCK_OFFSET_MS: "120000" });
      const n = calls(platform);
      observations(`S2 ${platform}`, `reader +120s: second instance code=${b.code || "ok"} provider calls total=${n} row=${row(id).status}/${row(id).last_error_code}`);
      assert.equal(n, 2, "documents current behaviour: skewed reader resends old token while first attempt may still be in flight");
    });

    await check(`S3 ${platform}: reader clock 120 s BEHIND -> fresh intent looks >90 s in the future`, async () => {
      const id = await leaveFreshIntent(platform, "0");
      const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_CLOCK_OFFSET_MS: "-120000" });
      const n = calls(platform);
      observations(`S3 ${platform}`, `reader -120s: second instance code=${b.code || "ok"} provider calls total=${n} row=${row(id).status}/${row(id).last_error_code}`);
      assert.equal(n, 2, "documents current behaviour: reader behind by >90s treats the intent as old");
    });

    await check(`S4 ${platform}: writer clock 120 s BEHIND -> intent written with old timestamp, correct reader sees it as stale`, async () => {
      resetCalls();
      const id = seed(platform, platform + "-refresh-v1");
      const a = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate_then_hang", GB23_KILL_AFTER_MS: 2500, GB23_CLOCK_OFFSET_MS: "-120000" });
      assert.equal(a.signal, "SIGKILL");
      const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
      const n = calls(platform);
      observations(`S4 ${platform}`, `writer -120s: second instance code=${b.code || "ok"} provider calls total=${n} row=${row(id).status}/${row(id).last_error_code}`);
      assert.equal(n, 2, "documents current behaviour");
    });

    await check(`S5 ${platform}: reader clock 60 s AHEAD (within 90 s window) -> still in flight`, async () => {
      const id = await leaveFreshIntent(platform, "0");
      const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_CLOCK_OFFSET_MS: "60000" });
      assert.equal(b.code, "OAUTH_REFRESH_IN_PROGRESS", JSON.stringify(b));
      assert.equal(calls(platform), 1);
    });
  }

  // ---------------- Lease expiry (proposal lease functions, DB server time) ----------------
  for (const platform of ["x", "tiktok"]) {
    await check(`L1 ${platform}: lease held -> second instance refused; lease expired (DB time) -> second instance may claim`, async () => {
      const id = await leaveFreshIntent(platform, "1");
      const lease = row(id);
      assert.ok(lease.refresh_lease_token, "killed owner left its lease");
      const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_LEASE: "1" });
      assert.equal(b.code, "OAUTH_REFRESH_IN_PROGRESS", JSON.stringify(b));
      assert.equal(calls(platform), 1, "lease blocks second instance");
      // Expire by DB server time.
      sql("update public.social_accounts set refresh_lease_expires_at = now() - interval '1 second' where id = " + lit(id));
      const c = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_LEASE: "1" });
      observations(`L1 ${platform}`, `after DB-time lease expiry with fresh intent: second instance code=${c.code || "ok"} calls=${calls(platform)}`);
      assert.equal(c.code, "OAUTH_REFRESH_IN_PROGRESS", "fresh intent still blocks after lease expiry: " + JSON.stringify(c));
      assert.equal(calls(platform), 1);
    });

    await check(`L2 ${platform}: lease expired AND intent older than 90 s -> bounded recovery check allowed once`, async () => {
      const id = await leaveFreshIntent(platform, "1");
      sql("update public.social_accounts set refresh_lease_expires_at = now() - interval '1 second' where id = " + lit(id));
      const code = row(id).last_error_code;
      const t = parseInt(code.slice("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_".length), 36) - 120;
      sql("update public.social_accounts set last_error_code = 'OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_" + t.toString(36) + "' where id = " + lit(id));
      await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_LEASE: "1" });
      assert.equal(calls(platform), 2);
      assert.equal(row(id).status, "reauthorization_required");
      await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_LEASE: "1" });
      assert.equal(calls(platform), 2, "no further resend");
    });

    await check(`L3 ${platform}: lease expiry uses DB time: claim refused before expiry, granted after (SQL)`, async () => {
      const id = seed(platform, platform + "-refresh-v1");
      const t1 = sql("select coalesce(public.aivanta_claim_account_refresh(" + lit(id) + "::uuid, 60, null)::text, '')");
      assert.ok(t1);
      assert.equal(sql("select coalesce(public.aivanta_claim_account_refresh(" + lit(id) + "::uuid, 60, null)::text, '')"), "");
      sql("update public.social_accounts set refresh_lease_expires_at = clock_timestamp() - interval '1 millisecond' where id = " + lit(id));
      const t2 = sql("select coalesce(public.aivanta_claim_account_refresh(" + lit(id) + "::uuid, 60, null)::text, '')");
      assert.ok(t2 && t2 !== t1);
      assert.equal(sql("select public.aivanta_release_account_refresh(" + lit(id) + "::uuid, " + lit(t1) + "::uuid)"), "f", "old owner cannot release reclaimed lease");
    });

    await check(`L4 ${platform}: lease present but reader clock skewed +120 s -> fresh intent still bypassed? (skew vs lease)`, async () => {
      const id = await leaveFreshIntent(platform, "1");
      const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_LEASE: "1", GB23_CLOCK_OFFSET_MS: "120000" });
      observations(`L4 ${platform}`, `lease held by killed owner, reader +120s: code=${b.code || "ok"} calls=${calls(platform)}`);
      assert.equal(calls(platform), 1, "unexpired lease (DB time) blocks regardless of reader clock");
    });
  }

  // ---------------- Retry-After ----------------
  await check("A1 x: 429 with retry-after 900 -> stored deadline in last_error_code, status connected", async () => {
    resetCalls();
    const id = seed("x", "x-refresh-v1");
    const a = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429_retry_after", GB23_RETRY_AFTER: "900" });
    assert.equal(a.ok, false);
    assert.equal(calls("x"), 1);
    const code = String(row(id).last_error_code);
    assert.ok(code.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED_RA_"), code);
    const until = shared.parseRateLimitWaitUntil(code);
    const diff = (until - Date.now()) / 1000;
    assert.ok(diff > 880 && diff <= 901, "deadline about 900s ahead, got " + diff);
    assert.equal(row(id).status, "connected");
  });

  await check("A2 x: next run before retry-after deadline -> provider NOT called (cold start, new process)", async () => {
    resetCalls();
    const id = seed("x", "x-refresh-v1");
    await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429_retry_after", GB23_RETRY_AFTER: "900" });
    const before = row(id).last_error_code;
    const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
    assert.equal(b.code, "OAUTH_REFRESH_RATE_LIMIT_WAIT", JSON.stringify(b));
    assert.equal(calls("x"), 1);
    assert.equal(row(id).last_error_code, before, "wait must not overwrite marker");
  });

  await check("A3 x: after retry-after deadline -> single bounded recovery check, then exhausted", async () => {
    resetCalls();
    const id = seed("x", "x-refresh-v1");
    await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429_retry_after", GB23_RETRY_AFTER: "900" });
    const parts = String(row(id).last_error_code).slice("OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED_RA_".length).split("_");
    const past = (parseInt(parts[0], 36) - 1000).toString(36);
    sql("update public.social_accounts set last_error_code = 'OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED_RA_" + past + "_" + parts[1] + "' where id = " + lit(id));
    await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
    assert.equal(calls("x"), 2, "one recovery check after the window");
    assert.equal(row(id).last_error_code, null);
    assert.equal(row(id).status, "connected");
  });

  await check("A4 x: recovery check after deadline gets 429 again -> exhausted, no further resend", async () => {
    resetCalls();
    const id = seed("x", "x-refresh-v1");
    await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429_retry_after", GB23_RETRY_AFTER: "60" });
    const parts = String(row(id).last_error_code).slice("OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED_RA_".length).split("_");
    const past = (parseInt(parts[0], 36) - 1000).toString(36);
    sql("update public.social_accounts set last_error_code = 'OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED_RA_" + past + "_" + parts[1] + "' where id = " + lit(id));
    await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429_retry_after", GB23_RETRY_AFTER: "60" });
    assert.equal(calls("x"), 2);
    assert.equal(row(id).last_error_code, "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED");
    await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
    assert.equal(calls("x"), 2);
  });

  await check("A5 x: 429 without retry-after -> plain RATE_LIMITED marker, previous behaviour", async () => {
    resetCalls();
    const id = seed("x", "x-refresh-v1");
    await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429" });
    assert.equal(row(id).last_error_code, "OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED");
  });

  await check("A6 x: invalid or undocumented retry-after (HTTP-date, >24h, negative) -> ignored", async () => {
    for (const v of ["Wed, 21 Oct 2026 07:28:00 GMT", "90000", "-5", "abc"]) {
      resetCalls();
      const id = seed("x", "x-refresh-v1");
      await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429_retry_after", GB23_RETRY_AFTER: v });
      assert.equal(row(id).last_error_code, "OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED", v + " -> " + row(id).last_error_code);
    }
  });

  await check("A7 tiktok: 429 with a retry-after header -> header ignored (not documented), plain marker", async () => {
    resetCalls();
    const id = seed("tiktok", "tiktok-refresh-v1");
    await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429_retry_after", GB23_RETRY_AFTER: "900" });
    assert.equal(calls("tiktok"), 1);
    assert.equal(row(id).last_error_code, "OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED");
  });

  await check("A8 x: stored Retry-After marker is hidden from UI by publicAccountErrorView", async () => {
    const view = shared.publicAccountErrorView("OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED_RA_abc_def");
    assert.deepEqual(view, { last_error_code: null, refresh_status: "refresh_pending" });
  });

  const pass = results.filter((r) => r[1] === "PASS").length;
  const fail = results.filter((r) => r[1] === "FAIL").length;
  const obs = results.filter((r) => r[1] === "OBSERVED").length;
  console.log(`\nCLOCK SKEW / LEASE / RETRY-AFTER: ${pass}/${pass + fail} checks passed, ${fail} failed, ${obs} observations`);
  process.exit(fail === 0 ? 0 : 1);
})();
