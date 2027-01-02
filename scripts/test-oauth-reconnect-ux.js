"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ui = fs.readFileSync("marketing-connections.js", "utf8");
assert.match(ui, /function tr\(en,uz,ru\)/, "connection UI must use the selected AIVANTA locale");
for (const phrase of [
  "Reconnect required", "Qayta ulash kerak", "Требуется переподключение",
  "Token expired", "Token muddati tugagan", "Срок токена истёк",
  "This channel is not open yet. We are preparing it.",
  "Bu kanal hali ochilmagan. Uni tayyorlayapmiz.",
  "Этот канал пока не открыт. Мы его готовим.",
  "Reconnect this account to restore publishing.",
  "Nashr qilishni tiklash uchun akkauntni qayta ulang.",
  "Переподключите аккаунт, чтобы восстановить публикацию."
]) assert.ok(ui.includes(phrase), "missing OAuth UX translation: " + phrase);
assert.match(ui, /status=ready\?tr\(/, "readiness status must be localized");
assert.match(ui, /button\.disabled=isConnected\|\|!available/, "a channel that is not open must not offer a working Connect button");
console.log("OAuth reconnect UX localization tests passed.");
