# Booking service staff and automatic cycle — 2026-11-28

Implemented locally. Not deployed; database migration has not been applied to production.

- Staff choices are grouped by service (including selected extras) regardless of the legacy split-staff setting. A person only needs eligibility for that service.
- Automatic assignment uses a salon-wide persistent cursor ordered by staff UUID, wrapping after the last staff. It skips ineligible/unavailable people. Each automatic service line consumes one turn; explicit selections consume none.
- Public and Portable booking share the cursor, across appointment dates. Existing Portable automatic history seeds the initial cursor. Unmarked historical public selections are not guessed.
- Confirmation resolves current automatic assignments while holding the existing salon schedule transaction lock. A stale preview can therefore receive the next staff. Successful line writes advance the cursor; failed transactions and idempotent retries do not.
- An updated staff choice with different price or duration requires reviewing a fresh time/quote instead of silently changing a paid or accepted quote. Deposit finalization continues through the existing guarded function and refund handling.

Validation:
- 11 tests passed: real slot generation, PGlite SQL migration and real booking functions, and browser interaction.
- Browser coverage: Chromium and WebKit, 390x844, 820x1180, 1440x1000. Real React component; auth/network/submit are synthetic test adapters. Screenshots in this directory were visually checked. This is not native/physical-device acceptance.
- TypeScript --noEmit passed using the source checkout's matching dependency tree (portable-release-20261125-r1/node_modules).
- ESLint: zero errors, three existing warnings (unused addOnKey and two cache-ref cleanup warnings).
- Real independent PostgreSQL sessions and production build were not run. Transaction serialization is implemented with the existing schedule advisory lock and exercised in the isolated SQL harness, not certified under live load.
- Optional Live Preview viewer was not running; no viewer or shared development server was launched.

Integration:
- Isolated worktree C:/Reylumi-worktrees/booking-service-staff-cycle-20261128.
- Parent source commit 3d44c8b snapshots booking-services-release-20261128's existing source, including its uncommitted booking/service work. Those pre-existing changes are not part of this task's patch.
- Apply only the task commit/diff to the current release baseline; preserve the owning booking UI changes. Apply supabase/migrations/20261129010000_booking_staff_cycle.sql before publishing new web code.
- Web/server/SQL only. No Swift, local native assets or bridge contract changes in this task; no native binary build requested.
