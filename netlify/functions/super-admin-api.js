"use strict";

const { rest } = require("./_shared/aivanta");
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { PLANS, PLAN_ORDER, LIVE_PAYMENTS_ENABLED, getPlan } = require("./_shared/billing-plans");
const {
  noStoreJson,
  requireSuperAdmin,
  writeSuperAdminAudit,
  classifyPresence,
  getAuthorizedSuperAdminEmail,
  getSessionMaxAgeSeconds
} = require("./_shared/super-admin-auth");
const { computeFinancialReport, minorToMajor, round2, round6 } = require("./_shared/super-admin-finance");

async function safeRest(restFn, path, fallback = []) {
  try {
    const data = await restFn(path);
    return { ok: true, data: Array.isArray(data) ? data : (data ?? fallback), error: null };
  } catch (err) {
    return { ok: false, data: fallback, error: err?.message || "Query unavailable" };
  }
}

async function defaultFetchAuthUsers(page = 1, perPage = 200) {
  const baseUrl = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const response = await fetch(
    baseUrl + "/auth/v1/admin/users?page=" + encodeURIComponent(page) + "&per_page=" + encodeURIComponent(perPage),
    {
      headers: {
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey
      }
    }
  );
  if (!response.ok) return { ok: false, users: [], error: "Auth admin users query failed (" + response.status + ")" };
  const data = await response.json();
  return { ok: true, users: Array.isArray(data?.users) ? data.users : (Array.isArray(data) ? data : []), error: null };
}

async function defaultUpdateAuthUser(userId, patch) {
  const baseUrl = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const response = await fetch(baseUrl + "/auth/v1/admin/users/" + encodeURIComponent(userId), {
    method: "PUT",
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(patch)
  });
  if (!response.ok) {
    const txt = await response.text();
    throw new Error("Auth user update failed (" + response.status + "): " + txt.slice(0, 120));
  }
  return await response.json();
}

async function fetchAllAuthUsers(fetchAuthUsersFn, maxPages = 50) {
  const all = [];
  for (let p = 1; p <= maxPages; p++) {
    const res = await fetchAuthUsersFn(p, 200);
    if (!res?.ok) return { ok: false, users: all, truncated: false, error: res?.error || "Auth users query unavailable" };
    const pageUsers = Array.isArray(res.users) ? res.users : [];
    all.push(...pageUsers);
    if (pageUsers.length < 200) return { ok: true, users: all, truncated: false, error: null };
    if (p === maxPages) {
      return {
        ok: true,
        users: all,
        truncated: true,
        error: "Auth user listing reached the configured page safety limit."
      };
    }
  }
  return { ok: true, users: all, truncated: false, error: null };
}

function clampPage(val, fallback = 1) {
  const n = parseInt(val, 10);
  return Number.isFinite(n) && n >= 1 ? n : fallback;
}

function clampPageSize(val, fallback = 25, max = 100) {
  const n = parseInt(val, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

function paginate(items, page, pageSize) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    pagination: {
      page: safePage,
      page_size: pageSize,
      total,
      total_pages: totalPages
    }
  };
}

function userDisplayName(u) {
  return u?.user_metadata?.full_name
    || u?.user_metadata?.display_name
    || u?.user_metadata?.name
    || (u?.email ? String(u.email).split("@")[0] : "User");
}

function isUserSuspended(u, nowMs = Date.now()) {
  if (!u?.banned_until) return false;
  const ts = Date.parse(u.banned_until);
  return Number.isFinite(ts) && ts > nowMs;
}

