"use strict";
// Shared static scanner for navigation generated in HTML or JavaScript templates.
function scanNavigation(source, file) {
  const violations = [];
  const add = (reason, detail) => violations.push(file + ": " + reason + " — " + String(detail).replace(/\s+/g, " ").slice(0, 140));
  const text = source.replace(/<!--[\s\S]*?-->/g, "");
  const attr = (tag, name) => {
    const m = new RegExp("(?:^|[\\s<])" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i").exec(tag.slice(1));
    return m ? (m[1] ?? m[2] ?? m[3] ?? "") : "";
  };
  const legacyToken = token =>
    /(?:^|[-_])(?:sidebar|side-bar|sidenav|side-nav|side-rail|bottom-nav|mobile-nav)(?:$|[-_])/i.test(token) ||
    /^(?:av-workspace-nav|av-workspace-tabs|billing-tabs|admin-sidebar)$/i.test(token);
  const contentOf = (tag, index, open) => {
    const start = index + open.length;
    const close = new RegExp("</" + tag + "\\s*>", "ig");
    close.lastIndex = start;
    const end = close.exec(text);
    return text.slice(start, end ? end.index : Math.min(text.length, start + 3000));
  };
  const pageLinks = body => [...body.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']*)["'][^>]*>/gi)]
    .map(m => m[1]).filter(h => !h.startsWith("#"));

  for (const m of text.matchAll(/<(?:[a-z][\w-]*)\b[^<>]*>/gi)) {
    const open = m[0];
    const tag = /^<([\w-]+)/.exec(open)[1].toLowerCase();
    const classes = (attr(open, "class") + " " + attr(open, "id")).trim().split(/\s+/).filter(Boolean);
    const role = attr(open, "role").toLowerCase();
    if (classes.some(legacyToken)) add("legacy sidebar or secondary navigation", open);
    if (role === "navigation") add("navigation landmark outside the shared burger menu", open);

    let secondary = false;
    if (tag === "nav") {
      if (role !== "tablist") secondary = true;
      else if (pageLinks(contentOf(tag, m.index, open)).length) secondary = true;
    } else if (role === "tablist") {
      if (pageLinks(contentOf(tag, m.index, open)).length) {
        add("tablist must only switch in-page views", open);
      }
    }
    if (secondary) add("secondary navigation outside the shared burger menu", open);

    if (tag === "aside") {
      const sharedDrawer = file === "site-menu.js" && attr(open, "id") === "avm-panel" && role === "dialog";
      if (!sharedDrawer) {
        const body = contentOf(tag, m.index, open);
        const label = attr(open, "aria-label");
        if (/navigation|sidebar|menu/i.test(label) || /<nav\b|role\s*=\s*["']navigation["']/i.test(body)) {
          add("aside navigation outside the shared burger menu", open);
        }
      }
    }
  }

  // Header link groups can be a second navigation even when built from divs.
  for (const h of text.matchAll(/<header\b[^>]*>[\s\S]*?<\/header>/gi)) {
    const header = h[0];
    for (const group of header.matchAll(/<div\b[^>]*>[\s\S]*?<\/div>/gi)) {
      const open = /^<div\b[^>]*>/i.exec(group[0])[0];
      const classes = attr(open, "class").split(/\s+/);
      const hiddenLegacy = classes.some(c => ["bar-right", "actions", "header-actions", "avm-hidden-nav"].includes(c));
      if (hiddenLegacy) continue;
      const destinations = new Set(pageLinks(group[0]));
      if (destinations.size >= 2) add("header contains a secondary group of page links", open);
    }
  }

  // Content Operations headers may contain in-page actions, but no cross-page links.
  for (const h of text.matchAll(/<header\b[^>]*\bclass\s*=\s*["'][^"']*\bco-header\b[^"']*["'][^>]*>[\s\S]*?<\/header>/gi)) {
    for (const a of h[0].matchAll(/<a\b[^>]*>/gi)) {
      if (attr(a[0], "class").split(/\s+/).includes("co-brand") && attr(a[0], "href") === "/marketing-studio.html") continue;
      add("cross-page link in Content Operations header", a[0]);
    }
  }

  // Content Operations Center dashboard and header link groups.
  for (const group of text.matchAll(/<div\b[^>]*>[\s\S]*?<\/div>/gi)) {
    const open = /^<div\b[^>]*>/i.exec(group[0])[0];
    const destinations = new Set(pageLinks(group[0]).filter(h => /^\/?content-(?:calendar|manager|planner)\.html|^\/?media-library\.html/.test(h)));
    if (destinations.size >= 2) add("Content Operations secondary link group", open);
  }

  if (file !== "site-menu.js") {
    for (const m of text.matchAll(/createElement\s*\(\s*["'\x60](nav|aside)["'\x60]\s*\)/gi)) {
      const nearby = text.slice(m.index, m.index + 700);
      const dynamicTags = [...nearby.matchAll(/<(?:nav|aside)\b/gi)];
      if (m[1].toLowerCase() === "nav") {
        if (!/role["']\s*,\s*["']tablist["']|\.role\s*=\s*["']tablist["']/i.test(nearby.slice(0, 300))) {
          add("dynamically created navigation", m[0]);
        }
      } else if (dynamicTags.length || /<a\b[^>]*href/i.test(nearby.slice(0, 400)) ||
                 /(?:id|className|aria-label)[^\n;]{0,100}(?:nav|sidebar|menu)/i.test(nearby.slice(0, 400))) {
        add("dynamically created aside navigation", m[0]);
      }
    }
  }

  // Dynamic assignments such as node.id = "av-workspace-nav" or node.className = "sidebar".
  for (const m of text.matchAll(/(?:\.(?:id|className)\s*=\s*|classList\.add\s*\(\s*)["']([^"']+)["']/g)) {
    if (m[1].split(/\s+/).some(legacyToken)) add("dynamically assigned legacy navigation", m[0]);
  }
  for (const m of text.matchAll(/setAttribute\s*\(\s*["'](id|class|role)["']\s*,\s*["']([^"']+)["']\s*\)/g)) {
    if ((m[1] === "role" && m[2] === "navigation") || (m[1] !== "role" && m[2].split(/\s+/).some(legacyToken))) {
      add("dynamically assigned navigation attribute", m[0]);
    }
  }
  return violations;
}
// Validate the single shared menu definition extracted from site-menu.js.
function readNavigationConfig(source) {
  const vm = require("node:vm");
  const start = source.indexOf("const NAV_CONFIG = {");
  const end = source.indexOf("window.AIVANTA_NAV_CONFIG = NAV_CONFIG;", start + 1);
  if (start < 0 || end < 0 || source.indexOf("const NAV_CONFIG = {", start + 1) !== -1) {
    throw new Error("site-menu.js must define exactly one NAV_CONFIG");
  }
  return JSON.parse(vm.runInNewContext(source.slice(start, end) + "\nJSON.stringify(NAV_CONFIG)", {}, { timeout: 1000 }));
}

function checkNavigationMenu(source, file) {
  const violations = [];
  if (file !== "site-menu.js") {
    if (/\b(?:AIVANTA_NAV_CONFIG\s*=|(?:const|let|var)\s+NAV_CONFIG\s*=)/.test(source)) {
      violations.push(file + ": navigation configuration outside site-menu.js");
    }
    return violations;
  }
  let config;
  try { config = readNavigationConfig(source); }
  catch (e) { return [file + ": invalid navigation configuration — " + e.message]; }

  const groups = config.groups || [];
  const expected = [
    ["workflow", "WORKFLOW", [["AI", "/ai-chat.html", "AIVANTA AI"], ["1", "/workflow.html?step=create", "Create"], ["2", "/workflow.html?step=edit", "Edit"], ["3", "/workflow.html?step=description", "Description"], ["4", "/workflow.html?step=social", "Social Networks"]]],
    ["account", "ACCOUNT", [["5", "/profile.html", "Profile"], ["6", "/ai-usage.html", "AI Usage"], ["7", "/settings.html", "Settings"]]],
    ["brand", "BRAND", [["8", "/brand-os.html", "Branding"]]],
    ["content", "CONTENT", [
      [null, "/marketing-studio.html", "Dashboard"],
      [null, "/content-calendar.html", "Calendar"],
      [null, "/media-library.html", "Media Library"],
      [null, "/content-manager.html", "Content Management"],
      [null, "/content-planner.html", "Content Planning"],
      [null, "/marketing-studio.html#agents", "AI Assistant"],
      [null, "/marketing-studio.html#social", "Social accounts"],
      [null, "/marketing-studio.html#analytics", "Results"]
    ]]
  ];
  const actual = groups.map(g => [g.id, g.title, (g.items || []).map(i => [i.num || null, i.href, i.label])]);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    violations.push(file + ": menu must contain WORKFLOW, ACCOUNT, BRAND and exactly one unified CONTENT group with the required items");
  }
  const logout = config.logoutItem || {};
  if (logout.num !== "9" || logout.key !== "logout" || logout.label !== "Logout") {
    violations.push(file + ": Logout must remain item 9");
  }

  const items = groups.flatMap(g => g.items || []);
  const children = items.flatMap(i => (i.children || []).map(c => [i.key, c.href, c.label]));
  const expectedChildren = [
    ["settings", "/plans.html", "Plans & billing"],
    ["settings", "/subscription.html", "Subscription"],
    ["content-calendar", "/marketing-studio.html#calendar", "Dashboard schedule and campaigns"],
    ["content-manager", "/marketing-studio.html#content", "Dashboard posts and drafts"]
  ];
  if (JSON.stringify(children) !== JSON.stringify(expectedChildren)) {
    violations.push(file + ": unexpected or missing navigation sub-items");
  }
  const all = [...items, ...items.flatMap(i => i.children || [])];
  const hrefs = all.map(i => i.href);
  if (new Set(hrefs).size !== hrefs.length) violations.push(file + ": duplicate navigation destinations");
  const keys = items.map(i => i.key);
  if (new Set(keys).size !== keys.length) violations.push(file + ": duplicate navigation keys");

  const sections = all.filter(i => i.dashboardSection).map(i => [i.href, i.dashboardSection]);
  const expectedSections = [
    ["/marketing-studio.html", "overview"],
    ["/marketing-studio.html#agents", "agents"],
    ["/marketing-studio.html#social", "social"],
    ["/marketing-studio.html#analytics", "analytics"],
    ["/marketing-studio.html#calendar", "calendar"],
    ["/marketing-studio.html#content", "content"]
  ];
  if (JSON.stringify(sections) !== JSON.stringify(expectedSections)) {
    violations.push(file + ": Dashboard sections must remain reachable through the unified CONTENT group");
  }

  // All main menu groups must be rendered from NAV_CONFIG, with no additional group markup.
  const renders = source.match(/NAV_CONFIG\.groups\.forEach\(group => body\.appendChild\(buildGroup\(group\)\)\);/g) || [];
  const aux = [...source.matchAll(/el\(\s*["']div["']\s*,\s*\{\s*class:\s*["'](avm-group[^"']*)["']/g)].map(m => m[1]);
  if (renders.length !== 1 || /avm-dashboard-grid|avm-dashboard-sections|avm-dash-link|Dashboard sections/.test(source) ||
      JSON.stringify(aux) !== JSON.stringify(["avm-group", "avm-group avm-group-meta", "avm-group avm-group-meta"])) {
    violations.push(file + ": render navigation only from the shared NAV_CONFIG");
  }
  return violations;
}

module.exports = { scanNavigation, readNavigationConfig, checkNavigationMenu };
