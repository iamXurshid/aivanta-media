"use strict";
// Content Operations Center 2.0 — Unified Content Management, Calendar, Bulk Ops, AI Content Planning, and Dashboard Overview API.
const aivanta = require("./_shared/aivanta");
const { reserveAiRequest, releaseUsage } = require("./_shared/usage-limits");

// Metered AI planning uses the shared monthly_ai_requests quota (same as other AI endpoints).
function reserveMonthlyAiRequest(workspaceId, _kind, referenceKey) {
  return reserveAiRequest(workspaceId, referenceKey);
}
function releaseMonthlyAiRequest(workspaceId, _kind, referenceKey) {
  return releaseUsage(workspaceId, "monthly_ai_requests", referenceKey);
}

const VALID_STATUSES = new Set([
  "draft", "in_progress", "in_review", "approved",
  "scheduled", "publishing", "published", "failed", "rejected", "archived"
]);
const EDITABLE_BULK_STATUSES = new Set([
  "draft", "in_progress", "in_review", "approved", "scheduled", "archived"
]);
// Approval decisions belong to workspace owners and admins. Editors can create,
// edit and submit content, but cannot mark it approved (no self-approval).
const APPROVER_ROLES = new Set(["owner", "admin"]);
const APPROVAL_DENIED = "Only a workspace owner or admin can approve content.";

const VALID_PLATFORMS = new Set([
  "instagram", "facebook", "threads", "tiktok", "youtube", "telegram", "linkedin", "x"
]);
const VALID_CONTENT_TYPES = new Set([
  "post", "story", "reel", "short", "video", "carousel", "article"
]);

function clean(v, max = 4000) {
  return String(v ?? "").trim().slice(0, max);
}

function isUuid(v) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ""));
}

function isValidIsoDate(v) {
  if (!v) return false;
  const d = new Date(v);
  return !Number.isNaN(d.getTime());
}

function isFutureDate(v, now = Date.now()) {
  return isValidIsoDate(v) && new Date(v).getTime() > now;
}

const PAST_DATE_ERROR = "Choose a future date and time.";

// A post may be marked as scheduled only when it could really be published at that time.
// Returns the reason it cannot, or an empty string.
function scheduleProblem(post, platforms, connectedPlatforms, now = Date.now()) {
  if (!isFutureDate(post.scheduled_at, now)) return PAST_DATE_ERROR;
  if (!clean(post.content)) return "Add the post text before scheduling.";
  if (!platforms.length) return "Select at least one platform before scheduling.";
  if (platforms.some(p => !connectedPlatforms.has(p))) return "Connect an account for every selected platform before scheduling.";
  return "";
}

function isValidTimezone(tz) {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function normalizeHashtags(input) {
  const arr = Array.isArray(input) ? input : String(input || "").split(/[\s,]+/);
  const out = [];
  const seen = new Set();
  for (const raw of arr) {
    const tag = clean(raw, 60).replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    if (tag) {
      const normalized = "#" + tag;
      if (!seen.has(normalized.toLowerCase())) {
        seen.add(normalized.toLowerCase());
        out.push(normalized);
        if (out.length >= 30) break;
      }
    }
  }
  return out;
}

function normalizePlatforms(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const p of input) {
    const k = clean(p, 30).toLowerCase();
    if (VALID_PLATFORMS.has(k) && !out.includes(k)) out.push(k);
  }
  return out;
}

function isValidPlanDate(value, startDate, endDate) {
  const date = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + "T00:00:00.000Z");
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return false;
  return date >= startDate && date <= endDate;
}

function normalizeGeneratedPlanItems(items, context) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 60).map((it, idx) => {
    const rawTime = String(it.scheduled_time || "");
    const validTime = /^\d{2}:\d{2}$/.test(rawTime) &&
      Number(rawTime.slice(0, 2)) <= 23 && Number(rawTime.slice(3, 5)) <= 59;
    return {
      id: `plan-item-${idx + 1}`,
      scheduled_date: isValidPlanDate(it.scheduled_date, context.start_date, context.end_date)
        ? it.scheduled_date : context.start_date,
      scheduled_time: validTime ? rawTime : "10:00",
      platform: VALID_PLATFORMS.has(String(it.platform || "").toLowerCase()) ? String(it.platform).toLowerCase() : "instagram",
      content_type: VALID_CONTENT_TYPES.has(String(it.content_type || "").toLowerCase()) ? String(it.content_type).toLowerCase() : "post",
      title: clean(it.title, 180) || `Planned post #${idx + 1}`,
      caption_idea: clean(it.caption_idea, 1200),
      hashtags: normalizeHashtags(it.hashtags),
      status: "draft"
    };
  });
}

function planItemTimeToIso(date, time, timezone) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return null;
  const clock = /^\d{2}:\d{2}$/.test(String(time || "")) ? time : "10:00";
  const wallClock = Date.parse(`${date}T${clock}:00Z`);
  if (Number.isNaN(wallClock)) return null;
  const timeZone = isValidTimezone(timezone) ? timezone : "UTC";
  const offsetAt = ms => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
  };
  // The second pass corrects the offset around a daylight saving change.
  const guess = wallClock - offsetAt(wallClock);
  return new Date(wallClock - offsetAt(guess)).toISOString();
}

