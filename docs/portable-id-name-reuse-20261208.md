# Portable identity and browser screen lifecycle

Approved flow: an ID has one POS role and one Customer role. Owner creates IDs, changes the four-digit PIN, deletes IDs and signs out all sessions of an ID. A correct ID/PIN holder can explicitly confirm transferring an occupied role to this screen. Merely entering a valid PIN and seeing the confirmation does not revoke the previous screen. Transferring POS preserves Customer; transferring Customer preserves POS. No automatic inactivity, background, screen-lock or offline expiry is added.

A fresh browser/Home Screen document requires PIN admission even when authentication cookies remain. Admission exists only in the current document's memory and survives Activity retention and background/offline use. A server-issued handoff binds to one document and the exact role generation. A successful PIN action redirects with the handoff; an unconsumed handoff expires after 120 seconds, while a bound document does not expire for that reason.

An explicit own-screen sign-out checkpoints local work and waits for operations to finish. It releases only that role. Non-BFCache page exit attempts the same operation when safe. Browsers cannot reliably report force quit or distinguish it from an offline/background device, so missed exit never causes automatic expiry: the next valid PIN login offers explicit transfer. Old responses cannot clear newer shared cookies, and old role proofs cannot adopt replacement cookies.

For updated browser workers, new Portable document navigation requires network/PIN; it cannot fall back to old prepared HTML that lacks the PIN gate. The current open document keeps working offline. The packaged native and Windows durable/offline boot paths retain their existing behavior. An already-offline installation running an old worker must reconnect to receive this policy; new source cannot retroactively execute on that old installation. Only Portable prepared HTML is reset, without deleting drafts, Owner state or shared assets.

Staff transfer advances enrollment authority and retires old draft bearers, preserving draft payloads/history and operation IDs. Customer transfer advances its workstation stream generation. Private-channel rotation includes a bounded notification and a poll/read recovery path for the unchanged role when notification is missed. Owner revocation still fences both roles on the selected ID on every platform.

Deleting a Portable ID releases its login name. Creating the same name, including with the same passcode, creates a separate key UUID, enrollment, station and draft scope. A non-deleted ID still owns its normalized name even when inactive or permanently locked.

The forward migration replaces the global name index with a unique index limited to `pair_deleted_at IS NULL`. Three live-name lookups exclude deleted records. Historical keys, names, labels and business rows stay unchanged; no historical row is deleted, renamed or transferred.

Old create-request receipts cannot report a deleted identity as newly created. Retained Customer request receipts reject an old request UUID after revocation or name reuse. POS bearer signatures, draft tokens and recovery remain scoped to the original key UUID.

On a definitive Customer 401, the client retires only that exact failed request. Its next explicit attempt gets a fresh request UUID and secret. Unknown responses retain the original request for safe retry. Conditional cleanup uses the existing Web Lock and cannot remove a newer attempt from another tab; no automatic resubmission is added.

Verification evidence is stored in `artifacts/portable-id-name-reuse-20261208`. It covers actual PostgreSQL fixture execution, browser modules/forms, action/API contracts, role generation/replay, cache migration, TypeScript and scoped lint. Counts overlap. SQL fixture tests do not constitute hosted concurrency acceptance. Release preparation records the assembled production build, frozen source, applied migrations and native bundle separately. AST comparison verifies existing financial action bodies remain unchanged.

The preceding physical Safari test on iPadOS 17.7.11 confirmed Owner sign-out of QA ID A fenced the open POS, then the user explicitly signed in again and POS opened without a visible loading or another-window block. It used the current PIN. It did not establish new-PIN, deleted-name reuse, Home Screen or native-build acceptance. No financial operation or credential capture was used.