async function dispatchSuperAdminApi(event, deps, trace) {
  if (event.httpMethod === "OPTIONS") return noStoreJson(200, { ok: true });

  // CRITICAL: Every single request MUST pass server-side Super Admin verification FIRST.
  const auth = await requireSuperAdmin(event, deps);
  if (auth.error) return auth.error;
  trace.auth = auth;

  const restFn = deps.rest || rest;
  const fetchAuthUsersFn = deps.fetchAuthUsers || defaultFetchAuthUsers;
  const updateAuthUserFn = deps.updateAuthUser || defaultUpdateAuthUser;
  const nowDate = deps.now ? new Date(deps.now()) : new Date();
  const nowMs = nowDate.getTime();
  const qs = event.queryStringParameters || {};

  if (event.httpMethod === "GET") {
    const section = String(qs.section || "overview").trim().toLowerCase();

    // 1. OVERVIEW
    if (section === "overview") {
      const [
        authUsersRes,
        presenceRes,
        workspacesRes,
        subscriptionsRes,
        socialAccountsRes,
        postsRes,
        publicationsRes,
        agentsRes,
        agentRunsRes,
        paymentsRes,
        subEventsRes,
        auditRes
      ] = await Promise.all([
        fetchAllAuthUsers(fetchAuthUsersFn),
        safeRest(restFn, "user_presence?select=user_id,workspace_id,last_seen_at,last_path,client_kind&order=last_seen_at.desc&limit=500"),
        safeRest(restFn, "workspaces?select=id,name,slug,status,created_at&limit=1000"),
        safeRest(restFn, "workspace_subscriptions?select=workspace_id,plan_id,status,updated_at&limit=1000"),
        safeRest(restFn, "social_accounts?select=id,client_id,platform,status,created_at&limit=1000"),
        safeRest(restFn, "marketing_posts?select=id,client_id,title,status,created_at&order=created_at.desc&limit=1000"),
        safeRest(restFn, "marketing_publications?select=id,post_id,status,scheduled_for:scheduled_at,published_at,error_message:last_error_message,created_at&order=created_at.desc&limit=1000"),
        safeRest(restFn, "ai_agents?select=id,workspace_id,name,status&limit=500"),
        safeRest(restFn, "agent_runs?select=id,workspace_id,status,provider,model,error_code,error_message,created_at&order=created_at.desc&limit=100"),
        safeRest(restFn, "aivanta_payment_orders?select=id,order_code,workspace_id,plan_id,provider,amount_minor,currency,status,paid_at,created_at&order=created_at.desc&limit=50"),
        safeRest(restFn, "workspace_subscription_admin_events?select=id,workspace_id,plan_id,actor_user_id,payment_reference,period_start,period_end,created_at&order=created_at.desc&limit=20"),
        safeRest(restFn, "super_admin_audit_logs?select=id,actor_email,action,outcome,created_at,metadata&order=created_at.desc&limit=30")
      ]);

      const users = authUsersRes.users || [];
      const presenceMap = new Map();
      for (const p of presenceRes.data) presenceMap.set(p.user_id, p);

      const dayAgo = nowMs - 24 * 60 * 60 * 1000;
      const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
      const monthAgo = nowMs - 30 * 24 * 60 * 60 * 1000;

      let onlineUsersCount = 0;
      let recentlyActiveCount = 0;
      let activeToday = 0;
      let activeWeek = 0;
      let activeMonth = 0;
      let newRegistrationsToday = 0;
      let newRegistrationsWeek = 0;

      const onlineList = [];

      for (const u of users) {
        const p = presenceMap.get(u.id);
        const lastSeenIso = p?.last_seen_at || null;
        const presenceState = classifyPresence(lastSeenIso, nowMs);
        if (presenceState === "online") {
          onlineUsersCount += 1;
          onlineList.push({
            user_id: u.id,
            email: u.email,
            name: userDisplayName(u),
            last_seen_at: lastSeenIso,
            last_path: p?.last_path || "/",
            status: "online"
          });
        } else if (presenceState === "recently_active") {
          recentlyActiveCount += 1;
        }

        const activityMs = Math.max(
          lastSeenIso ? Date.parse(lastSeenIso) || 0 : 0,
          u.last_sign_in_at ? Date.parse(u.last_sign_in_at) || 0 : 0
        );
        if (activityMs >= dayAgo) activeToday += 1;
        if (activityMs >= weekAgo) activeWeek += 1;
        if (activityMs >= monthAgo) activeMonth += 1;

        const createdMs = u.created_at ? Date.parse(u.created_at) : 0;
        if (createdMs >= dayAgo) newRegistrationsToday += 1;
        if (createdMs >= weekAgo) newRegistrationsWeek += 1;
      }

      const planCounts = { free: 0, starter: 0, growth: 0, business: 0 };
      const subByWs = new Map();
      for (const s of subscriptionsRes.data) {
        subByWs.set(s.workspace_id, s);
        const pid = String(s.plan_id || "free").toLowerCase();
        planCounts[pid] = (planCounts[pid] || 0) + 1;
      }
      // Workspaces without an explicit subscription row default to free
      const workspacesWithoutSub = workspacesRes.data.filter(w => !subByWs.has(w.id)).length;
      planCounts.free += workspacesWithoutSub;

      const activeWorkspaces = workspacesRes.data.filter(w => w.status === "active").length;
      const inactiveWorkspaces = workspacesRes.data.length - activeWorkspaces;

      const scheduledPosts = postsRes.data.filter(p => p.status === "scheduled").length;
      const successfulPubs = publicationsRes.data.filter(p => p.status === "published" || p.status === "succeeded").length;
      const failedPubs = publicationsRes.data.filter(p => p.status === "failed").length;
      const activeAgents = agentsRes.data.filter(a => a.status === "active").length;

      const recentRegistrations = [...users]
        .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0))
        .slice(0, 8)
        .map(u => ({ user_id: u.id, email: u.email, name: userDisplayName(u), created_at: u.created_at }));

      const recentLogins = [...users]
        .filter(u => u.last_sign_in_at)
        .sort((a, b) => (Date.parse(b.last_sign_in_at) || 0) - (Date.parse(a.last_sign_in_at) || 0))
        .slice(0, 8)
        .map(u => ({ user_id: u.id, email: u.email, name: userDisplayName(u), last_sign_in_at: u.last_sign_in_at }));

      const failedJobs = [
        ...agentRunsRes.data.filter(r => r.status === "failed").slice(0, 8).map(r => ({
          source: "agent_run",
          id: r.id,
          error: r.error_message || r.error_code || "Agent run failed",
          created_at: r.created_at
        })),
        ...publicationsRes.data.filter(p => p.status === "failed").slice(0, 8).map(p => ({
          source: "publication",
          id: p.id,
          error: p.error_message || p.last_error_message || "Publication failed",
          created_at: p.created_at
        }))
      ].sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0)).slice(0, 10);

      const suspiciousAuth = auditRes.data
        .filter(a => a.outcome === "denied" || String(a.action || "").includes("failed") || String(a.action || "").includes("blocked"))
        .slice(0, 10);

      return noStoreJson(200, {
        section: "overview",
        generated_at: nowDate.toISOString(),
        data_quality: {
          auth_users_complete: authUsersRes.ok && !authUsersRes.truncated,
          auth_users_truncated: Boolean(authUsersRes.truncated),
          auth_users_error: authUsersRes.error || null,
          query_errors: [
            presenceRes, workspacesRes, subscriptionsRes, socialAccountsRes,
            postsRes, publicationsRes, agentsRes, agentRunsRes, paymentsRes,
            subEventsRes, auditRes
          ].filter(result => !result.ok).map(result => result.error || "Query unavailable")
        },
        presence_tracking_ready: presenceRes.ok,
        kpis: {
          total_registered_users: users.length,
          currently_online_users: onlineUsersCount,
          recently_active_users: recentlyActiveCount,
          active_users_today: activeToday,
          active_users_week: activeWeek,
          active_users_month: activeMonth,
          new_registrations_today: newRegistrationsToday,
          new_registrations_week: newRegistrationsWeek,
          active_workspaces: activeWorkspaces,
          inactive_workspaces: inactiveWorkspaces,
          total_connected_social_accounts: socialAccountsRes.data.filter(a => a.status === "connected").length,
          total_social_accounts: socialAccountsRes.data.filter(a => a.status !== "disconnected").length,
          total_scheduled_posts: scheduledPosts,
          successful_publications: successfulPubs,
          failed_publications: failedPubs,
          active_ai_agents: activeAgents,
          users_by_plan: planCounts
        },
        live_activity: {
          online_users: onlineList.slice(0, 12),
          recent_registrations: recentRegistrations,
          recent_logins: recentLogins,
          recent_subscription_changes: subEventsRes.data.slice(0, 10),
          recent_payments: paymentsRes.data.slice(0, 10).map(p => ({
            id: p.id,
            order_code: p.order_code,
            plan_id: p.plan_id,
            provider: p.provider,
            amount: minorToMajor(p.amount_minor),
            currency: p.currency,
            status: p.status,
            created_at: p.paid_at || p.created_at
          })),
          recent_publishing: publicationsRes.data.slice(0, 10),
          failed_jobs: failedJobs,
          suspicious_auth: suspiciousAuth
        }
      });
    }

    // 2. USERS (server-side search, filter, sort, pagination)
    if (section === "users") {
      const q = String(qs.q || "").trim().toLowerCase();
      const planFilter = String(qs.plan || "all").trim().toLowerCase();
      const statusFilter = String(qs.status || "all").trim().toLowerCase();
      const onlineFilter = String(qs.online || "all").trim().toLowerCase();
      const sortBy = String(qs.sort || "created_at").trim().toLowerCase();
      const sortDir = String(qs.dir || "desc").trim().toLowerCase() === "asc" ? 1 : -1;
      const page = clampPage(qs.page, 1);
      const pageSize = clampPageSize(qs.page_size, 25, 100);

      const [
        authUsersRes,
        presenceRes,
        membersRes,
        workspacesRes,
        clientsRes,
        subscriptionsRes,
        socialAccountsRes,
        postsRes,
        aiCostsRes,
        paymentsRes
      ] = await Promise.all([
        fetchAllAuthUsers(fetchAuthUsersFn),
        safeRest(restFn, "user_presence?select=user_id,last_seen_at,last_path&limit=1000"),
        safeRest(restFn, "workspace_members?select=workspace_id,user_id,role&limit=2000"),
        safeRest(restFn, "workspaces?select=id,name,slug,status&limit=1000"),
        safeRest(restFn, "workspace_clients?select=id,workspace_id&limit=2000"),
        safeRest(restFn, "workspace_subscriptions?select=workspace_id,plan_id,status&limit=1000"),
        safeRest(restFn, "social_accounts?select=id,client_id,status&limit=2000"),
        safeRest(restFn, "marketing_posts?select=id,client_id,status,created_by&limit=5000"),
        safeRest(restFn, "workspace_ai_cost_events?select=workspace_id,actual_usd,reserved_usd,status&limit=5000"),
        safeRest(restFn, "aivanta_payment_orders?select=workspace_id,user_id,amount_minor,currency,status&status=eq.paid&limit=2000")
      ]);

      const presenceMap = new Map(presenceRes.data.map(p => [p.user_id, p]));
      const wsMap = new Map(workspacesRes.data.map(w => [w.id, w]));
      const subMap = new Map(subscriptionsRes.data.map(s => [s.workspace_id, s]));

      const userWsMap = new Map();
      for (const m of membersRes.data) {
        if (!userWsMap.has(m.user_id)) userWsMap.set(m.user_id, []);
        userWsMap.get(m.user_id).push(m);
      }

      const clientToWs = new Map(clientsRes.data.map(c => [c.id, c.workspace_id]));
      const accountsPerWs = new Map();
      for (const a of socialAccountsRes.data) {
        if (a.status === "disconnected") continue;
        const wsId = clientToWs.get(a.client_id);
        if (wsId) accountsPerWs.set(wsId, (accountsPerWs.get(wsId) || 0) + 1);
      }

      const postsCreatedPerUser = new Map();
      const postsPublishedPerUser = new Map();
      for (const p of postsRes.data) {
        if (p.created_by) {
          postsCreatedPerUser.set(p.created_by, (postsCreatedPerUser.get(p.created_by) || 0) + 1);
          if (p.status === "published") {
            postsPublishedPerUser.set(p.created_by, (postsPublishedPerUser.get(p.created_by) || 0) + 1);
          }
        }
      }

      const aiCostPerWs = new Map();
      for (const ev of aiCostsRes.data) {
        if (ev.status === "released") continue;
        const amt = ev.status === "settled" && ev.actual_usd != null ? Number(ev.actual_usd) : Number(ev.reserved_usd || 0);
        if (Number.isFinite(amt)) aiCostPerWs.set(ev.workspace_id, (aiCostPerWs.get(ev.workspace_id) || 0) + amt);
      }

      const paidUsdPerUser = new Map();
      for (const o of paymentsRes.data) {
        if (String(o.currency || "").toLowerCase() === "usd") {
          paidUsdPerUser.set(o.user_id, (paidUsdPerUser.get(o.user_id) || 0) + minorToMajor(o.amount_minor));
        }
      }

      let rows = (authUsersRes.users || []).map(u => {
        const memberships = userWsMap.get(u.id) || [];
        const primaryMembership = memberships.find(m => m.role === "owner") || memberships[0] || null;
        const ws = primaryMembership ? wsMap.get(primaryMembership.workspace_id) : null;
        const sub = ws ? subMap.get(ws.id) : null;
        const presence = presenceMap.get(u.id);
        const onlineStatus = classifyPresence(presence?.last_seen_at, nowMs);
        const suspended = isUserSuspended(u, nowMs);

        return {
          user_id: u.id,
          name: userDisplayName(u),
          email: u.email || "",
          registered_at: u.created_at || null,
          last_login_at: u.last_sign_in_at || null,
          last_seen_at: presence?.last_seen_at || null,
          online_status: onlineStatus,
          subscription_plan: sub?.plan_id || "free",
          subscription_status: sub?.status || "free",
          workspace_id: ws?.id || null,
          workspace_name: ws?.name || "No workspace",
          workspace_role: primaryMembership?.role || null,
          connected_social_accounts: ws ? (accountsPerWs.get(ws.id) || 0) : 0,
          posts_created: postsCreatedPerUser.get(u.id) || 0,
          posts_published: postsPublishedPerUser.get(u.id) || 0,
          ai_usage_usd: ws ? round6(aiCostPerWs.get(ws.id) || 0) : 0,
          total_payments_usd: round2(paidUsdPerUser.get(u.id) || 0),
          account_status: suspended ? "suspended" : (u.email_confirmed_at ? "active" : "unconfirmed")
        };
      });

      if (q) {
        rows = rows.filter(r =>
          r.email.toLowerCase().includes(q)
          || r.name.toLowerCase().includes(q)
          || r.user_id.toLowerCase().includes(q)
          || r.workspace_name.toLowerCase().includes(q)
        );
      }
      if (planFilter !== "all") rows = rows.filter(r => r.subscription_plan.toLowerCase() === planFilter);
      if (statusFilter !== "all") rows = rows.filter(r => r.account_status === statusFilter);
      if (onlineFilter !== "all") rows = rows.filter(r => r.online_status === onlineFilter);

      rows.sort((a, b) => {
        if (sortBy === "email") return a.email.localeCompare(b.email) * sortDir;
        if (sortBy === "total_payments_usd") return (a.total_payments_usd - b.total_payments_usd) * sortDir;
        if (sortBy === "ai_usage_usd") return (a.ai_usage_usd - b.ai_usage_usd) * sortDir;
        if (sortBy === "posts_created") return (a.posts_created - b.posts_created) * sortDir;
        if (sortBy === "last_login_at") return ((Date.parse(a.last_login_at) || 0) - (Date.parse(b.last_login_at) || 0)) * sortDir;
        return ((Date.parse(a.registered_at) || 0) - (Date.parse(b.registered_at) || 0)) * sortDir;
      });

      const paged = paginate(rows, page, pageSize);
      return noStoreJson(200, {
        section: "users",
        data_quality: {
          auth_users_complete: authUsersRes.ok && !authUsersRes.truncated,
          auth_users_truncated: Boolean(authUsersRes.truncated),
          auth_users_error: authUsersRes.error || null,
          query_errors: [
            presenceRes, membersRes, workspacesRes, clientsRes, subscriptionsRes,
            socialAccountsRes, postsRes, aiCostsRes, paymentsRes
          ].filter(result => !result.ok).map(result => result.error || "Query unavailable")
        },
        available_plans: PLAN_ORDER,
        users: paged.items,
        pagination: paged.pagination
      });
    }

    // 2B. USER DETAIL
    if (section === "user-detail") {
      const targetUserId = String(qs.user_id || "").trim();
      if (!targetUserId) return noStoreJson(400, { error: "user_id is required." });

      const authUsersRes = await fetchAllAuthUsers(fetchAuthUsersFn);
      if (!authUsersRes.ok) return noStoreJson(503, { error: "Auth user directory is unavailable.", code: "AUTH_USERS_UNAVAILABLE" });
      const user = (authUsersRes.users || []).find(u => u.id === targetUserId);
      if (!user && authUsersRes.truncated) {
        return noStoreJson(503, { error: "Auth user directory is incomplete; cannot confirm that this user does not exist.", code: "AUTH_USERS_INCOMPLETE" });
      }
      if (!user) return noStoreJson(404, { error: "User not found." });

      const [presenceRes, membersRes, paymentsRes] = await Promise.all([
        safeRest(restFn, "user_presence?user_id=eq." + encodeURIComponent(targetUserId) + "&limit=1"),
        safeRest(restFn, "workspace_members?user_id=eq." + encodeURIComponent(targetUserId) + "&select=workspace_id,role,created_at,workspaces(id,name,slug,status)"),
        safeRest(restFn, "aivanta_payment_orders?user_id=eq." + encodeURIComponent(targetUserId) + "&select=id,order_code,workspace_id,plan_id,provider,amount_minor,currency,status,paid_at,created_at&order=created_at.desc&limit=50")
      ]);

      const wsIds = membersRes.data.map(m => m.workspace_id).filter(Boolean);
      let subscriptions = [];
      let aiUsageEvents = [];
      let socialAccounts = [];
      let posts = [];

      if (wsIds.length > 0) {
        const inWs = "(" + wsIds.map(encodeURIComponent).join(",") + ")";
        const [subRes, aiRes, clientsRes] = await Promise.all([
          safeRest(restFn, "workspace_subscriptions?workspace_id=in." + inWs + "&select=workspace_id,plan_id,status,current_period_start,current_period_end,provider,updated_at"),
          safeRest(restFn, "workspace_ai_cost_events?workspace_id=in." + inWs + "&select=id,workspace_id,provider,model,actual_usd,reserved_usd,input_tokens,output_tokens,status,created_at&order=created_at.desc&limit=30"),
          safeRest(restFn, "workspace_clients?workspace_id=in." + inWs + "&select=id,workspace_id,name")
        ]);
        subscriptions = subRes.data;
        aiUsageEvents = aiRes.data;
        const clientIds = clientsRes.data.map(c => c.id);
        if (clientIds.length > 0) {
          const inClients = "(" + clientIds.map(encodeURIComponent).join(",") + ")";
          const [accRes, postRes] = await Promise.all([
            safeRest(restFn, "social_accounts?client_id=in." + inClients + "&select=id,client_id,platform,account_name,account_handle,status,last_verified_at"),
            safeRest(restFn, "marketing_posts?client_id=in." + inClients + "&select=id,title,content_type,status,created_at&order=created_at.desc&limit=30")
          ]);
          socialAccounts = accRes.data;
          posts = postRes.data;
        }
      }

      const presence = presenceRes.data[0] || null;
      return noStoreJson(200, {
        section: "user-detail",
        data_quality: {
          auth_users_complete: !authUsersRes.truncated,
          auth_users_truncated: Boolean(authUsersRes.truncated),
          auth_users_error: authUsersRes.error || null,
          query_errors: [
            presenceRes, membersRes, paymentsRes
          ].filter(result => !result.ok).map(result => result.error || "Query unavailable")
        },
        user: {
          user_id: user.id,
          name: userDisplayName(user),
          email: user.email,
          registered_at: user.created_at,
          last_login_at: user.last_sign_in_at,
          last_seen_at: presence?.last_seen_at || null,
          online_status: classifyPresence(presence?.last_seen_at, nowMs),
          account_status: isUserSuspended(user, nowMs) ? "suspended" : (user.email_confirmed_at ? "active" : "unconfirmed"),
          email_confirmed: Boolean(user.email_confirmed_at)
        },
        workspaces: membersRes.data.map(m => ({
          workspace_id: m.workspace_id,
          role: m.role,
          name: m.workspaces?.name || m.workspace_id,
          slug: m.workspaces?.slug || "",
          status: m.workspaces?.status || "active"
        })),
        subscriptions,
        social_accounts: socialAccounts,
        posts,
        ai_usage_events: aiUsageEvents,
        payment_history: paymentsRes.data.map(p => ({
          ...p,
          amount: minorToMajor(p.amount_minor)
        }))
      });
    }

    // 3. WORKSPACES
    if (section === "workspaces") {
      const q = String(qs.q || "").trim().toLowerCase();
      const statusFilter = String(qs.status || "all").trim().toLowerCase();
      const page = clampPage(qs.page, 1);
      const pageSize = clampPageSize(qs.page_size, 25, 100);

      const [wsRes, membersRes, subsRes, clientsRes, accRes] = await Promise.all([
        safeRest(restFn, "workspaces?select=id,name,slug,status,created_at,updated_at&order=created_at.desc&limit=1000"),
        safeRest(restFn, "workspace_members?select=workspace_id,user_id,role&limit=2000"),
        safeRest(restFn, "workspace_subscriptions?select=workspace_id,plan_id,status,current_period_end&limit=1000"),
        safeRest(restFn, "workspace_clients?select=id,workspace_id&limit=2000"),
        safeRest(restFn, "social_accounts?select=id,client_id,status&limit=2000")
      ]);

      const subMap = new Map(subsRes.data.map(s => [s.workspace_id, s]));
      const memberCounts = new Map();
      for (const m of membersRes.data) memberCounts.set(m.workspace_id, (memberCounts.get(m.workspace_id) || 0) + 1);
      const clientToWs = new Map(clientsRes.data.map(c => [c.id, c.workspace_id]));
      const accCounts = new Map();
      for (const a of accRes.data) {
        if (a.status === "disconnected") continue;
        const w = clientToWs.get(a.client_id);
        if (w) accCounts.set(w, (accCounts.get(w) || 0) + 1);
      }

      let rows = wsRes.data.map(w => {
        const sub = subMap.get(w.id);
        return {
          id: w.id,
          name: w.name,
          slug: w.slug,
          status: w.status,
          plan_id: sub?.plan_id || "free",
          subscription_status: sub?.status || "free",
          members_count: memberCounts.get(w.id) || 0,
          social_accounts_count: accCounts.get(w.id) || 0,
          created_at: w.created_at
        };
      });

      if (q) rows = rows.filter(r => r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q) || r.id.toLowerCase().includes(q));
      if (statusFilter !== "all") rows = rows.filter(r => r.status === statusFilter);

      const paged = paginate(rows, page, pageSize);
      return noStoreJson(200, { section: "workspaces", workspaces: paged.items, pagination: paged.pagination });
    }

    // 4. SUBSCRIPTIONS & PLAN MANAGEMENT
    if (section === "subscriptions") {
      const [wsRes, subsRes, paymentsRes] = await Promise.all([
        safeRest(restFn, "workspaces?select=id,status&limit=1000"),
        safeRest(restFn, "workspace_subscriptions?select=workspace_id,plan_id,status,current_period_start,current_period_end,provider,activated_at,updated_at&limit=1000"),
        safeRest(restFn, "aivanta_payment_orders?select=plan_id,amount_minor,currency,status&status=eq.paid&limit=2000")
      ]);

      const planBuckets = new Map();
      for (const pid of PLAN_ORDER) {
        planBuckets.set(pid, {
          plan_id: pid,
          name: PLANS[pid].name,
          monthly_usd: PLANS[pid].monthly_usd,
          activation_usd: PLANS[pid].activation_usd,
          defined_in_catalog: true,
          subscribers: 0,
          active: 0,
          trial: 0,
          cancelled: 0,
          past_due: 0,
          verified_revenue_usd: 0,
          verified_revenue_uzs: 0
        });
      }

      const wsWithSub = new Set();
      for (const s of subsRes.data) {
        wsWithSub.add(s.workspace_id);
        const pid = String(s.plan_id || "free").toLowerCase();
        if (!planBuckets.has(pid)) {
          planBuckets.set(pid, {
            plan_id: pid,
            name: pid.toUpperCase(),
            monthly_usd: null,
            activation_usd: null,
            defined_in_catalog: false,
            subscribers: 0,
            active: 0,
            trial: 0,
            cancelled: 0,
            past_due: 0,
            verified_revenue_usd: 0,
            verified_revenue_uzs: 0
          });
        }
        const b = planBuckets.get(pid);
        b.subscribers += 1;
        if (s.status === "active" || s.status === "grandfathered") b.active += 1;
        else if (s.status === "trialing") b.trial += 1;
        else if (s.status === "cancelled") b.cancelled += 1;
        else if (s.status === "past_due") b.past_due += 1;
      }

      // Workspaces without a workspace_subscriptions row are on the free tier
      const freeWorkspaces = wsRes.data.filter(w => !wsWithSub.has(w.id)).length;
      if (planBuckets.has("free")) {
        planBuckets.get("free").subscribers += freeWorkspaces;
        planBuckets.get("free").active += freeWorkspaces;
      }

      for (const o of paymentsRes.data) {
        const pid = String(o.plan_id || "").toLowerCase();
        if (!planBuckets.has(pid)) continue;
        const b = planBuckets.get(pid);
        if (String(o.currency).toLowerCase() === "usd") b.verified_revenue_usd = round2(b.verified_revenue_usd + minorToMajor(o.amount_minor));
        if (String(o.currency).toLowerCase() === "uzs") b.verified_revenue_uzs = round2(b.verified_revenue_uzs + minorToMajor(o.amount_minor));
      }

      const totalWorkspaces = wsRes.data.length;
      const paidActive = subsRes.data.filter(s => s.status === "active" && s.plan_id !== "free").length;
      const cancelledTotal = subsRes.data.filter(s => s.status === "cancelled").length;
      const paidEver = paidActive + cancelledTotal;

      return noStoreJson(200, {
        section: "subscriptions",
        live_payments_enabled: LIVE_PAYMENTS_ENABLED,
        catalog_source: "netlify/functions/_shared/billing-plans.js",
        plans: Array.from(planBuckets.values()),
        metrics: {
          conversion_rate_pct: totalWorkspaces > 0 ? round2((paidActive / totalWorkspaces) * 100) : null,
          churn_rate_pct: paidEver > 0 ? round2((cancelledTotal / paidEver) * 100) : null,
          conversion_status: totalWorkspaces > 0 ? "actual" : "unavailable",
          churn_status: paidEver > 0 ? "actual" : "unavailable"
        }
      });
    }

    // 5. REVENUE & FINANCE
    if (section === "finance") {
      const [ordersRes, aiCostsRes, expensesRes, subsRes, wsRes] = await Promise.all([
        safeRest(restFn, "aivanta_payment_orders?select=id,order_code,workspace_id,user_id,plan_id,provider,amount_minor,currency,period_start,period_end,status,paid_at,created_at&order=created_at.desc&limit=5000"),
        safeRest(restFn, "workspace_ai_cost_events?select=id,workspace_id,provider,model,reserved_usd,actual_usd,status,created_at&order=created_at.desc&limit=5000"),
        safeRest(restFn, "platform_operational_expenses?select=id,category,provider,description,amount_usd,currency,is_direct_cogs,occurred_on,reference_id,created_at&order=occurred_on.desc&limit=2000"),
        safeRest(restFn, "workspace_subscriptions?select=workspace_id,plan_id,status&limit=1000"),
        safeRest(restFn, "workspaces?select=id,name,slug&limit=1000")
      ]);

      const report = computeFinancialReport({
        paymentOrders: ordersRes.data,
        aiCostEvents: aiCostsRes.data,
        operationalExpenses: expensesRes.data,
        subscriptions: subsRes.data,
        workspaces: wsRes.data,
        now: nowDate
      });

      return noStoreJson(200, {
        section: "finance",
        generated_at: nowDate.toISOString(),
        expenses_table_ready: expensesRes.ok,
        recent_expenses: expensesRes.data.slice(0, 20),
        ...report
      });
    }

    // 6. AI USAGE & COSTS
    if (section === "ai-costs") {
      const [eventsRes, budgetsRes, wsRes, agentsRes, runsRes] = await Promise.all([
        safeRest(restFn, "workspace_ai_cost_events?select=id,workspace_id,provider,model,reserved_usd,actual_usd,input_tokens,output_tokens,status,error_code,created_at&order=created_at.desc&limit=2000"),
        safeRest(restFn, "workspace_ai_cost_budgets?select=workspace_id,monthly_budget_usd,currency,enabled,updated_at&limit=500"),
        safeRest(restFn, "workspaces?select=id,name&limit=1000"),
        safeRest(restFn, "ai_agents?select=id,workspace_id,name,provider,model,status&limit=500"),
        safeRest(restFn, "agent_runs?select=id,workspace_id,agent_id,status,provider,model,error_code,created_at,started_at,finished_at,attempts,max_attempts,cost_usd&order=created_at.desc&limit=100")
      ]);

      const wsMap = new Map(wsRes.data.map(w => [w.id, w.name]));
      const agentMap = new Map(agentsRes.data.map(a => [a.id, a]));
      const nowMs = Date.now();
      const dayAgo = nowMs - 24 * 60 * 60 * 1000;
      const runStats = {
        sample_size: runsRes.data.length,
        queued: runsRes.data.filter(r => r.status === "queued").length,
        running: runsRes.data.filter(r => r.status === "running").length,
        failed_24h: runsRes.data.filter(r => r.status === "failed" && Date.parse(r.created_at || "") >= dayAgo).length,
        stale_running: runsRes.data.filter(r => r.status === "running" && (!r.started_at || Date.parse(r.started_at) < nowMs - 20 * 60 * 1000)).length
      };
      const completedDurations = runsRes.data
        .filter(r => r.started_at && r.finished_at && ["succeeded", "failed"].includes(r.status))
        .map(r => Math.max(0, Date.parse(r.finished_at) - Date.parse(r.started_at)))
        .filter(Number.isFinite);
      runStats.average_duration_ms = completedDurations.length
        ? Math.round(completedDurations.reduce((sum, value) => sum + value, 0) / completedDurations.length)
        : null;
      const recentRuns = runsRes.data.slice(0, 30).map(r => {
        const agent = agentMap.get(r.agent_id);
        const durationEnd = r.finished_at ? Date.parse(r.finished_at) : (r.started_at && r.status === "running" ? nowMs : NaN);
        const durationStart = r.started_at ? Date.parse(r.started_at) : NaN;
        return {
          id: r.id,
          workspace_name: wsMap.get(r.workspace_id) || r.workspace_id,
          agent_name: agent?.name || null,
          status: r.status,
          provider: r.provider || agent?.provider || null,
          model: r.model || agent?.model || null,
          error_code: r.error_code || null,
          created_at: r.created_at,
          started_at: r.started_at,
          finished_at: r.finished_at,
          attempts: Number(r.attempts || 0),
          max_attempts: Number(r.max_attempts || 0),
          duration_ms: Number.isFinite(durationStart) && Number.isFinite(durationEnd) ? Math.max(0, durationEnd - durationStart) : null,
          cost_usd: r.cost_usd == null ? null : Number(r.cost_usd)
        };
      });
      const byProvider = new Map();
      let totalSettledUsd = 0;
      let totalUncertainUsd = 0;
      let totalInputTokens = 0;
      let totalOutputTokens = 0;

      for (const ev of eventsRes.data) {
        if (ev.status === "released") continue;
        const key = (ev.provider || "unknown") + " / " + (ev.model || "unknown");
        if (!byProvider.has(key)) {
          byProvider.set(key, { provider: ev.provider || "unknown", model: ev.model || "unknown", events: 0, settled_usd: 0, uncertain_usd: 0, input_tokens: 0, output_tokens: 0 });
        }
        const b = byProvider.get(key);
        b.events += 1;
        b.input_tokens += Number(ev.input_tokens || 0);
        b.output_tokens += Number(ev.output_tokens || 0);
        totalInputTokens += Number(ev.input_tokens || 0);
        totalOutputTokens += Number(ev.output_tokens || 0);
        if (ev.status === "settled" && ev.actual_usd != null) {
          const v = Number(ev.actual_usd);
          b.settled_usd += v;
          totalSettledUsd += v;
        } else if (ev.status === "uncertain") {
          const v = Number(ev.reserved_usd || 0);
          b.uncertain_usd += v;
          totalUncertainUsd += v;
        }
      }

      return noStoreJson(200, {
        section: "ai-costs",
        totals: {
          settled_usd: round6(totalSettledUsd),
          uncertain_reserved_usd: round6(totalUncertainUsd),
          total_input_tokens: totalInputTokens,
          total_output_tokens: totalOutputTokens,
          total_events: eventsRes.data.length,
          active_agents: agentsRes.data.filter(a => a.status === "active").length
        },
        by_provider_model: Array.from(byProvider.values()).map(p => ({
          ...p,
          settled_usd: round6(p.settled_usd),
          uncertain_usd: round6(p.uncertain_usd)
        })).sort((a, b) => b.settled_usd - a.settled_usd),
        agent_run_monitoring: runStats,
        recent_agent_runs: recentRuns,
        budgets: budgetsRes.data.map(b => ({
          ...b,
          workspace_name: wsMap.get(b.workspace_id) || b.workspace_id
        })),
        recent_events: eventsRes.data.slice(0, 30).map(ev => ({
          id: ev.id,
          workspace_name: wsMap.get(ev.workspace_id) || ev.workspace_id,
          provider: ev.provider,
          model: ev.model,
          actual_usd: ev.actual_usd,
          reserved_usd: ev.reserved_usd,
          status: ev.status,
          created_at: ev.created_at
        }))
      });
    }

    // 7. SOCIAL ACCOUNTS (NEVER select ciphertext/tokens!)
    if (section === "social-accounts") {
      const platformFilter = String(qs.platform || "all").trim().toLowerCase();
      const statusFilter = String(qs.status || "all").trim().toLowerCase();
      const page = clampPage(qs.page, 1);
      const pageSize = clampPageSize(qs.page_size, 25, 100);

      const [accRes, clientsRes] = await Promise.all([
        safeRest(restFn, "social_accounts?select=id,client_id,platform,account_name,account_handle,status,last_verified_at,last_error_code,token_expires_at,created_at&order=created_at.desc&limit=1000"),
        safeRest(restFn, "workspace_clients?select=id,name,workspace_id&limit=1000")
      ]);

      const clientMap = new Map(clientsRes.data.map(c => [c.id, c]));
      let rows = accRes.data.map(a => ({
        id: a.id,
        platform: a.platform,
        account_name: a.account_name,
        account_handle: a.account_handle,
        client_name: clientMap.get(a.client_id)?.name || a.client_id,
        status: a.status,
        last_verified_at: a.last_verified_at,
        token_expires_at: a.token_expires_at,
        last_error_code: a.last_error_code,
        created_at: a.created_at
      }));

      const byPlatform = {};
      for (const r of rows) byPlatform[r.platform] = (byPlatform[r.platform] || 0) + 1;

      if (platformFilter !== "all") rows = rows.filter(r => r.platform === platformFilter);
      if (statusFilter !== "all") rows = rows.filter(r => r.status === statusFilter);

      const paged = paginate(rows, page, pageSize);
      return noStoreJson(200, {
        section: "social-accounts",
        summary_by_platform: byPlatform,
        accounts: paged.items,
        pagination: paged.pagination
      });
    }

    // 8. CONTENT & PUBLISHING
    if (section === "content-publishing") {
      const statusFilter = String(qs.status || "all").trim().toLowerCase();
      const page = clampPage(qs.page, 1);
      const pageSize = clampPageSize(qs.page_size, 25, 100);

      const [postsRes, pubsRes, videoBatchesRes] = await Promise.all([
        safeRest(restFn, "marketing_posts?select=id,client_id,title,content_type,status,created_at,updated_at&order=created_at.desc&limit=500"),
        safeRest(restFn, "marketing_publications?select=id,post_id,status,scheduled_for:scheduled_at,published_at,error_message:last_error_message,created_at&order=created_at.desc&limit=500"),
        safeRest(restFn, "video_generation_batches?select=id,client_id,status,created_at,updated_at&order=created_at.desc&limit=100")
      ]);

      let pubs = pubsRes.data;
      if (statusFilter !== "all") pubs = pubs.filter(p => p.status === statusFilter);
      const paged = paginate(pubs, page, pageSize);

      return noStoreJson(200, {
        section: "content-publishing",
        summary: {
          total_posts: postsRes.data.length,
          scheduled_posts: postsRes.data.filter(p => p.status === "scheduled").length,
          published_posts: postsRes.data.filter(p => p.status === "published").length,
          failed_publications: pubsRes.data.filter(p => p.status === "failed").length,
          video_batches_total: videoBatchesRes.data.length,
          video_batches_pending: videoBatchesRes.data.filter(v => ["queued", "processing", "rendering"].includes(v.status)).length
        },
        publications: paged.items,
        pagination: paged.pagination,
        video_batches: videoBatchesRes.data.slice(0, 15)
      });
    }

    // 9. SYSTEM HEALTH (ZERO secrets/tokens/keys!)
    if (section === "system-health") {
      const t0 = Date.now();
      const [wsCheck, subCheck, socialRes, agentRunsRes, videoBatchesRes, assetsRes, aiCostsRes, presenceCheck, auditCheck] = await Promise.all([
        safeRest(restFn, "workspaces?select=id&limit=1"),
        safeRest(restFn, "workspace_subscriptions?select=workspace_id&limit=1"),
        safeRest(restFn, "social_accounts?select=platform,status,last_error_code&limit=500"),
        safeRest(restFn, "agent_runs?select=id,status,error_code,created_at&order=created_at.desc&limit=100"),
        safeRest(restFn, "video_generation_batches?select=id,status,created_at&order=created_at.desc&limit=100"),
        safeRest(restFn, "content_assets?select=id,asset_type&limit=1000"),
        safeRest(restFn, "workspace_ai_cost_events?select=provider,actual_usd,status&limit=500"),
        safeRest(restFn, "user_presence?select=user_id&limit=1"),
        safeRest(restFn, "super_admin_audit_logs?select=id&limit=1")
      ]);
      const dbLatencyMs = Date.now() - t0;

      const socialHealth = {
        connected: socialRes.data.filter(a => a.status === "connected").length,
        expiring: socialRes.data.filter(a => a.status === "expiring").length,
        reauth_required: socialRes.data.filter(a => a.status === "reauthorization_required").length,
        error: socialRes.data.filter(a => a.status === "error").length
      };

      const failedAutomationJobs = agentRunsRes.data.filter(r => r.status === "failed").length;
      const queuedVideos = videoBatchesRes.data.filter(v => ["queued", "processing", "rendering"].includes(v.status)).length;
      const failedVideos = videoBatchesRes.data.filter(v => v.status === "failed").length;

      return noStoreJson(200, {
        section: "system-health",
        checked_at: nowDate.toISOString(),
        backend_api: { status: "operational", runtime: "netlify-functions", node_version: process.version },
        supabase: {
          status: wsCheck.ok ? "connected" : "degraded",
          latency_ms: dbLatencyMs,
          query_errors: [wsCheck.error, subCheck.error].filter(Boolean)
        },
        netlify_deploy: {
          context: process.env.CONTEXT || "local",
          deploy_id: process.env.DEPLOY_ID ? String(process.env.DEPLOY_ID).slice(0, 16) : null,
          branch: process.env.BRANCH || null,
          site_name: process.env.SITE_NAME || "aivanta"
        },
        background_workers: {
          scheduled_functions: ["payment-reconciliation-scheduled (*/15m)", "subscription-lifecycle-scheduled (hourly)"],
          recent_agent_runs: agentRunsRes.data.length,
          failed_automation_jobs: failedAutomationJobs
        },
        video_rendering_queue: {
          total_batches: videoBatchesRes.data.length,
          queued_or_processing: queuedVideos,
          failed: failedVideos
        },
        social_integration_health: socialHealth,
        ai_provider_summary: {
          recorded_events: aiCostsRes.data.length,
          settled_cost_usd: round6(aiCostsRes.data.filter(e => e.status === "settled").reduce((s, e) => s + Number(e.actual_usd || 0), 0))
        },
        storage_usage: {
          content_assets_count: assetsRes.data.length,
          exact_bytes_status: "unavailable",
          note: "Bucket byte metering is not exposed via PostgREST; asset counts are shown from content_assets."
        },
        super_admin_schema: {
          user_presence_ready: presenceCheck.ok,
          audit_logs_ready: auditCheck.ok
        }
      });
    }

    // 10. AUDIT LOGS
    if (section === "audit-logs") {
      const actionFilter = String(qs.action_filter || "").trim().toLowerCase();
      const outcomeFilter = String(qs.outcome || "all").trim().toLowerCase();
      const page = clampPage(qs.page, 1);
      const pageSize = clampPageSize(qs.page_size, 25, 100);

      const logsRes = await safeRest(restFn, "super_admin_audit_logs?select=id,actor_email,action,target_type,target_id,outcome,ip_hash,user_agent,metadata,created_at&order=created_at.desc&limit=500");
      let rows = logsRes.data;
      if (actionFilter) rows = rows.filter(r => String(r.action || "").toLowerCase().includes(actionFilter));
      if (outcomeFilter !== "all") rows = rows.filter(r => r.outcome === outcomeFilter);

      const paged = paginate(rows, page, pageSize);
      return noStoreJson(200, {
        section: "audit-logs",
        table_ready: logsRes.ok,
        logs: paged.items,
        pagination: paged.pagination
      });
    }

    // 11. SETTINGS (read-only security posture — ZERO secrets!)
    if (section === "settings") {
      return noStoreJson(200, {
        section: "settings",
        security_policy: {
          authorized_super_admin_email: getAuthorizedSuperAdminEmail(),
          owner_bootstrap_available: String(auth.user?.email || "").trim().toLowerCase() === getAuthorizedSuperAdminEmail().trim().toLowerCase()
            && auth.user?.app_metadata?.super_admin !== true,
          public_registration_allowed: false,
          session_max_age_seconds: getSessionMaxAgeSeconds(),
          brute_force_max_failures: 5,
          brute_force_window_minutes: 15,
          require_app_metadata_flag: process.env.SUPER_ADMIN_REQUIRE_APP_METADATA === "true",
          live_payments_enabled: LIVE_PAYMENTS_ENABLED
        },
        provisioning_checklist: [
          "Provision the configured owner account in Supabase Auth with a strong unique password and confirmed email.",
          "Use the owner-only one-time activation control after password sign-in to set app_metadata.super_admin.",
          "Verify SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set only in server-side Netlify Functions env (never in frontend).",
          "Apply migration 20261228010000_super_admin_control_center.sql after explicit owner review and backup."
        ]
      });
    }

    return noStoreJson(400, { error: "Unknown section." });
  }

  // POST: Audited server-validated Super Admin mutations
  if (event.httpMethod === "POST") {
    let body = {};
    try {
      body = event.body ? JSON.parse(event.body) : {};
    } catch {
      return noStoreJson(400, { error: "Invalid JSON payload." });
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return noStoreJson(400, { error: "Invalid JSON payload." });
    }
    const action = String(body.action || "").trim().toLowerCase();
    trace.action = action;

    // Persist an intent record before any privileged change. If neither audit
    // store is writable, do not execute the mutation.
    async function beginAuditedMutation(targetType, targetId) {
      const entry = await writeSuperAdminAudit({
        actor_user_id: auth.user.id,
        actor_email: auth.user.email,
        action: "admin.mutation_requested",
        target_type: targetType,
        target_id: targetId,
        outcome: "success",
        ip_hash: auth.ipHash,
        user_agent: auth.userAgent,
        metadata: { requested_action: action }
      }, deps);
      if (!entry.written) {
        trace.auditBlocked = true;
        throw new Error("Audit log is unavailable.");
      }
    }

    // One-time owner bootstrap: only the already-authenticated configured owner
    // can grant the server-managed app_metadata flag to themself.
    // The target ID is never accepted from the client and existing app metadata is preserved.
    if (action === "bootstrap_owner_super_admin") {
      const configuredOwner = String(deps.authorizedEmail || getAuthorizedSuperAdminEmail()).trim().toLowerCase();
      if (!auth.user?.id || String(auth.user.email || "").trim().toLowerCase() !== configuredOwner) {
        return noStoreJson(403, { error: "Only the configured owner can bootstrap Super Admin access." });
      }
      const currentMetadata = auth.user.app_metadata && typeof auth.user.app_metadata === "object"
        ? auth.user.app_metadata
        : {};
      if (currentMetadata.super_admin === true) {
        return noStoreJson(200, { ok: true, already_enabled: true });
      }

      await beginAuditedMutation("auth_user_app_metadata", auth.user.id);
      await updateAuthUserFn(auth.user.id, {
        app_metadata: { ...currentMetadata, super_admin: true }
      });
      trace.resultAudit = await writeSuperAdminAudit({
        actor_user_id: auth.user.id,
        actor_email: auth.user.email,
        action: "owner.super_admin_bootstrapped",
        target_type: "auth_user",
        target_id: auth.user.id,
        outcome: "success",
        ip_hash: auth.ipHash,
        user_agent: auth.userAgent,
        metadata: { flag: "app_metadata.super_admin" }
      }, deps);
      return noStoreJson(200, { ok: true, super_admin: true });
    }

    if (action === "change_subscription") {
      const workspaceId = String(body.workspace_id || "").trim();
      const planId = String(body.plan_id || "").trim().toLowerCase();
      const status = String(body.status || "active").trim().toLowerCase();
      const reason = String(body.reason || "").trim();

      if (!workspaceId) return noStoreJson(400, { error: "workspace_id is required." });
      if (!getPlan(planId) && planId !== "internal") {
        return noStoreJson(400, { error: "Invalid plan_id. Must match real AIVANTA plan catalog." });
      }
      if (!["inactive", "trialing", "active", "past_due", "cancelled", "grandfathered"].includes(status)) {
        return noStoreJson(400, { error: "Invalid subscription status." });
      }
      if (reason.length < 3) {
        return noStoreJson(400, { error: "A reason (minimum 3 characters) is required for audit logging." });
      }

      const nowIso = nowDate.toISOString();
      const periodEndIso = new Date(nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();

      await beginAuditedMutation("workspace", workspaceId);
      await restFn("workspace_subscriptions?on_conflict=workspace_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=representation",
        body: JSON.stringify({
          workspace_id: workspaceId,
          plan_id: planId === "free" ? "starter" : planId,
          status: planId === "free" ? "inactive" : status,
          current_period_start: nowIso,
          current_period_end: periodEndIso,
          provider: "super_admin_manual",
          updated_at: nowIso
        })
      });

      trace.resultAudit = await writeSuperAdminAudit({
        actor_user_id: auth.user.id,
        actor_email: auth.user.email,
        action: "subscription.changed",
        target_type: "workspace",
        target_id: workspaceId,
        outcome: "success",
        ip_hash: auth.ipHash,
        user_agent: auth.userAgent,
        metadata: { plan_id: planId, status, reason }
      }, deps);

      return noStoreJson(200, { ok: true, workspace_id: workspaceId, plan_id: planId, status });
    }

    if (action === "set_account_status") {
      const targetUserId = String(body.user_id || "").trim();
      const nextStatus = String(body.status || "").trim().toLowerCase();
      const reason = String(body.reason || "").trim();

      if (!targetUserId) return noStoreJson(400, { error: "user_id is required." });
      if (targetUserId === auth.user.id) {
        return noStoreJson(400, { error: "Super Admin cannot suspend their own account." });
      }
      if (!["suspended", "active"].includes(nextStatus)) {
        return noStoreJson(400, { error: "status must be 'suspended' or 'active'." });
      }
      if (reason.length < 3) {
        return noStoreJson(400, { error: "A reason (minimum 3 characters) is required for audit logging." });
      }

      const patch = nextStatus === "suspended"
        ? { ban_duration: "876000h" }
        : { ban_duration: "none" };

      await beginAuditedMutation("user", targetUserId);
      await updateAuthUserFn(targetUserId, patch);

      trace.resultAudit = await writeSuperAdminAudit({
        actor_user_id: auth.user.id,
        actor_email: auth.user.email,
        action: nextStatus === "suspended" ? "user.suspended" : "user.reactivated",
        target_type: "user",
        target_id: targetUserId,
        outcome: "success",
        ip_hash: auth.ipHash,
        user_agent: auth.userAgent,
        metadata: { status: nextStatus, reason }
      }, deps);

      return noStoreJson(200, { ok: true, user_id: targetUserId, status: nextStatus });
    }

    if (action === "record_expense") {
      const category = String(body.category || "").trim().toLowerCase();
      const provider = String(body.provider || "").trim();
      const description = String(body.description || "").trim();
      const amountUsd = Number(body.amount_usd);
      const occurredOn = String(body.occurred_on || nowDate.toISOString().slice(0, 10)).trim();
      const isDirectCogs = body.is_direct_cogs !== false;

      if (!["ai_provider", "video_rendering", "storage", "infrastructure", "payment_fees", "other"].includes(category)) {
        return noStoreJson(400, { error: "Invalid expense category." });
      }
      if (!provider || provider.length > 120) return noStoreJson(400, { error: "Provider is required." });
      if (!Number.isFinite(amountUsd) || amountUsd < 0) return noStoreJson(400, { error: "Valid non-negative amount_usd is required." });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredOn)) return noStoreJson(400, { error: "occurred_on must be YYYY-MM-DD." });

      await beginAuditedMutation("platform_operational_expenses", null);
      const inserted = await restFn("platform_operational_expenses", {
        method: "POST",
        body: JSON.stringify({
          category,
          provider,
          description: description.slice(0, 300),
          amount_usd: round6(amountUsd),
          currency: "USD",
          is_direct_cogs: isDirectCogs,
          occurred_on: occurredOn,
          reference_id: body.reference_id ? String(body.reference_id).slice(0, 120) : null,
          recorded_by: auth.user.id
        })
      });

      trace.resultAudit = await writeSuperAdminAudit({
        actor_user_id: auth.user.id,
        actor_email: auth.user.email,
        action: "finance.expense_recorded",
        target_type: "platform_operational_expenses",
        target_id: inserted?.[0]?.id || null,
        outcome: "success",
        ip_hash: auth.ipHash,
        user_agent: auth.userAgent,
        metadata: { category, provider, amount_usd: round6(amountUsd), occurred_on: occurredOn }
      }, deps);

      return noStoreJson(201, { ok: true, expense: inserted?.[0] || null });
    }

    return noStoreJson(400, { error: "Unsupported action." });
  }

  return noStoreJson(405, { error: "Method not allowed." });
}

