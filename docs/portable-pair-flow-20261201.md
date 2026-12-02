# Portable ID session management

Implementation only. The Owner approved the ID/session contract after the Claude audit. No deployment, production SQL, real ID reset, native upload or remote push is part of this change.

## One ID, current sessions, Owner control

Owner creates an ID with exactly two fields: ID and four-digit passcode (leading zeros retained). One ID serves one POS session and one Customer screen. Owner account access is separate. A new pair uses another ID.

The ID is not assigned permanently to hardware or to Browser/Windows categories. Any iPad, browser or Windows environment may sign in when the applicable session slot is available. An occupied POS slot returns a clear instruction to use the Owner app to sign out the ID or create another ID. Resuming the same valid session and retrying a lost response do not create another session or retire the current one.

All ID administration is in the Owner app. The shared Settings screen has one list and three actions per ID:

| Owner action | Effect |
| --- | --- |
| Sign out ID | Revoke every POS/Customer session of that ID on all platforms; free the slot; retain the passcode. |
| Change passcode | Require a different four-digit code; revoke every old session; old code no longer signs in. |
| Delete ID | Warn about loss of unsynced work, then confirm; revoke the ID and its sessions. Synced ticket/history rows remain. |

A logout retaining the code cannot exclude someone who still knows that code. When the code is compromised, change it to a different code or delete the ID. Knowing an ID/PIN never grants Owner management permission.

Portable clients only sign in and use POS/Customer functions. They have no ID logout, Lock POS, management or takeover button. Cached Portable logout/unpair/management endpoints reject the operation. Local presence/window-lease cleanup is not ID logout and does not free the authenticated ID slot.

## Revocation and recovery

The new forward migration is `20261201230000_portable_id_sessions.sql`, after the three previous unpublished pair migrations. It removes platform policy from the public management/enrollment path, while retaining prior migration history and required technical recovery components.

`manage_portable_id(action,salon,key,access_id,passcode,request)` is authenticated, salon-bound and permission-checked. Every mutation requires a caller-stable UUID. A private owner/salon/action/payload-bound receipt makes a lost-response retry return the current summary without revoking a newer session. PINs are not stored as receipt plaintext, persisted in client storage or logged.

Revocation fences enrolled and legacy static staff authority; removes Customer grants, receipts, codes and window leases; rotates private topics and the authority generation. Old public draft bearer tokens of this ID's explicitly owned workstation/mapped drafts are retired. Draft IDs, financial values, operation IDs, capabilities and synced ticket history remain unchanged. Retired token aliases stay private and scoped to their original ID and origin proof; they do not keep an old public URL valid.

A successful login clears the old staff-workstation cookie whenever the key OR authority signature changes. A retry of the same valid authority keeps its selected counter. This prevents a same-ID/new-passcode login from trying to bind with a revoked old writer. Technical session secrets remain internal authentication/replay protection, not immutable hardware registration.

Portable UI and browser draft writer locks include the ID and enrollment generation. A revoked old tab cannot hold the next generation's lock. Duplicate windows of the same session still permit only one writer, without an automatic takeover. Owner POS window behavior is unchanged.

Durable native and desktop draft slots also include the enrollment generation. A suspended iPad scene may still own its old native writer, so a new session opens a separate slot rather than stealing that writer. Existing scoped pointers and metadata preserve known old slots and acknowledgement lineage; original bytes and operation proofs remain intact. Explicit review is still required before replay, and a new ID never imports another ID's saved work. The Swift registry and bridge permission model are unchanged.

Customer transport retains the station/generation with which it opened. Refreshes, commands, intents and document leases carry that expectation. The server rejects mismatches and cached commands without the new expectation; async reads/actions revalidate before returning private results. A fresh initial read may establish the current session, but old Customer commands cannot silently inherit replacement cookies. Cached old bundles may require reload/update; this is a safe compatibility gate, not an additional registration flow.

Staff receipt transport is fenced by its original ID and enrollment UUID, seeded by the Portable workspace. It does not freeze the workstation's numeric stream generation: legitimate Customer pairing may rotate that topic during a shift. Old staff previews/heartbeats/acknowledgments cannot publish through replacement cookies after another window signs in. This changes authority plumbing only; ticket calculations and durable callbacks remain canonical.

The server revokes rights immediately. An offline/suspended machine learns when it reconnects or resumes; already accepted operations can finish. Existing offline POS behavior is not replaced. Original scoped work remains isolated; it is never transferred automatically to another ID. Recovery still requires the existing version, source and duplicate-submission checks.

## Legacy IDs and PIN lock policy

Changing a legacy ID's PIN performs the warned one-time transition into the pair model. Signout also disconnects ambiguous legacy counters. A valid stored primary choice is retained; without a choice, multiple counters are retired from active binding and a fresh binding is used. No oldest/most-recent counter is guessed, no carts are merged and no history rows are deleted. There is no permanent Reset/classification workflow. Old non-four-digit PINs need the Owner's one-time passcode change for the four-digit entry screen.

Five wrong codes lock new sign-ins for 15 minutes and notify the account's active Owners in-app. Attempts during cooldown do not advance the counter. After cooldown, a second five-failure round permanently disables the ID and revokes its sessions; Owner must delete/create an ID. Ordinary successful authentication retains the existing first-strike policy. An Owner passcode change before permanent lock starts a new ID lock cycle and clears that ID's temporary lock/attempts. Shared network anti-abuse limits are not reset for unrelated IDs. Permanent lock cannot be bypassed by changing the code or toggling active state.

The earlier Browser-only bulk/classification UI is removed. This change implements per-ID management; it does not invent a new platform grouping or silently run a bulk operation. Multi-ID scope remains separate from the approved per-ID flow.

## Validation and release boundary

Focused checks cover Owner authorization/salon isolation, exact PIN entry, mutation replay, every-platform/legacy revocation, stale writer cookies, Customer snapshot fences, real Settings renderers, no client management/takeover, window locks, scoped recovery and preserved business state. Logs and frozen-source hashes are recorded under `artifacts/portable-id-owner-contract` and the completion journal.

Native integration uses `C:\Reylumi-worktrees\portable-pair-flow-native-20261201` with its platform-specific actions/bridges preserved. The native command bridge forwards Customer expectations and keeps the existing scope guard. Bundled Owner UI/client changes require a compatible native build at release; local TypeScript/bundle verification does not publish or install it. Windows loads the Portable web flow; no Windows installer was published by this task.

PGlite and isolated Chromium/API fixtures are local evidence. They do not establish PostgreSQL production concurrency, physical iPad Safari/Home Screen acceptance, native archive acceptance or current hosted behavior. Before release, integrate the frozen source into the then-current web/uploaded-native baselines, validate migrations on the owning schema, build/test the compatible native source and verify publication separately. Preserve unrelated shipped features and follow `docs/release-policy.txt`.