function buildDeterministicPlanItems(prompt, periodType, startDate, endDate, platformTargets, topics) {
  const start = new Date(startDate + "T09:00:00Z");
  const end = new Date(endDate + "T18:00:00Z");
  const spanDays = Math.max(1, Math.round((end - start) / 86400000) + 1);

  // Parse explicit counts from natural language prompt if platformTargets is empty
  const targets = { ...(platformTargets || {}) };
  if (!Object.keys(targets).length) {
    const pLower = String(prompt || "").toLowerCase();
    const detectedPlatform = [...VALID_PLATFORMS].find(p => pLower.includes(p)) || "instagram";
    const postMatch = pLower.match(/(\d+)\s*(?:ta\s+)?post/);
    const reelMatch = pLower.match(/(\d+)\s*(?:ta\s+)?reel/);
    const storyMatch = pLower.match(/(\d+)\s*(?:ta\s+)?stor/);
    const videoMatch = pLower.match(/(\d+)\s*(?:ta\s+)?video/);
    const items = [];
    const postCount = postMatch ? Math.min(20, Number(postMatch[1])) : 3;
    const reelCount = reelMatch ? Math.min(15, Number(reelMatch[1])) : 2;
    const storyCount = storyMatch ? Math.min(15, Number(storyMatch[1])) : 0;
    const videoCount = videoMatch ? Math.min(10, Number(videoMatch[1])) : 0;
    const slots = [
      ...Array.from({ length: postCount }, () => ({ platform: detectedPlatform, content_type: "post" })),
      ...Array.from({ length: reelCount }, () => ({ platform: detectedPlatform, content_type: "reel" })),
      ...Array.from({ length: storyCount }, () => ({ platform: detectedPlatform, content_type: "story" })),
      ...Array.from({ length: videoCount }, () => ({ platform: detectedPlatform, content_type: "video" }))
    ];
    slots.forEach((slot, idx) => {
      const dayOffset = Math.floor((idx * spanDays) / Math.max(1, slots.length));
      const d = new Date(start.getTime() + dayOffset * 86400000);
      const topic = (topics && topics[idx % topics.length]) || `${slot.platform.toUpperCase()} ${slot.content_type} #${idx + 1}`;
      items.push({
        id: `plan-item-${idx + 1}`,
        scheduled_date: d.toISOString().slice(0, 10),
        scheduled_time: idx % 2 === 0 ? "10:00" : "18:00",
        platform: slot.platform,
        content_type: slot.content_type,
        title: `${topic}`,
        caption_idea: `Draft idea for ${topic} (${slot.content_type} on ${slot.platform}). Review and edit before approving.`,
        hashtags: ["#aivanta", `#${slot.platform}`, `#${slot.content_type}`],
        status: "draft"
      });
    });
    return items;
  }

  const slots = [];
  for (const [plat, countRaw] of Object.entries(targets)) {
    const p = plat.toLowerCase();
    if (!VALID_PLATFORMS.has(p)) continue;
    const cnt = Math.min(30, Math.max(0, Number(countRaw) || 0));
    for (let i = 0; i < cnt; i++) {
      slots.push({ platform: p, content_type: i % 3 === 1 ? "reel" : "post" });
    }
  }
  return slots.map((slot, idx) => {
    const dayOffset = Math.floor((idx * spanDays) / Math.max(1, slots.length));
    const d = new Date(start.getTime() + dayOffset * 86400000);
    const topic = (topics && topics[idx % topics.length]) || `${slot.platform} ${slot.content_type} #${idx + 1}`;
    return {
      id: `plan-item-${idx + 1}`,
      scheduled_date: d.toISOString().slice(0, 10),
      scheduled_time: idx % 2 === 0 ? "10:00" : "18:00",
      platform: slot.platform,
      content_type: slot.content_type,
      title: topic,
      caption_idea: `Draft concept for ${topic} tailored for ${slot.platform}.`,
      hashtags: ["#aivanta", `#${slot.platform}`],
      status: "draft"
    };
  });
}

function deriveEffectivePostStatus(post, pubs) {
  if (post.status === "archived" || post.status === "failed") return post.status;
  if (pubs && pubs.length) {
    if (pubs.every(p => p.status === "published")) return "published";
    if (pubs.some(p => p.status === "publishing")) return "publishing";
    if (pubs.some(p => p.status === "failed") && !pubs.some(p => ["queued", "publishing"].includes(p.status))) return "failed";
    if (pubs.some(p => p.status === "queued" && p.scheduled_at)) return "scheduled";
  }
  return post.status || "draft";
}

function summarizeOverview(posts, publications, plans, clientTimezone, now = new Date()) {
  const pubByPost = new Map();
  for (const pub of publications || []) {
    if (!pubByPost.has(pub.post_id)) pubByPost.set(pub.post_id, []);
    pubByPost.get(pub.post_id).push(pub);
  }

  const counts = {
    total_content: 0,
    drafts: 0,
    in_progress: 0,
    pending_approval: 0,
    approved: 0,
    scheduled: 0,
    publishing: 0,
    published: 0,
    failed: 0,
    archived: 0
  };
  const platformMap = new Map();
  const upcoming = [];

  for (const post of posts || []) {
    counts.total_content++;
    const pubs = pubByPost.get(post.id) || [];
    const st = deriveEffectivePostStatus(post, pubs);
    if (st === "draft") counts.drafts++;
    else if (st === "in_progress") counts.in_progress++;
    else if (st === "in_review") counts.pending_approval++;
    else if (st === "approved") counts.approved++;
    else if (st === "scheduled") counts.scheduled++;
    else if (st === "publishing") counts.publishing++;
    else if (st === "published") counts.published++;
    else if (st === "failed" || st === "rejected") counts.failed++;
    else if (st === "archived") counts.archived++;

    const platforms = new Set([
      ...(Array.isArray(post.target_platforms) ? post.target_platforms : []),
      ...pubs.map(p => p.platform)
    ]);
    for (const plat of platforms) {
      platformMap.set(plat, (platformMap.get(plat) || 0) + 1);
    }

    const schedAt = post.scheduled_at || pubs.map(p => p.scheduled_at).filter(Boolean).sort()[0] || null;
    if (schedAt && ["scheduled", "approved", "in_review", "draft"].includes(st) && new Date(schedAt).getTime() >= now.getTime() - 3600000) {
      upcoming.push({
        id: post.id,
        title: post.title || "(Untitled post)",
        status: st,
        scheduled_at: schedAt,
        platforms: [...platforms],
        content_type: post.content_type || "post"
      });
    }
  }

  upcoming.sort((a, b) => String(a.scheduled_at).localeCompare(String(b.scheduled_at)));

  const recentActivity = [...(posts || [])]
    .sort((a, b) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at)))
    .slice(0, 10)
    .map(p => ({
      id: p.id,
      title: p.title || "(Untitled post)",
      status: deriveEffectivePostStatus(p, pubByPost.get(p.id) || []),
      updated_at: p.updated_at || p.created_at,
      platforms: Array.isArray(p.target_platforms) && p.target_platforms.length
        ? p.target_platforms
        : [...new Set((pubByPost.get(p.id) || []).map(x => x.platform))]
    }));

  const todayIso = now.toISOString().slice(0, 10);
  const weekEndIso = new Date(now.getTime() + 7 * 86400000).toISOString().slice(0, 10);
  const thisWeekPlan = (plans || []).find(pl =>
    pl.status !== "archived" && pl.start_date <= weekEndIso && pl.end_date >= todayIso
  ) || (plans || []).find(pl => pl.status !== "archived") || null;

  return {
    counts,
    upcoming_publications: upcoming.slice(0, 10),
    recent_activity: recentActivity,
    platform_distribution: [...platformMap.entries()].map(([platform, count]) => ({ platform, count })).sort((a, b) => b.count - a.count),
    this_week_plan: thisWeekPlan,
    client_timezone: clientTimezone || "UTC"
  };
}

