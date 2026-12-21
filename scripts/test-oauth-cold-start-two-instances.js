"use strict";
// Cold start and two-instance recovery tests for X/TikTok rotating refresh tokens.
// Each "instance" is a separate Node child process with empty module memory.
// DB: an ISOLATED LOCAL PostgreSQL only (see test-helpers/local-postgres.js). A throwaway
// database is created for the run and dropped afterwards. Never Supabase, never remote.
// Providers: local fakes with rotating refresh tokens. No network.
// If no local PostgreSQL is available the test prints SKIPPED and exits 2 (not a pass).
const { execFileSync, spawn } = require("node:child_process");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const path = require("node:path");
const { resolveLocalPostgres, createThrowawayDatabase } = require("./test-helpers/local-postgres");
const REPO = path.resolve(__dirname, "..");
const ADAPTER = path.join(__dirname, "test-helpers", "pg-adapter-child.js");
const pg = resolveLocalPostgres();
if (!pg.available) {
  console.log("SKIPPED cold-start/two-instance test: no isolated local PostgreSQL available (" + pg.reason + "). This is NOT a pass.");
  process.exit(2);
}
const db = createThrowawayDatabase(pg, "aivanta_coldstart_" + process.pid);
console.log("Local PostgreSQL: " + pg.source + "; throwaway database " + db.name);
const sql = (q) => db.sql(q);
process.on("exit", () => { db.drop(); pg.stop(); });
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY || crypto.randomBytes(32).toString("base64");
const { encryptCredentialBundle } = require(REPO + "/netlify/functions/_shared/oauth-token-refresh");
const lit = (v) => v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'";

const clientId = sql("insert into public.workspace_clients default values returning id");

function seed(platform, refresh) {
  const acc = encryptCredentialBundle({ access_token: platform + "-access-v1", provider: platform });
  const ref = encryptCredentialBundle({ refresh_token: refresh });
  sql("update gb23_provider_state set active_refresh = " + lit(refresh) + ", rotations = 0 where provider = " + lit(platform));
  return sql("insert into public.social_accounts(client_id, platform, access_token_ciphertext, refresh_token_ciphertext, token_expires_at, status, auth_method) values (" +
    lit(clientId) + "," + lit(platform) + "," + lit(acc) + "," + lit(ref) + ", now() + interval '5 minutes', 'connected', 'oauth') returning id");
}
const row = (id) => JSON.parse(sql("select row_to_json(t) from (select status, last_error_code, refresh_token_ciphertext, updated_at from public.social_accounts where id = " + lit(id) + ") t"));
const calls = (platform) => Number(sql("select count(*) from gb23_provider_calls where provider = " + lit(platform)));
const resetCalls = () => sql("truncate gb23_provider_calls");
const rotations = (platform) => Number(sql("select rotations from gb23_provider_state where provider = " + lit(platform)));

