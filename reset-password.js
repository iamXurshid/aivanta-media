(() => {
  const { createClient } = window.supabase;
  const db = createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY);
  const onboarding = window.AIVANTA_MARKETING_ONBOARDING;
  const $ = (id) => document.getElementById(id);

  function setMsg(id, text, isError = false) {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("error", Boolean(isError));
  }

  function showUpdatePanel() {
    if ($("request-panel")) $("request-panel").hidden = true;
    if ($("update-panel")) $("update-panel").hidden = false;
  }

  function showRequestPanel() {
    if ($("request-panel")) $("request-panel").hidden = false;
    if ($("update-panel")) $("update-panel").hidden = true;
  }

  function hasRecoveryHash() {
    const hash = String(window.location.hash || "");
    const search = String(window.location.search || "");
    return /type=recovery/i.test(hash) || /type=recovery/i.test(search) || /code=/i.test(search);
  }

  db.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
      showUpdatePanel();
      setMsg("update-msg", "Recovery link verified. Enter your new password below.");
    }
  });

  async function init() {
    if (hasRecoveryHash()) {
      showUpdatePanel();
      setMsg("update-msg", "Verifying recovery link…");
    }
    const { data, error } = await db.auth.getSession();
    if (error) {
      showRequestPanel();
      setMsg("request-msg", error.message || "Recovery link is invalid or expired. Request a new link.", true);
      return;
    }
    if (data?.session && hasRecoveryHash()) {
      showUpdatePanel();
      setMsg("update-msg", "Recovery link verified. Enter your new password below.");
    } else if (!hasRecoveryHash()) {
      showRequestPanel();
    }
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
      const { error } = await db.auth.updateUser({ password: nextPassword });
      if (error) throw error;
      setMsg("update-msg", "Password updated successfully. You can now continue to AIVANTA.");
      if ($("done-links")) $("done-links").hidden = false;
      $("update-form").reset();
    } catch (error) {
      setMsg("update-msg", error.message || "Could not update password. Your recovery link may have expired.", true);
    } finally {
      btn.disabled = false;
    }
  });

  init();
})();
