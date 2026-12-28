/* AIVANTA Wave 2: Unified Loading/Empty/Error/Success States + Central Asia Currency Bar */
(function () {
  "use strict";

  const FX_RATES = {
    USD: { symbol: "$", rate: 1, label: "USD ($)" },
    UZS: { symbol: "so'm", rate: 12950, label: "UZS (O'zbekiston so'mi)" },
    KZT: { symbol: "₸", rate: 515, label: "KZT (Qozog'iston tengesi)" },
    KGS: { symbol: "с", rate: 87, label: "KGS (Qirg'iziston somi)" },
    TJS: { symbol: "SM", rate: 10.9, label: "TJS (Tojikiston somonisi)" },
    TMT: { symbol: "m", rate: 3.5, label: "TMT (Turkmaniston manati)" }
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function renderState(type, title, message) {
    const cls = "av-state-box av-state-" + type;
    const role = type === "error" ? "alert" : "status";
    const icon = type === "loading" ? '<span class="av-spinner" aria-hidden="true"></span>' : "";
    return '<div class="' + cls + '" role="' + role + '">' + icon +
      '<div><strong>' + esc(title) + '</strong>' + (message ? '<p>' + esc(message) + '</p>' : '') + '</div></div>';
  }

  function formatCurrency(usdAmount, code) {
    const c = FX_RATES[code] ? code : "UZS";
    const info = FX_RATES[c];
    const val = Number(usdAmount || 0) * info.rate;
    const formatted = Math.round(val).toLocaleString("en-US");
    return c === "USD" ? "$" + formatted : formatted + " " + info.symbol;
  }

  function mountBillingCurrencyBar() {
    const path = (window.location && window.location.pathname) || "";
    if (!/\/(plans|pricing|subscription|checkout|billing|upgrade)\.html$/i.test(path)) return;
    const main = document.querySelector("main");
    if (!main || document.getElementById("av-currency-bar")) return;

    const saved = (function () {
      try { return localStorage.getItem("aivanta_display_currency") || "UZS"; } catch (_) { return "UZS"; }
    })();

    const bar = document.createElement("div");
    bar.id = "av-currency-bar";
    bar.className = "av-currency-bar";
    bar.innerHTML =
      '<div><strong>Markaziy Osiyo valyutasi / Display Currency</strong>' +
      '<div style="font-size:12.5px;color:#b8b6d4">Orientir narxlar ko&#39;rsatkichi (Click, Payme, Uzum, Kaspi, Stripe qo&#39;llab-quvvatlash rejasi)</div></div>' +
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
      '<label for="av-currency-select" style="font-size:12.5px;color:#d6d4ec">Valyuta:</label>' +
      '<select id="av-currency-select" aria-label="Display currency">' +
      Object.keys(FX_RATES).map(function (k) {
        return '<option value="' + k + '"' + (k === saved ? " selected" : "") + '>' + esc(FX_RATES[k].label) + '</option>';
      }).join("") +
      '</select>' +
      '<span id="av-currency-sample" class="av-pill">' + esc(formatCurrency(29, saved)) + ' / mo</span>' +
      '</div>';

    main.insertBefore(bar, main.firstChild);
    const sel = document.getElementById("av-currency-select");
    const sample = document.getElementById("av-currency-sample");
    if (sel && sample) {
      sel.addEventListener("change", function () {
        const code = sel.value;
        try { localStorage.setItem("aivanta_display_currency", code); } catch (_) {}
        sample.textContent = formatCurrency(29, code) + " / mo";
      });
    }
  }

  window.AivantaUIStates = {
    FX_RATES: FX_RATES,
    formatCurrency: formatCurrency,
    loading: function (title, msg) { return renderState("loading", title || "Yuklanmoqda...", msg || ""); },
    empty: function (title, msg) { return renderState("empty", title || "Hozircha ma'lumot yo'q", msg || ""); },
    error: function (title, msg) { return renderState("error", title || "Xatolik yuz berdi", msg || ""); },
    success: function (title, msg) { return renderState("success", title || "Muvaffaqiyatli bajarildi", msg || ""); }
  };

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", mountBillingCurrencyBar);
  }
})();
