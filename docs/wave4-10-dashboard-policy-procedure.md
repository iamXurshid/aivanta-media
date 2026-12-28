# AIVANTA — Wave 4.10: Dashboard / SQL orqali M1 policy tartibi (operator yo'riqnomasi)

> **DO NOT EXECUTE YET — awaiting explicit Phase B approval.**
> Bundan tashqari, Wave 4.10 qarori **BLOCKED — NO VERIFIED AUTHORITY PATH**. Bu yo'riqnoma faqat ko'rib chiqish uchun tayyorlangan. Supabase Support M1 `CREATE POLICY` bosqichi uchun rasmiy, ishlaydigan yo'lni tasdiqlamaguncha va inson alohida Phase B tasdig'ini bermaguncha hech bir qadam bajarilmaydi.

**Migratsiya:** `supabase/migrations/20261229080000_reconcile_staging_social_private_storage.sql` (SHA-256 `bd8b9d0e7fdbb2e910765390fce6004513d73af3f7dec1f7f440bf789a182e9e`)  
**Maqsad:** faqat Staging `avzwtwbwzbzsbaknpoxm`. Production `jmeiqyktdzbrcbbrbdtl` ga tegilmaydi.

## 1. Nega bu yo'riqnoma shartli

| Qadam | Lokal PG 17.12 + supautils 4.0.1 (`postgres`) | Holat |
|---|---|---|
| `UPDATE storage.buckets SET public = false` | o'tdi | Bajarish mumkin, lekin M1 atomarligi uchun alohida bajarilmaydi |
| `DROP POLICY "social media is publicly readable"` | o'tdi | Mumkin |
| `CREATE POLICY "social media follows post visibility"` (`auth.uid()` bilan) | **`permission denied for schema auth`** | **BLOCKED** |
| `COMMENT ON POLICY` | o'tdi | Mumkin |

Agar faqat bucket yopilsa va eski public-read policy o'chirilsa, lekin yangi policy yaratilmasa, `aivanta-social` SELECT policy'siz qoladi. Bu atomar M1 natijasi emas. Shuning uchun **qisman bajarish taqiqlanadi**.

## 2. Oldindan tekshiruvlar (read-only)

1. `00-preflight-and-storage-gate.sql` ni `default_transaction_read_only=on` bilan ishga tushirish. `STOP[00-G9]` chiqishi kutiladi, chunki gate faqat egalikni tekshiradi. Qolgan gate'lar (00-G1 … 00-G8) PASS bo'lishi kerak.
2. `01-m1-precheck.sql` — `PASS[M1-PRE]` bo'lishi kerak.
3. `storage.objects` = **0** bo'lishi shart. Agar > 0 bo'lsa, to'xtash va alohida ruxsat etilgan yopiq binar eksport + SHA-256 manifest.
4. Quyidagi read-only so'rov bilan 9 ta policy'ni va ularning to'liq ifodalarini saqlab qo'yish (keyin solishtirish uchun):

```sql
SELECT policyname, permissive, roles::text, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'storage' AND tablename = 'objects'
ORDER BY policyname;
```

5. Checkpoint B1 AES-256-GCM zaxirasi va kalit mavjudligi qayta tekshiriladi (`docs/wave4-8-gcm-restore-guide.md`).

## 3. Tavsiya etilgan atomar yo'l (faqat Support tasdig'idan va Phase B ruxsatidan keyin)

Dashboard UI qadamlari alohida tranzaksiyalar bo'lgani uchun atomar emas. Agar Support `postgres` uchun ishlaydigan yo'lni tasdiqlasa, M1 ni **bitta tranzaksiyada** bajarish afzal:

```
psql "<staging-connection>" -X -v ON_ERROR_STOP=1 -f scripts/runbooks/wave4-8/01-m1-exec.sql
```

Bu wrapper `BEGIN; \ir ../../../supabase/migrations/20261229080000_reconcile_staging_social_private_storage.sql; COMMIT;` bajaradi. Har qanday xato butun M1 ni bekor qiladi (lokal sinovda tasdiqlandi).

## 4. Dashboard UI varianti (faqat Support Dashboard yo'lini tasdiqlasa)

Bu variant **atomar emas**. Har qadamdan keyin read-only tekshiruv qilinadi. Xato bo'lsa keyingi qadamga o'tilmaydi.

### 4.1 Bucket'ni private qilish
- SQL (afzal, `postgres` huquqi bor): `UPDATE storage.buckets SET public = false WHERE id = 'aivanta-social' AND public IS DISTINCT FROM false;`
- Dashboard bucket sozlamasida public/private tugmasi rasmiy hujjatda aniq tasvirlanmagan (UNVERIFIED).

### 4.2 Eski policy'ni o'chirish
- Policy: `social media is publicly readable` (`storage.objects`, SELECT, anon + authenticated).
- Dashboard: Storage → Policies → `OBJECTS` → shu policy → o'chirish. Delete imkoniyati rasmiy hujjatda tasvirlanmagan (UNVERIFIED).
- SQL: `DROP POLICY IF EXISTS "social media is publicly readable" ON storage.objects;`

### 4.3 Yangi policy yaratish
- Nomi: `social media follows post visibility`
- Jadval: `storage.objects`
- Buyruq: `SELECT`
- Turi: `PERMISSIVE` (standart)
- Rollar: `anon`, `authenticated`
- `WITH CHECK`: yo'q
- `USING` ifodasi (M1 dan aynan):