function createHandler(deps = {}) {
  const {
    authenticate = aivanta.authenticate,
    rest = aivanta.rest,
    json = aivanta.json,
    audit = aivanta.audit,
    reserveAiQuota = reserveMonthlyAiRequest,
    releaseAiQuota = releaseMonthlyAiRequest,
    aiPlanGenerator = null
  } = deps;

  async function getClient(clientId, userId, write = false) {
    if (!isUuid(clientId)) return null;
    const clients = await rest(`workspace_clients?id=eq.${encodeURIComponent(clientId)}&select=id,workspace_id,name,timezone,brand_profile&limit=1`);
    const client = clients?.[0];
    if (!client) return null;
    const members = await rest(`workspace_members?workspace_id=eq.${encodeURIComponent(client.workspace_id)}&user_id=eq.${encodeURIComponent(userId)}&select=role&limit=1`);
    const role = members?.[0]?.role;
    if (!role) return null;
    if (write && !["owner", "admin", "editor"].includes(role)) return null;
    return { ...client, role };
  }

  async function listPostsSafe(clientId) {
    const full = "id,client_id,campaign_id,title,content,media,platform_variants,content_type,status,approval_status,scheduled_at,hashtags,target_platforms,content_plan_id,created_at,updated_at";
    try {
      return (await rest(`marketing_posts?client_id=eq.${encodeURIComponent(clientId)}&select=${full}&order=updated_at.desc&limit=500`)) || [];
    } catch {
      const base = "id,client_id,campaign_id,title,content,media,platform_variants,content_type,status,approval_status,created_at,updated_at";
      const rows = (await rest(`marketing_posts?client_id=eq.${encodeURIComponent(clientId)}&select=${base}&order=updated_at.desc&limit=500`)) || [];
      return rows.map(r => ({ ...r, scheduled_at: null, hashtags: [], target_platforms: [], content_plan_id: null }));
    }
  }

  async function listPlansSafe(clientId) {
    try {
      return (await rest(`content_plans?client_id=eq.${encodeURIComponent(clientId)}&select=*&order=start_date.desc&limit=100`)) || [];
    } catch {
      return [];
    }
  }

  async function callAiPlanner(prompt, context) {
    if (typeof aiPlanGenerator === "function") {
      return aiPlanGenerator(prompt, context);
    }
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      // Deterministic structured plan fallback when no external AI key is configured
      return {
        provider: "structured_planner",
        items: buildDeterministicPlanItems(prompt, context.period_type, context.start_date, context.end_date, context.platform_targets, context.topics)
      };
    }
    const model = process.env.AIVANTA_GEMINI_MODEL || "gemini-2.5-flash";
    const sysPrompt = [
      "You are AIVANTA Content Planning AI. Return ONLY valid JSON with key \"items\" (array of objects).",
      "Each item must have: scheduled_date (YYYY-MM-DD between start_date and end_date), scheduled_time (HH:MM), platform (instagram|facebook|threads|tiktok|youtube|telegram|linkedin|x), content_type (post|story|reel|short|video|carousel|article), title, caption_idea, hashtags (array of strings).",
      `Period: ${context.period_type}, start_date: ${context.start_date}, end_date: ${context.end_date}, goals: ${context.goals || "general growth"}, frequency: ${context.frequency || "balanced"}.`,
      `User request: ${prompt}`
    ].join("\n");

    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: sysPrompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.5 }
      })
    });
    if (!response.ok) throw new Error(`AI provider returned HTTP ${response.status}`);
    const payload = await response.json();
    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = JSON.parse(rawText);
    const items = normalizeGeneratedPlanItems(parsed.items, context);
    return { provider: "gemini", model, items: items.length ? items : buildDeterministicPlanItems(prompt, context.period_type, context.start_date, context.end_date, context.platform_targets, context.topics) };
  }

  return async function handler(event) {
    if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
    if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });

    try {
      const auth = await authenticate(event);
      if (auth.error) return auth.error;
      const user = auth.user;

      if (event.httpMethod === "GET") {
        const q = event.queryStringParameters || {};
        const clientId = clean(q.client_id, 64);
        const view = clean(q.view, 30) || "posts";
        if (!clientId) return json(400, { error: "client_id is required." });

        const client = await getClient(clientId, user.id, false);
        if (!client) return json(403, { error: "Workspace access denied." });

        if (view === "overview") {
          const [posts, publications, plans] = await Promise.all([
            listPostsSafe(clientId),
            rest(`marketing_publications?client_id=eq.${encodeURIComponent(clientId)}&select=id,post_id,platform,status,scheduled_at,published_at,last_error_code,last_error_message&order=created_at.desc&limit=1000`),
            listPlansSafe(clientId)
          ]);
          return json(200, summarizeOverview(posts, publications || [], plans, client.timezone));
        }

        if (view === "plans") {
          const plans = await listPlansSafe(clientId);
          return json(200, { plans, client_timezone: client.timezone || "UTC" });
        }

        if (view === "post_detail") {
          const postId = clean(q.post_id, 64);
          if (!isUuid(postId)) return json(400, { error: "Valid post_id is required." });
          const posts = await listPostsSafe(clientId);
          const post = posts.find(p => p.id === postId);
          if (!post) return json(404, { error: "Post not found in this workspace." });
          const pubs = (await rest(`marketing_publications?client_id=eq.${encodeURIComponent(clientId)}&post_id=eq.${encodeURIComponent(postId)}&select=*&order=created_at.desc`)) || [];
          let attempts = [];
          if (pubs.length) {
            const pubIds = pubs.map(p => encodeURIComponent(p.id)).join(",");
            attempts = (await rest(`marketing_publication_attempts?publication_id=in.(${pubIds})&select=*&order=started_at.desc&limit=100`)) || [];
          }
          return json(200, {
            post: { ...post, effective_status: deriveEffectivePostStatus(post, pubs), publications: pubs, attempts },
            client_timezone: client.timezone || "UTC"
          });
        }

        // view === "posts" | "calendar"
        const [posts, publications, accounts] = await Promise.all([
          listPostsSafe(clientId),
          rest(`marketing_publications?client_id=eq.${encodeURIComponent(clientId)}&select=id,post_id,social_account_id,platform,status,scheduled_at,published_at,permalink,last_error_code,last_error_message,attempt_count&order=created_at.desc&limit=1000`),
          rest(`social_accounts?client_id=eq.${encodeURIComponent(clientId)}&status=neq.disconnected&select=id,platform,account_name,account_handle,status&order=platform.asc`)
        ]);

        const pubByPost = new Map();
        for (const pub of publications || []) {
          if (!pubByPost.has(pub.post_id)) pubByPost.set(pub.post_id, []);
          pubByPost.get(pub.post_id).push(pub);
        }

        let enriched = posts.map(post => {
          const pubs = pubByPost.get(post.id) || [];
          const platforms = [...new Set([
            ...(Array.isArray(post.target_platforms) ? post.target_platforms : []),
            ...pubs.map(p => p.platform)
          ])];
          const scheduledAt = post.scheduled_at || pubs.map(p => p.scheduled_at).filter(Boolean).sort()[0] || null;
          return {
            ...post,
            effective_status: deriveEffectivePostStatus(post, pubs),
            platforms,
            scheduled_at: scheduledAt,
            publications: pubs,
            last_error: pubs.find(p => p.last_error_message)?.last_error_message || null
          };
        });

        const search = clean(q.q, 120).toLowerCase();
        const platFilter = clean(q.platform, 30).toLowerCase();
        const statusFilter = clean(q.status, 30).toLowerCase();
        const dateFrom = clean(q.date_from, 30);
        const dateTo = clean(q.date_to, 30);
        const sort = clean(q.sort, 30) || "updated_desc";

        if (search) {
          enriched = enriched.filter(p =>
            String(p.title || "").toLowerCase().includes(search) ||
            String(p.content || "").toLowerCase().includes(search) ||
            (p.hashtags || []).some(h => h.toLowerCase().includes(search))
          );
        }
        if (platFilter && platFilter !== "all") {
          enriched = enriched.filter(p => p.platforms.includes(platFilter));
        }
        if (statusFilter && statusFilter !== "all") {
          enriched = enriched.filter(p => p.effective_status === statusFilter || p.status === statusFilter);
        }
        if (dateFrom) {
          enriched = enriched.filter(p => String(p.scheduled_at || p.created_at || "").slice(0, 10) >= dateFrom);
        }
        if (dateTo) {
          enriched = enriched.filter(p => String(p.scheduled_at || p.created_at || "").slice(0, 10) <= dateTo);
        }

        if (sort === "scheduled_asc") {
          enriched.sort((a, b) => String(a.scheduled_at || "9999").localeCompare(String(b.scheduled_at || "9999")));
        } else if (sort === "scheduled_desc") {
          enriched.sort((a, b) => String(b.scheduled_at || "").localeCompare(String(a.scheduled_at || "")));
        } else if (sort === "title_asc") {
          enriched.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
        } else {
          enriched.sort((a, b) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at)));
        }

        return json(200, {
          posts: enriched,
          social_accounts: accounts || [],
          client_timezone: client.timezone || "UTC"
        });
      }

      // POST actions (write permission required)
      let body;
      try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Invalid JSON body." }); }
      const clientId = clean(body.client_id, 64);
      const action = clean(body.action, 50);
      if (!clientId || !action) return json(400, { error: "client_id and action are required." });

      const client = await getClient(clientId, user.id, true);
      if (!client) return json(403, { error: "Editor access to this workspace is required." });

      // Platforms come from the post itself and from deliveries already created for it in Workflow.
      const findScheduleProblems = async posts => {
        const ids = posts.map(p => p.id).filter(isUuid);
        const [accounts, deliveries] = await Promise.all([
          rest(`social_accounts?client_id=eq.${encodeURIComponent(clientId)}&status=eq.connected&select=platform`),
          ids.length
            ? rest(`marketing_publications?client_id=eq.${encodeURIComponent(clientId)}&post_id=in.(${ids.map(encodeURIComponent).join(",")})&status=in.(queued,awaiting_approval)&select=post_id,platform`)
            : []
        ]);
        const connected = new Set((accounts || []).map(a => a.platform));
        const problems = new Map();
        for (const post of posts) {
          const platforms = [...new Set([
            ...normalizePlatforms(post.target_platforms),
            ...(deliveries || []).filter(d => d.post_id === post.id).map(d => d.platform)
          ])];
          const problem = scheduleProblem(post, platforms, connected);
          if (problem) problems.set(post.id, problem);
        }
        return problems;
      };
      const notReady = (problems, total = 1) => json(400, {
        error: [...problems.values()][0], code: "SCHEDULE_NOT_READY",
        blocked_ids: [...problems.keys()].filter(Boolean), blocked_count: problems.size, selected_count: total
      });

      if (action === "update_timezone") {
        const tz = clean(body.timezone, 80);
        if (!tz || !isValidTimezone(tz)) return json(400, { error: "Valid IANA timezone is required." });
        const updated = await rest(
          `workspace_clients?id=eq.${encodeURIComponent(clientId)}`,
          { method: "PATCH", body: JSON.stringify({ timezone: tz, updated_at: new Date().toISOString() }) }
        );
        return json(200, { timezone: updated?.[0]?.timezone || tz });
      }

      if (action === "create_post") {
        const status = VALID_STATUSES.has(body.status) ? body.status : "draft";
        const contentType = VALID_CONTENT_TYPES.has(body.content_type) ? body.content_type : "post";
        const scheduledAt = body.scheduled_at ? (isValidIsoDate(body.scheduled_at) ? new Date(body.scheduled_at).toISOString() : null) : null;
        if (body.scheduled_at && !scheduledAt) return json(400, { error: "Invalid scheduled_at date." });
        if (scheduledAt && !isFutureDate(scheduledAt)) return json(400, { error: PAST_DATE_ERROR, code: "SCHEDULE_NOT_READY" });
        if (status === "approved" && !APPROVER_ROLES.has(client.role)) {
          return json(403, { error: APPROVAL_DENIED, code: "APPROVAL_ROLE_REQUIRED" });
        }
        const payload = {
          client_id: clientId,
          title: clean(body.title, 200) || "Untitled post",
          content: clean(body.content, 10000),
          media: Array.isArray(body.media) ? body.media.slice(0, 10) : [],
          platform_variants: body.platform_variants && typeof body.platform_variants === "object" ? body.platform_variants : {},
          content_type: contentType,
          // A scheduled_at value is metadata on a draft until the user explicitly
          // chooses the Scheduled status. Never silently promote a draft.
          status,
          approval_status: status === "approved" ? "approved" : "pending",
          scheduled_at: scheduledAt,
          hashtags: normalizeHashtags(body.hashtags),
          target_platforms: normalizePlatforms(body.target_platforms),
          content_plan_id: isUuid(body.content_plan_id) ? body.content_plan_id : null,
          created_by: user.id
        };
        if (status === "scheduled") {
          const problems = await findScheduleProblems([payload]);
          if (problems.size) return notReady(problems);
        }
        const inserted = await rest("marketing_posts", { method: "POST", body: JSON.stringify(payload) });
        await audit(user.id, "content_ops.create_post", "marketing_posts", inserted?.[0]?.id, { client_id: clientId, status: payload.status });
        return json(201, { post: inserted?.[0] });
      }

      if (action === "update_post") {
        const postId = clean(body.post_id, 64);
        if (!isUuid(postId)) return json(400, { error: "Valid post_id is required." });
        const patch = { updated_at: new Date().toISOString() };
        if (body.title !== undefined) patch.title = clean(body.title, 200);
        if (body.content !== undefined) patch.content = clean(body.content, 10000);
        if (body.media !== undefined && Array.isArray(body.media)) patch.media = body.media.slice(0, 10);
        if (body.content_type !== undefined && VALID_CONTENT_TYPES.has(body.content_type)) patch.content_type = body.content_type;
        if (body.status !== undefined) {
          if (!VALID_STATUSES.has(body.status)) return json(400, { error: "Invalid post status." });
          if (body.status === "approved" && !APPROVER_ROLES.has(client.role)) {
            return json(403, { error: APPROVAL_DENIED, code: "APPROVAL_ROLE_REQUIRED" });
          }
          patch.status = body.status;
          // A post that returns to draft is edited and reviewed from the start.
          if (body.status === "draft") patch.approval_status = "pending";
        }
        if (body.hashtags !== undefined) patch.hashtags = normalizeHashtags(body.hashtags);
        if (body.target_platforms !== undefined) patch.target_platforms = normalizePlatforms(body.target_platforms);
        if (body.scheduled_at !== undefined) {
          if (!body.scheduled_at) {
            patch.scheduled_at = null;
          } else if (isValidIsoDate(body.scheduled_at)) {
            patch.scheduled_at = new Date(body.scheduled_at).toISOString();
          } else {
            return json(400, { error: "Invalid scheduled_at date." });
          }
        }
        if (patch.scheduled_at || patch.status === "scheduled") {
          const rows = await rest(`marketing_posts?id=eq.${encodeURIComponent(postId)}&client_id=eq.${encodeURIComponent(clientId)}&select=id,content,status,scheduled_at,target_platforms&limit=1`);
          const current = rows?.[0];
          if (!current) return json(404, { error: "Post not found in this workspace." });
          const moved = patch.scheduled_at && new Date(patch.scheduled_at).getTime() !== new Date(current.scheduled_at || 0).getTime();
          if (moved && !isFutureDate(patch.scheduled_at)) return json(400, { error: PAST_DATE_ERROR, code: "SCHEDULE_NOT_READY" });
          const next = { ...current, ...patch };
          if (next.status === "scheduled" && (patch.status === "scheduled" || moved)) {
            const problems = await findScheduleProblems([next]);
            if (problems.size) return notReady(problems);
          }
        }
        const updated = await rest(
          `marketing_posts?id=eq.${encodeURIComponent(postId)}&client_id=eq.${encodeURIComponent(clientId)}`,
          { method: "PATCH", body: JSON.stringify(patch) }
        );
        if (!updated?.length) return json(404, { error: "Post not found in this workspace." });
        return json(200, { post: updated[0] });
      }

      if (action === "reschedule_post") {
        const postId = clean(body.post_id, 64);
        if (!isUuid(postId) || !isValidIsoDate(body.scheduled_at)) {
          return json(400, { error: "Valid post_id and scheduled_at ISO timestamp are required." });
        }
        const iso = new Date(body.scheduled_at).toISOString();
        if (!isFutureDate(iso)) return json(400, { error: PAST_DATE_ERROR, code: "SCHEDULE_NOT_READY" });
        const existing = await rest(`marketing_posts?id=eq.${encodeURIComponent(postId)}&client_id=eq.${encodeURIComponent(clientId)}&select=id,status,content,target_platforms&limit=1`);
        if (!existing?.length) return json(404, { error: "Post not found in this workspace." });
        // Moving a draft to another calendar day keeps it a draft.
        const nextStatus = !body.keep_status && ["draft", "in_progress", "approved", "scheduled"].includes(existing[0].status) ? "scheduled" : existing[0].status;
        if (nextStatus === "scheduled") {
          const problems = await findScheduleProblems([{ ...existing[0], scheduled_at: iso }]);
          if (problems.size) return notReady(problems);
        }
        const updated = await rest(
          `marketing_posts?id=eq.${encodeURIComponent(postId)}&client_id=eq.${encodeURIComponent(clientId)}`,
          { method: "PATCH", body: JSON.stringify({ scheduled_at: iso, status: nextStatus, updated_at: new Date().toISOString() }) }
        );
        // Also reschedule any queued publications for this post
        await rest(
          `marketing_publications?post_id=eq.${encodeURIComponent(postId)}&client_id=eq.${encodeURIComponent(clientId)}&status=in.(queued,awaiting_approval)`,
          { method: "PATCH", body: JSON.stringify({ scheduled_at: iso, updated_at: new Date().toISOString() }) }
        ).catch(() => null);
        return json(200, { post: updated?.[0] });
      }

      if (action === "duplicate_post") {
        const postId = clean(body.post_id, 64);
        if (!isUuid(postId)) return json(400, { error: "Valid post_id is required." });
        const rows = await rest(`marketing_posts?id=eq.${encodeURIComponent(postId)}&client_id=eq.${encodeURIComponent(clientId)}&limit=1`);
        const src = rows?.[0];
        if (!src) return json(404, { error: "Post not found in this workspace." });
        const inserted = await rest("marketing_posts", {
          method: "POST",
          body: JSON.stringify({
            client_id: clientId,
            campaign_id: src.campaign_id || null,
            title: clean(`${src.title || "Untitled"} (Copy)`, 200),
            content: src.content || "",
            media: src.media || [],
            platform_variants: src.platform_variants || {},
            content_type: src.content_type || "post",
            status: "draft",
            approval_status: "pending",
            scheduled_at: null,
            hashtags: src.hashtags || [],
            target_platforms: src.target_platforms || [],
            created_by: user.id
          })
        });
        return json(201, { post: inserted?.[0] });
      }

      if (action === "archive_post" || action === "delete_post") {
        const postId = clean(body.post_id, 64);
        if (!isUuid(postId)) return json(400, { error: "Valid post_id is required." });
        if (action === "archive_post") {
          const updated = await rest(
            `marketing_posts?id=eq.${encodeURIComponent(postId)}&client_id=eq.${encodeURIComponent(clientId)}`,
            { method: "PATCH", body: JSON.stringify({ status: "archived", updated_at: new Date().toISOString() }) }
          );
          if (!updated?.length) return json(404, { error: "Post not found in this workspace." });
          return json(200, { post: updated[0] });
        }
        const existing = await rest(`marketing_posts?id=eq.${encodeURIComponent(postId)}&client_id=eq.${encodeURIComponent(clientId)}&select=id&limit=1`);
        if (!existing?.length) return json(404, { error: "Post not found in this workspace." });
        await rest(`marketing_posts?id=eq.${encodeURIComponent(postId)}&client_id=eq.${encodeURIComponent(clientId)}`, { method: "DELETE" });
        await audit(user.id, "content_ops.delete_post", "marketing_posts", postId, { client_id: clientId });
        return json(200, { deleted_id: postId });
      }

      // Phase 6: Bulk Operations (server-side ownership verified, max 100)
      if (["bulk_status", "bulk_schedule", "bulk_archive", "bulk_delete", "bulk_platforms"].includes(action)) {
        const ids = Array.isArray(body.post_ids) ? body.post_ids.map(x => clean(x, 64)).filter(isUuid).slice(0, 100) : [];
        if (!ids.length) return json(400, { error: "Select at least one valid post." });
        const filter = ids.map(encodeURIComponent).join(",");
        const owned = await rest(`marketing_posts?id=in.(${filter})&client_id=eq.${encodeURIComponent(clientId)}&select=id,content,scheduled_at,target_platforms`);
        const ownedIds = (owned || []).map(r => r.id);
        if (!ownedIds.length) return json(404, { error: "No matching posts found in this workspace." });
        const ownedFilter = ownedIds.map(encodeURIComponent).join(",");
        const nowIso = new Date().toISOString();

        if (action === "bulk_delete") {
          await rest(`marketing_posts?id=in.(${ownedFilter})&client_id=eq.${encodeURIComponent(clientId)}`, { method: "DELETE" });
          await audit(user.id, "content_ops.bulk_delete", "marketing_posts", ownedIds[0], { client_id: clientId, count: ownedIds.length });
          return json(200, { affected_ids: ownedIds, affected_count: ownedIds.length });
        }
        if (action === "bulk_archive") {
          await rest(`marketing_posts?id=in.(${ownedFilter})&client_id=eq.${encodeURIComponent(clientId)}`, {
            method: "PATCH", body: JSON.stringify({ status: "archived", updated_at: nowIso })
          });
          return json(200, { affected_ids: ownedIds, affected_count: ownedIds.length, status: "archived" });
        }
        if (action === "bulk_status") {
          const st = clean(body.status, 30);
          if (!EDITABLE_BULK_STATUSES.has(st)) return json(400, { error: "Invalid bulk status." });
          if (st === "approved" && !APPROVER_ROLES.has(client.role)) {
            return json(403, { error: APPROVAL_DENIED, code: "APPROVAL_ROLE_REQUIRED" });
          }
          if (st === "scheduled") {
            const problems = await findScheduleProblems(owned);
            if (problems.size) return notReady(problems, ownedIds.length);
          }
          await rest(`marketing_posts?id=in.(${ownedFilter})&client_id=eq.${encodeURIComponent(clientId)}`, {
            method: "PATCH", body: JSON.stringify({ status: st, ...(st === "draft" ? { approval_status: "pending" } : {}), updated_at: nowIso })
          });
          return json(200, { affected_ids: ownedIds, affected_count: ownedIds.length, status: st });
        }
        // PostgREST PATCH applies one payload to every matching row.
        // Group rows by identical payload; always retain the workspace filter.
        const patchGroups = async patchesByKey => {
          for (const { ids: groupIds, patch } of patchesByKey.values()) {
            const groupFilter = groupIds.map(encodeURIComponent).join(",");
            await rest(`marketing_posts?id=in.(${groupFilter})&client_id=eq.${encodeURIComponent(clientId)}`, {
              method: "PATCH", body: JSON.stringify(patch)
            });
          }
        };
        const addPatch = (groups, id, patch) => {
          const key = JSON.stringify(patch);
          if (!groups.has(key)) groups.set(key, { ids: [], patch });
          groups.get(key).ids.push(id);
        };

        if (action === "bulk_schedule") {
          if (!isValidIsoDate(body.scheduled_at)) return json(400, { error: "Valid scheduled_at is required." });
          const baseTime = new Date(body.scheduled_at).getTime();
          const problems = await findScheduleProblems(owned.map(p => ({ ...p, scheduled_at: body.scheduled_at })));
          if (problems.size) return notReady(problems, ownedIds.length);
          const staggerHours = Math.max(0, Math.min(168, Number(body.stagger_hours || 0)));
          const groups = new Map();
          for (let i = 0; i < ownedIds.length; i++) {
            const iso = new Date(baseTime + i * staggerHours * 3600000).toISOString();
            addPatch(groups, ownedIds[i], { scheduled_at: iso, status: "scheduled", updated_at: nowIso });
          }
          await patchGroups(groups);
          return json(200, { affected_ids: ownedIds, affected_count: ownedIds.length });
        }
        if (action === "bulk_platforms") {
          const mode = ["add", "remove", "replace"].includes(body.mode) ? body.mode : "replace";
          const platforms = normalizePlatforms(body.platforms);
          if (!platforms.length && mode !== "replace") return json(400, { error: "Select at least one valid platform." });
          const groups = new Map();
          for (const row of owned) {
            const cur = Array.isArray(row.target_platforms) ? row.target_platforms : [];
            let next = platforms;
            if (mode === "add") next = [...new Set([...cur, ...platforms])];
            else if (mode === "remove") next = cur.filter(p => !platforms.includes(p));
            addPatch(groups, row.id, { target_platforms: next, updated_at: nowIso });
          }
          await patchGroups(groups);
          return json(200, { affected_ids: ownedIds, affected_count: ownedIds.length, mode, platforms });
        }
      }

      // Phase 7: Content Planning & AI Plan Generation
      if (action === "create_plan" || action === "generate_ai_plan") {
        const periodType = body.period_type === "monthly" ? "monthly" : "weekly";
        const today = new Date().toISOString().slice(0, 10);
        const defaultEnd = new Date(Date.now() + (periodType === "monthly" ? 30 : 7) * 86400000).toISOString().slice(0, 10);
        const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.start_date || "")) ? body.start_date : today;
        const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.end_date || "")) ? body.end_date : defaultEnd;
        if (endDate < startDate) return json(400, { error: "end_date must be on or after start_date." });

        const title = clean(body.title, 180) || (periodType === "monthly" ? `Monthly Plan (${startDate})` : `Weekly Plan (${startDate})`);
        const goals = clean(body.goals, 1000);
        const frequency = clean(body.frequency, 200);
        const aiPrompt = clean(body.prompt, 2000);
        const platformTargets = body.platform_targets && typeof body.platform_targets === "object" ? body.platform_targets : {};
        const topics = Array.isArray(body.topics) ? body.topics.map(t => clean(t, 120)).filter(Boolean).slice(0, 30) : [];

        let planItems = Array.isArray(body.plan_items) ? body.plan_items.slice(0, 60) : [];
        let providerUsed = "manual";

        if (action === "generate_ai_plan") {
          if (!aiPrompt && !Object.keys(platformTargets).length) {
            return json(400, { error: "Provide an AI planning prompt or platform targets." });
          }
          let quotaReserved = false;
          const refKey = `content_plan_${clientId}_${Date.now()}`;
          if (process.env.GEMINI_API_KEY) {
            // Fail closed: a real provider call is never made without a quota reservation.
            await reserveAiQuota(client.workspace_id, "content_plan", refKey);
            quotaReserved = true;
          }
          try {
            const generated = await callAiPlanner(aiPrompt, {
              period_type: periodType,
              start_date: startDate,
              end_date: endDate,
              goals,
              frequency,
              platform_targets: platformTargets,
              topics
            });
            planItems = generated.items || [];
            providerUsed = generated.provider || "ai";
          } catch (err) {
            if (quotaReserved && typeof releaseAiQuota === "function") {
              await releaseAiQuota(client.workspace_id, "content_plan", refKey).catch(() => null);
            }
            throw err;
          }
          if (!planItems.length) {
            if (quotaReserved && typeof releaseAiQuota === "function") {
              await releaseAiQuota(client.workspace_id, "content_plan", refKey).catch(() => null);
            }
            return json(502, { error: "AI planner did not return any posts. Try a more specific prompt." });
          }
        }

        // A manual plan is described by post counts per platform; turn them into dated items.
        if (!planItems.length && Object.values(platformTargets).some(count => Number(count) > 0)) {
          planItems = buildDeterministicPlanItems("", periodType, startDate, endDate, platformTargets, topics).slice(0, 60);
        }
        if (!planItems.length) {
          return json(400, { error: "Add at least one post before saving a content plan." });
        }

        const inserted = await rest("content_plans", {
          method: "POST",
          body: JSON.stringify({
            client_id: clientId,
            title,
            period_type: periodType,
            start_date: startDate,
            end_date: endDate,
            goals,
            platform_targets: platformTargets,
            topics,
            frequency,
            ai_prompt: aiPrompt,
            plan_items: planItems,
            status: "draft", // AI NEVER auto-publishes or auto-approves
            created_by: user.id
          })
        });
        await audit(user.id, `content_ops.${action}`, "content_plans", inserted?.[0]?.id, { client_id: clientId, items: planItems.length, provider: providerUsed });
        return json(201, { plan: inserted?.[0], provider: providerUsed });
      }

      if (action === "approve_plan") {
        if (!APPROVER_ROLES.has(client.role)) {
          return json(403, { error: APPROVAL_DENIED, code: "APPROVAL_ROLE_REQUIRED" });
        }
        const planId = clean(body.plan_id, 64);
        if (!isUuid(planId)) return json(400, { error: "Valid plan_id is required." });
        const rows = await rest(`content_plans?id=eq.${encodeURIComponent(planId)}&client_id=eq.${encodeURIComponent(clientId)}&limit=1`);
        const plan = rows?.[0];
        if (!plan) return json(404, { error: "Content plan not found in this workspace." });
        if (!Array.isArray(plan.plan_items) || plan.plan_items.length === 0) {
          return json(400, { error: "A content plan must contain at least one post before approval." });
        }

        const nowIso = new Date().toISOString();
        const updated = await rest(`content_plans?id=eq.${encodeURIComponent(planId)}&client_id=eq.${encodeURIComponent(clientId)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "approved", approved_by: user.id, approved_at: nowIso, updated_at: nowIso })
        });

        const createdPosts = [];
        let keptAsDrafts = 0;
        if (body.create_drafts !== false && Array.isArray(plan.plan_items)) {
          for (const item of plan.plan_items.slice(0, 60)) {
            // Plan dates and times are written in the brand's own timezone.
            const sched = planItemTimeToIso(item.scheduled_date, item.scheduled_time, client.timezone);
            // Items that are not ready to be scheduled are still created, as drafts.
            let postStatus = "draft";
            if (body.schedule_items) {
              const problems = await findScheduleProblems([{ content: clean(item.caption_idea, 10000), scheduled_at: sched, target_platforms: [item.platform] }]);
              if (problems.size) keptAsDrafts++; else postStatus = "scheduled";
            }
            const ins = await rest("marketing_posts", {
              method: "POST",
              body: JSON.stringify({
                client_id: clientId,
                title: clean(item.title, 200) || "Planned post",
                content: clean(item.caption_idea, 10000),
                content_type: VALID_CONTENT_TYPES.has(item.content_type) ? item.content_type : "post",
                status: postStatus,
                approval_status: "pending",
                scheduled_at: sched,
                hashtags: normalizeHashtags(item.hashtags),
                target_platforms: normalizePlatforms([item.platform]),
                content_plan_id: planId,
                created_by: user.id
              })
            });
            if (ins?.[0]) createdPosts.push(ins[0]);
          }
        }
        await audit(user.id, "content_ops.approve_plan", "content_plans", planId, { client_id: clientId, created_posts: createdPosts.length });
        return json(200, { plan: updated?.[0], created_posts: createdPosts, kept_as_drafts: keptAsDrafts });
      }

      if (action === "delete_plan") {
        const planId = clean(body.plan_id, 64);
        if (!isUuid(planId)) return json(400, { error: "Valid plan_id is required." });
        await rest(`content_plans?id=eq.${encodeURIComponent(planId)}&client_id=eq.${encodeURIComponent(clientId)}`, { method: "DELETE" });
        return json(200, { deleted_plan_id: planId });
      }

      return json(400, { error: `Unsupported action: ${action}` });
    } catch (err) {
      console.error("content-ops error:", err.message);
      return json(err.status || 500, { error: err.message || "Content Operations request failed." });
    }
  };
}

const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
exports.handler = withRuntimeGuard(createHandler());
exports._internals = {
  createHandler,
  summarizeOverview,
  deriveEffectivePostStatus,
  scheduleProblem,
  buildDeterministicPlanItems,
  normalizeGeneratedPlanItems,
  isValidPlanDate,
  normalizeHashtags,
  normalizePlatforms,
  isValidTimezone
};
