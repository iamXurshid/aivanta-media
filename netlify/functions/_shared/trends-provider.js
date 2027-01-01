"use strict";
/**
 * Trends Provider Interface for AIVANTA AI Chat.
 *
 * Currently uses a safe, zero-cost sample provider clearly flagged with
 * `is_sample: true` because no free external trends API is wired yet.
 * Paid external APIs are intentionally NOT called.
 *
 * To plug in a live free/internal trends source later, register a provider
 * implementing `async getTrends({ locale, niche, limit })`.
 */

const SAMPLE_TRENDS = [
  {
    id: "trend-short-before-after",
    category: "behind_the_scenes",
    platforms: ["instagram", "tiktok", "youtube"],
    heat: "high",
    titles: {
      uz: "15 soniyalik «Oldin va Keyin» (Before / After)",
      en: "15-second Before & After transformation",
      ru: "15-секундный формат «До и После»"
    },
    summary: {
      uz: "Mahsulot yoki xizmat natijasini tez va aniq ko‘rsatadigan qisqa Reels/Shorts formati.",
      en: "Fast-paced Reels/Shorts format that highlights a tangible result in the first 3 seconds.",
      ru: "Динамичный формат Reels/Shorts, который показывает результат за первые 3 секунды."
    },
    suggested_prompt: {
      uz: "«Oldin va Keyin» trendi asosida Instagram Reels va Telegram uchun post tayyorla",
      en: "Create an Instagram Reels and Telegram post based on the Before & After trend",
      ru: "Сделай пост для Instagram Reels и Telegram по тренду «До и После»"
    },
    hashtags: ["#reels", "#beforeafter", "#aivanta"]
  },
  {
    id: "trend-3-mistakes",
    category: "educational",
    platforms: ["instagram", "telegram", "tiktok"],
    heat: "high",
    titles: {
      uz: "«Ko‘pchilik qiladigan 3 ta xato» karuseli",
      en: "“3 mistakes most people make” carousel",
      ru: "Карусель «3 ошибки, которые совершают почти все»"
    },
    summary: {
      uz: "Saqlash (Save) va ulashish (Share) sonini oshiradigan foydali qisqa maslahatlar seriyasi.",
      en: "High-save educational carousel breaking down common pitfalls and quick fixes.",
      ru: "Полезная карусель с высоким числом сохранений и репостов."
    },
    suggested_prompt: {
      uz: "Sohamizdagi 3 ta asosiy xato haqida 5 slayddan iborat karusel matni yoz",
      en: "Write a 5-slide carousel script about 3 common mistakes in our niche",
      ru: "Напиши текст карусели из 5 слайдов про 3 частые ошибки в нашей нише"
    },
    hashtags: ["#maslahat", "#karusel", "#kontent"]
  },
  {
    id: "trend-day-in-life",
    category: "behind_the_scenes",
    platforms: ["instagram", "tiktok", "telegram"],
    heat: "medium",
    titles: {
      uz: "Ish jarayonidan jonli kadrlar (POV / Backstage)",
      en: "Behind-the-scenes POV mini-vlog",
      ru: "Закулисье рабочего дня (POV мини-влог)"
    },
    summary: {
      uz: "Auditoriya bilan ishonchni mustahkamlovchi samimiy kadrlar va qisqa hikoya.",
      en: "Authentic behind-the-scenes story that builds trust without heavy production.",
      ru: "Искренние кадры рабочего процесса, которые повышают доверие аудитории."
    },
    suggested_prompt: {
      uz: "Jamoamizning ish kuni haqida samimiy Stories va Telegram posti rejasini tuz",
      en: "Draft a behind-the-scenes Stories and Telegram post about our team's workday",
      ru: "Составь план Stories и поста для Telegram про рабочий день нашей команды"
    },
    hashtags: ["#backstage", "#jamoa", "#storytelling"]
  },
  {
    id: "trend-quick-poll",
    category: "trend_commentary",
    platforms: ["telegram", "threads", "x"],
    heat: "medium",
    titles: {
      uz: "1 ta savol — 2 ta tanlov (interaktiv so‘rovnoma)",
      en: "1-question A/B audience poll",
      ru: "Интерактивный опрос «А или Б»"
    },
    summary: {
      uz: "Izoh va reaksiyalarni tez ko‘paytiradigan qisqa bahsli yoki qiziqarli savol.",
      en: "Short two-option prompt designed to spark replies and quick engagement.",
      ru: "Короткий вопрос с двумя вариантами, который быстро собирает комментарии."
    },
    suggested_prompt: {
      uz: "Telegram va Threads uchun auditoriyani faollashtiradigan 3 ta qisqa so‘rovnoma g‘oyasi ber",
      en: "Give me 3 interactive poll ideas for Telegram and Threads to boost replies",
      ru: "Предложи 3 идеи интерактивных опросов для Telegram и Threads"
    },
    hashtags: ["#sorovnoma", "#community", "#engagement"]
  },
  {
    id: "trend-weekly-checklist",
    category: "tips",
    platforms: ["instagram", "telegram", "facebook"],
    heat: "rising",
    titles: {
      uz: "Haftalik mini chek-list (saqlab qo‘yish uchun)",
      en: "Save-worthy weekly mini checklist",
      ru: "Еженедельный мини чек-лист для сохранения"
    },
    summary: {
      uz: "O‘quvchi darhol amalda qo‘llay oladigan 5 bandli ixcham qo‘llanma.",
      en: "Actionable 5-bullet checklist readers bookmark and share with peers.",
      ru: "Компактный чек-лист из 5 пунктов, который удобно сохранить."
    },
    suggested_prompt: {
      uz: "Mijozlarimiz uchun foydali 5 bandli haftalik chek-list postini yoz",
      en: "Write a 5-point weekly checklist post useful for our customers",
      ru: "Напиши полезный пост с чек-листом из 5 пунктов для наших клиентов"
    },
    hashtags: ["#cheklist", "#foydali", "#haftarejasi"]
  }
];

function createSampleTrendsProvider() {
  return {
    name: "sample_static",
    is_sample: true,
    async getTrends({ locale = "uz", limit = 5 } = {}) {
      const lang = ["uz", "en", "ru"].includes(locale) ? locale : "uz";
      const safeLimit = Math.max(1, Math.min(Number(limit) || 5, 10));
      return {
        source: "sample_static",
        is_sample: true,
        notice: {
          uz: "Namuna trendlar (tashqi pullik API ulanmagan). G‘oyalarni chatda brendingizga moslashtiring.",
          en: "Sample trends (no external paid API connected). Adapt any idea to your brand in chat.",
          ru: "Примеры трендов (внешний платный API не подключён). Адаптируйте идею под свой бренд в чате."
        }[lang],
        items: SAMPLE_TRENDS.slice(0, safeLimit).map(item => ({
          id: item.id,
          category: item.category,
          platforms: item.platforms,
          heat: item.heat,
          title: item.titles[lang] || item.titles.en,
          summary: item.summary[lang] || item.summary.en,
          suggested_prompt: item.suggested_prompt[lang] || item.suggested_prompt.en,
          hashtags: item.hashtags,
          is_sample: true
        }))
      };
    }
  };
}

module.exports = {
  createSampleTrendsProvider,
  SAMPLE_TRENDS
};
