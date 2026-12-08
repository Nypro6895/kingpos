# Portable session recovery — 2026-12-08

## Scope and authority

The Owner confirmed that the affected sign-out control is in Portable ID management, not account Security. One ID permits one POS session and one customer screen. Owner sign-out, a different PIN, deletion or permanent lock withdraws that ID's server authority on every platform. No permanent hardware association is introduced. A genuine duplicate of the same active session remains blocked. Sign-out keeps the PIN; changing a compromised PIN requires a different PIN or deletion.

Offline/suspended clients cannot receive a network revocation immediately. They must be denied when they next contact the service; a returning stale client must never adopt newer shared cookies, reserve the new generation's writer or upload an old request under new authority.

This patch does not change Owner account logout, ID permissions, the five-attempt lock policy, ticket totals, payment handlers, receipt calculations, operation UUIDs, outbox ordering, or the SQL business rules. The only PosDesk change supplies its existing authority scope to the connection-loss coordinator. Shared window retention changes apply only to Portable with handoff disabled; the Owner window handoff regression remains required.

## Verified baseline and failures

The production alias was re-read under the shared release lock: `dpl_1kqFogyXKL3YPWZPa3JEU3NqsaVr`, deployed December 2. The downloaded source archive's 5,121 files all match Git `360c19cff947606c4af2e85d5e50139703378cf3`: 5,058 byte-exact, 63 line-ending-only. Current database migration/function verification is recorded separately; this repair needs no SQL migration.

The composed regression reproduces the original defect on the shipped lifecycle source. The old Bridge navigated a revoked tab immediately, independently of the Guard and pending work. That tab could adopt shared fresh cookies and compete for the new session's window. Retained panels/provider state, Activity effect reconnection, a failed initial draft-writer acquisition, online cache-first prepared HTML and unbounded preparation waits supplied additional failure paths.

Native verification found two more paths: the new cookie readiness GET needed an additive scoped HTTP read mapping, and native hosted reentry also needed the one-use URL marker to avoid an old controlling worker's prepared HTML.

Final native composition review found that the packaged workspace can receive a new enrollment generation without changing the host generation or outer retained-page key. Its storage boundary therefore also needs the session handover coordinator and an identity key. The first candidate was held, and its TestFlight run was cancelled during simulator tests with signing/upload skipped. No production alias changed. Native storage recovery now uses the same checkpoint and one-use reentry path. An explicit expired-session return can request a new vault admission after newer validated context; ordinary metadata refresh never unlocks it, and a locked generation stays locked.

## Implementation

- A scoped Guard coordinates fencing and writer retirement. The Bridge only signals loss. A revoked tab stays fenced until explicit reentry; it never silently navigates into another session.
- A session boundary retains pending work through authority changes. Provider, panels and native-storage boundaries use the validated ID generation and device proof. Activity return preserves an already opened Portable editor while window ownership is checked again.
- Failed initial draft-writer acquisition can retry after same-generation window readmission. Retained drafts keep their source bytes and original request IDs, require recovery review and never auto-upload into a new generation.
- Portable prepared documents use network-first navigation while online. Cache transitions are acknowledged, scoped and epoch-fenced; paused preparation persists through worker restart. Resume requires a current server admission. Owner pages, public assets and durable drafts are retained.
- Both hosted browser and native reentry use a one-use document URL with no offline fallback. The marker is removed only after a fresh document mounts.
- Preparation checks existing cookies before waiting for a shared lock, bounds the entire wait and verifies cookies after POST. Unsupported clients are rejected before occupying an ID; uncertain enrollment requires explicit retry with the original device proof. Read timeouts do not abandon POS mutations.
- The native device-read mapping preserves current-scope validation, returns a boolean only and leaves existing POST/native clients compatible.
- Owner Portable ID RPCs have a 12-second deadline and preserve the caller's request UUID. An uncertain response never claims success or automatically resubmits. Capturing old notification channels and delivering the post-commit signal are bounded separately; a notification delay cannot turn a confirmed revocation into a failed result. A late capture is discarded. The SQL replay test proves that retrying a committed-but-lost sign-out cannot revoke a newer session.
- A confirmed revocation is persisted by exact ID scope and enrollment generation before writer retirement. Cold offline boot and Activity reveal cannot readmit that generation. 503 and update-required responses never create a permanent denial. Worker preparation binds the ID enrollment separately from the global device generation and requires a denial-aware client. G1 tombstones survive worker restart without clearing G2, Owner pages, assets or financial drafts. Staff-admission responses are returned unchanged. When an old worker cannot update, legacy HTML is invalidated only with exact scope/enrollment evidence, including JSON-only Flight-props parsing; that fallback never overwrites shared metadata.

