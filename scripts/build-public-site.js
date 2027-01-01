"use strict";
// Netlify build: publish ONLY the public website files.
// 1. Runs scripts/write-supabase-preview-config.js (same behavior as before:
//    writes supabase-preview-config.js at the repo root; may fail the build).
// 2. Recreates site-publish/ and copies the explicit allowlist of public pages
//    and assets into it, plus the generated supabase-preview-config.js.
// Internal files (docs, supabase SQL, scripts, automation, function source,
// workflows, root SQL, README/LICENSE, unused legacy assets) are never copied.
// 3. Fails the build if a published page/script references a local file that is
//    not in site-publish/, so a missing asset cannot ship silently.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const OUT_DIR = "site-publish";
const GENERATED = "supabase-preview-config.js";

const MOTION_CSS = '<link rel="stylesheet" href="/motion.css">';
const MOTION_JS = '<script src="/motion.js" defer></script>';
const ICON_CSS = '<link rel="stylesheet" href="/icons.css">';
const ICON_JS = '<script src="/icons.js" defer></script>';
const UI_POLISH_CSS = '<link rel="stylesheet" href="/ui-polish.css">';
function injectUiPolishAssets(html, filename) {
  if (!/\.html$/i.test(filename)) return html;
  if (!/<\/head>/i.test(html)) throw new Error("[AIVANTA] Cannot inject UI polish assets; missing </head> in " + filename);
  if (html.includes('href="/ui-polish.css"')) return html;
  return html.replace(/<\/head>/i, "  " + UI_POLISH_CSS + "\n</head>");
}
function injectIconAssets(html, filename) {
  if (!/\.html$/i.test(filename)) return html;
  if (!/<\/head>/i.test(html)) throw new Error("[AIVANTA] Cannot inject icon assets; missing </head> in " + filename);
  if (html.includes('href="/icons.css"') || html.includes('src="/icons.js"')) return html;
  return html.replace(/<\/head>/i, "  " + ICON_CSS + "\n  " + ICON_JS + "\n</head>");
}

function injectMotionAssets(html, filename) {
  if (!/\.html$/i.test(filename)) return html;
  if (!/<\/head>/i.test(html)) throw new Error("[AIVANTA] Cannot inject motion assets; missing </head> in " + filename);
  if (html.includes('href="/motion.css"') || html.includes('src="/motion.js"')) return html;
  return html.replace(/<\/head>/i, "  " + MOTION_CSS + "\n  " + MOTION_JS + "\n</head>");
}



