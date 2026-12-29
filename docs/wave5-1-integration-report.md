# Wave 5.1 — Multi-branch integration report

Date: 2026-12-29 (Asia/Tashkent). Base: production `main` `3f91da71deeeacc2a3d9d6b9b88515d088444b1d` (unchanged).
Scope: read-only inventory, a local throwaway integration trial, local tests, and browser QA of the superadmin translations.
No PR was created, nothing was merged to `main`, nothing was deployed, no database was written, no migration was run, and no environment variable was changed.

## 1. Branch inventory

| Branch | Remote head | Local head | Merge-base with main | Ahead / behind main | Files changed | Remote tree = local tree |
|---|---|---|---|---|---|---|
| fix/wave5-p1-browser-ui | 055d91e8 | 61db4216 | 3f91da71 | 1 / 0 | 16 | yes (tree be5d6581) |
| fix/wave5-brand-os-version-assets | 0caf2efb | ff40752a | 3f91da71 | 1 / 0 | 3 | yes (tree f0e5838c) |
| fix/wave5-pdf-export | 45404def | 7373f5b6 | 3f91da71 | 1 / 0 | 6 | yes (tree 22e535be) |
| fix/wave5-dashboard-consistency | d6550c7a | 7e7170e4 | 3f91da71 | 1 / 0 | 5 | yes (tree c1cb1ebe) |
| fix/wave5-social-credential-diagnostics | 1e0dcdf8 | f3b31325 | 3f91da71 | 1 / 0 | 5 | yes (tree 5663ebe0) |
| fix/wave5-billing-readiness | 25480d4b | 0d19a5be | 3f91da71 | 1 / 0 | 4 | yes (tree 7cd8ab7d) |

Every branch is one commit directly on top of `3f91da71`. The remote commits were created through the GitHub API, so the commit SHA differs from the local commit, but `git diff <remote> <local>` is empty for all six branches.

Files per branch:

- Wave 5.0: billing.css, home.css, legal.css, marketing-connections.css, marketing-connections.js, marketing-studio.js, marketing-ui.css, onboarding-tutorial.css, onboarding-tutorial.js, scripts/test-wave5-p1-browser-ui.js, site-menu.css, site-menu.js, subscription.html, ui-polish.css, workspace-shell.css, workspace-shell.js
- Brand OS: brand-os.js, netlify/functions/brand-os.js, scripts/test-wave5-brand-os-versions.js
- PDF: brand-os.js, brand-pdf-fonts.js, brand-pdf.js, brand-strategy.js, scripts/build-public-site.js, scripts/test-wave5-pdf-export.js
- Dashboard: marketing-studio.js, netlify/functions/marketing-readiness.js, scripts/test-wave5-dashboard-consistency.js, workspace-shell.css, workspace-shell.js
- Social: docs/wave5-social-credentials-diagnosis.md, netlify/functions/_shared/oauth-token-refresh.js, netlify/functions/marketing-publish-worker.js, netlify/functions/social-account-manager.js, scripts/test-wave5-social-credentials.js
- Billing: .github/workflows/plan-usage-quality.yml, docs/wave5-billing-provider-readiness.md, netlify/functions/payment-checkout.js, scripts/test-billing-checkout-readiness.js

## 2. Wave 5.0 remote 055d91e8 vs local 61db4216

- `git diff --quiet 055d91e8 61db4216` succeeds: 0 files differ. Both trees are `be5d65818696a2873f65b5a71e2798d822bbcbc8`.
- Both commits have the same parent (`3f91da71`) and the same message.
- The only differences are commit metadata: the remote commit is authored/committed by iamXurshid at 08:22:45 +0500, the local one by AIVANTA Engineering at 08:22:22 +0500.
- The remote is not missing anything. Nothing was pushed.

## 3. Overlap and conflicts

Files touched by more than one branch:

| File | Branches |
|---|---|
| brand-os.js | Brand OS, PDF |
| workspace-shell.js | Wave 5.0, dashboard |
| workspace-shell.css | Wave 5.0, dashboard |
| marketing-studio.js | Wave 5.0, dashboard |

`scripts/build-public-site.js` is changed only by PDF, and workflows only by billing.

Pairwise `git merge-tree` of all 15 pairs: the only conflict is Wave 5.0 × dashboard in `workspace-shell.css`.

Local trial (throwaway worktree, never pushed), merge order Wave 5.0 → Brand OS → PDF → dashboard → social → billing:

| Step | Result |
|---|---|
| Wave 5.0 | clean |
| Brand OS | clean |
| PDF | clean; brand-os.js auto-merged, and the combined file keeps both the Brand OS `allAssets` fix and the PDF export changes (verified by diff) |
| dashboard | CONFLICT in workspace-shell.css (1 hunk); workspace-shell.js and marketing-studio.js auto-merged |
| social | clean |
| billing | clean |

