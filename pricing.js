/* Plan pages: waitlist while online payment is closed, and prices in so'm when the rate is configured. */
(() => {
  "use strict";
  const ENDPOINT = "/.netlify/functions/plan-waitlist";
  const t = (key, vars) => window.AIVANTA_I18N?.t?.(key, vars)
    || Object.entries(vars || {}).reduce((text, [name, value]) => text.replace("{" + name + "}", value), key);
  const lang = () => window.AIVANTA_I18N?.getLanguage?.() || "uz";
  const NAMES = { starter: "Starter", growth: "Growth", business: "Business" };
  let paymentsOpen = false;
  let rate = null;
  let dialog = null;

  function showPrices() {
    document.querySelectorAll("[data-usd]").forEach(price => {
      let line = price.parentElement.querySelector(".price-uzs");
      if (!rate) { line?.remove(); return; }
      if (!line) {
        line = document.createElement("p");
        line.className = "price-uzs";
        line.setAttribute("data-no-translate", "");
        price.after(line);
      }
      const sum = Math.round(Number(price.dataset.usd) * rate / 1000) * 1000;
      line.textContent = "≈ " + t("{n} so‘m / month", { n: String(sum).replace(/\B(?=(\d{3})+(?!\d))/g, " ") });
    });
  }

  function showButtons() {
    document.querySelectorAll("a[data-plan]").forEach(link => {
      link.textContent = paymentsOpen ? "Choose " + NAMES[link.dataset.plan] : "Join the waitlist";
    });
  }

  function buildDialog() {
    dialog = document.createElement("dialog");
    dialog.className = "waitlist";
    dialog.setAttribute("aria-labelledby", "waitlist-title");
    dialog.innerHTML =
      '<button type="button" class="waitlist-close" aria-label="Close">✕</button>' +
      '<h2 id="waitlist-title">Join the waitlist</h2>' +
      '<p>Online payment is not open yet. Leave your email and we will write to you when it opens. You can use the Free plan until then.</p>' +
      '<form novalidate><label>Plan<select name="plan"><option value="starter">Starter · $49</option><option value="growth">Growth · $99</option><option value="business">Business · $249</option></select></label>' +
      '<label>Email<input name="email" type="email" autocomplete="email" maxlength="254" required placeholder="you@company.com"></label>' +
      '<button type="submit" class="btn primary">Join the waitlist</button>' +
      '<p class="waitlist-note">We use your email only for this message.</p><p class="waitlist-status" role="status" aria-live="polite"></p></form>';
    document.body.append(dialog);
    const form = dialog.querySelector("form");
    const status = dialog.querySelector(".waitlist-status");
    dialog.querySelector(".waitlist-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const email = form.elements.email.value.trim();
      const button = form.querySelector("button[type=submit]");
      status.className = "waitlist-status";
      if (!form.elements.email.checkValidity() || !email) {
        status.classList.add("is-error");
        status.textContent = "Enter a valid email address.";
        form.elements.email.focus();
        return;
      }
      button.disabled = true;
      status.textContent = "Saving…";
      try {
        const response = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, plan_id: form.elements.plan.value, locale: lang() })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Could not add you to the list. Please try again later.");
        status.classList.add("is-success");
        status.textContent = payload.message;
        form.elements.email.value = "";
      } catch (error) {
        status.classList.add("is-error");
        status.textContent = error.message === "Failed to fetch" ? "Could not add you to the list. Please try again later." : error.message;
      } finally {
        button.disabled = false;
      }
    });
  }

  function openWaitlist(plan) {
    if (!dialog) buildDialog();
    dialog.querySelector("select").value = NAMES[plan] ? plan : "starter";
    dialog.querySelector(".waitlist-status").textContent = "";
    dialog.showModal();
  }

  document.addEventListener("click", event => {
    const link = event.target.closest?.("a[data-plan]");
    if (!link || paymentsOpen || !window.HTMLDialogElement) return;
    event.preventDefault();
    openWaitlist(link.dataset.plan);
  });
  window.addEventListener("aivanta:languagechange", showPrices);

  const wanted = new URLSearchParams(location.search).get("join");
  fetch(ENDPOINT).then(response => response.ok ? response.json() : null).then(info => {
    paymentsOpen = Boolean(info?.payments_open);
    rate = Number(info?.usd_uzs) > 0 ? Number(info.usd_uzs) : null;
  }).catch(() => {}).finally(() => {
    showButtons();
    showPrices();
    if (wanted && !paymentsOpen && window.HTMLDialogElement) openWaitlist(wanted);
  });
})();
