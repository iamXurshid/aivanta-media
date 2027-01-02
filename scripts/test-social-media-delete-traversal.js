"use strict";
// New traversal tests for the follow-up delete paths. Mocked network and mocked storage with decode-once and decode-twice models.
const assert = require("node:assert/strict");
const path = require("node:path");
const REPO = process.env.REPO_DIR || path.resolve(__dirname, "..");
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
const USER_A = { id: "user-a" };
const CLIENT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CLIENT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const members = [{ workspace_id: "ws-a", user_id: "user-a", role: "owner" }];
const clients = [{ id: CLIENT_A, workspace_id: "ws-a", name: "A", status: "active" }];
const OWN = CLIENT_A + "/social-media/0f8fad5b-d9cb-469f-a165-70867728950e.png";
const cases = {
  "own": OWN,
  "dotdot": CLIENT_A + "/social-media/../../" + CLIENT_B + "/social-media/victim.png",
  "pct2e": CLIENT_A + "/social-media/%2e%2e/%2e%2e/" + CLIENT_B + "/social-media/victim.png",
  "pct2e-upper": CLIENT_A + "/social-media/%2E%2E/" + CLIENT_B + "/x.png",
  "pct252e": CLIENT_A + "/social-media/%252e%252e/%252e%252e/" + CLIENT_B + "/social-media/victim.png",
  "pct25252e": CLIENT_A + "/social-media/%25252e%25252e/" + CLIENT_B + "/x.png",
  "pct2f": CLIENT_A + "/social-media/..%2f..%2f" + CLIENT_B + "/x.png",
  "pct5c": CLIENT_A + "/social-media/..%5c..%5c" + CLIENT_B + "/x.png",
  "backslash": CLIENT_A + "/social-media/..\\..\\" + CLIENT_B + "/x.png",
  "other-client": CLIENT_B + "/social-media/victim.png",
  "same-client-logo": CLIENT_A + "/logos/brand-logo.png",
  "subfolder": CLIENT_A + "/social-media/sub/file.png",
  "dot-segment": CLIENT_A + "/social-media/./file.png",
  "double-slash": CLIENT_A + "/social-media//file.png",
  "absolute": "/" + CLIENT_A + "/social-media/file.png",
  "trailing-space": CLIENT_A + "/social-media/file.png ",
  "unicode-dot": CLIENT_A + "/social-media/\u2024\u2024/x.png",
  "null-byte": CLIENT_A + "/social-media/file.png\u0000.jpg",
  "query": CLIENT_A + "/social-media/file.png?x=1",
  "prefix-lookalike": CLIENT_A + "/social-media-evil/file.png"
};
let assets, deletes, storage;
function reset() {
  deletes = [];
  storage = new Set(["aivanta-creative-assets/" + OWN, "aivanta-creative-assets/" + CLIENT_B + "/social-media/victim.png", "aivanta-creative-assets/" + CLIENT_A + "/logos/brand-logo.png", "aivanta-creative-assets/" + CLIENT_B + "/x.png"]);
  assets = Object.entries(cases).map(([k, p]) => ({ id: "m-" + k, client_id: CLIENT_A, asset_type: "other", status: "approved", storage_path: p, public_url: null, metadata: { source: "social_media_manager" } }));
  assets.push({ id: "m-linked", client_id: CLIENT_A, asset_type: "other", status: "approved", storage_path: null, public_url: "https://cdn.example.test/p.jpg", metadata: { source: "social_media_manager" } });
}
const eq = (url, f) => { const m = url.match(new RegExp("[?&]" + f + "=eq\\.([^&]+)")); return m ? decodeURIComponent(m[1]) : null; };
function dec(s) { try { return decodeURIComponent(s); } catch { return null; } }
// Storage model: resolves the object key after N decodes and normalizes dot segments, like a filesystem.
function resolve(rawKey, times) {
  let k = rawKey;
  for (let i = 0; i < times; i++) { const d = dec(k); if (d === null) return null; k = d; }
  const out = [];
  for (const seg of k.split("/")) { if (seg === "..") out.pop(); else if (seg !== "." && seg !== "") out.push(seg); }
  return out.join("/");
}
global.fetch = async (input, options = {}) => {
  const url = String(input); const method = String(options.method || "GET").toUpperCase();
  const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
  if (url.includes("/auth/v1/user")) return (options.headers?.Authorization === "Bearer token-a") ? J(USER_A) : J({}, 401);
  if (url.includes("/storage/v1/object/sign/")) return J({ signedURL: "/object/sign/x?token=t" });
  if (url.includes("/storage/v1/object/")) {
    if (method === "DELETE") {
      const raw = url.split("/storage/v1/object/")[1];
      const once = resolve(raw, 1), twice = resolve(raw, 2);
      deletes.push({ raw, once, twice });
      storage.delete(once); storage.delete(twice);
      return J({ message: "Deleted" });
    }
    return J({});
  }
  if (url.includes("/rest/v1/audit_events")) return J([{}], 201);
  if (url.includes("/rest/v1/workspace_members")) return J(members);
  if (url.includes("/rest/v1/workspace_clients")) { const id = eq(url, "id"); return J(clients.filter(c => !id || c.id === id)); }
  if (url.includes("/rest/v1/marketing_posts")) return J([]);
  if (url.includes("/rest/v1/social_accounts")) return J([]);
  if (url.includes("/rest/v1/brand_assets")) {
    const id = eq(url, "id"), cid = eq(url, "client_id");
    if (method === "GET") return J(assets.filter(a => (!id || a.id === id) && (!cid || a.client_id === cid)));
    if (method === "DELETE") {
      // The handlers ask for the removed rows back (Prefer: return=representation).
      const removed = assets.filter(a => a.id === id && (!cid || a.client_id === cid));
      assets = assets.filter(a => !removed.includes(a));
      return J(removed);
    }
  }
  return J({ error: "unexpected " + url }, 500);
};
const manager = require(REPO + "/netlify/functions/social-media-manager.js");
const ai = require(REPO + "/netlify/functions/social-ai-crud.js");
const call = async (h, method, body) => { const r = await h.handler({ httpMethod: method, headers: { authorization: "Bearer token-a" }, body: JSON.stringify(body) }); let b = {}; try { b = JSON.parse(r.body); } catch {} return { status: r.statusCode, body: b }; };

