"use strict";

import { createRequire } from "node:module";
import { assertProductionSupabaseUrl } from "../automation/production-supabase-origin.mjs";

const require = createRequire(import.meta.url);
const { encryptTokenValue, decryptTokenValueWithKey } = require("../netlify/functions/_shared/token-value-crypto");
const PAGE_SIZE = 500;
const APPLY = process.argv.includes("--apply");

function required(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) throw new Error(name + " is required.");
  return value;
}

async function request(path, options = {}) {
  const base = required("SUPABASE_URL").replace(/\\/+$/, "");
  const serviceKey = required("SUPABASE_SERVICE_ROLE_KEY");
  const response = await fetch(base + "/rest/v1/" + path, {
    ...options,
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error("Supabase request failed with HTTP " + response.status + ".");
  if (response.status === 204) return null;
  return response.json().catch(() => null);
}

async function main() {
  assertProductionSupabaseUrl("social platform token encryption");
  // Validate primary encryption key before reading credentials.
  encryptTokenValue("preflight");

  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await request(
      "video_platform_tokens?select=platform,access_token,refresh_token,updated_at&order=platform.asc",
      { headers: { Range: offset + "-" + (offset + PAGE_SIZE - 1), Prefer: "count=none" } }
    );
    const batch = Array.isArray(page) ? page : [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  // Decrypt and validate every stored token before the first mutation.
  // Keep updated_at as a compare-and-swap guard so a concurrent OAuth refresh
  // or reconnect cannot be overwritten with the stale token snapshot.
  const plan = [];
  let alreadyEncryptedWithPrimary = 0;
  let legacyPlaintextTokens = 0;
  let previousKeyTokens = 0;
  for (const row of rows) {
    if (!row.updated_at) throw new Error("A token row is missing its concurrency version; no writes were made.");
    const accessDecoded = row.access_token ? decryptTokenValueWithKey(row.access_token) : null;
    const refreshDecoded = row.refresh_token ? decryptTokenValueWithKey(row.refresh_token) : null;
    const access = accessDecoded && (accessDecoded.legacyPlaintext || accessDecoded.keyIndex !== 0)
      ? encryptTokenValue(accessDecoded.value) : null;
    const refresh = refreshDecoded && (refreshDecoded.legacyPlaintext || refreshDecoded.keyIndex !== 0)
      ? encryptTokenValue(refreshDecoded.value) : null;
    if (accessDecoded?.legacyPlaintext) legacyPlaintextTokens++;
    if (refreshDecoded?.legacyPlaintext) legacyPlaintextTokens++;
    if (accessDecoded && !accessDecoded.legacyPlaintext && accessDecoded.keyIndex > 0) previousKeyTokens++;
    if (refreshDecoded && !refreshDecoded.legacyPlaintext && refreshDecoded.keyIndex > 0) previousKeyTokens++;
    if (access || refresh) plan.push({ platform: row.platform, updated_at: row.updated_at, access, refresh });
    else alreadyEncryptedWithPrimary++;
  }

  console.log(JSON.stringify({
    mode: APPLY ? "apply" : "dry-run",
    rows_scanned: rows.length,
    rows_requiring_encryption_or_rotation: plan.length,
    rows_already_using_primary_key: alreadyEncryptedWithPrimary,
    legacy_plaintext_tokens: legacyPlaintextTokens,
    previous_key_tokens: previousKeyTokens,
    writes_performed: 0
  }));

  if (!APPLY || plan.length === 0) return;
  let writes = 0;
  for (const item of plan) {
    const patch = { updated_at: new Date().toISOString() };
    if (item.access) patch.access_token = item.access;
    if (item.refresh) patch.refresh_token = item.refresh;
    const filter = "platform=eq." + encodeURIComponent(item.platform) +
      "&updated_at=eq." + encodeURIComponent(item.updated_at);
    const updated = await request("video_platform_tokens?" + filter + "&select=platform", {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(patch)
    });
    if (!Array.isArray(updated) || updated.length !== 1) {
      throw new Error("A token row changed during migration; stopped safely. Re-run the dry-run before retrying.");
    }
    writes++;
  }
  console.log(JSON.stringify({
    mode: "apply",
    rows_scanned: rows.length,
    rows_requiring_encryption_or_rotation: plan.length,
    rows_already_using_primary_key: alreadyEncryptedWithPrimary,
    legacy_plaintext_tokens: legacyPlaintextTokens,
    previous_key_tokens: previousKeyTokens,
    writes_performed: writes
  }));
}

main().catch(error => {
  console.error("Social platform token encryption stopped safely:", String(error?.message || error).slice(0, 200));
  process.exitCode = 1;
});
