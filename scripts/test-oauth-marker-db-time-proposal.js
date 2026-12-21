"use strict";
// Tests the DB-server-time marker proposal (docs/proposals/oauth-refresh-marker-db-time-proposal.sql)
// on an ISOLATED LOCAL PostgreSQL only. The proposal is NOT applied anywhere else and no
// production code calls it. SKIPPED (exit 2) if no local PostgreSQL is available.
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const path = require("node:path");
const { resolveLocalPostgres, createThrowawayDatabase } = require("./test-helpers/local-postgres");
const pg = resolveLocalPostgres();
if (!pg.available) {
  console.log("SKIPPED DB-time proposal test: no isolated local PostgreSQL available (" + pg.reason + "). This is NOT a pass.");
  process.exit(2);
}
const db = createThrowawayDatabase(pg, "aivanta_dbtime_" + process.pid);
console.log("Local PostgreSQL: " + pg.source + "; throwaway database " + db.name);
const sql = (q) => db.sql(q);
process.on("exit", () => { db.drop(); pg.stop(); });
const PROPOSAL = path.resolve(__dirname, "..", "docs/proposals/oauth-refresh-marker-db-time-proposal.sql");
const results = [];
function check(name, fn) {
  try { fn(); results.push("PASS"); console.log("PASS", name); }
  catch (e) { results.push("FAIL"); console.log("FAIL", name, "-", String(e.message).split("\n").slice(0, 4).join(" | ")); }
}
const clientId = sql("insert into public.workspace_clients default values returning id");
function seed() {
  return sql("insert into public.social_accounts(client_id, platform, access_token_ciphertext, status) values ('" + clientId + "', 'x', 'ct-' || random()::text, 'connected') returning id");
}
const code = (id) => sql("select coalesce(last_error_code,'') from public.social_accounts where id = '" + id + "'");
const upd = (id) => sql("select updated_at::text from public.social_accounts where id = '" + id + "'");
const state = (id) => sql("select public.aivanta_rotating_refresh_intent_state('" + id + "'::uuid, 90)");
const b36 = (n) => Number(n).toString(36);

check("P0 proposal applies twice (idempotent)", () => { db.sqlFile(PROPOSAL); db.sqlFile(PROPOSAL); });

check("P1 base36 helpers match JavaScript encoding", () => {
  for (const n of [0, 35, 36, 1797840000, Math.floor(Date.now() / 1000)]) {
    assert.equal(sql("select public.aivanta_to_base36(" + n + ")"), b36(n));
    assert.equal(Number(sql("select public.aivanta_from_base36('" + b36(n) + "')")), n);
  }
});

check("P2 intent write stamps DB server time (timestamp equals DB now, not a client clock)", () => {
  const id = seed();
  const before = Number(sql("select floor(extract(epoch from now()))"));
  const rows = sql("select count(*) from public.aivanta_write_rotating_refresh_intent('" + id + "'::uuid, null, '" + upd(id) + "'::timestamptz)");
  assert.equal(rows, "1");
  const t = parseInt(code(id).slice("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_".length), 36);
  const after = Number(sql("select floor(extract(epoch from now()))"));
  assert.ok(t >= before && t <= after, `stamp ${t} not within DB time [${before}, ${after}]`);
});

check("P3 fallback CAS: stale updated_at -> 0 rows, marker not written", () => {
  const id = seed();
  const stale = upd(id);
  sql("update public.social_accounts set updated_at = updated_at + interval '1 second' where id = '" + id + "'");
  const rows = sql("select count(*) from public.aivanta_write_rotating_refresh_intent('" + id + "'::uuid, null, '" + stale + "'::timestamptz)");
  assert.equal(rows, "0");
  assert.equal(code(id), "");
});

check("P4 lease fence: wrong lease token -> 0 rows; correct unexpired lease -> written", () => {
  const id = seed();
  const tok = sql("select public.aivanta_claim_account_refresh('" + id + "'::uuid, 60, null)");
  assert.equal(sql("select count(*) from public.aivanta_write_rotating_refresh_intent('" + id + "'::uuid, '" + crypto.randomUUID() + "'::uuid, null)"), "0");
  assert.equal(sql("select count(*) from public.aivanta_write_rotating_refresh_intent('" + id + "'::uuid, '" + tok + "'::uuid, null)"), "1");
});

check("P5 fresh DB-stamped intent -> in_flight; older than 90 s by DB time -> stale", () => {
  const id = seed();
  sql("select count(*) from public.aivanta_write_rotating_refresh_intent('" + id + "'::uuid, null, '" + upd(id) + "'::timestamptz)");
  assert.equal(state(id), "in_flight");
  const t = parseInt(code(id).slice("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_".length), 36);
  sql("update public.social_accounts set last_error_code = 'OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_" + b36(t - 120) + "' where id = '" + id + "'");
  assert.equal(state(id), "stale");
});

check("P6 held unexpired lease (DB time) -> in_flight even if the stamp is older than 90 s; expired lease -> stale", () => {
  const id = seed();
  sql("select public.aivanta_claim_account_refresh('" + id + "'::uuid, 300, null)");
  const old = b36(Math.floor(Date.now() / 1000) - 200);
  sql("update public.social_accounts set last_error_code = 'OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_" + old + "' where id = '" + id + "'");
  assert.equal(state(id), "in_flight");
  sql("update public.social_accounts set refresh_lease_expires_at = now() - interval '1 second' where id = '" + id + "'");
  assert.equal(state(id), "stale");
});

check("P7 timestamp in the future relative to DB time -> in_flight (not treated as stale)", () => {
  const id = seed();
  const fut = b36(Number(sql("select floor(extract(epoch from now()))")) + 300);
  sql("update public.social_accounts set last_error_code = 'OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_" + fut + "' where id = '" + id + "'");
  assert.equal(state(id), "in_flight");
});

check("P8 no intent -> none; malformed suffix -> stale", () => {
  const id = seed();
  assert.equal(state(id), "none");
  sql("update public.social_accounts set last_error_code = 'OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_' where id = '" + id + "'");
  assert.equal(state(id), "stale");
});

check("P9 intent write does not change status", () => {
  const id = seed();
  sql("select count(*) from public.aivanta_write_rotating_refresh_intent('" + id + "'::uuid, null, '" + upd(id) + "'::timestamptz)");
  assert.equal(sql("select status from public.social_accounts where id = '" + id + "'"), "connected");
});

const pass = results.filter((r) => r === "PASS").length;
console.log(`\nDB-TIME MARKER PROPOSAL (local PostgreSQL only): ${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