let pass = 0, fail = 0; const out = [];
async function t(name, fn) { reset(); try { await fn(); pass++; out.push("ok   - " + name); } catch (e) { fail++; out.push("FAIL - " + name + " :: " + e.message); } }
const del = { manager: (id) => call(manager, "DELETE", { client_id: CLIENT_A, id }), AI: (id) => call(ai, "POST", { action: "ai_delete_media", client_id: CLIENT_A, asset_id: id, confirmed: true }) };
const others = () => [CLIENT_B + "/social-media/victim.png", CLIENT_A + "/logos/brand-logo.png", CLIENT_B + "/x.png"].every(k => storage.has("aivanta-creative-assets/" + k));

(async () => {
  for (const [label, fn] of Object.entries(del)) {
    await t(label + ": own strict path -> deleted, only own file removed", async () => {
      const r = await fn("m-own"); assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(deletes.length, 1); assert.equal(deletes[0].once, "aivanta-creative-assets/" + OWN);
      assert.ok(!storage.has("aivanta-creative-assets/" + OWN)); assert.ok(others()); assert.ok(!assets.some(a => a.id === "m-own"));
    });
    await t(label + ": linked media (no stored file) -> row deleted, no storage call", async () => {
      const r = await fn("m-linked"); assert.equal(r.status, 200); assert.equal(deletes.length, 0);
    });
    for (const k of Object.keys(cases).filter(k => k !== "own")) {
      await t(label + ": " + k + " -> rejected 409, no storage call, row kept, other files intact", async () => {
        const r = await fn("m-" + k);
        assert.equal(r.status, 409, "status " + r.status + " " + JSON.stringify(r.body) + " deletes=" + JSON.stringify(deletes));
        assert.equal(r.body.code, "UNSAFE_STORAGE_PATH");
        assert.equal(deletes.length, 0, "storage delete issued");
        assert.ok(assets.some(a => a.id === "m-" + k), "row deleted");
        assert.ok(others() && storage.has("aivanta-creative-assets/" + OWN));
      });
    }
  }
  console.log(out.join("\n"));
  console.log("Traversal tests: " + pass + " passed, " + fail + " failed, " + (pass + fail) + " total");
  process.exitCode = fail ? 1 : 0;
})();
