# Owner appointment creation — 2026-12-09

Owner creation at `/bookings` now uses one compact editor instead of six wizard steps. Customer search, selected services and their professionals, date/time and the estimate remain available in the same form. Notes, source, confirmation and override controls remain under an optional disclosure.

Fresh creation retains the salon calendar date and an explicitly filtered professional, with no default service or silently chosen time. Explicit legacy request service/staff/time/account/source references and notes are preserved. Existing appointment editing, `/pos/book`, Portable, staff creation and public customer booking retain their existing flows.

Customer search uses the already authorized owner catalog. Selecting an existing customer submits its ID. Abandoning a new customer clears its identity; hidden fields cannot create that abandoned customer. Service staff choices retain the existing active, salon and effective-date assignment checks. Estimates include assignment duration/price and per-service cleanup. Suggested times retain loaded-calendar coverage safeguards and remain subject to the existing server validation at save.

The create action, authentication/authorization, payment/deposit rules, default confirmation policy and overbooking authorization are unchanged. Confirmation outcome is visible beside the create action. Errors preserve the draft; a stable per-open idempotency key and pending-save dismissal guard cover retries and rapid clicks.

## Source and scope

- Branch: `fix/owner-booking-simple-20261209`.
- Starting checkout: `7c3fe85996e12f97633dda04292b591e8a7580e3`.
- Verified production baseline: `dpl_BqVDaqTWLHHut6qQpucsQYeSDZqS`.
- Deployed source aggregate: `f39e9f56549d02ff150a98c12f21d70df748ec6b81ad001788d7dad91c17af12`.
- No backend/schema/native bridge changes, deployment, actual booking, payment or outbound notification.

## Validation

- 41 runtime/contract/isolation checks passed, including 14 existing legacy calendar-date contracts, effective assignments, cleanup and booking-policy errors.
- TypeScript and scoped ESLint passed; `git diff --check` passed.
- Production build passed: 320 pages, 556 offline assets, 12,791,688 bytes. Production credentials were not used and background dispatch was disabled.
- Actual component, owner stylesheet, modal markup and viewport helper checked with synthetic data through CUA at 320×740, 390×844 and 1280×720. No horizontal overflow; the primary action remained visible.
- UI checks covered customer search and keyboard selection; abandoned new-customer identity; two services/two professionals; suggested and manual times; changing the date; incomplete calendar coverage; conflict and network retry; one request from a rapid double click; pending Escape protection; success; and explicit legacy request payload preservation.
- Captured requests confirm stable keys across retries, a new key on reopen, no abandoned identity, one held request, and preserved legacy identity/source/reference/note fields.
- Independent review found and verified fixes for all three identified issues; no remaining issue within the reviewed scope.

Evidence lives under `artifacts/owner-booking-simple-20261209/`: `verification.json`, `synthetic-captures.json`, `build.log`, `runtime-tests.log`, `owner-mobile.jpg`, `owner-desktop.jpg` and `owner-320.jpg`.

## Release and acceptance

Implementation is local and unpublished. Integrate the frozen patch against the then-current production baseline before release. The client UI changes affect bundled/offline assets, so native packaging must be assessed against the actually uploaded iOS source during release. No physical iPhone/iPad, native WebKit or hosted signed-in acceptance is claimed by these local checks.
