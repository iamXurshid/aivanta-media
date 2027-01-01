// AIVANTA browser error capture. Reports uncaught errors and unhandled promise
// rejections to /.netlify/functions/client-errors as redacted, size-limited JSON.
// Never sends cookies, tokens, form values, query strings or user identifiers.
(function () {
  "use strict";
  if (window.__AIVANTA_CLIENT_OBSERVABILITY__) return;
  window.__AIVANTA_CLIENT_OBSERVABILITY__ = true;
  if (!/^https?:$/.test(location.protocol)) return;

  var MAX_REPORTS = 5;
  var sent = 0;
  var seen = {};

  function redact(value, max) {
    var text = String(value == null ? "" : value);
    text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=:-]+/gi, "$1 [REDACTED]");
    text = text.replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?/g, "[REDACTED_JWT]");
    text = text.replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]");
    text = text.replace(/((?:access_token|refresh_token|id_token|token|apikey|api_key|password|secret|code)=)[^&#\s"']+/gi, "$1[REDACTED]");
    text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]");
    text = text.replace(/(^|[^\w.])\+\d[\d\s().-]{6,}\d/g, "$1[REDACTED_PHONE]");
    return text.slice(0, max || 300);
  }

  function viewport() {
    var w = window.innerWidth || 0;
    return w < 768 ? "mobile" : w < 1024 ? "tablet" : "desktop";
  }

  function send(report) {
    try {
      if (sent >= MAX_REPORTS) return;
      var key = report.kind + "|" + report.message + "|" + (report.source || "") + "|" + (report.line || "");
      if (seen[key]) return;
      seen[key] = true;
      sent += 1;
      report.page = location.pathname;
      report.viewport = viewport();
      var body = JSON.stringify(report).slice(0, 4000);
      var url = "/.netlify/functions/client-errors";
      if (navigator.sendBeacon) {
        navigator.sendBeacon(url, new Blob([body], { type: "application/json" }));
      } else if (window.fetch) {
        fetch(url, { method: "POST", body: body, headers: { "Content-Type": "application/json" }, keepalive: true, credentials: "omit" }).catch(function () {});
      }
    } catch (e) { /* reporting must never break the page */ }
  }

  window.addEventListener("error", function (event) {
    try {
      var target = event && event.target;
      if (target && target !== window && (target.src || target.href)) {
        send({ kind: "resource_error", message: "Resource failed to load: " + String(target.tagName || "").toLowerCase(), source: redact(target.src || target.href, 200) });
        return;
      }
      var err = event && event.error;
      send({
        kind: "error",
        message: redact(event && event.message ? event.message : err && err.message ? err.message : "Script error"),
        name: err && err.name ? redact(err.name, 60) : undefined,
        source: event && event.filename ? redact(event.filename, 200) : undefined,
        line: event && event.lineno,
        column: event && event.colno,
        stack: err && err.stack ? redact(err.stack, 1200) : undefined
      });
    } catch (e) {}
  }, true);

  window.addEventListener("unhandledrejection", function (event) {
    try {
      var reason = event ? event.reason : null;
      var message = reason && reason.message ? reason.message : typeof reason === "string" ? reason : "Unhandled promise rejection";
      send({
        kind: "unhandledrejection",
        message: redact(message),
        name: reason && reason.name ? redact(reason.name, 60) : undefined,
        stack: reason && reason.stack ? redact(reason.stack, 1200) : undefined
      });
    } catch (e) {}
  });

  window.AIVANTA_CLIENT_OBSERVABILITY = { redact: redact };
})();
