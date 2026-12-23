import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { encryptTokenValue, decryptTokenValue, decryptTokenValueWithKey } = require("../netlify/functions/_shared/token-value-crypto.js");

const originalPrimary = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
const originalPrevious = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
const makeKey = () => crypto.randomBytes(32).toString("base64");
const publisherSource = readFileSync(new URL("./social-publish.mjs", import.meta.url), "utf8");
const xPublisherSource = readFileSync(new URL("./x-news-publisher.mjs", import.meta.url), "utf8");
const migrationSource = readFileSync(new URL("../scripts/encrypt-social-platform-tokens.mjs", import.meta.url), "utf8");
const rotationSource = readFileSync(new URL("../scripts/rotate-social-token-encryption-key.mjs", import.meta.url), "utf8");
const oauthRefreshSource = readFileSync(new URL("../netlify/functions/_shared/oauth-token-refresh.js", import.meta.url), "utf8");

try {
  const oldKey = makeKey();
  const newKey = makeKey();

  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = oldKey;
  delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;

  assert.equal(decryptTokenValue("legacy-plaintext-access-token"), "legacy-plaintext-access-token");
  assert.ok(publisherSource.includes("access_token: encryptTokenValue(token.access_token)"));
  assert.ok(publisherSource.includes("access_token: decryptTokenValue(row.access_token)"));
  assert.ok(publisherSource.includes("refresh_token: row.refresh_token ? decryptTokenValue(row.refresh_token) : null"));
  assert.ok(xPublisherSource.includes("access_token:encryptTokenValue(access)"));
  assert.ok(xPublisherSource.includes("refresh_token:encryptTokenValue(refresh)"));
  assert.ok(xPublisherSource.includes("decryptTokenValue(token.access_token)"));
  assert.ok(xPublisherSource.includes("decryptTokenValue(token.refresh_token)"));
  assert.ok(migrationSource.includes("select=platform,access_token,refresh_token,updated_at"));
  assert.ok(migrationSource.includes("&updated_at=eq."));
  assert.ok(migrationSource.includes("Prefer: \"return=representation\""));
  assert.ok(migrationSource.includes("updated.length !== 1"));
  assert.ok(migrationSource.includes("token row changed during migration"));
  assert.ok(rotationSource.includes("refresh_token_ciphertext,updated_at"));
  assert.ok(rotationSource.includes("A social account is missing updated_at"));
  assert.ok(rotationSource.includes("&updated_at=eq."));
  assert.ok(rotationSource.includes("Prefer: \"return=representation\""));
  assert.ok(rotationSource.includes("updated.length !== 1"));
  assert.ok(rotationSource.includes("A social account changed during key rotation"));
  assert.ok(oauthRefreshSource.includes("&updated_at=eq."));
  assert.ok(oauthRefreshSource.includes('prefer: "return=representation"'));
  assert.ok(oauthRefreshSource.includes("if (written?.length === 1)"));
  assert.ok(oauthRefreshSource.includes("async function readLatestConnectedCredentials(account)"));
  assert.ok(oauthRefreshSource.includes("Social account changed during token refresh"));
  const oldCiphertext = encryptTokenValue("old-refresh-token");
  assert.match(oldCiphertext, /^v1\./);
  assert.equal(decryptTokenValue(oldCiphertext), "old-refresh-token");

  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = newKey;
  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS = oldKey;
  const previousKeyValue = decryptTokenValueWithKey(oldCiphertext);
  assert.equal(previousKeyValue.value, "old-refresh-token");
  assert.equal(previousKeyValue.keyIndex, 1);
  assert.equal(previousKeyValue.legacyPlaintext, false);

  const newCiphertext = encryptTokenValue("new-access-token");
  assert.equal(decryptTokenValue(newCiphertext), "new-access-token");
  assert.equal(decryptTokenValueWithKey(newCiphertext).keyIndex, 0);

  console.log("Social publishing token crypto and migration concurrency wiring: 28 checks passed.");
} finally {
  if (originalPrimary === undefined) delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
  else process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = originalPrimary;
  if (originalPrevious === undefined) delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
  else process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS = originalPrevious;
}
