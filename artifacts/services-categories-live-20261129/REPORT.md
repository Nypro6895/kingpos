# Services categories and bulk deletion — web release 2026-11-29

Published: https://reylumi.com/services
Deployment: dpl_A6NFKe14gZVTBGNRns9d2AkJmLiF
Baseline: dpl_2RHckziuPRJamDQH5xmikgz9qhyF
Deployed source commit: aaf3cfc (release/services-categories-20261129; pushed).

Waited for the active automatic-post-seo coordinator to release the shared Git lock, then captured the new live alias/source. All 4,391 baseline source files are retained. Only seven existing runtime files changed for this task, with the new deletion UI and additive SQL migration. All 4,396 candidate source files matched the assembled local bytes; no unexpected baseline differences or missing baseline paths. Exact native baseline bytes were preserved, including mixed line endings. Source and overlay SHA256 are in source-verification.json.

Database migration 20261129020000_services_catalog_deletion was dry-run in a rolled-back production transaction, then applied atomically with its schema_migrations ledger entry before publishing web readers. It adds deleted_at and a scoped, permission-checked deletion RPC. Anonymous execution is denied; the guard prevents stale drafts from restoring deleted catalog entries. Physical service reference rows and booking/financial history are retained. No service deletion occurred during deployment or verification: postflight and post-UI checks both show 40 retained services and zero catalog-deleted rows in the checked salon.

Validation:
- Local production build, TypeScript and Vercel production build passed; ESLint zero errors, one pre-existing effect-dependency warning.
- Six Services tests passed: PGlite booking-preserving bulk deletion, permission/salon/action boundaries, real React category/selection/cancel/retry/confirmation flow on Chromium and WebKit at 390/820/1440 widths, and creation/add-on/POS regressions.
- Four automatic/public SEO regressions passed on the merged source.
- Direct signed-in live UI check: category cards first (29 Add-ons, 2 Beauty Services, 3 Nails, 5 Pedicure, 1 Uncategorized). Opened Nails, selected Full Set and Nail-Fill, called deletion preflight, and observed the real warning for 25 linked bookings plus an available Confirm delete button. Clicked Cancel; did not confirm deletion. Select all selected all 3 Nail services; selections were then cleared and Back to categories restored the category list.
- Public Explore, booking and sitemap smoke checks returned HTTP 200.
- Production alias guard passed immediately before promotion; final alias matches this deployment.

Web-only release as requested. No Swift, bridge contract, bundled native source or permission changes were made. The existing command transport already handles arrays and booleans and keeps the same action identifier; no new native binary issued. Physical iOS/installed Windows and independent-session PostgreSQL load acceptance are not claimed.

Unrelated pending changes remain in their owning worktrees. Current public/automatic-post SEO and the earlier booking staff-cycle release were preserved from the exact live baseline. The prior local ready event is superseded by the integrated production-validated revision.
