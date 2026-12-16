#!/usr/bin/env python3
"""AIVANTA Uzbek operations report for the existing Telegram support group."""
import os, json, urllib.request, urllib.error, urllib.parse, html
from datetime import datetime, timezone, timedelta

TOKEN = os.environ["TELEGRAM_BOT_TOKEN"]
GROUP_ID = os.environ["TELEGRAM_CHAT_ID"]
DB = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
SITE = os.environ.get("AIVANTA_SITE_URL", "https://aivanta-news.netlify.app").rstrip("/")
NEWS_CHANNEL = os.environ.get("TELEGRAM_NEWS_CHAT_ID", "@aivanta_news")
GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "")
TZ = timezone(timedelta(hours=5))
NOW = datetime.now(timezone.utc)
CUTOFF = (NOW - timedelta(hours=24)).isoformat()

def api_json(url, payload=None, headers=None, timeout=25):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers or {}, method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read())

def db_rows(table, query):
    return api_json(DB + "/rest/v1/" + table + "?" + query, headers={
        "apikey": KEY, "Authorization": "Bearer " + KEY
    })

def tg(method, payload):
    return api_json("https://api.telegram.org/bot" + TOKEN + "/" + method, payload,
                    {"Content-Type": "application/json"}, 20)

def parse_dt(value):
    if not value: return None
    try: return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except Exception: return None

def esc(value):
    return html.escape(str(value or ""), quote=True)

def local(value):
    dt = parse_dt(value)
    return dt.astimezone(TZ).strftime("%H:%M") if dt else "—"

def article_link(article):
    slug = article.get("slug")
    return SITE + "/article.html?slug=" + urllib.parse.quote(str(slug), safe="") if slug else (
        (article.get("source_urls") or [""])[0]
    )

def ai_recommendations(metrics):
    if not GEMINI_KEY:
        return [
            "Har bir maqolada original va mavzuga mos rasm borligini tekshiring.",
            "AI, Business va Finance kategoriyalarining 24 soatlik ulushini kuzating.",
            "YouTube, Instagram, TikTok va Facebook ulanishlaridagi xatolarni tekshiring."
        ]
    prompt = (
        "Sen AIVANTA media operatsion tahlilchisisan. Quyidagi real statistikaga qarab o'zbek tilida "
        "aniq, bajariladigan 3 ta yaxshilash tavsiyasi yoz. Faqat berilgan raqamlardan foydalan, "
        "natijalarni to'qima, noma'lum ko'rsatkichlarni taxmin qilma. Har tavsiya bir gap bo'lsin. "
        "Faqat 1), 2), 3) ko'rinishida qaytar.\n" + json.dumps(metrics, ensure_ascii=False)
    )
    for model in ["gemini-3.8-flash", "gemini-3.5-flash-lite"]:
        try:
            result = api_json(
                "https://generativelanguage.googleapis.com/v1beta/models/" + model +
                ":generateContent?key=" + urllib.parse.quote(GEMINI_KEY),
                {"contents": [{"parts": [{"text": prompt}]}],
                 "generationConfig": {"temperature": 0.25, "maxOutputTokens": 240}},
                {"Content-Type": "application/json"}, 30)
            text = " ".join(p.get("text", "") for p in result.get("candidates", [{}])[0].get("content", {}).get("parts", []))
            lines = [x.strip(" -\t") for x in text.splitlines() if x.strip()]
            if len(lines) >= 2: return lines[:3]
        except Exception as error:
            print("AI recommendation fallback:", str(error)[:300])
    return ["Kontent sifatini va maqolalarning manba havolalarini muntazam tekshiring.",
            "Platformalar kesimida muvaffaqiyatli va xato nashrlarni solishtiring.",
            "Obunachilar va maqola ko'rishlari dinamikasini keyingi hisobot bilan taqqoslang."]

