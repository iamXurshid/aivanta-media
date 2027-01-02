// Local harness for reset-password.js with a MOCKED Supabase auth client.
// No network calls to Supabase, no email sent, no account created.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
// Set PUPPETEER_CORE_PATH when the package is not installed next to the project.
const puppeteer = require(process.env.PUPPETEER_CORE_PATH || "puppeteer-core");

const ROOT = path.resolve(__dirname, "..");
const mime = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css" };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split("?")[0]);
  fs.readFile(path.join(ROOT, p), (e, d) => {
    if (e) { res.writeHead(404); return res.end(""); }
    res.writeHead(200, { "Content-Type": mime[path.extname(p)] || "application/octet-stream" });
    res.end(d);
  });
});

const MOCK = `
window.__mock = { calls: [], listeners: [] };
window.AIVANTA_SUPABASE_URL = "https://mock.invalid";
window.AIVANTA_SUPABASE_KEY = "mock-public-key";
window.AIVANTA_MARKETING_ONBOARDING = { resetPassword: async () => ({ sent: true }) };
window.supabase = { createClient: () => ({ auth: {
  onAuthStateChange: (cb) => { window.__mock.listeners.push(cb); return { data: { subscription: { unsubscribe(){} } } }; },
  getSession: async () => { window.__mock.calls.push("getSession"); const s = window.__mockScenario; if (s.hang) return new Promise(() => {}); await new Promise(r => setTimeout(r, 50)); return s.session; },
  updateUser: async () => { window.__mock.calls.push("updateUser"); return window.__mockScenario.update; },
}})};
`;

const SESSION = { data: { session: { user: { id: "mock-user" } } }, error: null };
const NO_SESSION = { data: { session: null }, error: null };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function state(page) {
  return page.evaluate(() => ({
    requestHidden: document.getElementById("request-panel").hidden,
    updateHidden: document.getElementById("update-panel").hidden,
    formHidden: document.getElementById("update-form").hidden,
    updateMsg: document.getElementById("update-msg").textContent,
    updateErr: document.getElementById("update-msg").classList.contains("error"),
    requestMsg: document.getElementById("request-msg").textContent,
    requestErr: document.getElementById("request-msg").classList.contains("error"),
    doneHidden: document.getElementById("done-links").hidden,
    calls: window.__mock.calls.slice(),
  }));
}

async function open(browser, url, scenario, emit) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument((s) => { window.__mockScenario = s; }, scenario);
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    const u = r.url();
    if (u.includes("@supabase/supabase-js")) return r.respond({ status: 200, contentType: "application/javascript", body: MOCK });
    if (u.includes("supabase-config.js") || u.includes("supabase-preview-config.js") || u.includes("marketing-onboarding.js")) return r.respond({ status: 200, contentType: "application/javascript", body: "" });
    if (!u.startsWith("http://127.0.0.1")) return r.abort();
    r.continue();
  });
  await page.goto("http://127.0.0.1:8842" + url, { waitUntil: "networkidle0" });
  if (emit) {
    await page.evaluate((ev) => { const s = window.__mockScenario.session.data.session; for (const cb of window.__mock.listeners) cb(ev, s); }, emit);
  }
  await sleep(400);
  return page;
}

async function submitNewPassword(page) {
  await page.type("#new-password", "MockPassw0rd!");
  await page.type("#confirm-password", "MockPassw0rd!");
  await page.click("#update-submit");
  await sleep(300);
}

(async () => {
  await new Promise((r) => server.listen(8842, "127.0.0.1", r));
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox"] });
  const results = [];
  const rec = (name, ok, detail) => { results.push({ name, ok }); console.log((ok ? "PASS" : "FAIL") + ": " + name + " — " + detail); };
  try {
    {
      const p = await open(browser, "/reset-password.html#access_token=mock&refresh_token=mock&type=recovery", { session: SESSION, update: { data: {}, error: null } }, "PASSWORD_RECOVERY");
      let s = await state(p);
      const shown = !s.updateHidden && !s.formHidden && /verified/i.test(s.updateMsg);
      await submitNewPassword(p);
      s = await state(p);
      const done = /updated successfully/i.test(s.updateMsg) && s.formHidden && !s.doneHidden && s.calls.includes("updateUser");
      rec("valid recovery callback", shown && done, "form shown=" + shown + ", success state=" + done + ", msg='" + s.updateMsg + "'");
      await p.close();
    }
    {
      const p = await open(browser, "/reset-password.html#error=access_denied&error_code=bad_token&error_description=Token+is+invalid", { session: NO_SESSION, update: {} });
      const s = await state(p);
      rec("invalid token", !s.requestHidden && s.updateHidden && s.requestErr && /invalid|yaroqsiz|недейств/i.test(s.requestMsg), "msg='" + s.requestMsg + "'");
      await p.close();
    }
    {
      const p = await open(browser, "/reset-password.html#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired", { session: NO_SESSION, update: {} });
      const s = await state(p);
      rec("expired token", !s.requestHidden && s.updateHidden && s.requestErr && /expired|muddati o‘tgan|срок действия/i.test(s.requestMsg), "msg='" + s.requestMsg + "'");
      await p.close();
    }
    {
      const p = await open(browser, "/reset-password.html#type=recovery", { session: NO_SESSION, update: {} });
      const s = await state(p);
      rec("no recovery session", !s.requestHidden && s.updateHidden && s.requestErr && !/Verifying/.test(s.updateMsg), JSON.stringify(s));
      await p.close();
    }
    {
      const p = await open(browser, "/reset-password.html#type=recovery", { session: NO_SESSION, hang: true, update: {} });
      const loading = await state(p);
      await sleep(10500);
      const s = await state(p);
      rec("session check hangs -> loading ends", /Verifying/.test(loading.updateMsg) && loading.formHidden && !s.requestHidden && s.requestErr && /could not verify/i.test(s.requestMsg), "loading='" + loading.updateMsg + "', after timeout='" + s.requestMsg + "'");
      await p.close();
    }
    {
      const p = await open(browser, "/reset-password.html?code=mock-signup-code", { session: SESSION, update: {} }, "SIGNED_IN");
      const s = await state(p);
      rec("ordinary code= (not recovery)", !s.requestHidden && s.updateHidden && /not a password recovery link/i.test(s.requestMsg), "msg='" + s.requestMsg + "'");
      await p.close();
    }
    {
      const p = await open(browser, "/reset-password.html?code=mock-recovery-code", { session: SESSION, update: { data: {}, error: null } }, "PASSWORD_RECOVERY");
      const s = await state(p);
      rec("PKCE code= with PASSWORD_RECOVERY event", !s.updateHidden && !s.formHidden && /verified/i.test(s.updateMsg), "msg='" + s.updateMsg + "'");
      await p.close();
    }
    {
      const p = await open(browser, "/reset-password.html#access_token=mock&type=recovery", { session: SESSION, update: { data: null, error: { message: "New password should be different from the old password." } } }, "PASSWORD_RECOVERY");
      await submitNewPassword(p);
      const s = await state(p);
      rec("password update failure", !s.updateHidden && !s.formHidden && s.updateErr && /different from the old password|eskisidan boshqacha/.test(s.updateMsg) && s.doneHidden, "msg='" + s.updateMsg + "'");
      await p.close();
    }
    {
      const p = await open(browser, "/reset-password.html", { session: SESSION, update: {} });
      const s = await state(p);
      rec("plain visit with existing session shows request form only", !s.requestHidden && s.updateHidden, "updateHidden=" + s.updateHidden);
      await p.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log((results.length - failed) + "/" + results.length + " passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
