# AIVANTA — Wave 4.8: Private Storage Signed URL QA Checklist (after Migration 1)

**Applies:** only after `01-m1-postcheck.sql` PASS in a future, explicitly approved Phase B (or in isolated rehearsal).  
**Accounts:** use dedicated Staging **test** accounts only. Never post to real customer accounts. Never make a bucket public to test.  
**Code reference:** `social.js` (repository root; there is no `netlify/functions/social.js`). `signMedia()` calls `socialClient.storage.from('aivanta-social').createSignedUrl(path, 3600)`; `thumbnailPathFromUrl()` normalizes both `storage://aivanta-social/<path>` and legacy `/storage/v1/object/public/aivanta-social/<path>` references. Repository search for `getPublicUrl(` finds no application usage.  
**Wave 4.8 status:** live QA **NOT TESTED** (Phase B not started). Static code audit only.

Policy under test: `"social media follows post visibility"` on `storage.objects` (SELECT for `anon, authenticated`):
- author (`p.author_id = auth.uid()`) can read own media;
- anyone can read media of `published` + `public` posts;
- `authenticated` follower can read media of `published` + `followers` posts when a `social_follows` row exists;
- drafts, private posts, and non-followed followers-only posts are denied.

| # | Check | Method | Expected | Result |
|---:|---|---|---|---|
| Q1 | Bucket is private | `SELECT id, public FROM storage.buckets ORDER BY id;` | `aivanta-social` = false; `aivanta-creative-assets` = false; `video-renders` = false | ☐ PASS ☐ FAIL |
| Q2 | Direct public URL denied | `GET /storage/v1/object/public/aivanta-social/<test-object>` without auth | HTTP 400 / 403 / 404 (denied), never 200 with media | ☐ PASS ☐ FAIL ☐ N/A (no objects) |
| Q3 | Authenticated author gets signed URL | Author loads own post via app; `createSignedUrl(path, 3600)` | Signed URL returned; `GET` signed URL returns 200 and media renders | ☐ PASS ☐ FAIL |
| Q4 | Workspace/author member reads own media | Same as Q3 for draft/private own post | Author can view own media | ☐ PASS ☐ FAIL |
| Q5 | Published public post visible to anon | Anon feed loads published public post | Signed URL minted; media loads | ☐ PASS ☐ FAIL |
| Q6 | Non-member / anon denied for draft, private, followers-only media | Attempt `createSignedUrl` as anon or non-follower for restricted post media | Error / no signed URL (RLS denies); direct access denied | ☐ PASS ☐ FAIL |
| Q7 | Follower access | Authenticated follower requests followers-only published post media | Allowed for follower; denied for non-follower | ☐ PASS ☐ FAIL |
| Q8 | Legacy `storage://aivanta-social/...` thumbnail | Post with `media_thumbnail_url = 'storage://aivanta-social/<path>'` | Thumbnail path normalized and signed; renders | ☐ PASS ☐ FAIL |
| Q9 | Legacy public-path thumbnail | Post with `media_thumbnail_url` containing `/storage/v1/object/public/aivanta-social/<path>` | Path extracted, decoded and signed; renders via signed URL | ☐ PASS ☐ FAIL |
| Q10 | Expired signed URL denied | Wait > 3600 s (or use a short-expiry signed URL on a test object) and request it | Access denied (400 / 403) | ☐ PASS ☐ FAIL |
| Q11 | Tampered signed token denied | Modify one character of the token | Access denied | ☐ PASS ☐ FAIL |
| Q12 | Other buckets unaffected | Check `aivanta-creative-assets` and `video-renders` access as member/non-member | Still private; existing member policies unchanged | ☐ PASS ☐ FAIL |
| Q13 | Upload still works | Author uploads new test media to own folder | Upload succeeds; post shows media via signed URL | ☐ PASS ☐ FAIL |
| Q14 | No public URL generation in client | `grep -rn "getPublicUrl(" --include=*.js --include=*.html .` excluding tests | 0 application matches | ☐ PASS ☐ FAIL |
| Q15 | Object count preserved | `SELECT count(*) FROM storage.objects;` before vs after M1 | Equal (0 at Checkpoint B1) | ☐ PASS ☐ FAIL |

**STOP rule:** any FAIL in Q1–Q7, Q12 or Q15 → do **not** proceed to Migration 2. Do not revert the bucket to public; follow the forward-fix / approved recovery policy in `docs/wave4-8-staging-execution-runbook.md` Section 6.

If Staging `storage.objects` is still 0 at execution time, Q2–Q11 and Q13 require uploading test media to a dedicated test account first; that upload itself changes `storage.objects`, so it must happen **after** M1 and be recorded.
