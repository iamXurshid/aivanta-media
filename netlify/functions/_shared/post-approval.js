"use strict";

const { isDeepStrictEqual } = require("node:util");

const POST_FIELDS = [
  "title", "content", "caption", "text", "body", "media", "media_url",
  "media_thumbnail_url", "platform_variants", "content_type", "platforms",
  "target_platforms", "networks", "hashtags", "scheduled_at", "timezone",
  "client_id", "account_ids", "social_account_id"
];
const PUBLICATION_FIELDS = ["scheduled_at", "social_account_id", "platform", "post_id", "client_id"];
const enc = encodeURIComponent;

function conflict(message = "Post changed while it was being updated. Reload it and try again.") {
  return Object.assign(new Error(message), { status: 409, code: "POST_APPROVAL_CONFLICT" });
}

function same(field, a, b) {
  if (field === "scheduled_at" && a && b) {
    const x = Date.parse(a), y = Date.parse(b);
    if (Number.isFinite(x) && Number.isFinite(y)) return x === y;
  }
  return isDeepStrictEqual(a ?? null, b ?? null);
}

function changed(current, patch, fields) {
  return fields.some(f => Object.prototype.hasOwnProperty.call(patch, f) && patch[f] !== undefined && !same(f, current[f], patch[f]));
}

function eq(field, value) {
  return "&" + field + "=" + (value == null ? "is.null" : "eq." + enc(value));
}

function versionFilter(row, fields = ["status", "approval_status", "updated_at"]) {
  let filter = eq("id", row.id);
  for (const f of fields) if (Object.prototype.hasOwnProperty.call(row, f)) filter += eq(f, row[f]);
  return filter;
}

function nextTime(row) {
  const previous = Date.parse(row.updated_at || "");
  return new Date(Number.isFinite(previous) ? Math.max(Date.now(), previous + 1) : Date.now()).toISOString();
}

function resetFields(row) {
  const update = { approval_status: "pending", approved_by: null, approved_at: null };
  if (!["rejected", "archived", "published"].includes(row.status)) update.status = "in_review";
  return update;
}

function preference(options) {
  const h = options.headers || {};
  return String(h.Prefer || h.prefer || options.prefer || "return=representation");
}

function represented(options, body) {
  const headers = { ...(options.headers || {}) };
  delete headers.prefer;
  if (Object.prototype.hasOwnProperty.call(headers, "Prefer")) headers.Prefer = "return=representation";
  return { ...options, headers, prefer: "return=representation", body: JSON.stringify(body) };
}

function output(rows, options) {
  return preference(options).includes("return=representation") ? rows : null;
}

function canPublish(policy) {
  if (!policy) return false;
  if (policy.approval_status === "approved") return true;
  return policy.approval_required === false && policy.approval_status === "not_required";
}