const SITE_MENU_CSS = '<link rel="stylesheet" href="/site-menu.css">';
const SITE_MENU_JS = '<script src="/site-menu.js" defer></script>';
function injectGlobalNavAssets(html, filename) {
  if (!/\.html$/i.test(filename)) return html;
  if (!/<\/head>/i.test(html)) return html;
  let out = html;
  if (!out.includes('/site-menu.css')) out = out.replace(/<\/head>/i, "  " + SITE_MENU_CSS + "\n</head>");
  if (!out.includes('/site-menu.js') && !out.includes('/i18n.js') && !/(?:src=["']i18n\.js)/.test(out)) {
    out = out.replace(/<\/head>/i, '  <script src="/i18n.js" defer></script>\n</head>');
  }
  if (!out.includes('/site-menu.js')) out = out.replace(/<\/head>/i, "  " + SITE_MENU_JS + "\n</head>");
  return out;
}

const PUBLIC_FILES = [
  // pages
  "workflow.html", "profile.html", "ai-usage.html", "settings.html", "workflow.js", "account-pages.js", "workflow.css", "account-pages.css",
  "media-library.html", "media-library.js", "content-manager.html", "content-manager.js", "content-calendar.html", "content-calendar.js", "content-planner.html", "content-planner.js",
  "content-ops.css", "content-ops-shared.js", "content-ops-dashboard.js", "workflow-library-bridge.js",
  "404.html", "admin.html", "billing-admin.html", "agents.html", "analytics.html", "article.html",
  "brand-os.html", "brand-strategy.html", "creative-studio.html", "index.html",
  "marketing-connections.html", "marketing-studio.html", "platform.html",
  "privacy.html", "reset-password.html", "social.html", "terms.html",
  "tiktokuZEPoBHZX9xlVr39PvapMqKI2dSzR8et.txt",
  // billing and checkout pages
  "pricing.html", "plans.html", "billing.html", "upgrade.html", "checkout.html", "subscription.html",
  // styles
  "admin.css", "agents.css", "analytics.css", "home.css", "legal.css",
  "marketing-connections.css", "auth-ui.css", "marketing-ui.css", "workspace-shell.css",
  "onboarding-tutorial.css", "platform.css", "billing.css", "site-menu.css", "social.css", "styles.css", "motion.css", "icons.css", "ui-polish.css",
  // global motion behavior
  "motion.js", "icons.js",
  // browser scripts
  "admin.js", "agents.js", "analytics.js", "brand-os.js", "brand-strategy.js", "brand-pdf.js", "brand-pdf-fonts.js",
  "creative-studio.js", "home.js", "i18n.js", "legal-i18n.js",
  "marketing-connections.js", "marketing-context.js", "marketing-onboarding.js",
  "marketing-studio.js", "workspace-shell.js",
  "onboarding-tutorial.js", "platform.js", "reset-password.js", "site-menu.js", "social.js", "checkout.js", "billing-admin.js", "subscription.js",
  "supabase-config.js",
];

function localRefs(file, src) {
  const refs = new Set();
  const add = (v) => {
    if (!v) return;
    v = v.trim().replace(/^['"]|['"]$/g, "");
    if (!v || /^(https?:)?\/\//i.test(v) || /^(data|mailto|tel|javascript|blob):/i.test(v) || v.startsWith("#")) return;
    if (v.includes("'+") || v.includes("${")) return; // dynamic expression
    if (v.startsWith("-")) return; // filename suffix such as "-cover.jpg"
    v = v.split(/[?#]/)[0];
    if (!v || v === "/") return;
    if (v.startsWith("/.netlify/")) return; // Functions, bundled separately
    refs.add(v.replace(/^\//, ""));
  };
  const attr = /\.(?:js|css)$/.test(file)
    ? /\.(?:src|href)\s*=\s*["']([^"']+)["']/g
    : /\b(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi;
  for (const m of src.matchAll(attr)) add(m[1]);
  if (/\.(?:js|css)$/.test(file)) {
    for (const m of src.matchAll(/["'`](\/?[A-Za-z0-9_-][A-Za-z0-9_./-]*\.(?:js|css|html|json|svg|png|jpe?g|webp|ico|txt|xml))(?:\?[^"'`]*)?["'`]/g)) add(m[1]);
    for (const m of src.matchAll(/(?<![A-Za-z0-9_$.])url\(\s*["']?([^"')]+)["']?\s*\)/g)) add(m[1]);
  }
  return refs;
}

function main() {
  const gen = spawnSync(process.execPath, [path.join(__dirname, "write-supabase-preview-config.js")], { cwd: ROOT, stdio: "inherit", env: process.env });
  if (gen.status !== 0) {
    console.error("[AIVANTA] Preview config generation failed; publish directory not built.");
    process.exit(gen.status || 1);
  }
  const out = path.join(ROOT, OUT_DIR);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const missing = [];
  for (const f of PUBLIC_FILES) {
    const src = path.join(ROOT, f);
    if (!fs.existsSync(src)) { missing.push(f); continue; }
    if (/\.html$/i.test(f)) {
      const html = fs.readFileSync(src, "utf8");
      fs.writeFileSync(path.join(out, f), injectGlobalNavAssets(injectUiPolishAssets(injectIconAssets(injectMotionAssets(html, f), f), f), f));
    }
    else fs.copyFileSync(src, path.join(out, f));
  }
  if (missing.length) {
    console.error("[AIVANTA] Public files missing from repo: " + missing.join(", "));
    process.exit(1);
  }
  const generatedSrc = path.join(ROOT, GENERATED);
  if (fs.existsSync(generatedSrc)) fs.copyFileSync(generatedSrc, path.join(out, GENERATED));
  else fs.writeFileSync(path.join(out, GENERATED), "// Not generated.\n");

  const published = new Set(fs.readdirSync(out));
  const unresolved = [];
  for (const f of published) {
    if (!/\.(?:html|js|css)$/.test(f)) continue;
    for (const ref of localRefs(f, fs.readFileSync(path.join(out, f), "utf8"))) {
      if (!published.has(ref) && !fs.existsSync(path.join(out, ref))) unresolved.push(f + " -> " + ref);
    }
  }
  if (unresolved.length) {
    console.error("[AIVANTA] Published files reference local files that are not published:\n  " + unresolved.join("\n  "));
    process.exit(1);
  }
  console.log("[AIVANTA] " + OUT_DIR + "/ built with " + published.size + " public files.");
}

module.exports = { PUBLIC_FILES, injectGlobalNavAssets, OUT_DIR, localRefs, injectMotionAssets, injectIconAssets, injectUiPolishAssets };
if (require.main === module) main();
