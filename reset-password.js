(() => {
  const { createClient } = window.supabase;
  const db = createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY);
  const onboarding = window.AIVANTA_MARKETING_ONBOARDING;
  const $ = (id) => document.getElementById(id);
  const VERIFY_TIMEOUT_MS = 10000;

  // Recovery state is separate from the session check:
  //  - "recoveryConfirmed" is set only by a recovery marker in the URL (type=recovery)
  //    or by the PASSWORD_RECOVERY auth event. A bare ?code= is NOT treated as recovery,
  //    because signup/email-confirmation callbacks also arrive with ?code=.
  //  - the new-password form is enabled only when recovery is confirmed AND a session exists.
  let recoveryConfirmed = false;
  let recoveryReady = false;
  let settled = false;
  let verifyTimer = null;

  function setMsg(id, text, isError = false) {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("error", Boolean(isError));
  }

  function setFormEnabled(enabled) {
    const form = $("update-form");
    if (!form) return;
    form.hidden = !enabled;
    for (const el of form.querySelectorAll("input,button")) el.disabled = !enabled;
  }

  function showUpdatePanel() {
    if ($("request-panel")) $("request-panel").hidden = true;
    if ($("update-panel")) $("update-panel").hidden = false;
  }

  function showRequestPanel() {
    if ($("request-panel")) $("request-panel").hidden = false;
    if ($("update-panel")) $("update-panel").hidden = true;
  }

  function readUrlParams() {
    const hash = String(window.location.hash || "").replace(/^#/, "");
    const search = String(window.location.search || "").replace(/^\?/, "");
    const h = new URLSearchParams(hash);
    const s = new URLSearchParams(search);
    const get = (k) => h.get(k) || s.get(k) || "";
    return {
      error: get("error"),
      errorCode: get("error_code"),
      errorDescription: get("error_description"),
      type: get("type").toLowerCase(),
      hasCode: s.has("code"),
    };
  }

  function clearVerifyTimer() {
    if (verifyTimer) { clearTimeout(verifyTimer); verifyTimer = null; }
  }

  function showLinkError(message) {
    settled = true;
    recoveryReady = false;
    clearVerifyTimer();
    setFormEnabled(false);
    showRequestPanel();
    setMsg("update-msg", "");
    setMsg("request-msg", message, true);
  }

  function linkErrorMessage(p) {
    const code = String(p.errorCode || "").toLowerCase();
    const desc = String(p.errorDescription || "").toLowerCase();
    if (code === "otp_expired" || /expired/.test(desc)) {
      return "This password recovery link has expired. Request a new link below.";
    }
    return "This password recovery link is invalid or has already been used. Request a new link below.";
  }

  function markVerified() {
    if (settled && !recoveryReady) return;
    settled = true;
    recoveryReady = true;
    clearVerifyTimer();
    showUpdatePanel();
    setFormEnabled(true);
    setMsg("update-msg", "Recovery link verified. Enter your new password below.");
  }

  function startVerifying() {
    showUpdatePanel();
    setFormEnabled(false);
    setMsg("update-msg", "Verifying recovery link…");
    clearVerifyTimer();
    verifyTimer = setTimeout(() => {
      if (!settled) {
        showLinkError("We could not verify this password recovery link. It may be invalid, expired, or already used. Request a new link below.");
      }
    }, VERIFY_TIMEOUT_MS);
  }

  db.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      recoveryConfirmed = true;
      if (session || recoveryReady) markVerified();
      else if (!settled) startVerifying();
    }
  });

  async function init() {
    const p = readUrlParams();

    // 1. Link errors returned by Supabase Auth (expired, invalid, already used).
    if (p.error || p.errorCode) {
      showLinkError(linkErrorMessage(p));
      return;
    }

    // 2. Recovery marker handling (separate from the session check).
    const looksLikeRecovery = p.type === "recovery";
    if (p.type && p.type !== "recovery") {
      // e.g. signup / magic-link / invite callback that landed here: not a recovery flow.
      showRequestPanel();
      return;
    }
    if (looksLikeRecovery) {
      recoveryConfirmed = true;
      startVerifying();
    }

    // 3. Session check.
    let session = null;
    try {
      const { data, error } = await db.auth.getSession();
      if (error) {
        if (recoveryConfirmed || p.hasCode) showLinkError(linkErrorMessage({ errorDescription: error.message }));
        else showRequestPanel();
        return;
      }
      session = data?.session || null;
    } catch (error) {
      if (recoveryConfirmed || p.hasCode) showLinkError("We could not verify this password recovery link. Request a new link below.");
      else showRequestPanel();
      return;
    }

    if (recoveryReady) return; // PASSWORD_RECOVERY already handled it.

    if (recoveryConfirmed) {
      if (session) markVerified();
      else if (!settled) {
        showLinkError("This password recovery link is invalid, expired, or has already been used. Request a new link below.");
      }
      return;
    }

    if (p.hasCode) {
      // A code without type=recovery and without a PASSWORD_RECOVERY event is not a recovery flow.
      showRequestPanel();
      setMsg("request-msg", "This link is not a password recovery link. To reset your password, request a new link below.");
      return;
    }

    showRequestPanel();
  }

  $("request-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const btn = $("request-submit");
    btn.disabled = true;
    setMsg("request-msg", "Sending password reset email…");
    try {
      await onboarding.resetPassword(db, $("reset-email").value);
      setMsg("request-msg", "Password reset link sent. Check your inbox and open the link to set a new password.");
    } catch (error) {
      setMsg("request-msg", error.message || "Could not send password reset email.", true);
    } finally {
      btn.disabled = false;
    }
  });

  $("update-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!recoveryReady) {
      showLinkError("Open the password recovery link from your email before setting a new password.");
      return;
    }
    const nextPassword = $("new-password").value;
    const confirmPassword = $("confirm-password").value;
    if (nextPassword.length < 8) {
      return setMsg("update-msg", "Password must be at least 8 characters.", true);
    }
    if (nextPassword !== confirmPassword) {
      return setMsg("update-msg", "Passwords do not match.", true);
    }
    const btn = $("update-submit");
    btn.disabled = true;
    setMsg("update-msg", "Updating password…");
    try {
      const { data: s } = await db.auth.getSession();
      if (!s?.session) {
        showLinkError("Your recovery session has ended. Request a new password recovery link below.");
        return;
      }
      const { error } = await db.auth.updateUser({ password: nextPassword });
      if (error) throw error;
      recoveryReady = false;
      setFormEnabled(false);
      $("update-form").reset();
      setMsg("update-msg", "Password updated successfully. You can now continue to AIVANTA.");
      if ($("done-links")) $("done-links").hidden = false;
    } catch (error) {
      setMsg("update-msg", error.message || "Could not update password. Your recovery link may have expired.", true);
    } finally {
      if (recoveryReady) btn.disabled = false;
    }
  });

  init();
})();
