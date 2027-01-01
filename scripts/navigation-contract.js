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
module.exports = { scanNavigation };
