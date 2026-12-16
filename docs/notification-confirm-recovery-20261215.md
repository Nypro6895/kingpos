# Notification and booking confirmation recovery

Implementation source: `fix/notification-confirm-20261215`, based on the audited published source `90cb82aaa45c63930d642fd9a2a70468b9e0957f`. This change is local and has not been deployed, pushed or uploaded to an app store.

## Resulting behavior

- Opening a notification uses its freshly authorized ID and destination. An Owner currently using Staff mode is routed to their existing management workspace for the correct salon. A historical Staff copy can use that management reader only for its original recipient who currently has the existing same-salon management reading permission. Ordinary Staff assignment boundaries and raw notification RLS remain intact.
- Preview admission checks the current actor and permission fingerprint in the preview request. It no longer waits for a separate forced context read first. A workspace mismatch returns a bounded recovery through the existing verified workspace selector, without exposing private preview contents to the old scope.
- Pending reads have a finite deadline. Failed action admission exposes an error and allows an explicit retry. Old account/salon responses cannot restore contents or send another write.
- Successful Confirm closes the appointment detail or notification popup and returns to the current list. The caller preserves date, view, filters, focus and scroll. Owner rows use only the server-acknowledged booking revision while fresh server data catches up; newer server revisions and a different scope take precedence. Failed or no-show review responses keep their review context.
- Owner Confirm uses one database RPC after the unchanged authentication/context step. Booking status, audit, notification updates and the existing email/BookSMS outbox commit atomically. A rollback is reported as failure; a later cache/broadcast failure cannot turn an acknowledged commit into a failed booking save.

## Impact and preserved boundaries

Shared surfaces: hosted web, the hosted Windows UI, Owner bookings, notification inbox/popup, Staff confirmation backend, and the iOS bundled command adapter. No payment calculation, deposit state, POS ticket creation on Confirm, staff assignment, price or account permission is changed.

The existing canonical booking mutation still owns transitions, booking version checks, booking row locks, salon status, no-show acknowledgement, scheduling and note handling. Delegated `booking.manage` access remains valid even without an OWNER/MANAGER role code. The new transaction moves existing notification work into that same authority boundary; the older public resolver's permission contract is not widened.

Four TypeScript helpers previously performed staff collection, notification production and request resolution across separate network requests. They have no remaining callers after the atomic wrapper replacement; their corresponding work now runs inside the new SQL function. Private internal-note-only updates remain quiet.

The historical notification fallback checks the original recipient, current membership, exact salon and current booking access. It does not revive intentionally detached notices with `booking_id=null`, expose another recipient's copy, or permit ordinary Staff to read another employee's booking. Exact read acknowledgement uses the same authorized reader and preserves `read_at` on repeated calls.

## Verification

Evidence lives in `artifacts/notification-confirm-20261215/` in the implementation worktree.

- Combined affected-area project test run: 146 tests passed, zero failed or skipped. Additional notification tests and the final source-browser run are recorded in their own logs/receipts.
- Expanded notification regression run: 251 passed, zero failed or skipped. These runs overlap; they are not represented as 397 distinct tests.
- Actual Next app and disposable real Supabase/Auth: all 532 migrations replayed successfully, including both new migrations. Six authenticated journeys and 48 actual popup/detail viewport checks passed. Owner starting in Staff opened another employee's request; popup and Detail Confirm committed and returned; Detail removed `bookingId` and the row under the Pending filter while preserving date/view/tab/status/staff/service/search/scroll. Assigned Staff could confirm; foreign and unassigned recipients stayed denied. `full-source/full-source-qa.json` records zero browser page errors and exact source hashes.
- Owner UI: 24 viewport sizes, including 320/360/375/390/414/430 portrait and landscape, tablet 768/820/1024 portrait and landscape, desktop 1280/1366/1440/1920, and 900x650/900x600 Windows minimum checks. Confirm remains visible, touch targets are at least 44px, failures remain open and acknowledged success returns once without a duplicate route refresh.
- Notification UI: the same 24 sizes with actual project CSS; loading, failure, pending and successful dismissal, no horizontal overflow, and preservation of unrelated draft/date/focus/hash.
- SQL and runtime checks cover atomic rollback when notification/outbox or request-resolution storage fails, stale version, no-show review, anonymous/ordinary Staff/revoked/cross-salon denial, delegated management, private-note-only updates, original-recipient read acknowledgements, and uncertain network outcomes without automatic mutation replay.
- TypeScript passes. Production build and offline assets pass. Safari 16 bundle verification passes with 435 pinned actions, 1,254 modules and zero unsupported actions; verify-only writes no native assets.
- Scoped ESLint has no errors and retains the existing notification image warning. Full project ESLint reports 25 errors and 186 warnings; all 25 errors are in seven files whose contents match the baseline. `lint-baseline-errors.json` records that comparison. This task does not silently mark full-project lint green.
- `owner-confirm-database-boundaries.json` executes the exact before/after action source with the same isolated boundaries: eight database round trips become one after authentication/context. This is a network-call count, not a production or physical-device latency claim.

Local browser, schema and bundle checks do not establish physical iPhone/iPad/Windows acceptance, Safari device keyboard/safe-area behavior, or provider delivery. No real customer booking, notification, SMS, payment or provider transaction is created by QA.

The disposable full-app fixture has no Realtime service; a postcommit broadcast therefore logs a fixture HTTP 404. Booking success and return behavior still passed, exercising the truthful postcommit-result boundary. This does not verify hosted Realtime delivery. The owned exact-source HMR preview remains at the URL in `full-source/preview-server.json`; it uses only synthetic data, and background dispatch is disabled.

## Combined deployment requirements

1. Integrate the frozen patch into the then-current exact production baseline and preserve unrelated shipped work.
2. Apply the additive migrations in order, before publishing code that calls the new RPCs:
   - `20261215020000_owner_booking_atomic_response.sql`
   - `20261215223000_notification_booking_workspace_access.sql`
3. Both migrations preserve existing rows; no backfill, deletion or new environment variable is required. They refresh the PostgREST schema cache. Re-run the permission, transaction and read-ACK checks against the assembled release.
4. Publish hosted web/backend only on an explicit deployment instruction. The installed iOS client needs a new bundled build for the preview/command/UI changes; preserve the current uploaded native baseline and keep TestFlight, App Store and physical-device status distinct. No separate Windows installer change is required for hosted UI behavior.

The exact source manifest and release journal event are prepared only after verification finishes. `DEPLOY_QUEUE.md` is the pending combined-release checklist.
