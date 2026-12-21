#!/usr/bin/env python3
"""AIVANTA Uzbek operations report for the existing Telegram support group."""
import os, json, urllib.request, urllib.error, urllib.parse, html
from datetime import datetime, timezone, timedelta

TOKEN = os.environ["TELEGRAM_BOT_TOKEN"]
GROUP_ID = os.environ["TELEGRAM_CHAT_ID"]
# Production-only: the support report is posted to the real Telegram support group, so it must
# only read the production Supabase project. Optional single root trailing slash is accepted.
_raw_db_url = os.environ["SUPABASE_URL"]
if (_raw_db_url[:-1] if _raw_db_url.endswith("/") and not _raw_db_url.endswith("//") else _raw_db_url) != "https://jmeiqyktdzbrcbbrbdtl.supabase.co":
    raise SystemExit("SUPABASE_URL is not the production Supabase project. Telegram support report stopped.")
DB = _raw_db_url.rstrip("/")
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
    suggestions = []
    rendered = metrics.get("rendered_video_backlog_now", 0)
    published = metrics.get("video_publications_24h", 0)
    configured = metrics.get("configured_platforms", [])
    failures = metrics.get("failed_video_publications_24h", 0)
    failed_platforms = metrics.get("failed_platforms_24h", {})
    if rendered > 0 and published == 0:
        if not configured:
            suggestions.append("Video nashri uchun YouTube, Facebook, Instagram yoki TikTok ulanishlari aniqlanmadi; OAuth ruxsatlari va GitHub Secrets sozlamalarini tekshiring.")
        else:
            suggestions.append(f"Navbatda {rendered} ta tayyor video bor, ammo 24 soatda nashr tasdiqlanmagan; {', '.join(configured)} platformalarining oxirgi workflow loglari va token muddatlarini tekshiring.")
    elif rendered > published:
        suggestions.append(f"{rendered} ta tayyor video navbatda turibdi; publisher navbatini bosqichma-bosqich kamaytirish kerak.")
    if failures:
        details = ", ".join(f"{k}: {v}" for k, v in failed_platforms.items()) or str(failures)
        suggestions.append(f"{failures} ta video nashri xato bilan tugagan ({details}); xatolik matnlarini tekshirib, token va ruxsatlarni yangilang.")
    if metrics.get("articles_24h", 0) and metrics.get("article_views_24h", 0) < metrics.get("articles_24h", 0):
        suggestions.append("Maqolalar ko'rishlari past; Telegram va ijtimoiy tarmoqlarda maqolalarning to'g'ridan-to'g'ri havolalarini targ'ib qiling.")
    if metrics.get("telegram_channel_subscribers_now", 0) < 100:
        suggestions.append("Telegram auditoriyasini oshirish uchun kanal havolasini video tavsiflari va maqolalarga qo'shing, hamkor kanallarda tanishtiruv postlari chiqaring.")
    if len(suggestions) < 3:
        suggestions.append("Platformalar kesimida nashrlar, xatolar va ko'rishlar dinamikasini muntazam solishtiring.")
    return suggestions[:3]

def main():
    articles_all = db_rows("articles", "select=id,title,slug,category,source_urls,published_at,views,status&status=eq.published&order=published_at.desc&limit=1000")
    articles = [a for a in articles_all if parse_dt(a.get("published_at")) and parse_dt(a["published_at"]) >= NOW - timedelta(hours=24)]
    article_ids = [a["id"] for a in articles if a.get("id")]

    jobs_all = db_rows("video_jobs", "select=id,article_id,status,created_at,updated_at,rendered_at,published_at,video_url,error&order=created_at.desc&limit=1000")
    jobs_24h = [j for j in jobs_all if parse_dt(j.get("created_at")) and parse_dt(j.get("created_at")) >= NOW - timedelta(hours=24)]
    rendered_pending = [j for j in jobs_all if j.get("status") in ("rendered", "partial_failed", "publishing")]
    job_status_counts = {}
    for j in jobs_24h: job_status_counts[j.get("status", "unknown")] = job_status_counts.get(j.get("status", "unknown"), 0) + 1
    pubs_all = db_rows("video_publications", "select=job_id,platform,status,permalink,published_at,error,updated_at,attempts&order=updated_at.desc&limit=4000")
    video_pubs = [p for p in pubs_all if p.get("status") == "published" and parse_dt(p.get("published_at")) and parse_dt(p["published_at"]) >= NOW - timedelta(hours=24)]
    video_pub_failures = [p for p in pubs_all if p.get("status") == "failed" and parse_dt(p.get("updated_at")) and parse_dt(p["updated_at"]) >= NOW - timedelta(hours=24)]
    failed_platforms = {}
    for p in video_pub_failures: failed_platforms[p.get("platform", "unknown")] = failed_platforms.get(p.get("platform", "unknown"), 0) + 1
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
        "video_jobs_created_24h": len(jobs_24h), "video_job_statuses_24h": job_status_counts, "rendered_video_backlog_now": len(rendered_pending), "video_publications_24h": len(video_pubs), "failed_video_publications_24h": len(video_pub_failures), "failed_platforms_24h": failed_platforms, "configured_platforms": [name for name in ["YouTube", "Facebook", "Instagram", "TikTok"] if os.environ.get("HAS_" + name.upper(), "false").lower() == "true"],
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
              "• Oxirgi 24 soatda yaratilgan video vazifalari: <b>" + str(len(jobs_24h)) + "</b>",
              "• Hozir nashrni kutayotgan tayyor videolar: <b>" + str(len(rendered_pending)) + "</b>",
              "• Video nashri xatolari (24 soat): <b>" + str(len(video_pub_failures)) + "</b>",
              "• Ijtimoiy tarmoqlarda muvaffaqiyatli joylashlar: <b>" + str(len(video_pubs)) + "</b>"]
    if platform_counts:
        lines += ["• Platformalar: " + ", ".join(esc(k) + " — " + str(v) for k,v in sorted(platform_counts.items()))]
    else:
        lines.append("• Oxirgi 24 soatda tasdiqlangan video nashri topilmadi.")
    lines.append("• Xato holatidagi video vazifalari: <b>" + str(metrics["failed_video_jobs_24h"]) + "</b>")
    if job_status_counts: lines.append("• Vazifalar holati: " + ", ".join(esc(k) + " — " + str(v) for k,v in sorted(job_status_counts.items())))
    if failed_platforms: lines.append("• Platforma xatolari: " + ", ".join(esc(k) + " — " + str(v) for k,v in sorted(failed_platforms.items())))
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
