"use strict";
(function () {
  const paths = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    sparkles: '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z"/><path d="m5 2 .7 1.8L7.5 4.5l-1.8.7L5 7l-.7-1.8-1.8-.7 1.8-.7L5 2Z"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8 4.8-2.2Z"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18h1.2a2 2 0 0 0 1.5-3.3 1.8 1.8 0 0 1 1.4-3h1.4A4.5 4.5 0 0 0 22 10.2C22 6.2 17.5 3 12 3Z"/><path d="M7.5 10h.01M10 7.5h.01M14 7.5h.01M17 10h.01"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M8 14h3M8 17h6"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1 0l-2 2A5 5 0 0 0 12 20.1l1.1-1.1"/>',
    bot: '<rect x="4" y="7" width="16" height="13" rx="3"/><path d="M12 3v4M9 13h.01M15 13h.01M9 17h6M2 12h2M20 12h2"/>',
    chart: '<path d="M4 19V5M4 19h17"/><path d="m7 15 4-4 3 2 6-7"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
    message: '<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l-2 2v-8A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8 11h8M8 14h5"/>',
    heart: '<path d="M20.8 8.8c0 5.1-8.8 10.2-8.8 10.2S3.2 13.9 3.2 8.8A4.7 4.7 0 0 1 12 6.1a4.7 4.7 0 0 1 8.8 2.7Z"/>',
    home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1V10Z"/>',
    search: '<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/>',
    bookmark: '<path d="M6 3h12v18l-6-4-6 4V3Z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    edit: '<path d="m15 5 4 4M4 20l4-.8L19 8a2.8 2.8 0 0 0-4-4L4 15v5Z"/>',
    video: '<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
    play: '<path d="m9 6 10 6-10 6V6Z"/>',
    send: '<path d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13"/>',
    shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
    dollar: '<path d="M12 2v20M17 6H9a3 3 0 0 0 0 6h6a3 3 0 0 1 0 6H6"/>',
    instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/>',
    facebook: '<path d="M14 21v-8h3l.5-4H14V7c0-1.2.4-2 2-2h2V1.5c-.7-.1-1.8-.2-3-.2-3.1 0-5 1.9-5 5.3V9H7v4h3v8h4Z"/>',
    threads: '<path d="M18.5 8.5c-.7-3.2-3-5-6.4-5-4.6 0-7.2 3.2-7.2 8.5 0 5.4 2.6 8.5 7.2 8.5 3.9 0 6.5-2.1 6.5-5.3 0-2.4-1.5-3.8-4-3.8-2.2 0-3.7 1.2-3.7 2.8 0 1.4 1 2.3 2.5 2.3 1.8 0 3.1-1.4 3.1-3.7 0-3.5-1.8-5.6-5.1-5.6"/>',
    tiktok: '<path d="M14 3v11.2a4.2 4.2 0 1 1-4-4.2"/><path d="M14 3c.6 3.2 2.3 5 5 5.5"/>',
    youtube: '<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="m10 9 5 3-5 3V9Z"/>',
    x: '<path d="M4 3h4.5L20 21h-4.5L4 3Z"/><path d="M20 3 4 21"/>',
    telegram: '<path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="m22 2-11 11"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    warning: '<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5M12 17h.01"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    close: '<path d="m18 6-12 12M6 6l12 12"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.8 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.8-1l-1.7.7-1.4-2.4 1.4-1.1a8 8 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.8-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.8 1l1.7-.7 1.4 2.4-1.4 1.1a8 8 0 0 1 0 2Z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.2-3 4"/><path d="M12 17h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    arrowRight: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
    arrowLeft: '<path d="M19 12H5"/><path d="m11 6-6 6 6 6"/>',
    rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09Z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6 15h4"/>',
    logout: '<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4"/><path d="M15 8l4 4-4 4M19 12H9"/>'
  };
  const aliases = {
    "✦":"sparkles","✧":"sparkles","✓":"check","🌐":"globe","◫":"grid","▦":"grid","▤":"layers","▥":"layers","▧":"layers","✈":"send","◎":"instagram","◉":"user","⌂":"home","⌕":"search","✉":"mail","♧":"bell","＋":"plus","+":"plus","✎":"edit","▶":"play","●":"message","›":"chevron","!":"warning","×":"close","➤":"send","↗":"chart","⚑":"shield","♪":"tiktok","𝕏":"x","f":"facebook","♡":"heart","♥":"heart","⛶":"layers","$":"dollar"
  };
  function svg(name) {
    const body = paths[name] || paths.sparkles;
    return '<svg class="av-icon-svg" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + body + '</svg>';
  }
  function setIcon(node, name) {
    if (!node || node.dataset.avIconDone === "1") return;
    node.dataset.avIconDone = "1";
    node.dataset.avIcon = name;
    node.innerHTML = svg(name);
  }
  function semanticName(node) {
    if (node.classList.contains("avm-arrow")) return "chevron";
    const action = node.closest("[data-action]")?.getAttribute("data-action");
    if (action) return ({like:"heart",comments:"message",share:"send",bookmark:"bookmark","report-post":"shield"})[action] || "sparkles";
    const playerAction = node.closest("[data-player-action]")?.getAttribute("data-player-action");
    if (playerAction) return ({toggle:"play",fullscreen:"layers",mute:"message"})[playerAction] || "play";
    const view = node.closest("[data-view]")?.getAttribute("data-view");
    if (view) return ({home:"home",reels:"video",explore:"compass",saved:"bookmark",messages:"message",profile:"user",studio:"palette"})[view] || "grid";
    const nav = node.closest("[data-admin-nav]")?.getAttribute("data-admin-nav");
    if (nav) return ({overview:"grid",editor:"edit",library:"layers",videos:"video",social:"link",moderation:"shield","ai-cost":"chart"})[nav] || "grid";
    const channel = node.closest(".channel-list li");
    if (channel) {
      const label = channel.textContent.toLowerCase();
      if (label.includes("instagram")) return "instagram";
      if (label.includes("facebook")) return "facebook";
      if (label.includes("youtube")) return "youtube";
      if (label.includes("tiktok")) return "tiktok";
      if (label.includes("telegram")) return "telegram";
      if (label.includes("threads")) return "threads";
      if (/\\bx\\b/.test(label)) return "x";
    }
    if (node.matches(".side span:not(.av-inline-icon)")) {
      const glyph = (node.textContent || "").trim().split(/\\s+/)[0];
      return aliases[glyph] || "grid";
    }
    const providerCard = node.closest(".social-connect-card");
    if (providerCard) {
      const label = (providerCard.querySelector("b")?.textContent || "").toLowerCase();
      if (label.includes("instagram")) return "instagram";
      if (label.includes("facebook")) return "facebook";
      if (label.includes("threads")) return "threads";
      if (label.includes("tiktok")) return "tiktok";
      if (label.includes("youtube")) return "youtube";
      if (label === "x") return "x";
      if (label.includes("telegram")) return "telegram";
    }
    const metric = node.closest(".metric-label");
    if (metric) {
      const label = metric.textContent.toLowerCase();
      if (label.includes("draft")) return "edit";
      if (label.includes("published")) return "chart";
      if (label.includes("video")) return "video";
      if (label.includes("workspace")) return "grid";
      if (label.includes("budget") || label.includes("committed")) return "dollar";
      if (label.includes("uncertain")) return "warning";
      return "layers";
    }
    const feature = node.closest(".feature");
    if (feature) {
      const label = feature.querySelector("h3")?.textContent.toLowerCase() || "";
      if (label.includes("strategy")) return "compass";
      if (label.includes("studio") || label.includes("content")) return "edit";
      if (label.includes("copilot") || label.includes("ai")) return "sparkles";
      return "grid";
    }
    const workflow = node.closest(".workflow-step");
    if (workflow) {
      const n = Number((node.textContent || "").trim());
      return ({1:"compass",2:"palette",3:"calendar",4:"link"})[n] || "grid";
    }
    const social = node.closest(".social-icon");
    if (social) return "youtube";
    if (node.id === "notificationsButton") return "bell";
    if (node.classList.contains("create-button")) return "plus";
    const glyph = (node.textContent || "").trim();
    return aliases[glyph] || null;
  }
  function replaceLeadingIcon(node, name) {
    if (!node || node.dataset.avIconDone === "1") return;
    const textNode = Array.from(node.childNodes).find(child => child.nodeType === 3 && child.nodeValue.trim());
    if (!textNode) { setIcon(node, name); return; }
    const holder = node.ownerDocument.createElement("span");
    holder.className = "av-inline-icon";
    holder.innerHTML = svg(name);
    textNode.parentNode.insertBefore(holder, textNode);
    textNode.nodeValue = textNode.nodeValue.replace(/^\\s*[^\\s]+\\s*/, " ");
    node.dataset.avIconDone = "1";
    node.dataset.avIcon = name;
  }
  function convert(root) {
    if (!root || root.nodeType !== 1 && root.nodeType !== 9) return;
    const selectors = [
      ".avm-ico", ".avm-arrow", ".social-connect-icon", ".channel-list li i", ".side span:not(.av-inline-icon)", ".admin-nav-item>span:first-child",
      ".metric-label>span", ".social-icon", ".feature .ico",
      ".workflow-icon", ".nav-link>span:first-child", "#notificationsButton",
      ".create-button>span", ".mobile-nav button>span:first-child",
      ".post-action>span", ".reel-side-actions .post-action", ".reel-play-toggle", ".reel-controls button[data-player-action='fullscreen']",
      "label[for='aivanta-language-select']", "[data-av-icon]:not([data-av-icon-done])"
    ];
    root.querySelectorAll(selectors.join(",")).forEach(node => {
      const name = node.dataset.avIcon || semanticName(node);
      if (name && node.matches(".reel-side-actions .post-action,.side span:not(.av-inline-icon)")) replaceLeadingIcon(node, name);
      else if (name && node.matches("label[for='aivanta-language-select']")) replaceLeadingIcon(node, name);
      else if (name) setIcon(node, name);
    });
    if (root.nodeType === 1 && root.matches(selectors.join(","))) {
      const name = root.dataset.avIcon || semanticName(root);
      if (name && root.matches(".reel-side-actions .post-action,.side span:not(.av-inline-icon)")) replaceLeadingIcon(root, name);
      else if (name && root.matches("label[for='aivanta-language-select']")) replaceLeadingIcon(root, name);
      else if (name) setIcon(root, name);
    }
    replaceDecorativeGlyphs(root);
    replaceSparkles(root);
  }
  function replaceDecorativeGlyphs(root) {
    if (!root) return; // the text was already taken off the page
    const doc = root.ownerDocument || document;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const n = walker.currentNode, p = n.parentElement;
      if (!p || p.closest("script,style,svg,.av-icon-svg")) continue;
      if (/[✓!×]/.test(n.nodeValue || "") && p.closest("button,.tag,.status,.admin-nav-item,.nav-link,.readiness-mark")) nodes.push(n);
      if (/[🌐]/.test(n.nodeValue || "") && p.closest("label[for='aivanta-language-select']")) nodes.push(n);
    }
    nodes.forEach(n => {
      const frag = doc.createDocumentFragment();
      n.nodeValue.split(/([✓!×🌐])/g).forEach(part => {
        if (part === "✓" || part === "!" || part === "×" || part === "🌐") {
          const holder = doc.createElement("span");
          holder.className = "av-inline-icon";
          holder.innerHTML = svg(({ "✓":"check", "!":"warning", "×":"close", "🌐":"globe" })[part]);
          frag.appendChild(holder);
        } else if (part) frag.appendChild(doc.createTextNode(part));
      });
      n.parentNode.replaceChild(frag, n);
    });
  }
  function replaceSparkles(root) {
    if (!root) return;
    const doc = root.ownerDocument || document;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const n = walker.currentNode;
      if (!/[✦✧]/.test(n.nodeValue || "")) continue;
      const p = n.parentElement;
      if (!p || p.closest("script,style,svg,.av-icon-svg")) continue;
      nodes.push(n);
    }
    nodes.forEach(n => {
      const frag = doc.createDocumentFragment();
      const parts = n.nodeValue.split(/([✦✧])/g);
      parts.forEach(part => {
        if (part === "✦" || part === "✧") {
          const holder = doc.createElement("span");
          holder.className = "av-inline-icon";
          holder.innerHTML = svg("sparkles");
          frag.appendChild(holder);
        } else if (part) frag.appendChild(doc.createTextNode(part));
      });
      n.parentNode.replaceChild(frag, n);
    });
  }
  function start() {
    convert(document);
    const observer = new MutationObserver(records => records.forEach(record => {
      if (record.type === "childList") record.addedNodes.forEach(node => {
        if (node.nodeType === 1) convert(node);
        else if (node.nodeType === 3 && /[✦✧✓!×🌐]/.test(node.nodeValue || "")) { replaceDecorativeGlyphs(node.parentElement); replaceSparkles(node.parentElement); }
      });
      else if (record.type === "characterData" && /[✦✧✓!×🌐]/.test(record.target.nodeValue || "")) { replaceDecorativeGlyphs(record.target.parentElement); replaceSparkles(record.target.parentElement); }
    }));
    observer.observe(document.documentElement, {subtree:true,childList:true,characterData:true});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, {once:true});
  else start();
  window.AIVANTAIcons = { render: svg, refresh: () => convert(document) };
  // Workspace and tutorial screens ask for an icon of a given size under this name.
  window.AIVANTA_ICONS = { svg: (name, { size = 16 } = {}) => svg(name).replace('<svg class="av-icon-svg"', '<svg class="av-icon-svg" style="width:' + Number(size) + 'px;height:' + Number(size) + 'px"') };
})();
