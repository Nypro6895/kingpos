# Check Writer Help: current availability, 2026-12-11

This change corrects the shared public and app-local Help guide to the release's existing Print Check availability. Creation, printing and reprinting remain unavailable. History and any existing safety actions remain conditional on the account's current salon permissions. A paid plan, trial or recovery of an interrupted creation does not enable printing.

Only the `check-writer` guide in `lib/help-expanded.json` changes. Its slug, roles, entry route and section IDs remain intact. Nineteen corresponding English/Vietnamese dictionary entries are added in `app/help/help-expanded-copy.json`; other guides and existing translations are unchanged. Bank details, duplicate printing and payment-clearance cautions remain. No availability flag, financial operation, API, authentication, schema, permission or stored user data changes.

The source/history review found that commit `94913e8` introduced the current hard-false availability, while Help still advertised preparing and printing checks. `lib/check-writer-availability.ts`, the create/reprint HTTP 503 gates in `app/api/check-writer/route.ts`, and the owner/salon admission checks remain unchanged. Both the hosted Help article and `components/app-local-help.tsx` read this shared guide through `lib/help-guides.ts` and `lib/app-local-reference-content.ts`.

Actual browser measurement also found three standalone Help controls below the required 44 px target: language buttons 43 × 38, the English Tasks link about 32.72 × 44, and the article Contact support link about 101.67 × 16. `app/help/help.module.css` uses the existing 44 px size for these controls and the matching standalone Help-home support link. The selectors affect shared Help navigation only; inline prose links, other style modules and TSX callbacks are unchanged.

## Validation and boundaries

- Actual shared HelpArticle/AppLocalHelp, dictionaries and owning CSS: Chromium and WebKit, EN/VI, hosted/local, collapsed/open, 23 viewports each: 368 measurements and 8 language/back/search/reopen flows. Dedicated Help-home support action is checked in each flow. No touch-target, content, overflow, JavaScript or console failure; no provider calls.
- Viewports: portrait 320×568, 360×640, 375×667, 390×844, 414×896, 430×932; landscape 568×320, 640×360, 667×375, 844×390, 896×414, 932×430; tablet 768×1024, 820×1180, 1024×1366 and rotations; desktop 1280×800, 1366×768, 1440×900, 1920×1080, plus 900×600.
- The owning browser test replaces only Next framework/server transport boundaries. It does not replace product Help markup, data or styles. The additional exact-source production Next route proof passes 92 EN/VI measurements across all 23 viewports and both engines, with no product mocks.
- The original small-target diagnostic and an initial test URL-assumption failure are retained as historical evidence. They are not relabeled as passing runs. Final evidence also records removal of an accidental extra CSS line-ending character; no behavior changed after the successful CSS correction.
- Scoped lint is clean (0 errors/0 warnings); typecheck and the production/offline build pass (576 assets, 12,938,957 bytes). The frozen handoff is under `C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/help-check-writer-correction`.
- The strict first Next-route run retains its failure on CSP-report transport denied by the QA no-write fence. The final run records the exact denied POST `/api/security/csp-report`, failed-request URL and console location, plus the unchanged observational CSP header diagnostics. All 92 UI measurements pass, with 0 JavaScript exceptions or unmatched console/network failures. The security headers, reporter and routes are byte-identical to V; no CSP policy is weakened.

This is browser/layout and local production-render verification. It does not establish authenticated Check Writer access, physical iOS/Windows acceptance, printer or bank behavior, Store approval, or live publication. The guide is bundled in the app, so the coordinator must publish the matching web source and produce a new native build. There is no DB migration or new Windows installer in this change.

The deployment entry is in `DEPLOY_QUEUE.md`. Only the release coordinator may deploy or upload this source.
