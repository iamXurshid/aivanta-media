"use strict";

function sanitizeProviderErrorMessage(value, maxLength = 500) {
  let message = String(value || "Provider rejected the request.");
  message = message.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
  if (!message) message = "Provider rejected the request.";
  message = message.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]");
  message = message.replace(/(["']?(?:access_token|refresh_token|id_token|client_secret|clientsecret|bot_token|api_key|apikey|authorization|password)["']?\s*[:=]\s*["']?)[^"'&;,\s}]+/gi, "$1[REDACTED]");
  message = message.replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_BOT_TOKEN]");
  message = message.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_JWT]");
  message = message.replace(/https?:\/\/[^\s"'<>]+/gi, url => {
    try {
      const parsed = new URL(url);
      return parsed.origin + parsed.pathname;
    } catch {
      return "[REDACTED_URL]";
    }
  });
  return message.slice(0, Math.max(0, Number(maxLength) || 500));
}

module.exports = { sanitizeProviderErrorMessage };
