import assert from "node:assert/strict";
import {
  BACKUP_FORMAT,
  encryptBackupPayload,
  decryptBackupEnvelope,
  validateTokenRows
} from "./video-platform-token-backup.mjs";

const key = Buffer.alloc(32, 7).toString("base64");
const rows = [{
  platform: "youtube",
  access_token: "access-secret",
  refresh_token: "refresh-secret",
  updated_at: "2027-01-02T00:00:00.000Z"
}];

assert.equal(validateTokenRows(rows), 1);
const payload = { row_count: 1, rows };
const encrypted = encryptBackupPayload(payload, key);
assert.equal(encrypted.format, BACKUP_FORMAT);
assert.equal(decryptBackupEnvelope(encrypted, key).rows[0].refresh_token, "refresh-secret");
assert.throws(() => decryptBackupEnvelope(encrypted, Buffer.alloc(32, 8).toString("base64")));
assert.throws(() => validateTokenRows([]));
assert.throws(() => validateTokenRows([{ ...rows[0], updated_at: null }]));
assert.throws(() => validateTokenRows([{ ...rows[0], access_token: null, refresh_token: null }]));
assert.throws(() => validateTokenRows([rows[0], rows[0]]));
console.log("Video platform token backup crypto tests passed.");
