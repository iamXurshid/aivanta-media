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
  function authHeaders() { return {Authorization:"Bearer " + session.access_token}; }
  async function load() {
    message("ba-message", "Loading verified payment records…");
    const params = new URLSearchParams();
    for (const [key, id] of [["provider","ba-provider"],["status","ba-status"],["from","ba-from"],["to","ba-to"],["q","ba-search"]]) {
      const value = $(id).value.trim(); if (value) params.set(key, key === "from" ? value + "T00:00:00.000Z" : key === "to" ? value + "T23:59:59.999Z" : value);
    }
    const response = await fetch("/.netlify/functions/admin-billing-reconciliation?" + params.toString(), {headers:authHeaders()});
    const data = await response.json().catch(() => ({}));
    if (response.status === 403) throw new Error("This account is not listed as an AIVANTA administrator.");
    if (!response.ok) throw new Error(data.error || "Could not load billing records.");
    for (const key of ["pending","paid","failed","expired","needs_attention"]) $(key === "needs_attention" ? "ba-review" : "ba-" + key).textContent = data.summary?.[key] ?? 0;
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
    message("ba-message", "Records loaded. This dashboard is read-only; it never marks a payment as paid or issues a refund.");
  }
  async function showSession() {
    const {data,error} = await db.auth.getSession();
    if (error) throw error;
    session = data.session;
    $("ba-login").hidden = Boolean(session);
    $("ba-app").hidden = !session;
    $("ba-logout").hidden = !session;
    if (session) {
      try { await load(); }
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
  showSession().catch(error => message("ba-login-msg", error.message || "Billing dashboard could not start.", true));
})();