const READ_SECTIONS = new Set(["overview", "users", "user-detail", "workspaces", "subscriptions", "finance", "ai-costs", "social-accounts", "content-publishing", "system-health", "audit-logs", "settings"]);
const WRITE_ACTIONS = new Set(["bootstrap_owner_super_admin", "change_subscription", "set_account_status", "record_expense"]);

async function handleSuperAdminApi(event, deps = {}) {
  const trace = {};
  let response;
  try {
    response = await dispatchSuperAdminApi(event, deps, trace);
  } catch {
    response = trace.auditBlocked
      ? noStoreJson(503, { error: "Audit log is unavailable." })
      : noStoreJson(500, { error: "Super Admin request failed." });
  }
  const auth = trace.auth;
  if (!auth) return response;

  const writeAudit = (action, targetType, outcome, metadata = {}) => writeSuperAdminAudit({
    actor_user_id: auth.user.id,
    actor_email: auth.user.email,
    action,
    target_type: targetType,
    target_id: targetType === "user" ? String(event.queryStringParameters?.user_id || "") || null : null,
    outcome,
    ip_hash: auth.ipHash,
    user_agent: auth.userAgent,
    metadata
  }, deps);

  if (event.httpMethod === "GET") {
    const section = String(event.queryStringParameters?.section || "overview").trim().toLowerCase();
    const logged = await writeAudit(
      "admin.read",
      section === "user-detail" ? "user" : "super_admin_api",
      response.statusCode < 400 ? "success" : "error",
      { section: READ_SECTIONS.has(section) ? section : "unknown", status: response.statusCode }
    );
    if (!logged.written) return noStoreJson(503, { error: "Audit log is unavailable." });
  } else if (event.httpMethod === "POST") {
    if (trace.resultAudit && !trace.resultAudit.written) {
      return noStoreJson(503, {
        error: "The change was applied, but its audit record is incomplete.",
        code: "AUDIT_INCOMPLETE",
        applied: true
      });
    }
    if (response.statusCode >= 400 && !trace.auditBlocked) {
      await writeAudit("admin.mutation_failed", "super_admin_api", "error", {
        requested_action: WRITE_ACTIONS.has(trace.action) ? trace.action : "unknown",
        status: response.statusCode
      });
    }
  }
  return response;
}

exports.handler = withRuntimeGuard(async (event) => handleSuperAdminApi(event));
exports.handleSuperAdminApi = handleSuperAdminApi;
