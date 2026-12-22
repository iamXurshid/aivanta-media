"use strict";

const {
  encryptCredentialBundle,
  decryptCredentialBundleWithKey
} = require("./credential-crypto");

function encryptTokenValue(token) {
  if (typeof token !== "string" || !token) throw new Error("A non-empty token is required.");
  return encryptCredentialBundle({ token });
}

function decryptTokenValueWithKey(value) {
  const stored = String(value || "");
  if (!stored) return { value: "", keyIndex: -1, legacyPlaintext: false };
  if (!stored.startsWith("v1.")) {
    return { value: stored, keyIndex: -1, legacyPlaintext: true };
  }
  const decoded = decryptCredentialBundleWithKey(stored);
  if (!decoded.value || typeof decoded.value.token !== "string" || !decoded.value.token) {
    throw new Error("Stored token payload is invalid.");
  }
  return { value: decoded.value.token, keyIndex: decoded.keyIndex, legacyPlaintext: false };
}

function decryptTokenValue(value) {
  return decryptTokenValueWithKey(value).value;
}

module.exports = { encryptTokenValue, decryptTokenValue, decryptTokenValueWithKey };
