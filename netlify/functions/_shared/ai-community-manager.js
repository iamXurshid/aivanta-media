"use strict";
const { getPlatformSpec } = require("./social-connectors-registry");

const SPAM_PATTERNS = [
  /https?:\/\/\S+/i,
  /t\.me\/\S+/i,
  /(free\s*crypto|earn\s*\$\d+|dm\s*for\s*promo|click\s*my\s*bio|100%\s*profit|казино|крипта\s*бесплатно|tekin\s*pul)/i,
  /(.)\1{6,}/
];

const URGENT_ESCALATION_PATTERNS = [
  /(refund|chargeback|fraud|scam|lawsuit|lawyer|hacked|stolen|unauthorized)/i,
  /(возврат|мошенник|украли|взломали|суд|жалоба|не\s*работает\s*оплата)/i,
  /(pulimni\s*qaytaring|firibgar|aldov|sudga|to['’\x60]?lov\s*o['’\x60]?tmadi|akkauntim\s*buzildi)/i
];

const NEGATIVE_PATTERNS = [
  /(bad|terrible|worst|broken|slow|disappointed|hate|horrible|error|bug)/i,
  /(плохо|ужасно|не\s*работает|ошибка|медленно|разочарован)/i,
  /(yomon|ishlamayapti|xato|sekin|yoqmadi|muammo)/i
];

const POSITIVE_PATTERNS = [
  /(great|awesome|love|thanks|thank you|amazing|perfect|best|helpful)/i,
  /(отлично|супер|спасибо|классно|круто|нравится|лучший)/i,
  /(zo['’\x60]?r|ajoyib|rahmat|yaxshi|super|qoyil|yoqdi)/i
];

function detectLanguage(text) {
  const s = String(text || "");
  if (/[ўқғҳ]/i.test(s) || /(rahmat|qanday|narxi|qancha|salom|zo['’\x60]?r|ishlamayapti|pulimni|o['’\x60]?zbek)/i.test(s)) {
    return "uz";
  }
  if (/[а-яё]/i.test(s)) return "ru";
  return "en";
}

function analyzeSpam(text) {
  const s = String(text || "").trim();
  if (!s) return { spamScore: 0, isSpam: false, triggers: [] };
  const triggers = [];
  let score = 0;
  if (SPAM_PATTERNS[0].test(s) || SPAM_PATTERNS[1].test(s)) {
    score += 0.4;
    triggers.push("external_link");
  }
  if (SPAM_PATTERNS[2].test(s)) {
    score += 0.65;
    triggers.push("scam_or_promo_keywords");
  }
  if (SPAM_PATTERNS[3].test(s)) {
    score += 0.3;
    triggers.push("character_flood");
  }
  const clamped = Number(Math.min(1, score).toFixed(4));
  return { spamScore: clamped, isSpam: clamped >= 0.65, triggers };
}

function analyzeSentimentAndEscalation(text) {
  const s = String(text || "");
  if (URGENT_ESCALATION_PATTERNS.some((re) => re.test(s))) {
    return { sentiment: "urgent", escalated: true, escalationReason: "billing_legal_or_security_issue" };
  }
  if (NEGATIVE_PATTERNS.some((re) => re.test(s))) {
    return { sentiment: "negative", escalated: true, escalationReason: "negative_customer_feedback" };
  }
  if (POSITIVE_PATTERNS.some((re) => re.test(s))) {
    return { sentiment: "positive", escalated: false, escalationReason: null };
  }
  return { sentiment: "neutral", escalated: false, escalationReason: null };
}

function generateBrandVoiceReply({ messageText, authorHandle, language, sentiment, brandName = "AIVANTA" }) {
  const lang = language || detectLanguage(messageText);
  const handle = authorHandle ? `@${String(authorHandle).replace(/^@/, "")}` : "";
  const greeting = handle ? `${handle}, ` : "";

  if (lang === "uz") {
    if (sentiment === "positive") return `${greeting}iliq fikringiz uchun katta rahmat! ${brandName} jamoasi doimo xizmatingizda.`;
    if (sentiment === "urgent" || sentiment === "negative") return `${greeting}murojaatingiz uchun rahmat. Noqulaylik uchun uzr so‘raymiz — mutaxassisimiz holatni darhol tekshirib, sizga shaxsiy xabarda javob beradi.`;
    return `${greeting}savolingiz uchun rahmat! ${brandName} bo‘yicha batafsil ma’lumotni sizga mamnuniyat bilan taqdim etamiz.`;
  }

  if (lang === "ru") {
    if (sentiment === "positive") return `${greeting}большое спасибо за ваш отзыв! Команда ${brandName} всегда рада помочь.`;
    if (sentiment === "urgent" || sentiment === "negative") return `${greeting}спасибо за обращение. Приносим извинения за неудобства — наш специалист уже проверяет ситуацию и свяжется с вами лично.`;
    return `${greeting}спасибо за вопрос! Команда ${brandName} с радостью подскажет все детали.`;
  }

  if (sentiment === "positive") return `${greeting}thank you so much for your kind words! The ${brandName} team is always here for you.`;
  if (sentiment === "urgent" || sentiment === "negative") return `${greeting}thank you for letting us know. We apologize for the inconvenience — a human specialist from ${brandName} is reviewing this right away.`;
  return `${greeting}thanks for reaching out! The ${brandName} team would be happy to share the details with you.`;
}

function evaluateIncomingComment({ platform, authorHandle, messageText, brandName = "AIVANTA", workspaceAutoReplyEnabled = false }) {
  const spec = getPlatformSpec(platform);
  const language = detectLanguage(messageText);
  const spam = analyzeSpam(messageText);
  const sent = analyzeSentimentAndEscalation(messageText);

  const platformSupportsAutoReply = Boolean(spec?.capabilities?.auto_reply);
  const autoReplyAllowed = Boolean(
    workspaceAutoReplyEnabled &&
    platformSupportsAutoReply &&
    !spam.isSpam &&
    !sent.escalated &&
    (sent.sentiment === "positive" || sent.sentiment === "neutral")
  );

  const aiDraftReply = spam.isSpam
    ? null
    : generateBrandVoiceReply({ messageText, authorHandle, language, sentiment: sent.sentiment, brandName });

  const approvalStatus = spam.isSpam ? "spam_blocked" : autoReplyAllowed ? "approved" : "pending";

  return {
    platform: spec ? spec.id : String(platform || "instagram"),
    language,
    sentiment: sent.sentiment,
    spam_score: spam.spamScore,
    is_spam: spam.isSpam,
    spam_triggers: spam.triggers,
    escalated: sent.escalated,
    escalation_reason: sent.escalationReason,
    ai_draft_reply: aiDraftReply,
    auto_reply_allowed: autoReplyAllowed,
    approval_status: approvalStatus,
    history_entry: {
      at: new Date().toISOString(),
      event: "ingested_and_classified",
      sentiment: sent.sentiment,
      spam_score: spam.spamScore,
      escalated: sent.escalated,
      auto_reply_allowed: autoReplyAllowed
    }
  };
}

module.exports = {
  detectLanguage,
  analyzeSpam,
  analyzeSentimentAndEscalation,
  generateBrandVoiceReply,
  evaluateIncomingComment
};
