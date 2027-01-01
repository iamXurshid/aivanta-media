// Build-time generator for the browser preview config.
// Writes supabase-preview-config.js from Netlify build environment variables.
// Never writes a secret/service role key.
// On a preview build with missing test values it writes a file that makes
// supabase-config.js fail closed, and the build continues.
// On a preview build whose test values are present but invalid, or whose key is
// rejected by the test project, the build FAILS (exit 1).
const fs = require("fs");

const PROD_REF = "jmeiqyktdzbrcbbrbdtl";
const TEST_REF = "avzwtwbwzbzsbaknpoxm";
const OUT = "supabase-preview-config.js";

// Build context classification.
//   production                      -> production project
//   deploy-preview, branch-deploy   -> Staging project (browser override)
//   dev, development                -> local development: Staging or local stack
//   "" (no Netlify CONTEXT, e.g. CI or a plain local build) -> treated as production
//   anything else                   -> unknown: build fails
function classifyBuildContext(env) {
  const context = String(env.CONTEXT || "").trim();
  if (context === "deploy-preview" || context === "branch-deploy") return { context, kind: "preview" };
  if (context === "dev" || context === "development") return { context, kind: "local" };
  if (context === "" || context === "production") return { context: context || "production", kind: "production" };
  return { context, kind: "unknown" };
}

function refFromUrl(url) {
  const m = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(String(url || "").trim());
  return m ? m[1] : null;
}

function jwtPayload(key) {
  const parts = String(key || "").split(".");
  if (parts.length !== 3) return null;
  try { return JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")); } catch (e) { return null; }
}

function isLocalSupabaseUrl(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{2,5})?\/?$/.test(String(url || "").trim());
}

// Build-time environment isolation. Checks only variables that are present.
// Never includes a value in the returned reason.
function checkBuildEnvironment(env) {
  const c = classifyBuildContext(env);
  const problems = [];
  if (c.kind === "unknown") problems.push("unknown build CONTEXT");
  const url = String(env.SUPABASE_URL || "").trim();
  const urlRef = url ? refFromUrl(url) : null;
  const anon = String(env.SUPABASE_ANON_KEY || "").trim();
  const anonPayload = anon ? jwtPayload(anon) : null;
  const anonRef = anonPayload && typeof anonPayload.ref === "string" ? anonPayload.ref : null;
  const service = String(env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const servicePayload = service ? jwtPayload(service) : null;
  const serviceRef = servicePayload && typeof servicePayload.ref === "string" ? servicePayload.ref : null;
  if (c.kind === "production") {
    if (url && urlRef !== PROD_REF) problems.push("SUPABASE_URL is not the production project in a production build");
    if (anonRef && anonRef !== PROD_REF) problems.push("SUPABASE_ANON_KEY does not belong to the production project in a production build");
    if (serviceRef && serviceRef !== PROD_REF) problems.push("SUPABASE_SERVICE_ROLE_KEY does not belong to the production project in a production build");
  } else if (c.kind === "preview" || c.kind === "local") {
    const localUrl = c.kind === "local" && isLocalSupabaseUrl(url);
    if (url && !localUrl && urlRef !== TEST_REF) {
      problems.push(urlRef === PROD_REF
        ? "SUPABASE_URL is the production project in a non-production build (" + c.context + ")"
        : "SUPABASE_URL is not the Staging project in a non-production build (" + c.context + ")");
    }
    if (anonRef && anonRef !== TEST_REF) problems.push("SUPABASE_ANON_KEY does not belong to the Staging project in a non-production build (" + c.context + ")");
    if (/^sb_secret_/.test(anon)) problems.push("SUPABASE_ANON_KEY is a secret key");
    if (serviceRef === PROD_REF) problems.push("SUPABASE_SERVICE_ROLE_KEY belongs to the production project in a non-production build (" + c.context + ")");
    else if (serviceRef && !localUrl && serviceRef !== TEST_REF) problems.push("SUPABASE_SERVICE_ROLE_KEY does not belong to the Staging project in a non-production build (" + c.context + ")");
    if (c.kind === "preview" && /^sb_secret_/.test(service)) problems.push("SUPABASE_SERVICE_ROLE_KEY cannot be verified as the Staging key in a preview build");
  }
  // Browser test override variables, when present, must name the Staging project.
  const testUrl = String(env.AIVANTA_TEST_SUPABASE_URL || "").trim();
  if (testUrl && refFromUrl(testUrl) !== TEST_REF && !(c.kind === "local" && isLocalSupabaseUrl(testUrl))) {
    problems.push("AIVANTA_TEST_SUPABASE_URL is not the Staging project");
  }
  const testKey = String(env.AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY || "").trim();
  if (testKey) {
    const p = jwtPayload(testKey);
    if (/^sb_secret_/.test(testKey) || (p && p.role !== "anon")) problems.push("AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY is not a public key");
    else if (p && p.ref !== TEST_REF) problems.push("AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY does not belong to the Staging project");
  }
  return { ok: problems.length === 0, kind: c.kind, context: c.context, problems };
}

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
  const c = classifyBuildContext(env);
  const context = c.context;
  const preview = c.kind === "preview";
  if (c.kind === "local") {
    // Local development never falls back to the production project in the browser.
    const url = String(env.AIVANTA_TEST_SUPABASE_URL || env.SUPABASE_URL || "").trim().replace(/\/$/, "");
    const key = String(env.AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || "").trim();
    let body = "// Generated at build time for local development. Do not edit.\nwindow.AIVANTA_BUILD_CONTEXT = \"development\";\n";
    const local = isLocalSupabaseUrl(url);
    const keyPayload = jwtPayload(key);
    const keyOk = key && !/^sb_secret_/.test(key) && (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key) || (keyPayload && keyPayload.role === "anon" && (local || keyPayload.ref === TEST_REF)));
    const valid = Boolean((local || url === "https://" + TEST_REF + ".supabase.co") && keyOk);
    if (valid) {
      body += "window.AIVANTA_TEST_PROJECT_REF = " + JSON.stringify(TEST_REF) + ";\n";
      body += "window.AIVANTA_SUPABASE_OVERRIDE = " + JSON.stringify({ url, key, projectRef: TEST_REF, local }) + ";\n";
    }
    return { preview: false, local: true, valid, body };
  }
  if (!preview) {
    return { preview: false, body: "// Not a preview build.\nwindow.AIVANTA_BUILD_CONTEXT = " + JSON.stringify("production") + ";\n" };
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
  const envCheck = checkBuildEnvironment(env);
  if (!envCheck.ok) {
    return { preview: envCheck.kind === "preview", valid: false, body: "// Environment isolation check failed.\n", failBuild: true,
      reason: "environment isolation: " + envCheck.problems.join("; ") };
  }
  const result = generate(env);
  if (result.local) return Object.assign(result, { failBuild: false });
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

module.exports = { generate, generateChecked, keyAcceptedByTestProject, checkBuildEnvironment, classifyBuildContext };
