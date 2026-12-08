# Portable reset/login composed acceptance

Run from the exact source worktree:

    node --test tests/portable-reset-composed.browser.test.mjs

The seven journeys exercise actual browser components together, rather than testing only dispatching events against an isolated guard:

1. Fresh ID/PIN0012 login, actual preparation cookie GET/POST/GET, actual Owner-created SQL identity; a true same-session duplicate cannot mount the desk.
2. Owner PIN reset while an old same-origin tab keeps its draft and lock. Old PIN fails; new PIN opens a new generation. The old tab stays fenced, retained same-ID draft needs review, stale POST rejects, and an Owner lost-response replay cannot revoke the fresh generation.
3. Delete ID, create a different ID, and re-login while the original and an isolated context with copied old cookies/localStorage remain open. New ID gets an empty draft; offline old context is fenced on return. Owner signout permits the copied context to login again.
4. A deliberately frozen prepared-HTML bootstrap is loaded under fresh shared cookies. Its old generation cannot mount the editor or adopt the new authority. Explicit reentry obtains a fresh document and the genuine current-generation duplicate is correctly blocked.
5. Actual Customer entry, pairing API/SQL, display and transport become interactive, complete actual phone/profile/service-selection UI and canonical actions, disconnect on Owner change, then accept the current PIN after POS re-login.
6. A real unresolved browser admission request in an old tab does not stall new-ID login. Releasing the network response fences the old view while the new session remains usable.

7. Actual Owner PortablePairSettings buttons create an ID, confirm Sign out ID while POS/Customer are open, change passcode, delete, then create a replacement. Each call crosses the original managePortablePairAction unchanged into real authenticated PGlite RPC. Old SQL admission becomes null; old UI fences; fresh login on the same browser succeeds without a stale-window conflict. A direct attempt carrying only Portable credentials is rejected before any Owner RPC.

The Owner session/context and settings-target scope are explicit fixture boundaries. Permission calls query the fixture SQL permission function, per-key ownership uses an authenticated SQL relation lookup, and manage_portable_id enforces its own real SQL Owner/role checks. The whole original Owner action module is bundled unchanged; browser server-action transport is a local HTTP adapter. Next revalidation and outbound connection notifications are recorded external boundaries. UI fencing is observed through real admission/transport checks, not a fabricated signout event.

`/__composed/manifest` records the actual source bindings, critical source SHA256 hashes, frozen-lifecycle revision if supplied, and all test boundaries. Existing helper defaults remain unchanged. The composed harness imports the actual login form/entry, PortableSessionBoundary, Provider, Guard, Bridge, SingleWorkspaceWindow, usePortableDraft, recovery UI and Customer display/transport. The actual async Layout auth branch executes server-side; only its unrelated shell/catalog dependencies are stubbed. Selected auth declarations are AST-extracted unchanged and bound to real Portable RPC/PGlite, request-scoped cookies and actual workstation server functions. Login and forget are carried over local HTTP instead of the Next server-action protocol.

Limitations: this is composed browser/SQL QA. It does not run Next RSC hydration, service-worker cache lifecycle, native storage, physical Safari or an installed iPad Home Screen. A focused editor drives the actual draft lifecycle; the complete PosDesk and real checkout are outside this harness. Auth/catalog owning-table prerequisites are fixture data; the uninstalled rewards display is an explicit null catalog boundary. Draft sync records authority-fenced attempts and deliberately returns a retry; it does not accept financial writes. Existing API/SQL phone/services/tip journeys retain their own assertions. Browser storageState clones cookies/localStorage; it does not clone IndexedDB or reproduce Safari cookie-sharing policy.

A scoped red comparison can freeze the seven existing critical lifecycle modules at the shipped source while leaving the modern harness/auth/SQL current:

    $env:COMPOSED_BASELINE_UI='360c19'
    node --test --test-name-pattern 'PIN reset' tests/portable-reset-composed.browser.test.mjs
    Remove-Item Env:COMPOSED_BASELINE_UI

This comparison is intentionally a critical-lifecycle regression reproduction, not a complete historical release acceptance. The source manifest identifies exactly what was frozen. Never use its result as a Safari, native or production claim.

Known legacy fixture gap: `tests/portable-paired-checkin.ui.test.mjs` still starts with the synthetic `workstationFixture()` auth signature and no modern `get_portable_device_admission` adapter. In the current source its nine cases fail before reaching Customer UI, at initial staff create (line22), with503 `Could not confirm this device registration.` These tests also retain obsolete staff code/pair enrollment. This suite leaves them unchanged and reports the gap rather than bypassing modern admission. Modern API/SQL and the new composed Customer flow use `pairFlowFixture()` and real enrollment.

Final source binding: the actual Layout import of PortableSessionBoundary is explicitly excluded from unrelated shell stubs. The harness extracts that actual Layout element's scope/generation/device props and mounts the real boundary around the client Provider/Guard/Bridge/Window/Draft composition. Its shared lifecycle library is bundled unchanged. The manifest reports sessionBoundaryHash separately from the optional seven-module historical freeze.
