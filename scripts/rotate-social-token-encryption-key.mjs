"use strict";

import { createRequire } from "node:module";
import { assertProductionSupabaseUrl } from "../automation/production-supabase-origin.mjs";
const require = createRequire(import.meta.url);
const { decryptCredentialBundleWithKey, encryptCredentialBundle } = require("../netlify/functions/_shared/credential-crypto");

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
  if (!response.ok) {
    const message = "Supabase request failed with HTTP " + response.status + ".";
    throw new Error(message);
  }
  if (response.status === 204) return null;
  return response.json().catch(() => null);
}

function rewriteCiphertext(ciphertext) {
  if (!ciphertext) return null;
  const decoded = decryptCredentialBundleWithKey(ciphertext);
  return decoded.keyIndex === 0 ? null : encryptCredentialBundle(decoded.value);
}

async function main() {
  // This migration is intentionally production-only and validates the project origin.
  assertProductionSupabaseUrl("Social token encryption-key rotation");
  // Validate the active primary key before reading any account data.
  encryptCredentialBundle({ rotation_preflight: true });

  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await request(
      "social_accounts?select=id,client_id,access_token_ciphertext,refresh_token_ciphertext,updated_at" +
      "&access_token_ciphertext=not.is.null&order=id.asc",
      { headers: { Range: offset + "-" + (offset + PAGE_SIZE - 1), Prefer: "count=none" } }
    );
    const batch = Array.isArray(page) ? page : [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  // Complete a full decrypt/validation pass before the first write.
  const plan = [];
  let alreadyCurrent = 0;
  for (const row of rows) {
    if (!row.updated_at) throw new Error("A social account is missing updated_at; refusing unsafe rotation.");
    const access = rewriteCiphertext(row.access_token_ciphertext);
    const refresh = rewriteCiphertext(row.refresh_token_ciphertext);
    if (access || refresh) {
      plan.push({ id: row.id, client_id: row.client_id, updated_at: row.updated_at, access, refresh });
    } else {
      alreadyCurrent++;
    }
  }

  console.log(JSON.stringify({
    mode: APPLY ? "apply" : "dry-run",
    accounts_scanned: rows.length,
    accounts_requiring_rotation: plan.length,
    accounts_already_using_primary_key: alreadyCurrent,
    writes_performed: 0
  }));

  if (!APPLY || plan.length === 0) return;

  let writes = 0;
  for (const item of plan) {
    const filter = "id=eq." + encodeURIComponent(item.id) +
      (item.client_id ? "&client_id=eq." + encodeURIComponent(item.client_id) : "") +
      "&updated_at=eq." + encodeURIComponent(item.updated_at);
    const patch = { updated_at: new Date().toISOString() };
    if (item.access) patch.access_token_ciphertext = item.access;
    if (item.refresh) patch.refresh_token_ciphertext = item.refresh;
    const updated = await request("social_accounts?" + filter, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(patch)
    });
    if (!Array.isArray(updated) || updated.length !== 1) {
      throw new Error("A social account changed during key rotation; stopped safely. Rerun the dry-run.");
    }
    writes++;
  }

  console.log(JSON.stringify({
    mode: "apply",
    accounts_scanned: rows.length,
    accounts_requiring_rotation: plan.length,
    accounts_already_using_primary_key: alreadyCurrent,
    writes_performed: writes
  }));
}

main().catch(error => {
  console.error("Credential key rotation stopped safely:", String(error?.message || error).slice(0, 200));
  process.exitCode = 1;
});
