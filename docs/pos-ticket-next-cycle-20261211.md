# POS consecutive ticket lifecycle — 2026-12-11

Source baseline: `7063c724e4f90e43f30b219d5b949127879eb01d` in the isolated `pos-ticket-next-cycle-20261211` worktree. Implementation only; no publication or production-data access.

## Defect and boundary

Ordinary confirmed Submit cleared the visible React draft without retiring `localCartId` or `receiptRequestRef`. A subsequent Waiting Start used that completed shared draft ID; the existing SQL terminal guard correctly rejected it before examining the new visit. The error did not establish that the new waiting customer had a receipt. The actual-component regression reproduces this on the unmodified baseline.

Confirmed completion now calls one `clearSubmittedDraft` boundary for ordinary Submit, confirmed Gift checkout, finalized held tickets, and a durably stored offline receipt operation. It checkpoints the same existing recovery hook, synchronously empties local recovery/display-payload refs, starts a new cart identity and clears the old request/tip identity. Completed customer-display previews and already-committed offline receipt operations are retained. The already-closed held-ticket archive path also releases its old receipt-request identity.

Pending, rejected, and unknown/lost responses keep their request and work for the same retry. A completed/cancelled server ticket is never reopened, deleted or assigned a new financial identity. Existing revision, receipt-link, authorization, permission, pairing, and terminal-state guards remain unchanged.

## Impact and safety

- Product file: `app/pos/pos-desk-client.tsx`; shared POS renderer on Windows, portable browsers and iPad. Nonlocal online POS also starts a fresh receipt request after confirmed success.
- No UI style, layout, services, catalog, staff-turn formulas, tax, discount, tip, Gift/Rewards calculations or receipt input construction changes.
- No SQL, schema, RPC/server-action contract, access/session policy, native bridge, migration, environment or dependency changes.
- Existing server rows, receipt history, saved drafts and customer data remain intact. QA uses only isolated synthetic data; provider traffic and real transactions are excluded.
- Storage completion uses the existing acknowledged-draft checkpoint. A financial success remains a success; this patch does not retry a settled receipt because a subsequent local/display read fails.

## Verification

Working event: `0dabe939-5518-47c3-9b7a-17092a428d17`.

Evidence root: `artifacts/pos-ticket-next-cycle-20261211`.

- Baseline red reproduction pins the unmodified component to `7063c724`; A completes and the next Waiting save incorrectly reuses A's completed shared ID.
- Production Next build passed (576 offline assets), TypeScript passed, scoped lint zero errors/warnings. Exact-lock dependency SHA256: `d98355298310f6030cd21a25592c58c570e250a4560a1d0895b549eca05b337b`.
- 45 domain/RPC/protocol regressions and 22 composed renderer/Owner/Saved regressions passed, no skips.
- Corrected actual-Adaptive regression fixture: Chromium 20 passed and WebKit 20 passed; one pre-existing optional screenshot-only case skipped per engine. Covers ordinary A → Waiting B → Save/reopen → Submit, next customer search, duplicate/deferred/rejected submits and a lost success acknowledgement. `browser-test-verification.json` records the exact product/test hashes and historical fixture boundary.
- Actual Two presentation branch: four further A/B runs passed on Chromium/WebKit at 1184×613 and 1024×768, using the real preference/event, native amount input and actual Two CSS. See `two-layout-verification.json`.
- Isolated Windows Electron 44.4.5: four flows passed with actual desktop source/preload and new profiles. Two distinct receipts for A/B, same request retained for retries, one settlement for a lost response. Owned processes/server stopped; the installed app's process identities were unchanged. See `windows-independent/acceptance-summary.json`.
- Physical iPad 6 / iPadOS 17.7.11: both Safari and the existing QA Home Screen app completed A65 → B25 → Save/reopen → Submit; distinct IDs, both terminal receipt links retained, empty post-submit checkpoint. Real app build118/PID39991 and real tabs/data remained untouched. See `physical-qa/core-run-f6333d06/physical-core-proof.json` and its verified 92-file evidence manifest.
- The original physical fixture omitted the Adaptive wrapper. Its first-touch Save/layout observation remains unchanged in the historical proof. The tracked regression fixture now uses the actual wrapper and was rerun successfully on both engines. A separate frozen `884a2250…` diagnostic with the actual wrapper and DOM pointer/focus/viewport/geometry telemetry passed first-touch Save on **both physical Safari and Home Screen**: one pointer/touch/click sequence targeted Save, one save call beyond the active seed changed B25 to saved revision2, and the current receipt cleared. See `physical-qa/coordinate-save-probe/safari-before-coordinate.json`, `safari-after-coordinate.json`, and the corresponding `homescreen-*` files. No product Save/pointer handler was changed based on the nonrepresentative fixture observation; this does not establish a universal cause for that earlier trace.
- Twelve financial, API, SQL, draft/outbox and operation source files are byte-identical to the baseline; the ordinary receipt input construction is also identical. See `business-preservation.json`.

These are synthetic UI/transport tests plus separate domain/RPC regressions. They do not certify a live production transaction, payment processor, authenticated hosted route, Windows DPAPI/SQLite fault recovery or native iOS financial durability. No such data or provider was modified by QA. No layout/style acceptance is inferred from the isolated lifecycle fixture.

No deploy. No push. No production migration.
