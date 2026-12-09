# Portable ID name reuse

Deleting a Portable ID releases its login name. Creating the same name, including with the same passcode, creates a separate key UUID, enrollment, station and draft scope. A non-deleted ID still owns its normalized name even when inactive or permanently locked.

The forward migration replaces the global name index with a unique index limited to `pair_deleted_at IS NULL`. Three live-name lookups exclude deleted records. Historical keys, names, labels and business rows stay unchanged; no historical row is deleted, renamed or transferred.

Old create-request receipts cannot report a deleted identity as newly created. Retained Customer request receipts reject an old request UUID after revocation or name reuse. POS bearer signatures, draft tokens and recovery remain scoped to the original key UUID.

On a definitive Customer 401, the client retires only that exact failed request. Its next explicit attempt gets a fresh request UUID and secret. Unknown responses retain the original request for safe retry. Conditional cleanup uses the existing Web Lock and cannot remove a newer attempt from another tab; no automatic resubmission is added.

Verification: SQL 30/30, client Chromium 23/23, focused WebKit 5/5, composed Owner/server/staff integration 22/22, TypeScript and scoped lint. Counts overlap. SQL fixture tests do not constitute hosted concurrency acceptance. Release preparation records the assembled production build, frozen source, applied migration and native bundle separately.

The preceding physical Safari test on iPadOS 17.7.11 confirmed Owner sign-out of QA ID A fenced the open POS, then the user explicitly signed in again and POS opened without a visible loading or another-window block. It used the current PIN. It did not establish new-PIN, deleted-name reuse, Home Screen or native-build acceptance. No financial operation or credential capture was used.
