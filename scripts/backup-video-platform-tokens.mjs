import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import { assertProductionSupabaseUrl } from "../automation/production-supabase-origin.mjs";
import {
  encryptBackupPayload,
  decryptBackupEnvelope,
  validateTokenRows
} from "../automation/video-platform-token-backup.mjs";

const require = createRequire(import.meta.url);
const PAGE_SIZE = 500;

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
  if (!response.ok) throw new Error("Supabase token backup query failed with HTTP " + response.status + ".");
  if (response.status === 204) return null;
  return response.json();
}

async function main() {
  assertProductionSupabaseUrl("video platform token backup");
  const encryptionKey = required("AIVANTA_TOKEN_ENCRYPTION_KEY");
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await request("video_platform_tokens?select=*&order=platform.asc", {
      headers: { Range: offset + "-" + (offset + PAGE_SIZE - 1), Prefer: "count=none" }
    });
    if (!Array.isArray(page)) throw new Error("Supabase returned an invalid token backup response.");
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }

  const rowCount = validateTokenRows(rows);
  const payload = {
    format: "aivanta-video-platform-token-backup-payload-v1",
    project_ref: new URL(required("SUPABASE_URL")).hostname.split(".")[0],
    created_at: new Date().toISOString(),
    row_count: rowCount,
    rows
  };
  const envelope = encryptBackupPayload(payload, encryptionKey);
  const verified = decryptBackupEnvelope(envelope, encryptionKey);
  if (verified.row_count !== rowCount || JSON.stringify(verified.rows) !== JSON.stringify(rows)) {
    throw new Error("Encrypted backup verification failed; no artifact will be written.");
  }

  const outputPath = resolve(process.env.BACKUP_OUTPUT_PATH || "video-platform-tokens-backup.enc.json");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(envelope) + "\\n", { encoding: "utf8", mode: 0o600 });
  console.log(JSON.stringify({
    status: "encrypted-backup-created-and-verified",
    rows_backed_up: rowCount,
    output_file: outputPath,
    encryption: "AES-256-GCM",
    plaintext_credentials_logged: false
  }));
}

main().catch(error => {
  console.error("Video platform token backup stopped safely:", String(error?.message || error).slice(0, 200));
  process.exitCode = 1;
});
