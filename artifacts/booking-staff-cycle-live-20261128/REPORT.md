# Booking service staff cycle release — 2026-11-29 America/Chicago

Published web: https://reylumi.com
Deployment: dpl_8CijRoed2dn4Eoa2G9o6ibAAEkNd
Baseline: dpl_DrkqwRnTtJE6x9oqYGnqJt4xHqVB
Source commit: fcbabf9 (release/booking-staff-cycle-20261128, pushed).

Integration preserves all 4,366 baseline deployment files. Only the intended two runtime files changed; new migration and journal metadata account for new deployed files. All 4,369 candidate source files matched local bytes, with no missing baseline paths or unexpected baseline changes. Exact baseline native source bytes were retained, including mixed line endings; apparent native Git status changes reflect checkout newline handling, with no native feature change in this task. Source and overlay SHA256 are in source-verification.json.

Database migration 20261129010000_booking_staff_cycle was first validated against production in a rolled-back transaction, then applied atomically with its migration ledger record. The initial dry-run caught Windows-vs-database newline differences in the Portable function anchor; the migration now normalizes those anchors. No reset/deletion or relaxation of permissions occurred. Postflight verifies RLS, anonymous context access, denied anonymous cursor mutation, and both booking paths patched.

Validation:
- Production build/TypeScript and offline asset build passed locally and on Vercel.
- Eleven scheduler, isolated SQL, Chromium and WebKit fixture tests passed; ESLint zero errors, three pre-existing warnings.
- Live database planner test proved cross-day staff advancement and explicit-staff preservation. All test writes were rolled back. Full booking creation/idempotency/failure rollback are covered by the isolated SQL tests; no fake customer appointment or outgoing notification was created live.
- Direct live browser validation via supported Computer Use: Callus Express shows 5 eligible staff; Eyebrow-Wax shows 2, independently. Selected Band for Callus Express and Kim for Eyebrow-Wax; reached 9:00–9:35 availability and review with two service/staff lines and a $50 estimate. Did not submit the appointment or change account details.
- Live read-only availability API returned HTTP 200, 17 slots, two lines matching the separately selected staff. Public context returned HTTP 200 with persistent cycle metadata.
- The production alias guard passed immediately before promotion; final alias readback matches the published deployment.
- Candidate URL required Vercel login, so visual acceptance was performed on the live domain after promotion. A shell-based browser QA command was rejected by automatic policy review with no detailed reason; supported Computer Use completed the live UI check instead.

Current salon configuration remains unchanged: Any professional is OFF for public booking; Portable automatic assignment is ON. Thus public customers currently choose staff explicitly; the new cycle applies when automatic selection is enabled and to Portable auto assignment. No owner setting was toggled by this release.

Native assessment: compatible hosted web/server/database change; no Swift, native bundle or bridge update required. Existing iOS/TestFlight binary was not replaced. Physical-device acceptance and independent-session live load testing are not claimed.

Unrelated pending work is retained per pending-disposition.json and the preceding production release disposition. Only the requested staff-cycle revision is published by this release.
