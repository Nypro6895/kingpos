# Booking account continuity and reported visits

Implementation source: `C:\Reylumi-worktrees\booking-account-continuity-20261209`.
Baseline: verified hosted source archive for `dpl_BqVDaqTWLHHut6qQpucsQYeSDZqS`, SHA1 `70edaeae9998a84deeec8aa3cc851d7fe6057086`, seeded over `4749181790e88089cd6f4e1c96f2f325073af2b7`.
This task prepares and tests code. It does not publish web/database changes or upload an app.

## Customer behavior

- Booking success offers one optional password field, Create account, Skip and an existing-account sign-in link. The appointment remains saved if account creation is skipped, declined, interrupted or unavailable.
- Signup derives existing contact from the validated appointment link on the server. Passwords never enter booking drafts, URLs or logs. Existing signup admission, phone uniqueness, session and email-confirmation requirements remain.
- A valid existing/new login saves the exact appointment through the existing idempotent claim function and opens it on Personal. Optional phone verification appears nearby. Web and bundled Personal use the same owned selection; no other account's appointment can be selected by URL.
- App/web booking contact comes from the same account. Missing profile phone falls back to its current confirmed Auth phone, then an editable signup-phone contact suggestion. Contact prefill never establishes phone ownership, updates a profile or invokes a history claim. Late contact updates fill untouched empty fields only.
- Email/SMS updates include the same private Manage appointment link. Staff-created appointments receive a stable link when needed. Rescheduling and compatible same-contact CRM consolidation preserve it; reassignment to another recipient rotates it. The worker rechecks recipient and current event before sending and counts the full SMS body for allowance reservation.
- POS number recognition stays simple. No additional name step is added unless a verified account reports an unrecognized record at that salon.
- Gift confirmation still uses the existing signed-in owner or temporary presentation-code paths. Confirmations now bind the displayed checkout session, revision and total. Changed details refresh for another explicit click; retries never extend an old approval. Existing Gift balance and settlement calculations stay unchanged.

## Report resolution

Personal History/receipt exposes I didn't visit this salon; an appointment uses This isn't my appointment. The server checks ownership of the actual record and records the concern separately from reviews, financial records and points.

With a matching verified current phone, the next POS terminal attempt at that salon asks for the account name. It does not reveal the expected name or offer cached suggestions. Incorrect input requests another number or signed-in app check-in. Correct normalized full/first name proceeds through the original transaction; only successful completion clears the prompt. A failed transaction leaves it pending.

The report stays visible, with Name confirmed after a later successful check. Unverified/unrelated numbers are recorded as Needs review without restricting someone else's number. Repeated unresolved reports coalesce; request retries and cross-record request reuse are handled separately. Owner/manager customer detail shows report context through permission-scoped reads and an existing in-app concern notification. No receipts, payments, Gift balances, rewards or existing ownership are removed or reversed.

## Integration boundaries

New migrations:

1. `20261210000100_booking_message_manage_link.sql`
2. `20261210000200_gift_approval_checkout_binding.sql`
3. `20261210000300_visit_identity_reports.sql`
4. `20261210000400_booking_link_recovery.sql`
5. `20261210000500_visit_report_resolution.sql`

Apply through the normal coordinated release with the matching web/API/client source. Keep the private booking-message function service-role only. The hosted booking cron uses existing `CRON_SECRET` and deliberately excludes payroll work from GET.

Older app bundles lack the new Gift confirmation quote and fail safely. Refresh does not update installed JavaScript: the same checkout QR in a browser or existing presentation-code flow remains available. Updated clients offer the same checkout online and require fresh explicit confirmation. Include the updated client bundle, report resolution and booking-link request commands in the next native build. No Swift/identity/signing changes are needed. The local bundle check is non-activated and carries no production credentials; it is not an uploaded binary or physical-iOS acceptance.

The separate ready change `walkin-customer-identity-20261209` overlaps `app/pos/actions.ts`, the hosted customer detail page and `lib/app-local-owner-customer-detail-view.tsx`. Integrate both intents against the then-current live baseline. Do not overlay this entire worktree on another release or supersede the Walk-in work. Its migration sorts before these migrations; ordinary anonymous sales/customer classification must remain intact.

## Verification

Evidence lives under `artifacts/booking-account-continuity/`, `artifacts/post-booking-account/`, `artifacts/visit-identity-reports/` and `artifacts/booking-account-continuity-20261209/gift-browser/`.

- Combined focused/regression suite: 102 checks passed, including booking links/staff assignment/drafts, signup and account switch, both Gift confirmation paths, reporting, wrong/correct names, retries and responsive browser fixtures.
- Installed-schema fixture replays all current migrations in a task-owned PostgreSQL/Auth/PostgREST environment. Its receipt documents the exact historical duplicate-DDL fixture overlay, transport normalization and all new migration hashes; historical product migrations are unchanged.
- Responsive Chromium fixtures use actual components/CSS with synthetic actions at 320/390/1280 and terminal layouts. They do not establish physical Safari/iOS acceptance.
- Production webpack/TypeScript and offline assets are checked together; the app-local bundle has no missing route adapters and pins the report actions. Final frozen-source receipts contain exact hashes and outcomes.
- No customer booking, OTP, email/SMS, Gift debit, provider operation or production data mutation is performed by QA. Local fixture account/record operations are synthetic, network isolated and cleaned up.

## Completion after the independent 2026-12-10 review

See `booking-account-continuity-r2-20261210.md` for the final impact analysis,
recovery/closure behavior, exact verification receipt and release prerequisites.
The initial 102-check receipt above is retained as earlier evidence, not a claim
that it covered the later native transport and report-resolution edge cases.
