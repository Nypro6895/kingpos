# Portable device connection hardening

Implementation date: 2026-11-30 (America/Chicago). No deployment, production database mutation, push, Windows packaging, iOS archive or upload was performed.

Worktree: `C:\Reylumi-worktrees\portable-device-connections-20261130`, branch `feat/portable-device-connections-20261130`. This follow-up revises the implementation in `53b18e6` / journal `38ad91a`. It supersedes the rollout instructions in the original handoff, not unrelated shipped source. Completion source commit and frozen hashes are recorded in the completion journal for `portable-device-connections-hardening`.

## Resulting connection behavior

- One POS ID binds one registered browser/app environment. Safari, a Home Screen installation and a native app may be separate environments, even on one iPad. This is not physical hardware identification. Owner can name and release the registration; a second environment cannot silently take it over. Owner app access remains separate.
- Identity cookies are prepared before enrollment, avoiding a stranded registration if the login response is lost. The native gateway preserves both identity cookies without exposing them in JSON.
- Customer pairing persists a request identity and secret before submission. Retrying a lost response returns the same grant, including after the single-use code has been consumed. A removed grant cannot be restored by replaying that request. Duplicate screen names require explicit replacement; replacement does not disconnect the old screen until the replacement code is redeemed.
- Multiple Customer grants remain supported, with one interactive grant. That grant also permits only one active document lease. A copied tab starts read only; hiding/closing the active document releases its lease, and an abandoned lease expires after 30 seconds. The server checks the lease before Customer mutations.
- Removing a screen rotates its stream generation. Staff and remaining screens reconcile their topic/generation, including when a notification is lost. Customer admission refreshes every 10 seconds. Notification failure does not report a committed removal as failed.
- Window handoff gives busy, storage-failure and no-response results. It checkpoints recovery before releasing ownership; delayed expired requests cannot evict a resumed writer. This does not change Owner window behavior.
- Owner's device list refreshes on focus and every 30 seconds without overwriting edited names. Pairing rate limits count failed guesses rather than successful installations. Stream verification uses calibrated server time to tolerate device clock skew while checking expiry.

## Offline work and business boundaries

New queued operations and draft heads carry the original registration generation and device. Old/missing/mismatched authority requires an explicit review before upload. A short-lived server proof binds the original operation ID, scope and exact payload to the current registration. Changing the data invalidates that proof. Review never bypasses an existing receipt version conflict.

Retired draft-token mappings are private and limited to the original ID, device and counter. Legacy draft imports preserve source copies and original request IDs; multiple candidates require a choice. Interrupted archival is resumable. A registration change within a retained view reinitializes its draft authority and requires review of retained work. An acknowledged retained cart can be reviewed locally without sending another operation.

Existing financial calculations, receipt/ticket payloads, tip and attendance semantics, turn calculations, operation IDs, idempotency and receipt conflict checks are preserved. The POS desk additions expose recovery state and admission metadata; they do not alter checkout calculations. Windows and Swift durable stores accept the new authority metadata and keep original payload/origin immutable.

## Local verification

- 54 application/SQL/browser tests passed: `artifacts/portable-connections-hardening/all-tests-FINAL.log`.
- 19 Windows tests passed, including actual SQLite vault authority preservation: `artifacts/portable-connections-hardening/windows-tests-FINAL.log`.
- ESLint on changed TypeScript/TSX passed: `artifacts/portable-connections-hardening/lint-FINAL.log`.
- Next production webpack build, TypeScript and static generation passed: `artifacts/portable-connections-hardening/build-FINAL.log`. Webpack emitted cache serialization performance warnings.
- Git whitespace check passed using the checkout's CRLF convention.

SQL tests execute the actual workstation migration and revised connection migration in PGlite against synthetic owning-schema/auth fixtures. Browser tests run actual changed components/hooks with isolated transports. These do not establish current production-schema acceptance, a real Supabase Realtime session, Safari/Home Screen storage behavior or physical-device acceptance. A previous full local app server attempt was rejected by automatic approval review with only `blocked by policy`; it was not bypassed. Isolated test fixtures were used instead.

Swift XCTest coverage was added but could not run on this Windows host without Xcode/Swift tooling. No iOS compile/archive was performed. Native iOS changes and bundled bridge/Windows changes require new compatible binaries at release time; old iOS bridge protocol is detected before migrating/writing its local operations, with an update-required message.

## Integration and eventual rollout

The completion status is `needs-integration`, not release-ready. Keep this work unpublished until explicitly authorized. The release coordinator must reconcile against the exact then-current production/native baseline and verify actual database migration history.

`supabase/migrations/20261130190000_portable_device_connections.sql` was revised in place because this chat has not shipped the original. **If any other environment has already applied the original, create a forward migration from its actual schema; do not rerun this file or assume the filename means these revisions are installed.**

The revised migration starts in `prepare`. Only never-enrolled legacy IDs retain legacy compatibility there; an enrolled or revoked registration never regains static-signature access. Install and validate matching server/web code, package compatible Windows/iOS clients, verify migration against the real owning schema, and review pending offline drafts before enforcement. The service-only activation RPC requires protocol 2 plus explicit Windows-ready, offline-reviewed and iOS-ready attestations; these flags are assertions by the release coordinator, not automatic proof of readiness. Do not set them merely to bypass the gate. Test login/reopen, Safari versus Home Screen, pairing retry, two Customer documents, revocation/reconnect, offline recovery and same-device re-registration on real clients before activation.

No rollback should erase retained draft/operation data or restore revoked static credentials. Preserve private token mappings and source recovery copies until recovery/retention requirements are resolved.
