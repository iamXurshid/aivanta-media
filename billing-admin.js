(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const db = window.supabase.createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY);
  let session = null;
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  function message(id, value, error = false) { $(id).textContent = value; $(id).classList.toggle("error", error); }
  function money(minor, currency) {
    return new Intl.NumberFormat(currency === "uzs" ? "uz-UZ" : "en-US", {style:"currency",currency:String(currency).toUpperCase(),maximumFractionDigits:currency === "uzs" ? 0 : 2}).format(Number(minor) / 100);
  }
  function date(value) { return value ? new Date(value).toLocaleString() : "—"; }
  function authHeaders(json = false) {
    return {Authorization:"Bearer " + session.access_token, ...(json ? {"Content-Type":"application/json"} : {})};
  }
  function renderIncidents(incidents) {
    const body = $("ba-incidents");
    body.replaceChildren();
    for (const incident of incidents || []) {
      const tr = document.createElement("tr");
      const evidence = JSON.stringify(incident.evidence || {});
      tr.innerHTML =
        '<td><strong>' + escapeHtml(incident.order_code) + '</strong><div class="ba-detail">' + escapeHtml(incident.provider) + '</div><div class="ba-detail">' + escapeHtml(incident.workspace_id) + '</div></td>' +
        '<td><strong>' + escapeHtml(incident.issue_code.replaceAll("_", " ")) + '</strong><div class="ba-detail">' + escapeHtml(incident.summary) + '</div></td>' +
        '<td><span class="ba-pill ' + (incident.severity === "critical" ? "review" : "") + '">' + escapeHtml(incident.severity) + '</span></td>' +
        '<td><span class="ba-pill">' + escapeHtml(incident.status) + '</span></td>' +
        '<td>' + escapeHtml(date(incident.first_seen_at)) + '<div class="ba-detail">Last seen: ' + escapeHtml(date(incident.last_seen_at)) + '</div></td>' +
        '<td><code>' + escapeHtml(evidence) + '</code></td>';
      body.appendChild(tr);
    }
    if (!incidents?.length) body.innerHTML = '<tr><td colspan="6" class="ba-empty">No persisted findings. Run a scan to check recent orders.</td></tr>';
    $("ba-incident-count").textContent = (incidents || []).filter(item => item.status !== "resolved").length + " open / acknowledged findings · " + (incidents || []).length + " shown";
  }
  async function load() {
    message("ba-message", "Loading verified payment records…");
    const params = new URLSearchParams();
    for (const [key, id] of [["provider","ba-provider"],["status","ba-status"],["from","ba-from"],["to","ba-to"],["q","ba-search"]]) {
      const value = $(id).value.trim();
      if (value) params.set(key, key === "from" ? value + "T00:00:00.000Z" : key === "to" ? value + "T23:59:59.999Z" : value);
    }
    const response = await fetch("/.netlify/functions/admin-billing-reconciliation?" + params.toString(), {headers:authHeaders()});
    const data = await response.json().catch(() => ({}));
    if (response.status === 403) throw new Error("This account is not listed as an AIVANTA administrator.");
    if (!response.ok) throw new Error(data.error || "Could not load billing records.");
    for (const key of ["pending","paid","failed","expired","needs_attention"]) $("ba-" + (key === "needs_attention" ? "review" : key)).textContent = data.summary?.[key] ?? 0;
    const body = $("ba-orders");
    body.replaceChildren();
    for (const order of data.orders || []) {
      const tr = document.createElement("tr");
      const tx = (order.provider_transactions || []).map(item => {
        const state = item.state === 2 ? "performed" : item.state === 1 ? "prepared" : "cancelled";
        return '<div><code>' + escapeHtml(item.transaction_id) + '</code><div class="ba-detail">' + state + (item.reason == null ? "" : " · reason " + escapeHtml(item.reason)) + '</div></div>';
      }).join("") || '<span class="ba-detail">No provider transaction</span>';
      const review = order.reconciliation?.needs_attention
        ? '<span class="ba-pill review">Review</span><div class="ba-detail">' + escapeHtml(order.reconciliation.reason || "Manual review required") + '</div>'
        : '<span class="ba-pill">No flag</span>';
      tr.innerHTML =
        '<td><strong>' + escapeHtml(order.order_code) + '</strong><div class="ba-detail">' + escapeHtml(order.workspace_name) + '</div><div class="ba-detail">' + escapeHtml(order.workspace_id) + '</div><div class="ba-detail">' + escapeHtml(order.plan_id) + '</div></td>' +
        '<td>' + escapeHtml(order.provider) + '</td><td><strong>' + escapeHtml(money(order.amount_minor, order.currency)) + '</strong></td>' +
        '<td><span class="ba-pill ' + (order.status === "paid" ? "paid" : "") + '">' + escapeHtml(order.status) + '</span></td>' +
        '<td>' + tx + '</td><td>' + escapeHtml(date(order.created_at)) + '<div class="ba-detail">Paid: ' + escapeHtml(date(order.paid_at)) + '</div></td><td>' + review + '</td>';
      body.appendChild(tr);
    }
    if (!data.orders?.length) body.innerHTML = '<tr><td colspan="7" class="ba-empty">No payment orders match these filters.</td></tr>';
    $("ba-count").textContent = (data.count || 0) + " orders returned" + (data.truncated ? " · showing latest 100" : "");
    $("ba-generated").textContent = "Updated " + date(data.generated_at);
    renderIncidents(data.incidents || []);
    message("ba-message", "Records loaded. Reconciliation findings are review tasks only; payment state is never changed by this dashboard.");
  }
  async function runScan() {
    const button = $("ba-scan");
    button.disabled = true;
    button.textContent = "Scanning…";
    message("ba-message", "Comparing recent AIVANTA orders with provider transaction and billing-event records…");
    try {
      const response = await fetch("/.netlify/functions/admin-billing-reconciliation", {
        method:"POST", headers:authHeaders(true), body:JSON.stringify({action:"scan"})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Reconciliation scan failed.");
      const scan = data.scan || {};
      await load();
      message("ba-message", "Scan complete: " + scan.scanned_orders + " orders checked, " + scan.findings + " findings detected. No payment or subscription state was changed.");
    } catch (error) {
      message("ba-message", error.message || "Reconciliation scan failed.", true);
    } finally {
      button.disabled = false;
      button.textContent = "Run reconciliation scan";
    }
  }
  async function loadStatementRows() {
    const response = await fetch("/.netlify/functions/admin-payment-statement-import", {headers:authHeaders()});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not load imported statements.");
    const body = $("ba-statement-rows");
    body.replaceChildren();
    for (const item of data.rows || []) {
      const tr = document.createElement("tr");
      tr.innerHTML =
        '<td><code>' + escapeHtml(item.external_transaction_id) + '</code></td>' +
        '<td><strong>' + escapeHtml(item.order_code) + '</strong></td>' +
        '<td>' + escapeHtml(item.provider) + '</td>' +
        '<td>' + escapeHtml(item.amount_minor + " " + item.currency.toUpperCase() + " minor units") + '</td>' +
        '<td><span class="ba-pill">' + escapeHtml(item.provider_status) + '</span></td>' +
        '<td><span class="ba-pill ' + (item.match_status === "matched" ? "paid" : "review") + '">' + escapeHtml(item.match_status.replaceAll("_", " ")) + '</span></td>' +
        '<td>' + escapeHtml(date(item.occurred_at)) + '</td>';
      body.appendChild(tr);
    }
    if (!data.rows?.length) body.innerHTML = '<tr><td colspan="7" class="ba-empty">No statement transactions imported yet.</td></tr>';
    $("ba-statement-count").textContent = (data.rows || []).length + " statement rows loaded";
  }

  async function syncClick() {
    const button = $("ba-click-sync");
    button.disabled = true;
    button.textContent = "Syncing…";
    message("ba-statement-result", "Checking recent Click Merchant payment statuses against AIVANTA orders…");
    try {
      const response = await fetch("/.netlify/functions/admin-payment-statement-import", {
        method:"POST", headers:authHeaders(true), body:JSON.stringify({action:"sync_click"})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Click status sync failed.");
      await loadStatementRows();
      const counts = data.match_counts || {};
      message("ba-statement-result",
        "Click checked: " + data.transactions_checked + "; synced: " + data.rows_synced +
        "; matched: " + (counts.matched || 0) + "; unmatched: " + (counts.unmatched || 0) +
        "; amount mismatch: " + (counts.amount_mismatch || 0) +
        "; API errors: " + (data.errors || []).length +
        ". No payment or subscription state was changed.");
    } catch (error) {
      message("ba-statement-result", error.message || "Click status sync failed.", true);
    } finally {
      button.disabled = false;
      button.textContent = "Sync Click";
    }
  }

  async function syncStripe() {
    const button = $("ba-stripe-sync");
    button.disabled = true;
    button.textContent = "Syncing…";
    message("ba-statement-result", "Reading recent Stripe Checkout Sessions and comparing them with AIVANTA orders…");
    try {
      const response = await fetch("/.netlify/functions/admin-payment-statement-import", {
        method:"POST", headers:authHeaders(true), body:JSON.stringify({action:"sync_stripe"})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Stripe status sync failed.");
      await loadStatementRows();
      const counts = data.match_counts || {};
      message("ba-statement-result",
        "Stripe checked: " + data.orders_checked + "; synced: " + data.rows_synced +
        "; matched: " + (counts.matched || 0) + "; unmatched: " + (counts.unmatched || 0) +
        "; amount mismatch: " + (counts.amount_mismatch || 0) +
        "; currency mismatch: " + (counts.currency_mismatch || 0) +
        "; API errors: " + (data.errors || []).length +
        ". No payment or subscription state was changed.");
    } catch (error) {
      message("ba-statement-result", error.message || "Stripe status sync failed.", true);
    } finally {
      button.disabled = false;
      button.textContent = "Sync Stripe";
    }
  }
  async function importStatement() {
    const button = $("ba-statement-import");
    const file = $("ba-statement-file").files?.[0];
    if (!file) { message("ba-statement-result", "Choose a CSV file first.", true); return; }
    if (file.size > 1024 * 1024) { message("ba-statement-result", "CSV must be 1 MB or smaller.", true); return; }
    button.disabled = true;
    button.textContent = "Importing…";
    message("ba-statement-result", "Validating statement rows and comparing them with AIVANTA orders…");
    try {
      const csv = await file.text();
      const response = await fetch("/.netlify/functions/admin-payment-statement-import", {
        method:"POST", headers:authHeaders(true),
        body:JSON.stringify({provider:$("ba-statement-provider").value,csv})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Statement import failed.");
      const counts = data.match_counts || {};
      await loadStatementRows();
      message("ba-statement-result",
        data.rows_inserted + " new rows imported; " + data.duplicates_skipped + " duplicates skipped. " +
        "Matched: " + (counts.matched || 0) + ", unmatched: " + (counts.unmatched || 0) +
        ", amount mismatch: " + (counts.amount_mismatch || 0) +
        ", currency mismatch: " + (counts.currency_mismatch || 0) +
        ", provider mismatch: " + (counts.provider_mismatch || 0) +
        ". No payment or subscription state was changed.");
    } catch (error) {
      message("ba-statement-result", error.message || "Statement import failed.", true);
    } finally {
      button.disabled = false;
      button.textContent = "Import & compare";
    }
  }
  async function showSession() {
    const {data,error} = await db.auth.getSession();
    if (error) throw error;
    session = data.session;
    $("ba-login").hidden = Boolean(session);
    $("ba-app").hidden = !session;
    document.documentElement.classList.add("aivanta-auth-ready");
    $("ba-logout").hidden = !session;
    if (session) {
      try { await load(); await loadStatementRows(); }
      catch (error) { message("ba-message", error.message, true); }
    }
  }
  $("ba-login-form").addEventListener("submit", async event => {
    event.preventDefault(); message("ba-login-msg", "Signing in…");
    const {error} = await db.auth.signInWithPassword({email:$("ba-email").value.trim(),password:$("ba-password").value});
    if (error) { message("ba-login-msg", error.message, true); return; }
    await showSession();
  });
  $("ba-logout").addEventListener("click", async () => { await db.auth.signOut(); session = null; await showSession(); });
  $("ba-filters").addEventListener("submit", async event => { event.preventDefault(); try { await load(); } catch (error) { message("ba-message", error.message, true); } });
  $("ba-refresh").addEventListener("click", async () => { try { await load(); } catch (error) { message("ba-message", error.message, true); } });
  $("ba-scan").addEventListener("click", runScan);
  $("ba-statement-import").addEventListener("click", importStatement);
  $("ba-stripe-sync").addEventListener("click", syncStripe);
  $("ba-click-sync").addEventListener("click", syncClick);
  $("ba-statement-refresh").addEventListener("click", () => loadStatementRows().catch(error => message("ba-statement-result", error.message, true)));
  showSession().catch(error => { document.documentElement.classList.add("aivanta-auth-ready"); message("ba-login-msg", error.message || "Billing dashboard could not start.", true); });
})();
