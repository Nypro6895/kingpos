# POS/Portable customer check-in connection failure — 2026-12-16

Change: `customer-checkin-unavailable-20261216`.
Source: `C:/Reylumi-worktrees/customer-checkin-unavailable-20261216`.
Baseline: `1a38954bad94c67e7028ef8caadf087272a1f0ac`; the live alias still pointed at
`dpl_Di35TfReikV2ArWcavrcFPAyB2C8` during investigation.

The owner reported **“Unable to connect. Please try again.”** after entering
customer information on the POS/Portable customer screen. The display catches
rejected transport requests and shows this generic message.

## Cause and correction

The Windows Customer partition forwards intercepted HTTPS requests through
Electron `session.fetch`. On Electron 44.4.5 / Chromium 152, a renderer POST's
protocol Request has an exact Chromium `initiatorOrigin` but no HTTP `Origin`.
The newly isolated Customer fetcher forwarded it unchanged. The API's existing
same-origin mutation guard correctly rejected it with HTTP 403 before check-in
could reach the database. The employee fetcher already repaired this transport
metadata, but the Customer fetcher did not.

`rendererSessionRequest` in `desktop/policy.cjs` now prepares requests for both
fetchers. For an exact destination origin, it retains the selected partition's
cookies and adds a missing Origin only when Chromium's `initiatorOrigin` is
exactly that origin and the method is not GET/HEAD. Explicit Origin values,
including null/foreign/empty values, remain unchanged. Foreign destinations
receive the original Request. The server origin guard is unchanged.

The observed transport defect reproduces the reported message path. Read-only
production request logs also contained repeated 403 responses from Windows
0.7.11/0.7.10; those records do not identify individual customer submissions.

## Impact and safety

- Affected product files: `desktop/main.cjs`, `desktop/policy.cjs`.
- Affected users: Windows POS operators and their Customer screens. Staff uses
  the same helper; its valid first-party requests retain their existing behavior.
- Customer and Staff continue to use separate Electron session partitions.
  No employee cookie, credential or receipt vault is copied to Customer.
- Body, Unicode names, phone values, method, content type and cancellation are
  preserved. The change does not retry business operations or create visits.
- Explicit invalid origins and missing/foreign/opaque initiators are not upgraded
  into accepted requests. Server authentication, enrollment, generation, visit
  grants, RLS and CSRF checks remain in force.
- Customer identity resolution, appointments, services, Waiting, rewards, money,
  database schema, historical rows and public API contracts are unchanged.
- No UI layout changes. Responsive viewport acceptance is not applicable to this
  transport-only patch. Native hardware, external Customer devices and physical
  printers were not accepted by this task.

## Verification

Evidence lives in `artifacts/customer-checkin-unavailable-20261216/`.
Only synthetic, reviewed evidence should be included in the frozen patch; private
diagnostic logs and disposable browser profiles must not be copied or published.

- `desktop/tests/customer-origin.electron.cjs`: actual sandboxed Electron,
  localhost only, owned disposable profile, real OfflineShell forwarding.
  Baseline Customer phone and phone/name POSTs returned 403/403; the installed
  helper returned 200/200 for Customer and 200/200 for Staff. Unicode JSON body
  and separate cookies verified. Evidence: `electron-origin/result.json`.
- `desktop/tests/renderer-session-request.test.cjs`: six regression cases cover
  exact initiator, invalid Origin values, foreign/missing initiators, foreign
  destinations, GET/HEAD, request payload and abort propagation.
- Desktop suite: 46/46 passed; changed-file ESLint and Node syntax checks passed.
- TypeScript and web build: passed; 593 offline assets generated. Webpack emitted
  existing large-string cache performance notices; no compilation errors.
- Windows NSIS test installer: passed after installing the worktree's own locked
  desktop dependencies. An initial build through a shared dependency junction
  omitted transitive packages and was rejected. The accepted build includes all
  updater dependencies; packaged `main.cjs`/`policy.cjs` hashes match source, and
  the packaged executable loaded the helper and updater dependencies successfully
  in Node mode without opening, installing or replacing the app. Evidence:
  `windows-build-final.log`, `windows-package-verification.json`.
- Existing check-in/security regression suite: one standalone-browser case hit
  its 10-second UI timeout while compiling/building concurrently; it passed on
  isolated rerun, then the full check-in/security rerun passed 62/62.
- Separate isolated database investigation passed ordinary new/existing/repeat
  check-ins, linked Personal accounts and service saves with real PostgREST,
  including receipt-plugin activation. This replay included 542 source migration
  files and does not establish exact production migration parity (the release
  receipt recorded 533 ledger entries).

## Release handoff

No deployment, upload, production migration or installed-app replacement is
authorized by this task. This patch changes the Electron main process: web HMR
or automatic POS web-generation updates cannot repair an existing 0.7.11 host.

At the next explicitly authorized release, integrate the two product files and
tests onto the then-current Windows source, preserve later native changes,
choose a Windows version newer than the published one, build and verify the
Online installer, publish it through the existing channel and update its feed.
`policy.cjs` is already included by `desktop/build.cjs`. No new environment
variable, database migration, web API change or iOS rebuild is required.

After an authorized Windows update, verify on the actual salon setup: new and
existing phone → name/identity if requested → service selection → confirmation
and Waiting, repeat/retry without duplicate visits, plus local tip/checkout,
logout/reconnect and offline startup. Keep current saved tickets and pending
operations during the ordinary guarded update process.
