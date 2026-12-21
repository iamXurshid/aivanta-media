"use strict";
// Runs automation/social-publish.mjs in a child process with a mocked fetch.
// No network, no Supabase, no Telegram. Checks the Telegram claim path.
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const JOB = "11111111-1111-4111-8111-111111111111";

const preload = [
  "const scenario = process.env.SCENARIO;",
  "const calls = [];",
  "const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });",
  "let publications = scenario === 'retry_failed' ? [{ id: 'pub-1', status: 'failed', attempts: 1 }] : [];",
  "globalThis.fetch = async (url, options = {}) => {",
  "  url = String(url);",
  "  const method = options.method || 'GET';",
  "  calls.push({ url, method, body: typeof options.body === 'string' ? options.body : null });",
  "  if (url.startsWith('https://cdn.example/video.mp4')) return new Response(new Uint8Array([0, 1, 2, 3]), { status: 200 });",
  "  if (url.startsWith('https://api.telegram.org/')) return json({ ok: true, result: { message_id: 77 } });",
  "  const p = url.replace('https://jmeiqyktdzbrcbbrbdtl.supabase.co/rest/v1/', '');",
  "  if (p.startsWith('video_jobs?select=')) return json([{ id: '" + JOB + "', article_id: 'a-1', video_url: 'https://cdn.example/video.mp4', script: { title: 'T', caption: 'C' }, status: 'partial_failed' }]);",
  "  if (p.startsWith('workspaces?')) return json([{ id: 'w-1' }]);",
  "  if (p.startsWith('ai_agents?')) return json([{ id: 'ag-1', status: 'active' }]);",
  "  if (p === 'agent_runs' && method === 'POST') return json([{ id: 'run-1' }]);",
  "  if (p.startsWith('agent_runs?')) return json([]);",
  "  if (p.startsWith('articles?')) return json([{ title: 'Title', excerpt: 'E', source_urls: [] }]);",
  "  if (p.startsWith('video_platform_tokens?')) return json([]);",
  "  if (p.startsWith('social_publish_claims?')) return json([]);",
  "  if (p.startsWith('rpc/aivanta_claim_social_publication')) return json({ code: 'P0001', message: 'Unsupported social platform' }, 400);",
  "  if (p.startsWith('video_publications?') && method === 'GET' && p.includes('select=platform,status')) return json(publications.map(() => ({ platform: 'telegram', status: 'published' })));",
  "  if (p.startsWith('video_publications?') && method === 'GET') return json(publications.map(r => ({ ...r })));",
  "  if (p === 'video_publications' && method === 'POST') {",
  "    if (publications.length) return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409);",
  "    publications.push({ id: 'pub-new', status: 'publishing', attempts: 0 });",
  "    return json([{ id: 'pub-new' }], 201);",
  "  }",
  "  if (p.startsWith('video_publications?') && method === 'PATCH') {",
  "    const body = JSON.parse(options.body);",
  "    if (p.includes('status=eq.failed')) { publications = publications.map(r => ({ ...r, status: body.status })); return json([{ id: 'pub-1' }]); }",
  "    publications = [{ id: 'pub-1', status: body.status, attempts: 1 }];",
  "    return json([]);",
  "  }",
  "  if (p.startsWith('video_jobs?') && method === 'PATCH') return json([]);",
  "  throw new Error('Unexpected fetch ' + method + ' ' + url);",
  "};",
  "process.on('exit', () => { console.log('CALLS ' + JSON.stringify(calls)); });",
].join("\n");

function run(scenario) {
  const res = spawnSync(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(preload), "automation/social-publish.mjs"], {
    cwd: ROOT, encoding: "utf8",
    env: { PATH: process.env.PATH, SCENARIO: scenario, SUPABASE_URL: "https://jmeiqyktdzbrcbbrbdtl.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-service-key", TELEGRAM_BOT_TOKEN: "test-bot-token", TELEGRAM_CHAT_ID: "@aivanta_test" },
  });
  const line = (res.stdout || "").split("\n").find(l => l.startsWith("CALLS "));
  return { status: res.status, stderr: res.stderr, stdout: res.stdout, calls: line ? JSON.parse(line.slice(6)) : [] };
}

let passed = 0;
function t(name, fn) { fn(); passed++; console.log("ok -", name); }

const fresh = run("fresh");
t("fresh telegram job: script exits 0", () => { assert.equal(fresh.status, 0, fresh.stderr); });
t("fresh telegram job: claim RPC is not called for telegram", () => { assert.equal(fresh.calls.filter(c => c.url.includes("rpc/aivanta_claim_social_publication")).length, 0); });
t("fresh telegram job: claimed by inserting video_publications row", () => { assert.ok(fresh.calls.some(c => c.method === "POST" && c.url.endsWith("/rest/v1/video_publications") && /"platform":"telegram"/.test(c.body) && /"status":"publishing"/.test(c.body))); });
t("fresh telegram job: telegram sendVideo called once (mock)", () => { assert.equal(fresh.calls.filter(c => c.url.startsWith("https://api.telegram.org/")).length, 1); });
t("fresh telegram job: distribution run not marked failed", () => { assert.ok(!fresh.calls.some(c => c.url.includes("agent_runs?id=") && /"status":"failed"/.test(c.body || ""))); });
t("fresh telegram job: distribution run marked succeeded", () => { assert.ok(fresh.calls.some(c => c.url.includes("agent_runs?id=") && /"status":"succeeded"/.test(c.body || ""))); });
t("fresh telegram job: no social_publish_claims write for telegram", () => { assert.ok(!fresh.calls.some(c => c.url.includes("social_publish_claims") && c.method !== "GET")); });

const retry = run("retry_failed");
t("previously failed telegram row: re-claimed conditionally and sent once", () => {
  assert.equal(retry.status, 0, retry.stderr);
  assert.ok(retry.calls.some(c => c.method === "PATCH" && c.url.includes("video_publications?id=eq.pub-1&status=eq.failed")));
  assert.equal(retry.calls.filter(c => c.url.startsWith("https://api.telegram.org/")).length, 1);
});

console.log("Agent distribution Telegram claim tests: " + passed + "/" + passed + " passed.");