function createApprovalGuard(raw) {
  async function readRows(path) {
    const query = path.includes("?") ? path.slice(path.indexOf("?") + 1) : "";
    const table = path.split("?")[0];
    if (!query) throw conflict("Post update must specify a filter.");
    const filtered = query.split("&").filter(p => !p.startsWith("select=")).join("&");
    const rows = await raw(table + "?" + filtered + "&select=*");
    if (!Array.isArray(rows)) throw new Error("Could not verify post approval state.");
    return rows;
  }

  async function writeVersion(path, row, patch, fields) {
    const rows = await raw(path + versionFilter(row, fields), represented({ method: "PATCH" }, patch));
    if (!Array.isArray(rows) || rows.length !== 1) throw conflict();
    return rows[0];
  }

  async function postById(id) {
    const rows = await raw("marketing_posts?id=eq." + enc(id) + "&select=*&limit=1");
    if (!Array.isArray(rows) || !rows[0]) throw conflict("Post not found or changed.");
    return rows[0];
  }

  async function assertNotPublishing(postId) {
    const active = await raw("marketing_publications?post_id=eq." + enc(postId) +
      "&status=eq.publishing&select=id&limit=1");
    if (!Array.isArray(active)) throw new Error("Could not verify publication state.");
    if (active.length) throw conflict("This post is currently publishing. Try again after publishing finishes.");
  }

  async function holdQueued(post) {
    const now = new Date().toISOString();
    const held = await raw("marketing_publications?post_id=eq." + enc(post.id) +
      "&client_id=eq." + enc(post.client_id) + "&status=eq.queued", {
      method: "PATCH",
      prefer: "return=representation",
      body: JSON.stringify({ status: "awaiting_approval", updated_at: now })
    });
    if (!Array.isArray(held)) throw new Error("Could not hold publications for approval.");
    if (!held.length) return;
    // If another request approved the edited post meanwhile, restore only the
    // publications that this edit held.
    const latest = await postById(post.id);
    if (latest.approval_status === "approved") {
      await raw("marketing_publications?id=in.(" + held.map(p => enc(p.id)).join(",") +
        ")&post_id=eq." + enc(post.id) + "&status=eq.awaiting_approval", {
        method: "PATCH", prefer: "return=minimal",
        body: JSON.stringify({ status: "queued", updated_at: new Date().toISOString() })
      });
    }
  }

  async function resetParent(post) {
    const patch = { ...resetFields(post), updated_at: nextTime(post) };
    return writeVersion("marketing_posts?client_id=eq." + enc(post.client_id), post, patch);
  }

  async function updatePosts(path, options, patch) {
    const rows = await readRows(path);
    if (!rows.length) {
      if (path.includes("&status=eq.draft")) throw conflict("Editable draft not found or the draft has changed.");
      return output([], options);
    }
    const plans = rows.map(row => {
      const edited = changed(row, patch, POST_FIELDS);
      const reset = edited && (row.approval_status === "approved" || patch.approval_status === "approved");
      return { row, edited, reset };
    });
    for (const plan of plans) if (plan.reset) await assertNotPublishing(plan.row.id);

    const saved = [];
    for (const { row, reset } of plans) {
      let next = { ...patch, updated_at: nextTime(row) };
      if (reset) {
        next = { ...next, ...resetFields(row) };
        if (patch.approval_status === "rejected") {
          next.approval_status = "rejected";
          next.status = "rejected";
        }
      }
      const result = await writeVersion(path, row, next);
      saved.push(result);
      // Parent approval is cleared first, so a failure here cannot publish the post.
      if (reset) await holdQueued(result);
    }
    return output(saved, options);
  }

  async function updatePublications(path, options, patch) {
    const rows = await readRows(path);
    if (!rows.length) return output([], options);
    const grouped = new Map();
    for (const row of rows) {
      if (!grouped.has(row.post_id)) grouped.set(row.post_id, []);
      grouped.get(row.post_id).push(row);
    }
    const saved = [];
    for (const [postId, publications] of grouped) {
      const active = publications.filter(p => !["published", "cancelled"].includes(p.status));
      const edits = active.filter(p => changed(p, patch, PUBLICATION_FIELDS));
      let parent = null;
      let reset = false;
      if (edits.length) {
        parent = await postById(postId);
        if (parent.approval_status === "approved") {
          await assertNotPublishing(postId);
          parent = await resetParent(parent);
          reset = true;
        }
      }
      for (const publication of publications) {
        const next = { ...patch };
        if (active.includes(publication) && changed(publication, patch, PUBLICATION_FIELDS) &&
            parent && ["pending", "rejected"].includes(parent.approval_status) &&
            (reset || !["publishing", "review_required"].includes(publication.status))) {
          if (publication.status !== "failed") next.status = "awaiting_approval";
        }
        saved.push(await writeVersion(path, publication, next, ["status", "updated_at"]));
      }
      if (reset) await holdQueued(parent);
    }
    return output(saved, options);
  }

  return async function guarded(path, options) {
    const method = String(options.method || "GET").toUpperCase();
    if (method !== "PATCH" && method !== "PUT") return null;
    const table = String(path).split("?")[0];
    if (table !== "marketing_posts" && table !== "marketing_publications") return null;

    let patch;
    try { patch = typeof options.body === "string" ? JSON.parse(options.body) : options.body; }
    catch { throw conflict("Invalid post update."); }
    if (!patch || typeof patch !== "object") return null;
    if (Array.isArray(patch)) throw conflict("Unsupported post update.");

    if (table === "marketing_posts" && POST_FIELDS.some(f => Object.prototype.hasOwnProperty.call(patch, f))) {
      return { handled: true, value: await updatePosts(path, options, patch) };
    }
    if (table === "marketing_publications" && PUBLICATION_FIELDS.some(f => Object.prototype.hasOwnProperty.call(patch, f))) {
      return { handled: true, value: await updatePublications(path, options, patch) };
    }
    return null;
  };
}

module.exports = { createApprovalGuard, canPublish, same, versionFilter, eq };
