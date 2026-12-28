# AIVANTA — Wave 4.8: Operator Final PASS/FAIL Checklist

**Phase B is NOT approved.** Complete this sheet only during a future Phase B that the user has explicitly approved in a separate message. Record exit codes; never record secrets.  
Operator: ____________  Date/time (Asia/Tashkent): ____________  Approval reference: ____________

## A. Pre-flight

| # | Gate | Expected | PASS | FAIL |
|---:|---|---|:---:|:---:|
| A1 | Separate explicit Phase B approval exists | Yes | ☐ | ☐ |
| A2 | Branch `audit/wave4-8-staging-execution-runbook`, `git status --short` clean | Clean | ☐ | ☐ |
| A3 | 83 historical + 3 proposed migration checksums unchanged | All match | ☐ | ☐ |
| A4 | `node scripts/test-wave4-8-staging-execution-runbook.js` | All PASS, exit 0 | ☐ | ☐ |
| A5 | No `supabase db push` will be used | Confirmed | ☐ | ☐ |
| A6 | Production `jmeiqyktdzbrcbbrbdtl` not targeted | Confirmed | ☐ | ☐ |

## B. Checkpoint B1

| # | Gate | Expected | PASS | FAIL |
|---:|---|---|:---:|:---:|
| B1 | Backup dir `0700`, files and key `0600` | Match | ☐ | ☐ |
| B2 | Ciphertext SHA-256 dump / roles | `c947bc49…4c8b` / `a5676152…b29c` | ☐ | ☐ |
| B3 | GCM authentication + plaintext SHA-256 | `42833f07…c95a` / `956dbac2…ea2` | ☐ | ☐ |
| B4 | Isolated PG 17.12 restore counts | 66 tables, 66 RLS, 62 policies, 44 functions, 19 triggers, 27 auth, 10 storage, 3 buckets, 27 migrations | ☐ | ☐ |
| B5 | Temporary plaintext shredded/removed | None left | ☐ | ☐ |
| B6 | Key not in Git or logs | Confirmed | ☐ | ☐ |

## C. Storage binary gate

| # | Gate | Expected | PASS | FAIL |
|---:|---|---|:---:|:---:|
| C1 | `00-preflight-and-storage-gate.sql` | `PASS[00]`, exit 0 | ☐ | ☐ |
| C2 | Live `storage.objects` count | 0 | ☐ | ☐ |
| C3 | If > 0: STOP; authorized private binary export + SHA-256 manifest obtained before M1 | Done or N/A | ☐ | ☐ |
| C4 | Execution role passes gate 00-G9 | Yes | ☐ | ☐ |

## D. Migration 1 — `20261229080000` Private Storage

| # | Gate | Expected | PASS | FAIL |
|---:|---|---|:---:|:---:|
| D1 | `01-m1-precheck.sql` | `PASS[M1-PRE]`, exit 0 | ☐ | ☐ |
| D2 | `01-m1-exec.sql` | exit 0 | ☐ | ☐ |
| D3 | `01-m1-postcheck.sql` | `PASS[M1-POST]`, exit 0; `aivanta-social` private | ☐ | ☐ |
| D4 | On failure: stopped, M2 not started | Confirmed | ☐ | ☐ |

## E. Signed URL QA (after M1)

| # | Gate | Expected | PASS | FAIL |
|---:|---|---|:---:|:---:|
| E1 | `docs/wave4-8-signed-url-qa-checklist.md` Q1–Q15 | All PASS or justified N/A | ☐ | ☐ |

## F. Migration 2 — `20261229081000` Legacy Billing Baseline

| # | Gate | Expected | PASS | FAIL |
|---:|---|---|:---:|:---:|
| F1 | `02-m2-precheck.sql` | `PASS[M2-PRE]`, exit 0; snapshot recorded | ☐ | ☐ |
| F2 | `02-m2-exec.sql` | exit 0 | ☐ | ☐ |
| F3 | `02-m2-postcheck.sql` | `PASS[M2-POST]`, exit 0 | ☐ | ☐ |
| F4 | On failure: stopped, M3 not started | Confirmed | ☐ | ☐ |

## G. Migration 3 — `20261229082000` Rate Limiter

| # | Gate | Expected | PASS | FAIL |
|---:|---|---|:---:|:---:|
| G1 | `03-m3-precheck.sql` | `PASS[M3-PRE]`, exit 0 | ☐ | ☐ |
| G2 | `03-m3-exec.sql` | exit 0 | ☐ | ☐ |
| G3 | `03-m3-postcheck.sql` | `PASS[M3-POST]`, exit 0 | ☐ | ☐ |

## H. Post-migration Billing & Rate Limiter verification

| # | Gate | Expected | PASS | FAIL |
|---:|---|---|:---:|:---:|
| H1 | 6 billing tables, columns 8/19/12/11/15/14 | Match | ☐ | ☐ |
| H2 | RLS enabled on all 6 | 6/6 | ☐ | ☐ |
| H3 | `anon`/`authenticated`/`PUBLIC` denied on 6 tables, sequence, 7 RPCs | All denied | ☐ | ☐ |
| H4 | `service_role` allowed | All allowed | ☐ | ☐ |
| H5 | 7 RPCs `SECURITY DEFINER`, `search_path = ''` | 7/7 | ☐ | ☐ |
| H6 | Existing row counts equal pre-check snapshot | 0 lost | ☐ | ☐ |
| H7 | `rate_limit_buckets` RLS enabled + forced, reset index present | Yes | ☐ | ☐ |
| H8 | Rate limiter RPCs `service_role`-only, fixed `search_path` | Yes | ☐ | ☐ |
| H9 | Cost Guard tables intact | Yes | ☐ | ☐ |
| H10 | Final inventory | 73 public tables, 73 RLS, 53 functions, 19 triggers | ☐ | ☐ |
| H11 | `schema_migrations` unchanged | 27 | ☐ | ☐ |

## I. Recovery readiness

| # | Gate | Expected | PASS | FAIL |
|---:|---|---|:---:|:---:|
| I1 | Restore guide rehearsed in isolation | PASS | ☐ | ☐ |
| I2 | No automatic rollback planned for M1/M2 | Confirmed | ☐ | ☐ |
| I3 | Failure policy understood: stop, do not continue, forward fix or approved B1 restore | Confirmed | ☐ | ☐ |

## J. Final sign-off

| Decision | Mark one |
|---|:---:|
| ALL GATES PASS — Phase B completed and verified on Staging | ☐ |
| STOPPED — one or more gates FAIL (record gate IDs): ____________ | ☐ |

Operator signature: ____________  Reviewer: ____________
