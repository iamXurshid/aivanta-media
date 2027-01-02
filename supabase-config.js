// Central Supabase browser config for AIVANTA pages.
//
// Production hosts use the production project by default.
// Netlify Deploy Previews and branch deploys NEVER fall back to production:
// they use the isolated test project only when a valid test config is supplied,
// otherwise the app does not start (fail closed).
//
// The test config comes from window.AIVANTA_SUPABASE_OVERRIDE = { url, key },
// which scripts/write-supabase-preview-config.js generates at build time from
// the Netlify environment variables AIVANTA_TEST_SUPABASE_URL and
// AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY. Only the publishable/anon key belongs
// here; a secret or service role key is rejected.
(function () {
  var PROD_REF = "jmeiqyktdzbrcbbrbdtl";
  var TEST_REF = "avzwtwbwzbzsbaknpoxm";
  var PROD_URL = "https://" + PROD_REF + ".supabase.co";
  var PROD_KEY = "sb_publishable_53z0KojPH9LBM8t1H0wMfA_3CGB37Uf";
  // Only the confirmed live production host. aivanta.com, www.aivanta.com and
  // aivanta-media.netlify.app are unconfirmed and are treated as unknown hosts (fail closed).
  var PRODUCTION_HOSTS = ["aivanta-news.netlify.app"];
  var LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

  function isLocalSupabaseUrl(url) {
    return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{2,5})?\/?$/.test(String(url || "").trim());
  }

  function refFromUrl(url) {
    var m = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(String(url || "").trim());
    return m ? m[1] : null;
  }

  // Returns the project ref encoded in a legacy anon JWT, null for a
  // publishable key (which carries no ref), or false for anything unsafe.
  function refFromKey(key) {
    key = String(key || "").trim();
    if (!key) return false;
    if (/^sb_secret_/.test(key)) return false;
    if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return null;
    var parts = key.split(".");
    if (parts.length !== 3) return false;
    try {
      var b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      var payload = JSON.parse(atob(b64));
      if (payload.role !== "anon") return false; // rejects service_role and others
      return typeof payload.ref === "string" ? payload.ref : false;
    } catch (e) {
      return false;
    }
  }

  function block(reason) {
    window.AIVANTA_SUPABASE_URL = undefined;
    window.AIVANTA_SUPABASE_KEY = undefined;
    window.AIVANTA_SUPABASE_BLOCKED = reason;
    try {
      var show = function () {
        if (!document.body || document.getElementById("aivanta-config-blocked")) return;
        var box = document.createElement("div");
        box.id = "aivanta-config-blocked";
        box.setAttribute("role", "alert");
        box.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#050507;color:#f5f3ff;display:flex;align-items:center;justify-content:center;padding:24px;font:16px/1.5 system-ui,sans-serif;text-align:center";
        box.textContent = "Test muhiti sozlanmagan: bu preview production bazasiga ulanmaydi. (" + reason + ")";
        document.body.appendChild(box);
      };
      if (document.body) show(); else document.addEventListener("DOMContentLoaded", show);
    } catch (e) {}
    if (window.console && console.error) console.error("[AIVANTA] Supabase config blocked: " + reason);
  }

  // Every script on a page asks for its own client with the same URL and key.
  // They all get one shared client, so the session is read and refreshed once.
  function shareClient() {
    var lib = window.supabase;
    if (!lib || typeof lib.createClient !== "function" || lib.aivantaShared) return;
    var clients = {};
    var shared = Object.assign({}, lib, {
      aivantaShared: true,
      createClient: function (url, key, options) {
        if (options) return lib.createClient(url, key, options);
        var id = url + "|" + key;
        if (!clients[id]) clients[id] = lib.createClient(url, key);
        return clients[id];
      }
    });
    try { window.supabase = shared; } catch (e) {}
  }

  function use(url, key) {
    window.AIVANTA_SUPABASE_URL = url;
    window.AIVANTA_SUPABASE_KEY = key;
    window.AIVANTA_SUPABASE_BLOCKED = null;
    shareClient();
    // Some pages load the library after this file.
    if (window.addEventListener) window.addEventListener("aivanta:supabase-ready", shareClient);
  }

  var host = String((window.location && window.location.hostname) || "").toLowerCase();
  var build = window.AIVANTA_BUILD_CONTEXT || null; // set by generated preview config file
  var isPreviewHost = /^deploy-preview-\d+--/.test(host) || /--[a-z0-9-]*\.netlify\.app$/.test(host);
  var isPreviewBuild = build === "deploy-preview" || build === "branch-deploy";
  var isProductionHost = PRODUCTION_HOSTS.indexOf(host) !== -1;
  var isLocalHost = LOCAL_HOSTS.indexOf(host) !== -1;
  var isLocalBuild = build === "development";

  // Local development (localhost / 127.0.0.1, or a build made with CONTEXT=dev)
  // never uses the production project. It uses the Staging project or a local
  // Supabase stack from the generated override, otherwise it fails closed.
  var localMode = !isPreviewHost && (isLocalHost || isLocalBuild);

  // Preview = Netlify preview/branch host, a build marked as preview, or any
  // host that is not a known production host and not local. Unknown hosts fail closed.
  var previewMode = isPreviewHost || isPreviewBuild || !(isProductionHost || isLocalHost);
  // A preview/branch host stays a preview even if other signals disagree.
  if (isPreviewHost) previewMode = true;

  if (!previewMode && !localMode) {
    use(PROD_URL, PROD_KEY);
    return;
  }

  if (localMode && !previewMode) {
    var localOverride = window.AIVANTA_SUPABASE_OVERRIDE;
    if (!isLocalBuild || !localOverride || !localOverride.url || !localOverride.key) {
      block("local development is not configured for the Staging or local Supabase project");
      return;
    }
    var localKey = String(localOverride.key).trim();
    if (refFromKey(localKey) === false) { block("invalid or privileged Supabase key"); return; }
    if (localOverride.local === true && isLocalSupabaseUrl(localOverride.url)) {
      use(String(localOverride.url).trim().replace(/\/$/, ""), localKey);
      return;
    }
    var localUrlRef = refFromUrl(localOverride.url);
    if (localUrlRef !== TEST_REF) { block("local development must use the Staging or local Supabase project"); return; }
    var localKeyRef = refFromKey(localKey);
    if (localKeyRef !== null && localKeyRef !== TEST_REF) { block("Supabase URL and key belong to different projects"); return; }
    use("https://" + TEST_REF + ".supabase.co", localKey);
    return;
  }

  var override = window.AIVANTA_SUPABASE_OVERRIDE;
  if (!override || !override.url || !override.key) {
    block("missing test Supabase URL or key");
    return;
  }
  var urlRef = refFromUrl(override.url);
  if (!urlRef) { block("invalid test Supabase URL"); return; }
  if (urlRef === PROD_REF) { block("production project is not allowed on previews"); return; }
  if (urlRef !== TEST_REF) { block("unexpected Supabase project"); return; }
  var keyRef = refFromKey(override.key);
  if (keyRef === false) { block("invalid or privileged Supabase key"); return; }
  if (keyRef !== null && keyRef !== urlRef) { block("Supabase URL and key belong to different projects"); return; }
  // A publishable key carries no project ref, so the build must also write an
  // explicit test project marker. Require it for every preview config.
  var marker = window.AIVANTA_TEST_PROJECT_REF;
  if (marker !== TEST_REF) { block("missing or wrong test project marker"); return; }
  if (override.projectRef !== TEST_REF) { block("Supabase project ref mismatch"); return; }
  use("https://" + TEST_REF + ".supabase.co", String(override.key).trim());
})();
