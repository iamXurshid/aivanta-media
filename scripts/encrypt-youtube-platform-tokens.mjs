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

function planToken(value) {
  if (!value) return null;
  const decoded = decryptTokenValueWithKey(value);
  if (!decoded.legacyPlaintext && decoded.keyIndex === 0) return null;
  return encryptTokenValue(decoded.value);
}

async function main() {
  assertProductionSupabaseUrl("YouTube platform token encryption");
  // Validate primary encryption key before reading credentials.
  encryptTokenValue("preflight");

  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await request(
      "video_platform_tokens?platform=eq.youtube&select=platform,access_token,refresh_token&order=platform.asc",
      { headers: { Range: offset + "-" + (offset + PAGE_SIZE - 1), Prefer: "count=none" } }
    );
    const batch = Array.isArray(page) ? page : [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  // Decrypt and validate every stored token before the first mutation.
  const plan = [];
  let alreadyEncryptedWithPrimary = 0;
  let legacyPlaintextTokens = 0;
  let previousKeyTokens = 0;
  for (const row of rows) {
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
    if (access || refresh) plan.push({ platform: row.platform, access, refresh });
    else alreadyEncryptedWithPrimary++;
  }

  console.log(JSON.stringify({
    mode: APPLY ? "apply" : "dry-run",
    rows_scanned: rows.length,
    rows_requiring_encryption_or_rotation: plan.length,
    rows_already_using_primary_key: alreadyEncryptedWithPrimary,
    legacy_plaintext_tokens,
    previous_key_tokens: previousKeyTokens,
    writes_performed: 0
  }));

  if (!APPLY || plan.length === 0) return;
  let writes = 0;
  for (const item of plan) {
    const patch = {};
    if (item.access) patch.access_token = item.access;
    if (item.refresh) patch.refresh_token = item.refresh;
    await request("video_platform_tokens?platform=eq." + encodeURIComponent(item.platform), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(patch)
    });
    writes++;
  }
  console.log(JSON.stringify({
    mode: "apply",
    rows_scanned: rows.length,
    rows_requiring_encryption_or_rotation: plan.length,
    rows_already_using_primary_key: alreadyEncryptedWithPrimary,
    legacy_plaintext_tokens,
    previous_key_tokens: previousKeyTokens,
    writes_performed: writes
  }));
}

main().catch(error => {
  console.error("YouTube token encryption stopped safely:", String(error?.message || error).slice(0, 200));
  process.exitCode = 1;
});
