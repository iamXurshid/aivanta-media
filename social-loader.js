// Keep the login/create-account switch usable even while the Supabase SDK is loading.
    document.addEventListener('click', function(event) {
      const tab = event.target.closest('[data-auth-mode]');
      if (!tab) return;
      const mode = tab.dataset.authMode;
      document.querySelectorAll('[data-auth-mode]').forEach(function(item) {
        item.classList.toggle('active', item.dataset.authMode === mode);
      });
      const name = document.getElementById('displayNameWrap');
      const submit = document.getElementById('authSubmit');
      if (name) name.hidden = mode !== 'signup';
      if (submit) submit.textContent = mode === 'signup' ? 'Create account' : 'Log in';
      const status = document.getElementById('authMessage');
      if (status) status.textContent = '';
    });
    // Prevent a native form navigation if the app bundle has not attached yet.
    // The app's own submit listener still receives the event and performs Supabase auth.
    document.getElementById('authForm').addEventListener('submit', function(event) {
      event.preventDefault();
      if (!window.__aivantaSocialReady) {
        const status = document.getElementById('authMessage');
        if (status) status.textContent = 'Supabase is still loading. Please wait a moment; if this message remains, the SDK could not be loaded.';
      }
    }, true);
    // Surface startup failures instead of leaving the auth form stuck.
    window.__aivantaSocialStartupError = null;
    window.addEventListener('error', function(event) {
      if (!window.__aivantaSocialReady && event) {
        const detail = [event.message || 'Script execution error', event.filename || '', event.lineno ? 'line ' + event.lineno : ''].filter(Boolean).join(' — ');
        window.__aivantaSocialStartupError = detail;
        const status = document.getElementById('authMessage');
        if (status) status.textContent = 'AIVANTA JavaScript error: ' + detail;
      }
    });
    window.addEventListener('unhandledrejection', function(event) {
      if (!window.__aivantaSocialReady) {
        const reason = event.reason && (event.reason.message || String(event.reason)) || 'Unknown promise error';
        window.__aivantaSocialStartupError = 'Promise rejection: ' + reason;
        const status = document.getElementById('authMessage');
        if (status) status.textContent = 'AIVANTA startup error: ' + window.__aivantaSocialStartupError;
      }
    });
    (function loadSocialApp() {
      // Use the documented UMD entry first, then pinned UMD file URLs as fallbacks.
      const sources = [
        'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
        'https://unpkg.com/@supabase/supabase-js@2',
        'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.110.0/dist/umd/supabase.js',
        'https://unpkg.com/@supabase/supabase-js@2.110.0/dist/umd/supabase.js'
      ];
      function loadApp() {
        const app = document.createElement('script');
        app.src = 'social.js?v=20261217-authfix3';
        app.onload = function() {
          if (!window.__aivantaSocialReady) {
            const status = document.getElementById('authMessage');
            if (status && !window.__aivantaSocialStartupError) {
              status.textContent = 'Social app loaded but stopped before auth setup. Check the JavaScript startup error.';
            }
          }
        };
        app.onerror = function() {
          const status = document.getElementById('authMessage');
          if (status) status.textContent = 'Could not load social.js from this site. Please contact support.';
        };
        document.body.appendChild(app);
      }
      function loadSdk(index) {
        if (index >= sources.length) {
          const status = document.getElementById('authMessage');
          if (status) status.textContent = 'Could not load Supabase SDK from either CDN. Try another network or disable content blockers.';
          return;
        }
        const sdk = document.createElement('script');
        sdk.src = sources[index];
        sdk.crossOrigin = 'anonymous';
        sdk.onload = function() {
          if (window.supabase && typeof window.supabase.createClient === 'function') {
            window.dispatchEvent(new Event("aivanta:supabase-ready"));
            loadApp();
          } else {
            sdk.remove();
            loadSdk(index + 1);
          }
        };
        sdk.onerror = function() {
          sdk.remove();
          loadSdk(index + 1);
        };
        document.head.appendChild(sdk);
      }
      loadSdk(0);
    })();
