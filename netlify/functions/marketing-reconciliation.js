"use strict";

const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authenticate } = require("./_shared/aivanta");
const { sanitizeProviderErrorMessage } = require("./_shared/publish-error-sanitizer");

function clean(value, max = 500) {
  return String(value || "").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

async function membership(clientId, userId) {
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) + "&select=id,workspace_id,status&limit=1");
  const client = clients?.[0];
  if (!client || client.status !== "active") return null;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  return members?.[0]?.role ? client : null;
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  const auth = await authenticate(event);
  if (auth.error) return auth.error;
  const clientId = String(event.queryStringParameters?.client_id || "");
  if (!clientId) return json(400, { error: "client_id is required." });

  try {
    if (!(await membership(clientId, auth.user.id))) return json(404, { error: "Client not found or access denied." });
    const rows = await rest("marketing_publications?client_id=eq." + encodeURIComponent(clientId) +
      "&status=in.(review_required,failed)&select=id,post_id,social_account_id,platform,status,attempt_count,external_post_id,permalink,last_error_code,last_error_message,last_attempt_at,scheduled_at,updated_at&order=updated_at.desc&limit=100") || [];
    if (!rows.length) return json(200, { items: [], generated_at: new Date().toISOString(), read_only: true });

    const postIds = [...new Set(rows.map(row => row.post_id).filter(Boolean))];
    const accountIds = [...new Set(rows.map(row => row.social_account_id).filter(Boolean))];
    const publicationIds = rows.map(row => row.id);
    const inFilter = values => "in.(" + values.map(value => encodeURIComponent(value)).join(",") + ")";
    const [posts, accounts, attempts] = await Promise.all([
      postIds.length ? rest("marketing_posts?id=" + inFilter(postIds) + "&client_id=eq." + encodeURIComponent(clientId) + "&select=id,title,content_type&limit=100") : [],
      accountIds.length ? rest("social_accounts?id=" + inFilter(accountIds) + "&client_id=eq." + encodeURIComponent(clientId) + "&select=id,account_name,account_handle&limit=100") : [],
      rest("marketing_publication_attempts?publication_id=" + inFilter(publicationIds) +
        "&select=publication_id,attempt_number,outcome,error_code,error_message,external_post_id,permalink,started_at,finished_at&order=started_at.desc&limit=500")
    ]);
    const postById = new Map((posts || []).map(row => [row.id, row]));
    const accountById = new Map((accounts || []).map(row => [row.id, row]));
    const attemptsById = new Map();
    for (const attempt of attempts || []) {
      if (!attemptsById.has(attempt.publication_id)) attemptsById.set(attempt.publication_id, []);
      const list = attemptsById.get(attempt.publication_id);
      if (list.length < 10) list.push({
        attempt_number: Number(attempt.attempt_number || 0),
        outcome: clean(attempt.outcome, 30),
        error_code: clean(attempt.error_code, 100),
        error_message: sanitizeProviderErrorMessage(attempt.error_message),
        external_post_id: clean(attempt.external_post_id, 180),
        permalink: clean(attempt.permalink, 1000),
        started_at: attempt.started_at || null,
        finished_at: attempt.finished_at || null
      });
    }
    const items = rows.map(row => {
      const post = postById.get(row.post_id) || {};
      const account = accountById.get(row.social_account_id) || {};
      return {
        id: row.id,
        platform: clean(row.platform, 30),
        status: row.status,
        attempt_count: Number(row.attempt_count || 0),
        title: clean(post.title || "Untitled post", 180),
        content_type: clean(post.content_type, 30),
        account_name: clean(account.account_name || account.account_handle || "Connected account", 120),
        account_handle: clean(account.account_handle, 120),
        external_post_id: clean(row.external_post_id, 180),
        permalink: clean(row.permalink, 1000),
        error_code: clean(row.last_error_code, 100),
        error_message: sanitizeProviderErrorMessage(row.last_error_message),
        last_attempt_at: row.last_attempt_at || null,
        scheduled_at: row.scheduled_at || null,
        updated_at: row.updated_at || null,
        attempts: attemptsById.get(row.id) || []
      };
    });
    return json(200, { items, generated_at: new Date().toISOString(), read_only: true });
  } catch (error) {
    console.error("Marketing reconciliation lookup failed:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? clean(error.message, 220) : "Publishing issues could not be loaded."
    });
  }
};

exports.__test = Object.freeze({ clean });
exports.handler = withRuntimeGuard(exports.handler);
