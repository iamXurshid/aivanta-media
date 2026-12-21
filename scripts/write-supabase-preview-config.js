// Build-time generator for the browser preview config.
// Writes supabase-preview-config.js from Netlify build environment variables.
// Never writes a secret/service role key.
// On a preview build with missing test values it writes a file that makes
// supabase-config.js fail closed, and the build continues.
// On a preview build whose test values are present but invalid, or whose key is
// rejected by the test project, the build FAILS (exit 1).
const fs = require("fs");

const TEST_REF = "avzwtwbwzbzsbaknpoxm";
const OUT = "supabase-preview-config.js";

function keyIsSafePublic(key) {
  if (!key) return false;
  if (/^sb_secret_/.test(key)) return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return payload.role === "anon" && payload.ref === TEST_REF;
  } catch (e) {
    return false;
  }
}

function generate(env) {
  const context = env.CONTEXT || "";
  const preview = context === "deploy-preview" || context === "branch-deploy";
  if (!preview) {
    return { preview: false, body: "// Not a preview build.\nwindow.AIVANTA_BUILD_CONTEXT = " + JSON.stringify(context || "production") + ";\n" };
  }
  const url = String(env.AIVANTA_TEST_SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = String(env.AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY || "").trim();
  const urlOk = url === "https://" + TEST_REF + ".supabase.co";
  const keyOk = keyIsSafePublic(key);
  // Optional explicit declaration; when set it must name the test project.
  const declaredRef = String(env.AIVANTA_TEST_SUPABASE_PROJECT_REF || "").trim();
  const declaredOk = !declaredRef || declaredRef === TEST_REF;
  let body = "// Generated at build time. Do not edit.\nwindow.AIVANTA_BUILD_CONTEXT = " + JSON.stringify(context) + ";\n";
  const valid = urlOk && keyOk && declaredOk;
  if (valid) {
    body += "window.AIVANTA_TEST_PROJECT_REF = " + JSON.stringify(TEST_REF) + ";\n";
    body += "window.AIVANTA_SUPABASE_OVERRIDE = " + JSON.stringify({ url, key, projectRef: TEST_REF }) + ";\n";
  }
  return { preview: true, valid, body };
}

// Asks the TEST project whether it accepts this public key.
// GET /auth/v1/settings on the test project: 200 = accepted, 401/403 = rejected.
// Any other result (network error, 5xx) is treated as unverified, so the build fails.
async function keyAcceptedByTestProject(key, fetchImpl) {
  const f = fetchImpl || globalThis.fetch;
  try {
    const res = await f("https://" + TEST_REF + ".supabase.co/auth/v1/settings", {
      method: "GET",
      headers: { apikey: key },
    });
    if (res.status === 200) return { ok: true };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "rejected by test project (HTTP " + res.status + ")" };
    return { ok: false, reason: "unexpected response from test project (HTTP " + res.status + ")" };
  } catch (e) {
    return { ok: false, reason: "could not reach test project" };
  }
}

async function generateChecked(env, fetchImpl) {
  const result = generate(env);
  if (!result.preview) return Object.assign(result, { failBuild: false });
  const provided = Boolean(String(env.AIVANTA_TEST_SUPABASE_URL || "").trim() || String(env.AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY || "").trim());
  if (!provided) return Object.assign(result, { failBuild: false });
  if (!result.valid) return Object.assign(result, { failBuild: true, reason: "invalid preview Supabase configuration" });
  const check = await keyAcceptedByTestProject(String(env.AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY).trim(), fetchImpl);
  if (!check.ok) {
    const blocked = generate({ CONTEXT: env.CONTEXT });
    return Object.assign(blocked, { preview: true, valid: false, failBuild: true, reason: check.reason });
  }
  return Object.assign(result, { failBuild: false });
}

if (require.main === module) {
  generateChecked(process.env).then((result) => {
    fs.writeFileSync(OUT, result.body);
    if (result.failBuild) {
      console.error("[AIVANTA] Preview build failed: " + result.reason + ". No test config was written.");
      process.exit(1);
    }
    if (result.preview && !result.valid) {
      console.warn("[AIVANTA] Preview build without test Supabase config: pages will fail closed.");
    }
  });
}

module.exports = { generate, generateChecked, keyAcceptedByTestProject };
