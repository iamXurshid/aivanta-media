"use strict";

const crypto = require("node:crypto");

function credentialError(message, code) {
  return Object.assign(new Error(message), { code });
}

function readKey(name, required = false) {
  const raw = String(process.env[name] || "").trim();
  if (!raw) {
    if (required) throw credentialError("Token encryption key is not configured.", "TOKEN_ENCRYPTION_KEY_NOT_CONFIGURED");
    return null;
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== raw.replace(/=+$/, "")) {
    throw credentialError("Token encryption key configuration is invalid.", "TOKEN_ENCRYPTION_KEY_INVALID");
  }
  return key;
}

function getEncryptionKey() {
  return readKey("AIVANTA_TOKEN_ENCRYPTION_KEY", true);
}

function getDecryptionKeys() {
  const keys = [];
  const current = readKey("AIVANTA_TOKEN_ENCRYPTION_KEY");
  const previous = readKey("AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS");
  if (current) keys.push(current);
  if (previous && !keys.some(key => key.equals(previous))) keys.push(previous);
  if (!keys.length) throw credentialError("Token encryption key is not configured.", "TOKEN_ENCRYPTION_KEY_NOT_CONFIGURED");
  return keys;
}

function encryptCredentialBundle(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(".");
}

function decryptCredentialBundleWithKey(envelope) {
  const [version, ivText, tagText, dataText, ...extra] = String(envelope || "").split(".");
  if (version !== "v1" || !ivText || !tagText || !dataText || extra.length) {
    throw credentialError("Unsupported credential envelope.", "TOKEN_CREDENTIAL_ENVELOPE_INVALID");
  }
  const iv = Buffer.from(ivText, "base64");
  const tag = Buffer.from(tagText, "base64");
  const data = Buffer.from(dataText, "base64");
  if (iv.length !== 12 || tag.length !== 16 || !data.length) {
    throw credentialError("Invalid credential envelope.", "TOKEN_CREDENTIAL_ENVELOPE_INVALID");
  }
  const keys = getDecryptionKeys();
  for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", keys[keyIndex], iv);
      decipher.setAuthTag(tag);
      const clear = Buffer.concat([decipher.update(data), decipher.final()]);
      return { value: JSON.parse(clear.toString("utf8")), keyIndex };
    } catch {
      // Try the next explicitly configured key. Never expose crypto failure details.
    }
  }
  throw credentialError("Stored credentials could not be decrypted with the configured key ring.", "TOKEN_CREDENTIAL_DECRYPTION_FAILED");
}

function decryptCredentialBundle(envelope) {
  return decryptCredentialBundleWithKey(envelope).value;
}

module.exports = {
  encryptCredentialBundle,
  decryptCredentialBundle,
  decryptCredentialBundleWithKey,
  getEncryptionKey,
  getDecryptionKeys
};
