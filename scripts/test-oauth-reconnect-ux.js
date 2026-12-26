"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ui = fs.readFileSync("marketing-connections.js", "utf8");
assert.match(ui, /function tr\(en,uz,ru\)/, "connection UI must use the selected AIVANTA locale");
for (const phrase of [
  "Reconnect required", "Qayta ulash kerak", "Требуется переподключение",
  "Token expired", "Token muddati tugagan", "Срок токена истёк",
  "AIVANTA developer app credentials are missing",
  "AIVANTA developer app kalitlari mavjud emas",
  "Не настроены ключи приложения AIVANTA",
  "Reconnect this account to restore publishing.",
  "Nashr qilishni tiklash uchun akkauntni qayta ulang.",
  "Переподключите аккаунт, чтобы восстановить публикацию."
]) assert.ok(ui.includes(phrase), "missing OAuth UX translation: " + phrase);
assert.match(ui, /value\.ready\?tr\(/, "readiness status must be localized");
assert.match(ui, /!value\.app_configured\?tr\(/, "missing provider credentials must have actionable guidance");
assert.match(ui, /!value\.callback_configured\?tr\(/, "missing callback configuration must have actionable guidance");
console.log("OAuth reconnect UX localization tests passed.");
