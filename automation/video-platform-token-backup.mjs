import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const BACKUP_FORMAT = "aivanta-video-platform-tokens-backup-v1";

function keyFromBase64(value) {
  const key = Buffer.from(String(value || "").trim(), "base64");
  if (key.length !== 32) throw new Error("AIVANTA_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes.");
  return key;
}

export function validateTokenRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("The token query returned no rows; refusing to create an empty backup.");
  }
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("The token query returned an invalid row.");
    }
    if (typeof row.platform !== "string" || !row.platform.trim()) {
      throw new Error("A token row is missing its platform identifier.");
    }
    if (typeof row.updated_at !== "string" || !row.updated_at) {
      throw new Error("A token row is missing updated_at.");
    }
    if (!row.access_token && !row.refresh_token) {
      throw new Error("A token row has no access or refresh credential; refusing an incomplete backup.");
    }
    if (seen.has(row.platform)) {
      throw new Error("Duplicate platform rows detected; refusing an ambiguous backup.");
    }
    seen.add(row.platform);
  }
  return rows.length;
}

export function encryptBackupPayload(payload, keyBase64) {
  const key = keyFromBase64(keyBase64);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    format: BACKUP_FORMAT,
    algorithm: "AES-256-GCM",
    iv: iv.toString("base64"),
    auth_tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64")
  };
}

export function decryptBackupEnvelope(envelope, keyBase64) {
  if (!envelope || envelope.format !== BACKUP_FORMAT || envelope.algorithm !== "AES-256-GCM") {
    throw new Error("Unsupported token backup envelope.");
  }
  const decipher = createDecipheriv("aes-256-gcm", keyFromBase64(keyBase64), Buffer.from(envelope.iv, "base64"));
  decipher.setAuthTag(Buffer.from(envelope.auth_tag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, "base64")),
    decipher.final()
  ]);
  return JSON.parse(plaintext.toString("utf8"));
}