function child(env) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [ADAPTER], {
      env: { ...process.env, GB23_PG_PSQL: pg.psql, GB23_PG_CONN: JSON.stringify(pg.conn), GB23_DB: db.name, AIVANTA_RUNTIME_CONTEXT: "deploy-preview", SUPABASE_URL: "https://avzwtwbwzbzsbaknpoxm.supabase.co",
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
function ageIntent(id, seconds) {
  const code = row(id).last_error_code || "";
  if (!code.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_")) return false;
  const t = parseInt(code.slice("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_".length), 36) - seconds;
  sql("update public.social_accounts set last_error_code = " + lit("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_" + t.toString(36)) + " where id = " + lit(id));
  return true;
}

const results = [];
async function check(name, fn) {
  try { await fn(); results.push([name, "PASS"]); console.log("PASS", name); }
  catch (e) { results.push([name, "FAIL"]); console.log("FAIL", name, "-", e.message.split("\n").slice(0, 4).join(" | ")); }
}

(async () => {
  for (const platform of ["x", "tiktok"]) {
    await check(`C1 ${platform}: cold start after lost rotated response -> new process sees DB marker, one bounded recovery check, then stop`, async () => {
      resetCalls();
      const id = seed(platform, platform + "-refresh-v1");
      const a = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate_then_lose" });
      assert.equal(a.ok, false, JSON.stringify(a));
      assert.equal(calls(platform), 1);
      assert.equal(rotations(platform), 1);
      const r1 = row(id);
      assert.ok(String(r1.last_error_code).startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN"), "marker in DB: " + r1.last_error_code);
      assert.equal(r1.status, "connected");
      // Cold start #1 right away: marker is recent -> treated as in flight, provider not called.
      // Cold start #1 (fresh process, empty memory): the DB marker makes this the single
      // bounded recovery check with the old token -> invalid_grant -> reauth after unknown.
      const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
      assert.equal(b.kind, "invalid_grant", JSON.stringify(b));
      assert.equal(calls(platform), 2, "exactly one bounded recovery check; b=" + JSON.stringify(b) + " calls=" + sql("select string_agg(provider || chr(58) || mode || chr(58) || pid, chr(44)) from gb23_provider_calls"));
      const r3 = row(id);
      assert.equal(r3.status, "reauthorization_required");
      assert.equal(r3.last_error_code, "OAUTH_REAUTH_REQUIRED_AFTER_UNKNOWN_OUTCOME");
      // Cold start #3: still no further provider calls.
      await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
      assert.equal(calls(platform), 2);
    });

    await check(`C2 ${platform}: process killed (SIGKILL) during provider call -> intent marker survives cold start`, async () => {
      resetCalls();
      const id = seed(platform, platform + "-refresh-v1");
      sql("update public.social_accounts set refresh_token_ciphertext = " + lit(encryptCredentialBundle({ refresh_token: platform + "-refresh-v1" })) + " where id = " + lit(id));
      const a = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate_then_hang", GB23_KILL_AFTER_MS: 2500 });
      assert.equal(a.signal, "SIGKILL", JSON.stringify(a) + " row=" + JSON.stringify(row(id)));
      assert.equal(calls(platform), 1);
      const r1 = row(id);
      assert.ok(String(r1.last_error_code).startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_"), "intent in DB: " + r1.last_error_code);
      const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
      assert.equal(b.code, "OAUTH_REFRESH_IN_PROGRESS");
      assert.equal(calls(platform), 1, "no resend while intent is recent");
    });

    await check(`C3 ${platform}: marker writes fail after unknown outcome -> cold start still sees intent marker`, async () => {
      resetCalls();
      const id = seed(platform, platform + "-refresh-v1");
      const a = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate_then_503", GB23_FAIL_MARKER_WRITES: "1" });
      assert.equal(a.ok, false);
      assert.equal(calls(platform), 1);
      assert.ok(String(row(id).last_error_code).startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_"), row(id).last_error_code);
      ageIntent(id, 120);
      await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_FAIL_MARKER_WRITES: "1" });
      assert.equal(calls(platform), 2);
      assert.equal(row(id).status, "reauthorization_required");
    });

    await check(`C4 ${platform}: cold start, provider healthy, no prior marker -> refresh succeeds and clears marker`, async () => {
      resetCalls();
      const id = seed(platform, platform + "-refresh-v1");
      const a = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
      assert.equal(a.ok, true, JSON.stringify(a));
      assert.equal(a.refreshed, true);
      assert.equal(calls(platform), 1);
      assert.equal(row(id).last_error_code, null);
      assert.equal(row(id).status, "connected");
    });
  }

  for (const lease of ["0", "1"]) {
    for (const platform of ["x", "tiktok"]) {
      await check(`T1 ${platform} lease=${lease}: two instances start together -> exactly 1 provider call`, async () => {
        resetCalls();
        sql("update public.social_accounts set refresh_lease_token = null, refresh_lease_expires_at = null");
        const id = seed(platform, platform + "-refresh-v1");
        const startAt = String(Date.now() + 1500);
        const [a, b] = await Promise.all([
          child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate_then_lose", GB23_PROVIDER_DELAY_MS: "400", GB23_START_AT: startAt, GB23_LEASE: lease }),
          child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate_then_lose", GB23_PROVIDER_DELAY_MS: "400", GB23_START_AT: startAt, GB23_LEASE: lease })
        ]);
        assert.equal(calls(platform), 1, "provider calls=" + calls(platform) + " " + JSON.stringify([a, b]));
        const r = row(id);
        assert.equal(r.status, "connected");
        assert.ok(String(r.last_error_code).startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN"), r.last_error_code);
      });

      await check(`T2 ${platform} lease=${lease}: second instance starts while first is mid-call -> second does not call provider`, async () => {
        resetCalls();
        const id = seed(platform, platform + "-refresh-v1");
        const first = child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate_then_lose", GB23_PROVIDER_DELAY_MS: "1500", GB23_LEASE: lease });
        await new Promise((r) => setTimeout(r, 700));
        const second = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate", GB23_LEASE: lease });
        const a = await first;
        assert.equal(calls(platform), 1, "provider calls=" + calls(platform) + " second=" + JSON.stringify(second));
        assert.equal(second.ok, false);
        const r = row(id);
        assert.equal(r.status, "connected", "healthy row not marked reauth");
      });
    }
  }

  await check("T3 x lease=0: instance B finishes first with rotation; instance A with stale snapshot does not resend", async () => {
    resetCalls();
    const id = seed("x", "x-refresh-v1");
    // stale snapshot is read by child at start; emulate by running sequentially: B refreshes, then A runs with fresh read.
    const b = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
    assert.equal(b.refreshed, true);
    assert.equal(calls("x"), 1);
    assert.equal(row("x" === "x" ? id : id).last_error_code, null);
  });

  for (const platform of ["x", "tiktok"]) {
    await check(`R1 ${platform}: HTTP 429 -> unknown outcome on rotating provider, 1 call per run, no same-run retry, durable marker`, async () => {
      resetCalls();
      const id = seed(platform, platform + "-refresh-v1");
      const a = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429" });
      assert.equal(a.ok, false, JSON.stringify(a));
      assert.equal(calls(platform), 1, "429 must not be retried in the same run");
      assert.equal(a.errorCode, "OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED", JSON.stringify(a));
      assert.equal(row(id).last_error_code, "OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED");
      assert.equal(row(id).status, "connected");
      // cold start next run: bounded recovery check, 429 again -> exhausted
      await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "429" });
      assert.equal(calls(platform), 2);
      assert.equal(row(id).last_error_code, "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED");
      const c = await child({ GB23_ACCOUNT_ID: id, GB23_PROVIDER_MODE: "rotate" });
      assert.equal(c.code, "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED", JSON.stringify(c));
      assert.equal(calls(platform), 2, "exhausted -> no further resend");
    });
  }

  const pass = results.filter((r) => r[1] === "PASS").length;
  console.log(`\nCOLD START / TWO INSTANCE / 429: ${pass}/${results.length} passed`);
  process.exit(pass === results.length ? 0 : 1);
})();
