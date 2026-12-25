"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const helperPath = "../netlify/functions/_shared/credential-crypto";

function key() {
  return crypto.randomBytes(32).toString("base64");
}
function withKeys(current, previous, fn) {
  const oldCurrent = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
  const oldPrevious = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
  if (current == null) delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
  else process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = current;
  if (previous == null) delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
  else process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS = previous;
  try { return fn(); }
  finally {
    if (oldCurrent == null) delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
    else process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = oldCurrent;
    if (oldPrevious == null) delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
    else process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS = oldPrevious;
  }
}

test("round-trips v1 credentials with the active key", () => {
  const active = key();
  withKeys(active, null, () => {
    const cryptoHelper = require(helperPath);
    const envelope = cryptoHelper.encryptCredentialBundle({ access_token: "test-access", scope: ["publish"] });
    assert.equal(cryptoHelper.decryptCredentialBundle(envelope).access_token, "test-access");
    assert.equal(cryptoHelper.decryptCredentialBundleWithKey(envelope).keyIndex, 0);
  });
});

test("dual-key rotation reads legacy ciphertext and writes only with the new primary key", () => {
  const oldKey = key();
  const newKey = key();
  let oldEnvelope;
  withKeys(oldKey, null, () => {
    const cryptoHelper = require(helperPath);
    oldEnvelope = cryptoHelper.encryptCredentialBundle({ refresh_token: "legacy-refresh" });
  });
  withKeys(newKey, oldKey, () => {
    const cryptoHelper = require(helperPath);
    const decoded = cryptoHelper.decryptCredentialBundleWithKey(oldEnvelope);
    assert.equal(decoded.value.refresh_token, "legacy-refresh");
    assert.equal(decoded.keyIndex, 1);
    const rewritten = cryptoHelper.encryptCredentialBundle(decoded.value);
    assert.equal(cryptoHelper.decryptCredentialBundleWithKey(rewritten).keyIndex, 0);
    assert.equal(cryptoHelper.decryptCredentialBundle(rewritten).refresh_token, "legacy-refresh");
  });
});

test("rejects malformed keys, unsupported envelopes, and tampered ciphertext", () => {
  withKeys("not-a-valid-key", null, () => {
    const cryptoHelper = require(helperPath);
    assert.throws(
      () => cryptoHelper.encryptCredentialBundle({ access_token: "x" }),
      err => err.message.includes("configuration is invalid") && err.code === "TOKEN_ENCRYPTION_KEY_INVALID"
    );
  });
  let validEnvelope;
  withKeys(key(), null, () => {
    const cryptoHelper = require(helperPath);
    validEnvelope = cryptoHelper.encryptCredentialBundle({ access_token: "key-missing-test" });
  });
  withKeys(null, null, () => {
    const cryptoHelper = require(helperPath);
    assert.throws(
      () => cryptoHelper.decryptCredentialBundle("v2.a.b.c"),
      err => err.message.includes("Unsupported credential envelope") && err.code === "TOKEN_CREDENTIAL_ENVELOPE_INVALID"
    );
    assert.throws(
      () => cryptoHelper.decryptCredentialBundle(validEnvelope),
      err => err.message.includes("not configured") && err.code === "TOKEN_ENCRYPTION_KEY_NOT_CONFIGURED"
    );
  });
  const active = key();
  withKeys(active, null, () => {
    const cryptoHelper = require(helperPath);
    const envelope = cryptoHelper.encryptCredentialBundle({ access_token: "tamper-test" });
    const parts = envelope.split(".");
    parts[3] = Buffer.from("tampered").toString("base64");
    assert.throws(
      () => cryptoHelper.decryptCredentialBundle(parts.join(".")),
      err => err.message.includes("could not be decrypted") && err.code === "TOKEN_CREDENTIAL_DECRYPTION_FAILED"
    );
  });
});

test("requires an active primary key for new encryption even when previous key exists", () => {
  withKeys(null, key(), () => {
    const cryptoHelper = require(helperPath);
    assert.throws(() => cryptoHelper.encryptCredentialBundle({ access_token: "x" }), /not configured/);
  });
});

test("token value helper encrypts new tokens and temporarily reads legacy plaintext", () => {
  const active = key();
  withKeys(active, null, () => {
    const { encryptTokenValue, decryptTokenValue, decryptTokenValueWithKey } = require("../netlify/functions/_shared/token-value-crypto");
    const encrypted = encryptTokenValue("youtube-refresh-token");
    assert.match(encrypted, /^v1\./);
    assert.equal(decryptTokenValue(encrypted), "youtube-refresh-token");
    assert.deepEqual(decryptTokenValueWithKey("legacy-plaintext-token"), {
      value: "legacy-plaintext-token", keyIndex: -1, legacyPlaintext: true
    });
  });
});

test("token value helper decrypts values encrypted with the previous key", () => {
  const oldKey = key();
  const newKey = key();
  let encrypted;
  withKeys(oldKey, null, () => {
    const { encryptTokenValue } = require("../netlify/functions/_shared/token-value-crypto");
    encrypted = encryptTokenValue("old-youtube-token");
  });
  withKeys(newKey, oldKey, () => {
    const { decryptTokenValueWithKey } = require("../netlify/functions/_shared/token-value-crypto");
    const decoded = decryptTokenValueWithKey(encrypted);
    assert.equal(decoded.value, "old-youtube-token");
    assert.equal(decoded.keyIndex, 1);
    assert.equal(decoded.legacyPlaintext, false);
  });
});
