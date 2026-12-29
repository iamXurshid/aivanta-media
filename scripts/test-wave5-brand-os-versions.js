"use strict";
// Brand OS version switching: run the real client and the real GET function
// against an in-memory database. No network or live services are used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "..");
const TEST_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = TEST_URL;
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-key";

const identities = [5, 4, 3, 2, 1].map(version => ({
  id: "version-" + version, client_id: "client-a", version, status: "draft",
  created_at: "2026-12-28T10:00:00Z", identity: { brand_name: "Mock Brand" }
}));
identities.push({
  id: "other-version", client_id: "client-b", version: 1, status: "draft",
  created_at: "2026-12-28T10:00:00Z", identity: { brand_name: "Other Brand" }
});
function asset(id, client, version, title) {
  return { id, client_id: client, identity_version_id: version, asset_type: "banner",
    title, status: "brief", prompt: title + " prompt", public_url: null,
    storage_path: null, provider: "prompt_only", metadata: {}, created_at: "2026-12-28T10:00:00Z" };
}
let assets = [
  asset("a4", "client-a", "version-4", "Fourth version banner"),
  asset("a4b", "client-a", "version-4", "Fourth version poster"),
  asset("a2", "client-a", "version-2", "Second version banner"),
  asset("a1", "client-a", "version-1", "First version banner"),
  asset("legacy", "client-a", null, "Unlinked banner"),
  asset("b1", "client-b", "other-version", "Other client banner")
];
const clients = [
  { id: "client-a", workspace_id: "workspace", name: "Client A" },
  { id: "client-b", workspace_id: "workspace", name: "Client B" }
];
let availableClients = clients;
let savedAssets;

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  const method = options.method || "GET";
  assert.equal(url.origin, TEST_URL, "unexpected network request");
  assert.equal(method, "GET", "unexpected write request");
  const reply = data => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  if (url.pathname === "/auth/v1/user") return reply({ id: "user" });
  const table = url.pathname.replace("/rest/v1/", "");
  const tables = {
    workspace_members: [{ workspace_id: "workspace", user_id: "user", role: "owner" }],
    workspace_clients: clients, brand_identity_versions: identities, brand_assets: assets
  };
  assert.ok(tables[table], "unexpected table " + table);
  let rows = tables[table].filter(row => {
    for (const [key, value] of url.searchParams) {
      if (value.startsWith("eq.") && String(row[key]) !== value.slice(3)) return false;
    }
    return true;
  });
  if (url.searchParams.has("limit")) rows = rows.slice(0, Number(url.searchParams.get("limit")));
  const select = url.searchParams.get("select");
  if (select && select !== "*") {
    const fields = select.split(",");
    rows = rows.map(row => Object.fromEntries(fields.filter(f => f in row).map(f => [f, row[f]])));
  }
  return reply(rows);
};

const { handler } = require(path.join(ROOT, "netlify/functions/brand-os.js"));
function apiGet(clientId) {
  return handler({ httpMethod: "GET", headers: { authorization: "Bearer mock-user" },
    queryStringParameters: { client_id: clientId } });
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

async function openPage() {
  const elements = new Map();
  const listeners = new Map();
  function element(id) {
    if (!elements.has(id)) {
      let html = "";
      elements.set(id, {
        id, value: "", textContent: "", hidden: false, disabled: false,
        get innerHTML() { return html; },
        set innerHTML(value) {
          html = String(value);
          if (id === "client" || id === "workspace") {
            const first = html.match(/<option value="([^"]*)"/);
            this.value = first ? first[1] : "";
          }
        },
        addEventListener(type, fn) { listeners.set(id + ":" + type, fn); },
        querySelectorAll() { return []; }
      });
    }
    return elements.get(id);
  }
  const query = {};
  for (const method of ["select", "eq"]) query[method] = () => query;
  query.then = (resolve, reject) => Promise.resolve({
    data: [{ workspace_id: "workspace", workspaces: { id: "workspace", name: "Workspace" } }], error: null
  }).then(resolve, reject);
  const window = {
    AIVANTA_SUPABASE_URL: TEST_URL, AIVANTA_SUPABASE_KEY: "mock-public-key",
    supabase: { createClient: () => ({
      auth: { getSession: async () => ({ data: { session: { access_token: "mock-user", user: { id: "user" } } }, error: null }) },
      from: () => query
    }) }
  };
  const document = {
    getElementById: element,
    documentElement: { classList: { add() {}, remove() {} } },
    addEventListener() {}
  };
  const fetch = async (input, options = {}) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/.netlify/functions/brand-strategy") return new Response(JSON.stringify({ clients: availableClients }));
    assert.equal(url.pathname, "/.netlify/functions/brand-os");
    assert.equal(options.method, "GET", "unexpected client write");
    const result = await apiGet(url.searchParams.get("client_id"));
    return new Response(result.body, { status: result.statusCode });
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "brand-os.js"), "utf8"), {
    window, document, fetch, location: { reload() {} }, URL, URLSearchParams, Blob, console
  }, { filename: "brand-os.js" });
  await settle();
  assert.equal(element("login-msg").textContent, "", "page failed to boot");
  return {
    window, element,
    async view(id) {
      assert.ok(element("version-history").innerHTML.includes('data-version-id="' + id + '"'), "version button missing: " + id);
      const button = { dataset: { versionId: id } };
      await listeners.get("version-history:click")({ target: { closest: selector => selector === ".view-version" ? button : null } });
      await settle();
    },
    async changeClient(id) {
      element("client").value = id;
      await listeners.get("client:change")();
      await settle();
    },
    titles() {
      return [...element("assets").innerHTML.matchAll(/<div class="asset-heading"><b>(.*?)<\/b>/g)].map(m => m[1]);
    }
  };
}