```sql
bucket_id = 'aivanta-social'
  AND EXISTS (
    SELECT 1
    FROM public.social_posts p
    WHERE (
      p.media_path = storage.objects.name
      OR split_part(coalesce(p.media_thumbnail_url, ''), '/storage/v1/object/public/aivanta-social/', 2) = storage.objects.name
      OR split_part(coalesce(p.media_thumbnail_url, ''), 'storage://aivanta-social/', 2) = storage.objects.name
    )
    AND (
      p.author_id = (SELECT auth.uid())
      OR (
        p.status = 'published'
        AND p.visibility = 'public'
      )
      OR (
        p.status = 'published'
        AND p.visibility = 'followers'
        AND EXISTS (
          SELECT 1
          FROM public.social_follows f
          WHERE f.follower_id = (SELECT auth.uid())
            AND f.following_id = p.author_id
        )
      )
    )
  )
```

To'liq SQL (M1 dan):

```sql
CREATE POLICY "social media follows post visibility"
ON storage.objects
FOR SELECT
TO anon, authenticated
USING (
  bucket_id = 'aivanta-social'
  AND EXISTS (
    SELECT 1
    FROM public.social_posts p
    WHERE (
      p.media_path = storage.objects.name
      OR split_part(coalesce(p.media_thumbnail_url, ''), '/storage/v1/object/public/aivanta-social/', 2) = storage.objects.name
      OR split_part(coalesce(p.media_thumbnail_url, ''), 'storage://aivanta-social/', 2) = storage.objects.name
    )
    AND (
      p.author_id = (SELECT auth.uid())
      OR (
        p.status = 'published'
        AND p.visibility = 'public'
      )
      OR (
        p.status = 'published'
        AND p.visibility = 'followers'
        AND EXISTS (
          SELECT 1
          FROM public.social_follows f
          WHERE f.follower_id = (SELECT auth.uid())
            AND f.following_id = p.author_id
        )
      )
    )
  )
);
```

Dashboard muharriri ifodadagi bo'sh joylarni bitta probelga keltiradi (Studio manba kodi). Saqlangan ifoda PostgreSQL tomonidan normallashtiriladi, shuning uchun solishtirish matn baytlari bo'yicha emas, `pg_policies.qual` mazmuni bo'yicha qilinadi.

Eslatma: M1 yana `DROP POLICY IF EXISTS "social media follows post visibility"` ni bajaradi (idempotentlik uchun). Staging'da bu policy hozir yo'q.

### 4.4 Policy izohi
```sql
COMMENT ON POLICY "social media follows post visibility" ON storage.objects IS
'Allows signed URL creation only when the associated social post is visible under social_posts privacy rules.';
```
Dashboard UI izoh qo'yishi hujjatlashtirilmagan. Izoh bo'lmasa, bu funksional xato emas, lekin M1 bilan to'liq moslik uchun qayd etiladi.

## 5. Saqlanishi kerak bo'lgan policy'lar

M1 faqat `social media is publicly readable` ni o'chiradi va `social media follows post visibility` ni yaratadi. Quyidagi 8 ta policy o'zgarmasligi kerak:

1. `users delete their own social media`
2. `users update their own social media`
3. `users upload into their own social folder`
4. `video_renders_delete_member`
5. `video_renders_insert_member`
6. `video_renders_select_member`
7. `video_renders_update_member`
8. `workspace editors upload creative media`

Tekshiruv: 2-bo'limdagi so'rovni qayta bajarib, 8 ta policy'ning `cmd`, `roles`, `qual`, `with_check` qiymatlari oldingi nusxa bilan bir xil ekanini solishtirish. `01-m1-postcheck.sql` ularni nom va buyruq bo'yicha tekshiradi va jami 9 ta policy kutadi.

## 6. Keyingi tekshiruv (read-only)

```
psql "<staging-connection>" -X -v ON_ERROR_STOP=1 -f scripts/runbooks/wave4-8/01-m1-postcheck.sql
```

`PASS[M1-POST]` bo'lmasa — M2 boshlanmaydi. Keyin `docs/wave4-9-signed-url-test-plan.md` bo'yicha signed URL QA (jonli QA hozir NOT TESTED).

## 7. To'xtash shartlari

- `storage.objects` > 0.
- `01-m1-precheck` PASS emas.
- Support javobi M1 `CREATE POLICY` uchun rasmiy yo'lni tasdiqlamagan.
- Phase B uchun alohida inson tasdig'i yo'q.
- Har qanday `permission denied for schema auth`, `must be owner of relation objects` yoki boshqa xato.
- 8 ta boshqa policy'dan biri o'zgargan yoki yo'qolgan.
- `aivanta-creative-assets` yoki `video-renders` holati o'zgargan.

## 8. Recovery

- Atomar wrapper ishlatilsa, xato butun M1 ni bekor qiladi; holat o'zgarmaydi.
- Dashboard variantida qisman holat qolishi mumkin. Bucket'ni avtomatik public'ga qaytarish yoki eski public-read policy'ni qayta yaratish **taqiqlanadi** (media ochilib ketishi mumkin).
- Recovery faqat tekshirilgan forward fix (Support tasdiqlagan yo'l bilan yangi policy'ni yaratish) yoki Checkpoint B1 tiklash orqali, alohida inson qarori bilan.
