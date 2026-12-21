"use strict";
// Inspects the actual Netlify publish output (default: site-publish/) and fails if it
// contains internal source directories, SQL, logs, markdown/operational reports,
// env files, function source, or secrets. The public publishable/anon key in
// supabase-config.js is expected and allowed. Never prints secret values.
// Usage: node scripts/check-publish-output.js [dir] [--build]
//   --build runs scripts/build-public-site.js first.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2).filter((a) => a !== "--build");
const DIR = path.resolve(ROOT, args[0] || "site-publish");

if (process.argv.includes("--build")) {
  const b = spawnSync(process.execPath, [path.join(__dirname, "build-public-site.js")], { cwd: ROOT, stdio: "inherit" });
  if (b.status !== 0) { console.error("FAIL build failed"); process.exit(1); }
}

const { PUBLIC_FILES } = require("./build-public-site");
const ALLOWED = new Set([...PUBLIC_FILES, "supabase-preview-config.js"]);
const INTERNAL_DIRS = new Set(["docs", "supabase", "scripts", "automation", "netlify", ".github", ".git", "node_modules"]);
const BAD_EXT = /\.(?:sql|log|md|markdown|env|pem|key|p12|pfx|toml|ya?ml|py|mjs|cjs|ts|sh|bak|dump)$/i;

function jwtRole(tok) {
  try { return JSON.parse(Buffer.from(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")).role || "?"; } catch (e) { return "?"; }
}

const CONTENT_RULES = [
  ["secret key (sb_secret_)", /sb_secret_[A-Za-z0-9_-]{8,}/],
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["database connection URL", /postgres(?:ql)?:\/\/[^\s"'`]+/i],
  ["service role env name with value", /SUPABASE_SERVICE_ROLE(?:_KEY)?\s*[:=]\s*["']?[A-Za-z0-9_.-]{16,}/],
  ["provider access token", /\b(?:EAAG[A-Za-z0-9]{20,}|ya29\.[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{20,}|\d{8,10}:AA[A-Za-z0-9_-]{30,})/],
];

const problems = [];
const files = [];
function walk(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + "/" + e.name : e.name;
    if (e.isSymbolicLink()) { problems.push(r + ": symlink in publish output"); continue; }
    if (e.isDirectory()) {
      if (INTERNAL_DIRS.has(e.name)) problems.push(r + "/: internal directory in publish output");
      walk(path.join(dir, e.name), r);
      continue;
    }
    files.push(r);
  }
}

if (!fs.existsSync(DIR) || !fs.statSync(DIR).isDirectory()) {
  console.error("FAIL publish directory not found: " + DIR);
  process.exit(1);
}
walk(DIR, "");

for (const f of files) {
  const base = path.basename(f);
  const top = f.split("/")[0];
  if (INTERNAL_DIRS.has(top) && f.includes("/")) problems.push(f + ": inside internal directory");
  if (BAD_EXT.test(base)) problems.push(f + ": internal file type");
  if (base.startsWith(".env") || base === ".npmrc" || base === "netlify.toml") problems.push(f + ": env/config file");
  if (/^(?:README|LICENSE)/i.test(base)) problems.push(f + ": repository documentation");
  if (/progress[-_]?log|audit|security[-_]?report/i.test(base)) problems.push(f + ": operational/security report");
  if (!ALLOWED.has(f)) problems.push(f + ": not in the public allowlist");
  const buf = fs.readFileSync(path.join(DIR, f));
  if (buf.includes(0)) { problems.push(f + ": binary file (unexpected)"); continue; }
  const text = buf.toString("utf8");
  for (const [name, re] of CONTENT_RULES) if (re.test(text)) problems.push(f + ": " + name);
  for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g)) {
    const role = jwtRole(m[0]);
    if (role !== "anon") problems.push(f + ": JWT with role " + role);
  }
}
for (const req of ["index.html", "supabase-config.js", "supabase-preview-config.js", "404.html"]) {
  if (!files.includes(req)) problems.push("missing required public file: " + req);
}

// netlify.toml must point publish at this directory.
const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
const pub = (toml.match(/^\s*publish\s*=\s*"([^"]+)"/m) || [])[1];
if (!args[0] && pub !== "site-publish") problems.push("netlify.toml publish is " + JSON.stringify(pub) + ", expected site-publish");
if (!/^\s*functions\s*=\s*"netlify\/functions"/m.test(toml)) problems.push("netlify.toml functions directory changed");

if (problems.length) {
  console.error("Publish output check FAILED (" + problems.length + "):");
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}
console.log("Publish output check passed: " + files.length + " files in " + path.relative(ROOT, DIR) + "/, all public, no internal files or secrets.");