let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log("PASS: " + name);
}

(async () => {
  const page = await openPage();
  function expectAssets(titles) {
    assert.deepEqual(page.titles(), titles);
    assert.deepEqual(Array.from(page.window.__brandOsAssets, a => a.title), titles);
    if (!titles.length) assert.ok(page.element("assets").innerHTML.includes("No asset briefs yet."));
    else assert.ok(!page.element("assets").innerHTML.includes("No asset briefs yet."));
  }

  await check("initial load preserves existing assets, including unlinked assets", async () => {
    expectAssets(assets.filter(a => a.client_id === "client-a").map(a => a.title));
  });
  await check("switching from Version 1 to Version 4 shows Version 4 assets", async () => {
    await page.view("version-1");
    expectAssets(["First version banner"]);
    await page.view("version-4");
    expectAssets(["Fourth version banner", "Fourth version poster"]);
    assert.equal(page.window.__brandOsSelectedVersion.version, 4);
    assert.ok(page.element("identity").innerHTML.includes("Version 4"));
  });
  await check("repeated switching and genuinely empty versions work", async () => {
    await page.view("version-2");
    expectAssets(["Second version banner"]);
    await page.view("version-3");
    expectAssets([]);
    await page.view("version-1");
    expectAssets(["First version banner"]);
    await page.view("version-5");
    expectAssets([]);
    await page.view("version-4");
    expectAssets(["Fourth version banner", "Fourth version poster"]);
  });
  await check("switching clients replaces the stored assets and reload reads fresh data", async () => {
    await page.changeClient("client-b");
    expectAssets(["Other client banner"]);
    await page.view("other-version");
    expectAssets(["Other client banner"]);
    assets = assets.filter(a => a.id !== "a4b").concat(asset("a3", "client-a", "version-3", "New third version banner"));
    await page.changeClient("client-a");
    await page.view("version-4");
    expectAssets(["Fourth version banner"]);
    await page.view("version-3");
    expectAssets(["New third version banner"]);
    const reloaded = await openPage();
    await reloaded.view("version-1");
    await reloaded.view("version-3");
    assert.deepEqual(reloaded.titles(), ["New third version banner"]);
  });
  await check("GET returns the version association for each asset", async () => {
    const response = await apiGet("client-a");
    assert.equal(response.statusCode, 200);
    const body = JSON.parse(response.body);
    assert.deepEqual(body.assets.map(a => a.identity_version_id), assets.filter(a => a.client_id === "client-a").map(a => a.identity_version_id));
  });

  await check("a client with no assets shows the empty state", async () => {
    savedAssets = assets;
    assets = assets.filter(a => a.client_id !== "client-b");
    await page.changeClient("client-b");
    expectAssets([]);
    await page.view("other-version");
    expectAssets([]);
    await page.changeClient("client-a");
    await page.view("version-1");
    expectAssets(["First version banner"]);
    assets = savedAssets;
  });
  console.log("Brand OS version tests: " + passed + "/" + passed + " PASS");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