## Verification and limits

Evidence is in `artifacts/portable-session-recovery-20261208/`; exact commands, hashes and logs are frozen with the release preparation. Counts below are per suite and overlap; they are not a unique grand total.

| Check | Result |
| --- | --- |
| Actual Guard/Bridge/Boundary/window/draft lifecycle, generation recovery, native composition and registration aggregate | 41/41 |
| Unchanged Owner browser-window handoff | 1/1 |
| Composed Chromium Owner/login/reset/pairing journeys and modern API/SQL acceptance | 9/9 |
| Same seven composed journeys on desktop WebKit | 7/7 |
| Actual packaged Portable workspace, native storage, Guard, provider and draft composition | 5/5; first four fail on the previous candidate source |
| Owner action permissions, bounded RPC/notification waits and actual SQL lost-response replay | 11/11 |
| Contract, security, native transport, signatures and existing business-handler regressions | 89/89 |
| Known-denial cold boot/Activity/native admission and unaffected-generation checks | 29/29 scoped aggregate |
| Worker/helper denial binding, restart, old-worker migration and fresh reentry | 34/34 |
| Preparation, real-worker cache reentry, native GET adapter, terminal enrollment-loss and recovery regressions | 45/45 |
| Existing Windows desktop runtime regressions | 31/31 |
| Actual MobileSafari on the dedicated iPad Simulator: production preparation/cache helper/worker | 14/14 |
| Full application bundle targeting Safari 16 | Passed; no unsupported pinned actions |
| Production Next build, TypeScript and scoped lint | Passed; final assembled-source build recorded separately |

The composed harness uses real components, action code, cookie boundaries and PostgreSQL functions in isolated PGlite. Its editor drives the actual draft lifecycle; it does not perform a real financial checkout. Full boundary documentation is in `tests/helpers/portable-reset-composed-boundaries.md`.

Windows Playwright WebKit fails offline navigation even with an independent cache-only service-worker control. That environment limitation is recorded, not hidden by skipping assertions. Chromium and actual MobileSafari provider-503 checks exercise the worker fallback separately.

The older `portable-paired-checkin.ui` fixture lacks modern admission and fails before UI at its synthetic staff grant; it is not counted as accepted. Modern composed/API/SQL customer journeys retain real admission and check-in assertions. Five stale mock bindings in the older hardening-runtime suite were repaired without removing any assertions; all 13 cases pass.

The unlocked physical iPad reports iPadOS 17.7.11 and installed Reylumi 1.0.1 build 106. Previously verified TestFlight build 112 has newer packaged source. Web publication cannot replace the app's bundled JavaScript. Native distribution, installed-build acceptance, physical Safari and physical Home Screen storage partitions remain distinct evidence categories. No production app replacement, real ID mutation or financial transaction is part of fixture QA.

## Release boundaries

Preserve the exact live archive and overlay only this Portable runtime patch. Keep Windows 0.7.10 download metadata and unrelated shipped source. Record candidate source hashes, verify the alias immediately before promotion and verify live source afterward. The scoped patch requires a new iOS bundle for the packaged app. Do not mark a channel published based only on a local build, CI dispatch or an upload request.
