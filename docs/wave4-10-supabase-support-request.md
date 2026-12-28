# AIVANTA — Wave 4.10: Supabase Support uchun texnik murojaat (yuborilmagan qoralama)

> **Yuborilmagan.** Bu faqat qoralama. Supabase Support'ga yuborish uchun foydalanuvchining alohida tasdig'i kerak. Qoralamada secret, parol, API kalit yoki connection string yo'q.

**Qachon ishlatiladi:** asosiy yo'l sifatida, chunki Wave 4.10 qarori **BLOCKED — NO VERIFIED AUTHORITY PATH**. Dashboard UI yoki SQL yo'li keyinroq sinalsa va xato bersa, eskalatsiya sifatida ham ishlatiladi.

---

**Subject:** Hosted project: `CREATE POLICY` on `storage.objects` referencing `auth.uid()` fails with "permission denied for schema auth" as `postgres`

Hello Supabase Support,

We need guidance on the supported way to replace a Row Level Security policy on `storage.objects` in our hosted staging project.

**Project**
- Staging project ref: `avzwtwbwzbzsbaknpoxm`
- PostgreSQL: 17.12
- `session_preload_libraries` = `supautils`, `supautils.version` = 4.0.1
- `supautils.policy_grants` includes `postgres` for `storage.objects`

**Current role facts (read-only checks)**
- SQL sessions (Dashboard SQL Editor path, pooler `psql`, MCP `execute_sql`) run as `postgres`.
- `postgres` is not a superuser and is not a member of `supabase_storage_admin`.
- `storage.objects` and `storage.buckets` are owned by `supabase_storage_admin`.
- `postgres` has `USAGE` on schema `auth` and `EXECUTE` on `auth.uid()`.
- `supabase_storage_admin` does **not** have `USAGE` on schema `auth`.
- `postgres` has `UPDATE` on `storage.buckets`.
- Our read-only preflight gate `STOP[00-G9]` checks table ownership only and stops because `postgres` is not the owner of `storage.objects`.

**What we need to run (single transaction)**
1. `UPDATE storage.buckets SET public = false WHERE id = 'aivanta-social' AND public IS DISTINCT FROM false;`
2. `DROP POLICY IF EXISTS "social media is publicly readable" ON storage.objects;`
3. `DROP POLICY IF EXISTS "social media follows post visibility" ON storage.objects;`
4. `CREATE POLICY "social media follows post visibility" ON storage.objects FOR SELECT TO anon, authenticated USING (... references public.social_posts, public.social_follows and (SELECT auth.uid()) ...);`
5. `COMMENT ON POLICY "social media follows post visibility" ON storage.objects IS '...';`

**Observed in an isolated local PostgreSQL 17.12 with supautils 4.0.1 and the same `policy_grants`, restored from our staging backup (not executed on the hosted project)**
- `DROP POLICY`, `COMMENT ON POLICY`, `UPDATE storage.buckets`, and a `CREATE POLICY` whose expression does not reference the `auth` schema: succeeded as `postgres`.
- The `CREATE POLICY` whose expression references `auth.uid()`: failed with `ERROR: permission denied for schema auth`.
- The same `CREATE POLICY` run directly as `supabase_storage_admin`: failed with `permission denied for schema auth`.
- After granting `USAGE ON SCHEMA auth` to `supabase_storage_admin` **only in the local disposable cluster**, the statement succeeded. We have not changed any grant on the hosted project and do not intend to change ownership or role membership ourselves.

**Questions**
1. Is our understanding correct that `supautils.policy_grants` executes `CREATE POLICY` on `storage.objects` as the table owner `supabase_storage_admin`, so expressions that reference schema `auth` are checked against that role's privileges?
2. What is the officially supported way for a hosted project to create this policy as `postgres` (SQL Editor, migration, or Dashboard → Storage → Policies), without changing ownership, grants, or role membership?
3. Does the Dashboard → Storage → Policies UI create, edit, and delete `storage.objects` policies through a different authority that avoids this error? If so, which operations does it support (create, edit, delete)?
4. If no customer-accessible channel can create this policy, can Supabase apply this specific policy change on the staging project on our behalf, or advise a supported equivalent?

We will not run this change until we have your guidance and our own internal approval.

Thank you.