Conflict hunk: both branches append new rules at the end of `workspace-shell.css` (after line 139 of main). Wave 5.0 adds its panel/breadcrumb/calendar/mobile-menu block (about 50 lines). Dashboard adds the skeleton and `.av-dashboard-error` rules (9 lines).
Resolution: keep both blocks, Wave 5.0 block first, then the dashboard block. No rule is shared, so order does not change behaviour. After resolution, the combined file equals the Wave 5.0 file plus the 9 dashboard lines, and equals the dashboard file plus the 49 Wave 5.0 lines.

Auto-merged JS checked: combined marketing-studio.js differs from the dashboard branch only by the Wave 5.0 `#hash` handling; combined workspace-shell.js contains the dashboard additions on top of Wave 5.0.

Combined result: 35 files changed, +2782 / −168 versus main (equal to the union of the six branches).

## 4. Build and tests on the combined result

- `node scripts/build-public-site.js`: PASS (70 public files; brand-pdf.js and brand-pdf-fonts.js included). `node scripts/check-publish-output.js`: PASS.
- Full suite `scripts/test-*.js` + `scripts/test-*.mjs`:
  - main `3f91da71`: 90 tests, 81 PASS, 9 FAIL.
  - combined: 96 tests (6 new test files), 90 PASS, 6 FAIL. All 6 failures also fail on main with the same error. No new failure appears only in the combination.
  - All six new Wave 5 / billing tests PASS on the combined result (test-wave5-p1-browser-ui, test-wave5-brand-os-versions, test-wave5-pdf-export, test-wave5-dashboard-consistency, test-wave5-social-credentials, test-billing-checkout-readiness).
- CI workflow commands that run locally without secrets (syntax checks, node tests, grep contracts, local PostgreSQL 17 service tests): combined: 218 PASS, 0 FAIL (204 in the first pass, plus 3 syntax checks that the runner had skipped by mistake, plus 11 PostgreSQL checks rerun against a fresh local PostgreSQL 17 cluster). Skipped: network diagnostics (platform-health/platform-auth-check), the secret-gated token encryption dry run, and the production render worker. On main the same set fails the 3 billing workflow-contract tests, which the billing branch fixes.
- Browser QA of the combined result: NOT TESTED.

## 5. Failing tests: classification

| Test | Main | Combined | Root cause (from actual output) | Class | In CI? |
|---|---|---|---|---|---|
| test-admin-billing-reconciliation | FAIL | PASS | Test asserts plan-usage-quality.yml runs the billing checks; main workflow lacked them. Billing branch added them. | stale test/workflow contract (fixed by billing branch) | yes, plan-usage-quality |
| test-payment-callback-safety | FAIL | PASS | Same workflow-contract assertion. | stale test/workflow contract (fixed) | yes, plan-usage-quality |
| test-payment-statement-import | FAIL | PASS | Same workflow-contract assertion. | stale test/workflow contract (fixed) | yes, plan-usage-quality |
| test-function-runtime-positive | PASS | PASS | Passed on main, on combined, and 3 extra reruns (728 checks each). Earlier flaky timeout did not reproduce. | flaky (not reproduced) | yes, site-quality |
| test-creative-studio-and-social-readiness | FAIL | FAIL | "Unexpected fetch: POST …/rest/v1/rpc/aivanta_reserve_usage" → 500 !== 201. Mock predates the usage-reservation RPC (test last changed 2026-12-21). | stale test/mock | no |
| test-draft-submission | FAIL | FAIL | "Unexpected call: …/workspace_subscriptions?…" → 500 !== 200. Mock lacks the subscription lookup used by usage limits. | stale test/mock | no |
| test-onboarding-non-admin-flow | FAIL | FAIL | "Unexpected fetch: POST …/rpc/aivanta_create_workspace_client". Mock lacks the brand-quota client RPC. | stale test/mock | no |
| test-social-media-brand-assets-constraint | FAIL | FAIL | "Unhandled mock fetch: POST …/rpc/aivanta_reserve_usage" → 500 !== 201. | stale test/mock | no |
| test-draft-card-actions | FAIL | FAIL | vm harness window has no addEventListener; marketing-studio.js registers "aivanta:languagechange". Adding the stub alone exposes more harness gaps (no URLSearchParams, no document.documentElement), confirmed in a local probe copy. | stale test/mock | no |
| test-marketing-self-signup | FAIL | FAIL | Same missing window.addEventListener in the vm harness; same further gaps after the stub. | stale test/mock | no |

No failing test was changed.

## 6. Recommended merge order (owner decides; nothing merged)

1. fix/wave5-billing-readiness (fixes 3 CI billing tests, independent)
2. fix/wave5-p1-browser-ui
3. fix/wave5-dashboard-consistency (resolve workspace-shell.css by keeping both appended blocks)
4. fix/wave5-brand-os-version-assets
5. fix/wave5-pdf-export
6. fix/wave5-social-credential-diagnostics

After each merge, rerun the suite and the Wave 5 tests on the resulting main. Browser QA of the combined UI (sidebar, dashboard skeleton, Brand OS versions, PDF) is still required.
