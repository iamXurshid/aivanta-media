# AIVANTA — Wave 4.9: `schema_migrations` History Resolution

**Sana (Asia/Tashkent):** 2026-12-28 UTC+5  
**Natija:** Rasmiy, soxtalashtirilmagan tarix yo'li **faqat muvaffaqiyatli va tekshirilgan ijrodan keyin** mavjud. M1 mavjud operator roli bilan bajarilmagani uchun bu yo'l hozir **ishlatib bo'lmaydi** → **BLOCKED**.

Qat'iy qoida: migratsiya tarixi hech qachon soxtalashtirilmaydi va bajarilmagan migratsiya hech qachon "applied" deb belgilanmaydi. Wave 4.9 da tarixga hech narsa yozilmadi.

---

## 1. Jonli holat (read-only)

### Staging `supabase_migrations.schema_migrations`
- Egasi: `postgres`; `relacl` bo'sh (standart egasi huquqlari).
- Ustunlar: `version text NOT NULL`, `statements text[]`, `name text`, `created_by text`, `idempotency_key text`, `rollback text[]`.
- Cheklovlar: `PRIMARY KEY (version)`, `UNIQUE (idempotency_key)`.
- `has_table_privilege(...,'INSERT')`: `postgres` = true, `supabase_admin` = true.
- Qatorlar: **27**. MCP `list_migrations` ham 27 ta versiyani qaytardi.
- 26 qatorda `created_by` platforma hisobi, `statements` 1 ta; `20261228050000 wave3_real_product_engine` da `created_by` bo'sh va `statements` 0 ta.
- Versiyalar server vaqti bilan yozilgan: masalan `20261228101642` versiyasi `20261228070000_wave4_video_worker_production_readiness` nomiga ega — ya'ni yozilgan versiya fayl prefiksiga teng emas.

Staging versiyalari: 20261222075840, 20261222080424, 20261222083536, 20261222085817, 20261222092710, 20261222092914, 20261222115757, 20261222115908, 20261224050717, 20261224070257, 20261224070320, 20261224160119, 20261224160125, 20261224160131, 20261224160138, 20261225053901, 20261225054049, 20261225054054, 20261225054101, 20261225054228, 20261225085723, 20261225085803, 20261225085901, 20261225090627, 20261227135020, 20261228050000, 20261228101642.

### Production
- Qatorlar: **28** (MCP `list_migrations` ham 28). Production faqat o'qildi.

Repo: 83 tarixiy fayl + 3 taklif qilingan fayl = 86. Staging tarixidagi 27 qator repo fayl versiyalari bilan bir xil emas (Wave 4.3–4.6 da hujjatlashtirilgan drift).

## 2. Rasmiy vositalar xatti-harakati

### 2.1 MCP `apply_migration(project_id, name, query)`
- Kirish sxemasi faqat `project_id`, `name`, `query`; **`version` parametri yo'q**.
- Manba kodi (`supabase/mcp`, `api-platform.ts`): `POST /v1/projects/{ref}/database/migrations` ga `name` va `query` yuboradi.
- `supabase/mcp` issue #241: `apply_migration` versiyani serverda o'zi yaratadi va bu vaqt lokal fayl vaqtiga hech qachon mos kelmaydi, natijada remote-only "orphan" yozuvlar paydo bo'ladi.
- Staging tarixidagi server-vaqt versiyalari shu xatti-harakatga mos.
- SQL bajariladi va tarix yoziladi, lekin yozilgan versiya `20261229080000`/`081000`/`082000` bo'lmaydi. Keyin `repair --status applied <fayl versiyasi>` + `repair --status reverted <server versiyasi>` bilan tuzatish kerak bo'ladi — bu qo'shimcha tarix yozuvlari va qo'shimcha xato xavfi.
- Bundan tashqari, MCP ham `postgres` roli bilan ishlaydi (operator-role hujjati), shuning uchun M1 MCP orqali ham `must be owner of relation objects` bilan muvaffaqiyatsiz bo'ladi. Muvaffaqiyatsiz chaqiruv tarix yozadimi — bajarib tekshirilmadi (yozuv taqiqlangan); tranzaksiya bekor bo'lsa yozuv ham bekor bo'lishi kutiladi, lekin bu isbotlanmagan.

### 2.2 `psql` wrapperlari + `supabase migration repair --status applied <version>`
- CLI 3.8.0 (`npx supabase@3.8.0`) `migration repair --help`: `Repair the migration history table`, `--status applied|reverted`, `--remote`.
- Rasmiy hujjat (Supabase "Database migrations", "If the migration history table is wrong"): sxema o'zgarishi **allaqachon mavjud bo'lsa** (masalan qo'lda bajarilgan), uni qayta bajarmasdan applied deb belgilash mumkin: `supabase migration repair --status applied <migration-timestamp>`. Ogohlantirish: `migration repair` faqat kuzatuv jadvalini yangilaydi — SQL ni bajarmaydi ham, qaytarmaydi ham.
- Demak, bu rasmiy yo'l, lekin **faqat** tegishli migratsiya haqiqatan bajarilgani post-check bilan isbotlangandan keyin.
- `repair` versiyani argument sifatida oladi, shuning uchun fayl versiyasini (`20261229080000`, `20261229081000`, `20261229082000`) aynan yozish mumkin.
- `supabase db push` taqiqlangan (tarix drift va eski dublikat prefikslar sababli).

## 3. Variantlar taqqoslash

| Yo'l | SQL bajaradi | Yoziladigan versiya | Fayl versiyasiga mos | Hozir xavfsizmi |
|---|---|---|---|---|
| MCP `apply_migration` | Ha | Server vaqti | Yo'q | Yo'q — M1 rol sababli bajarilmaydi; versiya mos kelmaydi |
| `psql` wrapper + keyin `migration repair --status applied <fayl versiyasi>` | Ha (psql) | Operator bergan fayl versiyasi | Ha | Faqat har bir migratsiya post-check PASS bo'lgandan keyin; M1 hozir bajarilmaydi |
| Qo'lda `INSERT` | — | — | — | **Taqiqlangan** (tarixni qo'lda yozish) |
| `repair` bajarilmagan migratsiya uchun | Yo'q | — | — | **Taqiqlangan** (soxtalashtirish) |

## 4. Tavsiya etilgan (kelajakdagi, alohida tasdiq talab qiladigan) tartib

1. M1 rol blokeri hal qilinadi (inson qarori).
2. Har bir migratsiya o'z wrapperi bilan bajariladi va tegishli post-check PASS bo'ladi.
3. Faqat shundan keyin, **alohida tasdiq bilan**, `supabase migration repair --status applied 20261229080000 --remote=<staging-ref>` (keyin `...081000`, `...082000`) — har biri faqat o'z post-check PASS bo'lgan migratsiya uchun.
4. `list_migrations` / read-only `SELECT` bilan 27 → 30 qator va aynan uchta fayl versiyasi borligi tekshiriladi.

Tarixni yozish yoki yozmaslik alohida qaror bo'lib qoladi; Wave 4.8 qoidasi ("schema_migrations o'zgartirilmaydi") kuchda.

## 5. Xulosa

Rasmiy, soxtalashtirilmagan yo'l nazariy jihatdan mavjud (2.2), lekin uning sharti — M1 ning muvaffaqiyatli bajarilishi — mavjud operator roli bilan bajarilmaydi. Shuning uchun migratsiya tarixi masalasi ham **BLOCKED** (operator roli blokeriga bog'liq).