def main():
    articles_all = db_rows("articles", "select=id,title,slug,category,source_urls,published_at,views,status&status=eq.published&order=published_at.desc&limit=1000")
    articles = [a for a in articles_all if parse_dt(a.get("published_at")) and parse_dt(a["published_at"]) >= NOW - timedelta(hours=24)]
    article_ids = [a["id"] for a in articles if a.get("id")]

    jobs_all = db_rows("video_jobs", "select=id,article_id,status,rendered_at,published_at,video_url&order=created_at.desc&limit=1000")
    jobs_24h = [j for j in jobs_all if parse_dt(j.get("rendered_at") or j.get("created_at")) and parse_dt(j.get("rendered_at") or j.get("created_at")) >= NOW - timedelta(hours=24)]
    pubs_all = db_rows("video_publications", "select=job_id,platform,status,permalink,published_at,error&order=published_at.desc&limit=2000")
    video_pubs = [p for p in pubs_all if p.get("status") == "published" and parse_dt(p.get("published_at")) and parse_dt(p["published_at"]) >= NOW - timedelta(hours=24)]
    platform_counts = {}
    for p in video_pubs: platform_counts[p.get("platform", "unknown")] = platform_counts.get(p.get("platform", "unknown"), 0) + 1

    telegram_rows = db_rows("telegram_article_publications", "select=article_id,status,category,permalink,published_at&order=published_at.desc&limit=1000")
    telegram_24h = [p for p in telegram_rows if p.get("status") == "published" and parse_dt(p.get("published_at")) and parse_dt(p["published_at"]) >= NOW - timedelta(hours=24)]
    article_by_id = {a["id"]: a for a in articles_all if a.get("id")}

    subscribers = None
    try:
        subscribers = tg("getChatMemberCount", {"chat_id": NEWS_CHANNEL})
    except Exception as error:
        print("Could not read Telegram channel member count:", str(error)[:300])

    total_views_24h = sum(int(a.get("views") or 0) for a in articles)
    categories = {}
    for a in articles: categories[a.get("category") or "Noma'lum"] = categories.get(a.get("category") or "Noma'lum", 0) + 1

    metrics = {
        "articles_24h": len(articles), "categories_24h": categories,
        "telegram_news_posts_24h": len(telegram_24h),
        "telegram_channel_subscribers_now": subscribers,
        "videos_rendered_24h": len(jobs_24h), "video_publications_24h": len(video_pubs),
        "video_platforms_24h": platform_counts, "article_views_24h": total_views_24h,
        "failed_video_jobs_24h": sum(1 for j in jobs_24h if j.get("status") in ("failed", "partial_failed"))
    }
    lines = [
        "🇺🇿 <b>AIVANTA — KUNLIK OPERATSION HISOBOT</b>",
        "🕒 " + NOW.astimezone(TZ).strftime("%d.%m.%Y • %H:%M") + " (Toshkent)",
        "📆 Hisobot davri: oxirgi 24 soat", "",
        "📰 <b>YANGILIKLAR</b>",
        "• Yangi maqolalar: <b>" + str(len(articles)) + "</b>",
        "• Telegram kanalga joylangan maqolalar: <b>" + str(len(telegram_24h)) + "</b>",
        "• Maqolalar ko'rishlari: <b>" + str(total_views_24h) + "</b>",
        "• Kategoriyalar: " + (", ".join(esc(k) + " — " + str(v) for k,v in sorted(categories.items())) if categories else "Hozircha maqola yo'q"),
        "", "📚 <b>SO'NGGI MAQOLALAR</b>"
    ]
    if not articles: lines.append("Oxirgi 24 soatda yangi maqola yo'q.")
    for index, a in enumerate(articles[:8], 1):
        url = article_link(a)
        title = esc(a.get("title", "Nomsiz maqola"))
        lines.append(f'{index}. <a href="{esc(url)}">{title}</a>')
        lines.append("   🏷 " + esc(a.get("category") or "Kategoriyasiz") + " • " + local(a.get("published_at")))

    lines += ["", "🎬 <b>VIDEO HISOBOTI</b>",
              "• Render qilingan videolar: <b>" + str(len(jobs_24h)) + "</b>",
              "• Ijtimoiy tarmoqlarda muvaffaqiyatli joylashlar: <b>" + str(len(video_pubs)) + "</b>"]
    if platform_counts:
        lines += ["• Platformalar: " + ", ".join(esc(k) + " — " + str(v) for k,v in sorted(platform_counts.items()))]
    else:
        lines.append("• Oxirgi 24 soatda tasdiqlangan video nashri topilmadi.")
    lines.append("• Xato holatidagi video vazifalari: <b>" + str(metrics["failed_video_jobs_24h"]) + "</b>")
    if video_pubs:
        lines.append("<b>Video havolalari:</b>")
        for p in video_pubs[:8]:
            if p.get("permalink"):
                lines.append("• " + esc(p.get("platform")) + ': <a href="' + esc(p["permalink"]) + '">Videoni ochish</a>')

    lines += ["", "📣 <b>TELEGRAM KANALI</b>",
              "• Kanal: <a href=\"https://t.me/" + esc(NEWS_CHANNEL.lstrip("@")) + "\">" + esc(NEWS_CHANNEL) + "</a>",
              "• Oxirgi 24 soatdagi postlar: <b>" + str(len(telegram_24h)) + "</b>",
              "• Hozirgi obunachilar: <b>" + (str(subscribers) if subscribers is not None else "Aniqlanmadi") + "</b>"]
    if telegram_24h:
        lines.append("<b>Telegram post havolalari:</b>")
        for p in telegram_24h[:8]:
            a = article_by_id.get(p.get("article_id"), {})
            url = p.get("permalink") or article_link(a) if a else p.get("permalink")
            if url: lines.append('• <a href="' + esc(url) + '">' + esc(a.get("title", p.get("category") or "Maqola")) + '</a>')

    lines += ["", "🧠 <b>AI TAHLILI VA TAVSIYALAR</b>"]
    for suggestion in ai_recommendations(metrics):
        lines.append("• " + esc(suggestion))
    lines += ["", "ℹ️ Hisobot faqat bazada qayd etilgan va platformalardan tasdiqlangan ma'lumotlarni ko'rsatadi."]
    message = "\n".join(lines)
    # Telegram message limit is 4096 characters; split on line boundaries.
    chunks, current = [], ""
    for line in message.split("\n"):
        if len(current) + len(line) + 1 > 3900:
            chunks.append(current); current = ""
        current += ("\n" if current else "") + line
    if current: chunks.append(current)
    for chunk in chunks:
        result = tg("sendMessage", {"chat_id": GROUP_ID, "text": chunk, "parse_mode": "HTML", "disable_web_page_preview": True})
        if not result.get("message_id"): raise RuntimeError("Telegram report message was not confirmed.")
    print("Uzbek AIVANTA operations report sent. Metrics:", json.dumps(metrics, ensure_ascii=False))

if __name__ == "__main__":
    main()
