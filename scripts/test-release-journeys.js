"use strict";
// Guards for user journeys that were broken without any other test noticing.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const between = (source, start, end) => {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, "missing block: " + start);
  return source.slice(from, to);
};

// 1. The newest definition of the first sign-in function must name its column.
{
  const dir = path.join(root, "supabase/migrations");
  const latest = fs.readdirSync(dir).filter(file => file.endsWith(".sql")).sort()
    .map(file => fs.readFileSync(path.join(dir, file), "utf8"))
    .filter(sql => /create or replace function public\.aivanta_create_personal_workspace/i.test(sql)).pop();
  assert.match(latest, /returning created\.id into new_workspace_id/, "RETURNING id is ambiguous in this function");
  assert.match(latest, /set search_path = ''/);
  assert.match(latest, /revoke all on function public\.aivanta_create_personal_workspace\(text\) from public, anon;/);
}

// 2. Every form field the Super Admin panel reads is also drawn.
{
  const source = read("superadmin.js");
  const drawn = new Set([...(source + read("superadmin.html")).matchAll(/\bid="([\w-]+)"/g)].map(match => match[1]));
  const missing = [...source.matchAll(/\$\("([\w-]+)"\)\.value/g)].map(match => match[1]).filter(id => !drawn.has(id));
  assert.deepEqual(missing, [], "fields read but never drawn");
}

// 3. Ranking the feed reorders posts and never drops one.
{
  const context = {};
  vm.runInNewContext(between(read("social.js"), "function rankRecommendedPosts", "let feedRequestId") + "\nthis.rank = rankRecommendedPosts;", context);
  const signals = { authors: new Map(), types: new Map(), seen: new Map(), followed: new Set() };
  for (const count of [0, 1, 2, 5, 20, 100]) {
    const posts = Array.from({ length: count }, (_, i) => ({ id: "p" + i, author_id: "a" + (i % 3), post_type: "text", published_at: new Date(Date.now() - i * 36e5).toISOString() }));
    const ranked = context.rank(posts, signals);
    assert.equal(new Set(ranked.map(post => post.id)).size, count, count + " posts must all stay in the feed");
  }
}

// 4. The free logo editor only uses colours it has worked out itself.
{
  const editor = between(read("brand-os.js"), "function showFreeLogo(asset){", "function downloadFreeLogo");
  assert.match(editor, /const \{primary,accent,ink\}=freeLogoColors\(asset\)/);
}

// 5. Browser dialogs go through the translator.
assert.match(read("i18n.js"), /\["alert", "confirm", "prompt"\]\.forEach/);

// 5b. Each translation keeps the placeholders of its English text, in the same order for numbers.
{
  const rows = [...read("i18n.js").matchAll(/^\s*(\["(?:[^"\\]|\\.)*"\s*,\s*"(?:[^"\\]|\\.)*"\s*,\s*"(?:[^"\\]|\\.)*"\s*\]),?$/gm)].map(match => JSON.parse(match[1]));
  assert.ok(rows.length > 2000, "translation rows were not found");
  const marks = text => (text.match(/\{\w+\}/g) || []).sort().join();
  for (const [en, uz, ru] of rows) {
    assert.ok(uz.trim() && ru.trim(), "empty translation: " + en);
    assert.ok(marks(en) === marks(uz) && marks(en) === marks(ru), "placeholders differ: " + en);
  }
}

// 5c. A schedule written only inside a function file is not registered, so netlify.toml must list it too.
{
  const toml = read("netlify.toml");
  const waiting = new Set(["video-batch-worker"]); // Submits paid clips: the owner decides when to switch it on.
  const dir = path.join(root, "netlify/functions");
  let checked = 0;
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith(".js"))) {
    const schedule = fs.readFileSync(path.join(dir, file), "utf8").match(/exports\.config\s*=\s*\{\s*schedule:\s*"([^"]+)"/)?.[1];
    const name = path.basename(file, ".js");
    if (!schedule || waiting.has(name)) continue;
    checked++;
    assert.ok(toml.includes(`[functions."${name}"]\n  schedule = "${schedule}"`), name + " is not registered in netlify.toml with its schedule");
  }
  assert.ok(checked >= 6, "scheduled functions were not found");
}

// 6. Links into the home page lead to sections that exist.
{
  const home = read("index.html");
  for (const file of fs.readdirSync(root).filter(name => name.endsWith(".html"))) {
    for (const [, id] of read(file).matchAll(/href="\/#([\w-]+)"/g)) assert.ok(home.includes('id="' + id + '"'), file + " links to a missing section: " + id);
  }
}

// 6b. Deleting a post must stop if private-media removal fails.
{
  const source = read("social.js");
  const deletion = between(source, "async function deleteOwnPost", "function bindPostActions");
  assert.match(deletion, /const \{error:mediaError\}=await socialClient\.storage\.from\(['"]aivanta-social['"]\)\.remove\(files\)/);
  assert.match(deletion, /if\(mediaError\)throw mediaError/);
}

// 7. Disconnecting an account that already published keeps the history and erases the tokens.
(async () => {
  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.SUPABASE_URL = "http://127.0.0.1:54321";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
  process.env.AIVANTA_RUNTIME_CONTEXT = "local";
  const calls = [];
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  let conflict = true;
  global.fetch = async (url, options = {}) => {
    const target = decodeURIComponent(String(url)), method = options.method || "GET";
    calls.push({ target, method, body: options.body ? JSON.parse(options.body) : null });
    if (target.includes("/auth/v1/user")) return reply(200, { id: "user-1" });
    if (target.includes("workspace_clients?")) return reply(200, [{ id: "client-1", workspace_id: "ws-1", status: "active" }]);
    if (target.includes("workspace_members?")) return reply(200, [{ role: "owner" }]);
    if (target.includes("social_accounts?")) {
      if (method === "DELETE") return conflict ? reply(409, { code: "23503", message: "still referenced" }) : reply(200, [{ id: "acc-1" }]);
      return reply(200, [{ id: "acc-1", client_id: "client-1", platform: "facebook" }]);
    }
    return reply(200, []);
  };
  const { handler } = require("../netlify/functions/social-account-manager.js");
  const disconnect = () => handler({ httpMethod: "DELETE", headers: { authorization: "Bearer t" }, body: JSON.stringify({ id: "acc-1" }) });

  let result = await disconnect();
  assert.equal(result.statusCode, 200, result.body);
  const patch = calls.find(call => call.method === "PATCH" && call.target.includes("social_accounts?"));
  assert.ok(patch, "the account is kept and marked");
  assert.equal(patch.body.status, "disconnected");
  assert.equal(patch.body.refresh_token_ciphertext, null);
  assert.ok(patch.body.access_token_ciphertext, "the old token is overwritten");

  conflict = false; calls.length = 0;
  result = await disconnect();
  assert.equal(result.statusCode, 200, result.body);
  assert.ok(!calls.some(call => call.method === "PATCH"), "an unused account is simply deleted");
  console.log("Release journeys: all checks passed.");
})().catch(error => { console.error(error); process.exit(1); });
