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
    suggestions = []
    rendered = metrics.get("rendered_video_backlog_now", 0)
    published = metrics.get("video_publications_24h", 0)
    configured = metrics.get("configured_platforms", [])
    failures = metrics.get("failed_video_publications_24h", 0)
    failed_platforms = metrics.get("failed_platforms_24h", {})
    if rendered > 0 and published == 0:
        if not configured:
            suggestions.append("Video nashri uchun YouTube, Facebook, Instagram yoki TikTok ulanishlari aniqlanmadi; kerakli platforma OAuth ruxsatlari va GitHub Secrets sozlamalarini tekshiring.")
        else:
            suggestions.append(f"Navbatda {rendered} ta tayyor video bor, ammo 24 soatda nashr tasdiqlanmagan; {', '.join(configured)} platformalarining oxirgi workflow loglari va token muddatlarini tekshiring.")
    elif rendered > published:
        suggestions.append(f"{rendered} ta tayyor video navbatda turibdi; publisher ishga tushish tezligini va har platformadagi urinishlar limitini oshirib, navbatni bosqichma-bosqich kamaytiring.")
    if failures:
        details = ", ".join(f"{k}: {v}" for k, v in failed_platforms.items()) or str(failures)
        suggestions.append(f"{failures} ta video nashri xato bilan tugagan ({details}); xatolik matnlarini tekshirib, muddati o'tgan tokenlarni yangilang.")
    if metrics.get("articles_24h", 0) and metrics.get("article_views_24h", 0) < metrics.get("articles_24h", 0):
        suggestions.append("Maqolalar ko'rishlari past; Telegram postlarida to'g'ridan-to'g'ri maqola havolasini saqlang va ijtimoiy tarmoqlarda har bir maqolani alohida targ'ib qiling.")
    if metrics.get("telegram_channel_subscribers_now", 0) < 100:
        suggestions.append("Telegram auditoriyasini oshirish uchun kanal havolasini barcha video tavsiflari va maqolalarga qo'shing, hamkor kanallarda tanishtiruv postlari chiqaring.")
    if len(suggestions) < 3:
        suggestions.append("Har kuni platformalar kesimida nashrlar, xatolar va ko'rishlar dinamikasini solishtirib, eng yaxshi natija bergan formatni ko'paytiring.")
    return suggestions[:3]

