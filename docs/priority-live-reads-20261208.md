# Priority live reads, 2026-12-08

The owner asked for Book and Owner Today to show their operational data as soon as it is available, while preserving unrelated business behavior. This work changes read timing and presentation, not booking commands, payroll calculations, financial settlement, or permissions.

## Source and release boundary

- Worktree: `C:\Reylumi-worktrees\priority-live-reads-20261208`.
- Implementation base: `32d64f5`, the December 2 combined release receipt commit. Its product source includes uploaded native source `696e467261b5d62c6d7bc885351cf1c7f64b40d3`.
- This is implementation preparation, not a deployment. Current live alias/source must be captured again before integration/promotion. Later pending changes in other worktrees have not been overwritten.
- JavaScript in the app-local bundle changes. A new native bundle/build and native acceptance are required to ship this behavior in the installed iOS app. Reusing an existing named read does not make new client code appear in an old binary.

## Protected behavior

- A cached empty collection is an older snapshot, not proof that a fresh check has finished.
- Complete editable workspace DTOs and read-only schedule previews have separate keys and discriminated types. A preview must never seed the full editor, invent missing business fields, or enable mutations.
- Every preview uses the original booking permission, salon scope, timezone, overlap window and filtering semantics.
- Native reads continue through `host.read` and the existing manifest-pinned `/api/app-local/read` transport. Raw browser fetch is not a substitute on the `reylumi-app` origin.
- Internal Book preview requests use the existing `owner.bookings` named read and a query discriminator. Native Swift validates top-level argument names (`query`) and JSON size, not individual embedded query fields. The server must accept only the exact internal discriminator and remove it before the ordinary navigation filter validator; public navigation allowlists remain unchanged.
- Request deduplication, scope/generation cancellation, late-response rejection, denied-read withdrawal, retained drafts and existing live refresh ownership remain in force.
- Optional data must not consume the initial operational slots or hold back already completed Book/Waiting responses. Partial failure is represented as unavailable/retry, not a fabricated zero.

## Independent verification

These checks use actual source modules/components with synthetic transports, local Chromium, and no business writes. They prove scoped read behavior, not production latency, WebKit, or physical device acceptance.

| Command | Result |
| --- | --- |
| `node --test tests/owner-book-shared-loading.test.mjs` | Baseline 7/7 passed |
| `node --test tests/priority-live-loading-scheduler.test.mjs tests/owner-staff-shared-loading.test.mjs tests/native-library-services-loading.test.mjs tests/payroll-shared-loading.test.mjs` | 29/29 passed, including four new queue regressions |
| `node --test tests/experience-scope-ui.test.mjs tests/experience-page-scroll-target.test.mjs tests/app-local-readonly-filter-navigation.test.mjs` | 14/14 passed |

`tests/priority-live-loading-book-ui.test.mjs` adds actual `OwnerBookingRead`, `BookingGlance` and `BookingReadStatus` runtime checks. Its synthetic host can hold the complete workspace response independently of the schedule response. The cases cover a cold fast preview, pending versus empty, truncated filtered zeros, stale cached emptiness, populated cache, editor draft retention, explicit date/timezone rejection, undated business-day rollover, independent detail failure, retry, denied preview withdrawal and an old ignored-abort scope response. The owning task reruns this suite with the final integrated source.

`artifacts/priority-live-reads-20261208/book-preview-synthetic.png` and the companion JSON show the actual preview component visible while its full response remains held. The recorded elapsed time includes browser/fixture setup and is not a production latency measurement. The final UI boundary still needs physical iOS acceptance.

The queue tests control when each actual scheduler transport settles. Booking and Waiting occupy the first slots and deliver while optional transports remain pending; foreground selection interrupts speculation; exact-key promotion shares one transport; scope reset rejects queued/active reads even when an old transport ignores abort. No wall-clock percentage or live latency claim is derived from these deterministic checks.

## Local QA and final checks

Set `KINGPOS_DISABLE_BACKGROUND_DISPATCH=1` on local development/QA servers. The notification-delivery worker honors this flag. Do not start a local server against production data for mutation tests.

For a production compile with only the already-public client settings forwarded, the existing helper is:

```powershell
node scripts/with-app-local-public-config.mjs production-check C:\Reylumi-worktrees\all-pending-release-20261201
```

The helper sets dispatch-off and `.next-app-local-check` output. Never print or copy credential files into evidence. For Live Preview, register only the actual task dev-server route and source path, after verifying that server is this worktree; do not open the viewer or use a mock as the working app.

Final implementation-specific UI tests, TypeScript/lint/build, actual source preview and frozen journal evidence are recorded by the owning implementation task after integration.

## Final integrated validation

- Combined relevant runtime/browser/adjacent regression run: 77/77 passed, no skipped cases; `artifacts/priority-live-reads-20261208/regressions.log`.
- Final Today suite: 13/13 passed, including four additional distinct tests beyond the combined run. Total distinct checked cases: 81. `artifacts/priority-live-reads-20261208/today-final.log`.
- Scoped ESLint: zero errors/warnings for all changed product TypeScript/TSX files. Standalone TypeScript and production build TypeScript passed.
- Optimized production build passed: 320 pages generated, offline manifest 559 assets / 12,754,536 bytes. `artifacts/priority-live-reads-20261208/build.log`.
- Safari 16 app-local verify-only passed: 414 pinned actions, 1,174 modules, zero unsupported actions, no bundle assets written. `artifacts/priority-live-reads-20261208/safari16.log`.
- Full booking loader output compared against the shipped loader on identical synthetic fixtures; original query/RPC arguments and complete mapped DTO match. All 123 existing booking workspace top-level functions except the main feedback-rendering component remain unchanged. No action/command, payroll formula, database schema or permission function was edited.
- Controlled Today host comparison: new booking visible about 16 ms after shell start while the former full-first client was still blocked during the same deliberately held 200 ms financial response. This isolates the removed dependency; it is not a production speed estimate.
- No deployment, native binary upload, physical iPhone/iPad/WebKit run or new production latency acceptance occurred. The local Live Preview viewer was not running, so it was not opened or registered to a fixture. Browser fixtures test the actual read components but do not establish full app visual/device acceptance.
- Next-generated TypeScript configuration changes were restored after the successful build; they are not part of the patch. No dependency packages were installed or modified.

Ready integration must recapture current production/native baselines and test the assembled source. Keep read-only preview cache keys separate from complete editable workspaces. Install the new app-local client via a new native build; existing binaries cannot acquire bundled UI changes from web deployment alone.
