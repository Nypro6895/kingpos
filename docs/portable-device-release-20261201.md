# Portable device connection release — 2026-12-01

Scope: Owner Device Settings clarity, registered Portable POS ID ownership, Customer code pairing, registration-bound offline recovery and safe same-browser window handoff. POS calculations and business workflows are unchanged.

## Implementation

Settings separates enabled POS IDs, registered browser/app environments and paired Customer screens. Last contact is historical, not an online indicator. Owner release moves an ID registration; it is not a local window reset. Customer pairing has explicit Add/Replace/Remove controls and one interactive screen, with per-document leases.

Window access now asks for presence rather than asserting another active window from a held lock alone. Owner's hidden retained checkout releases ownership only after its original busy operation finishes and its cart is saved. Handoff pauses/unmounts the previous writer before release; unknown or unsaved locks are never stolen. A restored page reacquires before exposing its desk.

The original screenshot matches production's old retry-only window guard. The new behavior has component/browser regression coverage; this does not establish physical Safari/iPad acceptance.

## Source and verification

- Captured web baseline: `dpl_3hFGcGso1kruerR2pW7NU1qvKAom`, exact runtime commit `34b91378719ced76cf0a2e34655b65654bb2f6c8`.
- Integrated web runtime source: `a907c5a7eb09e89f07cd5f328ce81cc62f168ab8`. Later `fda6e8d` only aligns two test assertions with the new labels; it has no runtime delta.
- Candidate stage preserves 4,472 unrelated baseline files byte for byte, overlays only the explicit 59-path connection patch, and retains the prior upload ignore rules. Actual uploaded source files are independently hashed against the stage.
- 55 integrated application/SQL/browser tests and 19 desktop tests passed. Next webpack production build and TypeScript passed. ESLint has zero errors and one inherited unused-disable warning.
- Migration validated against the actual production schema in a rolled-back transaction before application. The apply script checks original function hashes and migration absence, commits schema plus ledger atomically, and must not be blindly retried.
- Detailed evidence: `artifacts/portable-devices-release/`. Initial two navigation test timeouts were stale UI label assertions; the final full suite with corrected assertions passed.

## Compatibility and acceptance

The database starts in `prepare`, retaining legacy access only for never-enrolled IDs. Registered or revoked IDs cannot regain static credentials. Global enforcement is deliberately not enabled: compatible binary installation, offline-work review and real-device acceptance must be verified before service-only activation. This preserves the existing staged safety gate rather than falsely attesting readiness.

Windows packaging preserves the published 0.7.8 online installer policy and adds authority-aware storage. iOS integrates from actual uploaded 1.0.1(110) source `5d9aa892d83c6a5e7921d03fe624d089ce6939b5`, preserving its native features and marketing version. Existing Android bridges do not support authority metadata; the native source retains the protocol gate before migration so old binaries do not silently lose operation fields. No Android release is claimed.

Physical-device acceptance is still separate from CI, source verification, publication and TestFlight availability. No production tickets, payments, messages or customer actions were created for QA.

Final deployment IDs, database evidence, binary versions and exact published event IDs are recorded in the immutable release journal and the final handoff artifact.

## Legacy-session admission follow-up

Postflight review found that a valid never-enrolled legacy session could enter the modern UI in prepare mode, then create new queued work without the authority required to send it. The queue retained the data; it did not silently upload or erase it. Runtime commit `440635938cb8eea3d2227bd110f140e05251e724` adds a boundary before modern hosted/native writable providers mount. It asks the user to complete registration with the same POS ID, preserves cookies and saved work, and leaves old-client backend compatibility unchanged. The direct staff form avoids a remembered Customer role hiding the registration step.

Two additional regression tests cover missing/partial authority, successful registered admission and untouched offline storage. Both changed UI files pass ESLint; the production build/TypeScript and the authority runtime tests pass. The initial native CI run was cancelled before upload so the corrected source could be tested and uploaded instead; no publication is claimed for that cancelled source.

## Final verified publication

- Web: `https://reylumi.com`, deployment `dpl_2Hk8RyBRujsiEUbwXMwAk3XgAMry`, runtime source `440635938cb8eea3d2227bd110f140e05251e724`. All 4,523 actual uploaded files matched the frozen stage; login/auth redirects, device preflight and the Windows feed were verified after promotion.
- Database: migration `20261130190000` committed once with preimage/ledger guards. Policy remains `prepare`; global enforcement was not activated.
- Windows: 0.7.9, published GitHub release `windows-v0.7.9`, source `f26a3e0361fd51113545c1794f0e169a3e57032e`. Installer and update-feed hashes/sizes verified. Existing online/unsigned installer policy preserved.
- iOS: **TestFlight 1.0.1 (111)**, source `ce87b87f8e355f9459799eeaf5cb75cd3403d880`, upload run `46686658449`. All 283 native tests passed; source/archive/bundle hashes matched. Apple reported VALID / IN_BETA_TESTING. GET-only availability run `46691795734` confirmed both existing internal groups have build 111. No new testers/groups/invitations or App Store publication.
- Local verification totals: 57 application/SQL/browser cases plus 19 desktop cases, and 283 native XCTest cases. Native source verification covered 4,603 release-source files, 90 native/test files and 378 signed bundle resources.

For Home Screen use, reopen while connected to receive the web update. If the registration notice appears, enter the same POS ID/passcode and a device name. Do not clear Safari/app storage: retained offline work is reviewed after registration. Native users need the compatible binary. Physical iPad/Safari/Home Screen and owner-device installation acceptance were not performed by CI and are not claimed.
