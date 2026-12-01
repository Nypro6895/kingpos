# Portable device connections — implementation handoff

Follow-up: [connection hardening and revised staged rollout](portable-device-connections-hardening-20261130.md). Its rollout instructions replace the original migration/cutover paragraph below; this original note remains a historical record of the initial implementation.

Date: 2026-11-30 (America/Chicago). Implementation only; no deployment, production database changes, Windows upload or iOS upload.

## Source and scope

Worktree: `C:\Reylumi-worktrees\portable-device-connections-20261130`.
Branch: `feat/portable-device-connections-20261130`.
Base: `9ec1107`, the recorded reviewed-release source. A deployment coordinator must capture the then-current production alias and reconcile this patch with that exact source before publishing.

Only Portable device admission, window ownership, pairing and Owner connection management change. Existing checkout, financial calculations, ticket submission, tip callbacks, turns and offline operation IDs are retained. The shared window component enables handoff only for `portable-pos`; Owner workspace ownership is unchanged. POS desk changes add a connection handoff guard only.

## Implemented behavior

- A POS ID permits one registered browser/app environment. Successful login binds a random device secret and device UUID. A second environment with correct credentials receives a named-device conflict; it cannot evict the current device. Safari and Home Screen are treated as potentially independent environments, not identified as physical hardware.
- Device credentials and the remembered role survive reopening. Signing in again on the registered environment remains possible after Lock. Owner release revokes the old server signature; re-enrollment creates a new generation so an old signature cannot resurrect.
- Login automatically creates the first counter or binds the existing one before checkout. Existing multi-counter IDs require an explicit Owner choice. Existing draft rows are retained during transfer; no cart/ticket deletion is performed. IDs created in Owner Settings require a counter/device name.
- Owner Settings shows the registered device, last contact, connected Customer names and permissions. Owner can rename/release a device or remove a Customer grant. Authorization is checked server-side against salon management permission.
- A same-environment Portable window can request handoff using Web Locks and BroadcastChannel. The previous writer checkpoints local recovery and refuses handoff during busy operations or storage failure. Its operational subtree unmounts before releasing the lock. If local durable recovery is unavailable, an unfinished cart blocks handoff. This is a local window mechanism, not an inter-device eviction mechanism.
- A POS issues an eight-digit, single-use connection code valid for five minutes. Customer enrollment is separate from employee credentials. Existing pairing attempt limits remain enforced.
- Multiple named Customers may enroll. The first becomes interactive; additional screens are view only. Staff explicitly transfers interactive permission. Both server commands and Customer UI enforce view-only access.
- Removing a Customer deletes its credential grant and rotates the private stream. Remaining screens reconnect to the new generation. A removed screen must enter a new code. Permission/admission reconciliation occurs every ten seconds and on normal reconnect; network errors do not silently enroll a screen again. Lightweight admission polling does not repeatedly load the catalog and receipt.
- Windows Customer windows now enter the enrollment route rather than receiving a draft token. The existing IPC method shape is retained, but its draft token no longer grants access to the Customer window. Windows navigation policy rejects legacy bearer URLs and employee routes for that window.

## Migration and rollout requirements

Migration: `supabase/migrations/20261130190000_portable_device_connections.sql`.

It adds protected enrollment, counter-choice and Customer-grant tables; retains existing Customer enrollment; replaces the old static Portable signature with a revocable device signature; and wraps the existing workstation command state machine. New grants are server-only except authenticated Owner management and the credential-checked enrollment RPC. Existing POS data is not deleted.

Existing Portable employee sessions need one fresh login after the authority migration. The old login endpoint explicitly refuses obsolete clients. Deploy the migration together with the corresponding web/native source; do not independently enable the database changes against an older web release. Windows requires a newly packaged compatible update before this rollout is complete. Assess the currently uploaded iOS bundled source and regenerate its bundle/build if required by the release policy; no physical iPad or native-binary acceptance is established here.

Release does not transfer an offline queue from one physical device to another. Pending receipts remain on the original device and are never silently submitted with a retired session. Review existing pending offline work before enabling the authority switch; the local fixture does not establish acceptance of a production queue upgrade.

## Verification

Evidence is under `artifacts/portable-device-connections/` in the owning worktree.

- `build-final-source.log`: full production build and TypeScript passed on the final product source.
- `all-tests.log`: 29 passing tests covering database authority, pairing, revocation, retained draft identity, signatures, enrolled Customer result sanitation, legacy RPC grants, native device-manager navigation and paired recovery.
- `window-tests.log`: real headless-browser test of independent environments, busy/storage-failure refusal, checkpointed handoff, reverse handoff, and unchanged Owner behavior.
- `windows-tests.log`: 18 passing Windows tests including enrollment-route navigation policy, updater and atomic web-generation regression coverage.
- `lint-final.log`: no errors; the remaining unused-disable warning belongs to the existing Owner Settings page.
- Diff whitespace checked with `core.whitespace=cr-at-eol` because the baseline stores CRLF files.

Database tests execute the new SQL on a disposable PGlite database plus the actual prior workstation migration. Owning tables, legacy sign-in and permission context are synthetic fixtures. They do not prove migration acceptance against the complete current production schema or provider permissions.

Starting a local production QA server was rejected by automatic approval review with only `blocked by policy`; no detailed reason was returned. No bypass was attempted. Browser verification therefore uses isolated component fixtures, not a fully connected app or physical iPad.

The completion journal is `needs-integration`: frozen implementation and local checks are available, while current-production schema acceptance, coordinated publication, compatible Windows packaging and native/physical acceptance remain release work.
