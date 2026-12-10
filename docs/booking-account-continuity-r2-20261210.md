# Booking, account and visit continuity: completed review

This is an implementation-only change. Publication, production migration, live
provider delivery and native distribution are not performed by this task.

## Behavior and impact

| Area | Result and affected surfaces | Preserved behavior / existing data |
| --- | --- | --- |
| Guest booking and account | Optional password after success; web submits using saved server contacts. Native opens the existing secure hosted entry before any password is entered. Existing accounts can sign in with the exact booking return. | Original signup admission, email confirmation, login/session rules and phone ownership checks. Skipping account creation keeps the booking and private management link. |
| Signed-in booking | Web and bundled booking fill available account contact, including confirmed Auth phone fallback. Successful embedded receipt displays saved contact read-only. | Late account refresh fills untouched empty fields; editable suggestions do not claim phone ownership or overwrite a profile. Contact corrections before submission still work. |
| Exact booking claim | Signup/login continues through the existing private-token claim and opens the owned appointment on Personal. Phone/history onboarding stays optional for quick-booking personal destinations. | No broad historical pull or new automatic consolidation. Ordinary signup and verified-phone action requirements remain. Conflicting ownership fails through the original claim guard. |
| Email and text updates | Stable private management link for public/staff bookings; normal US phone formatting is normalized before SMS delivery. | Existing contact/event validation, BookSMS entitlement/allowance and provider outcome locks. Unknown delivery is never automatically replayed. |
| Lost-link recovery | Find my booking uses saved email or phone, including no-account customers. Public receipt reveals no match or link. Owner appointment detail offers explicit resend to its saved contact. | Existing messaging settings and sender gates; short/daily contact caps and request idempotency. Owner sees disabled/cooldown/changed-appointment feedback. Ordinary notifications finish before an independent recovery claim can fail. |
| POS and reports | Ordinary phone recognition stays simple. Reported salon/phone asks account name; correct full/first name clears only after successful check-in. One-character exact names work. Stale/unusable proof becomes Needs review; successful verified signed-in app check-in is an alternative. | No extra check-in requirement for unreported numbers. No expected-name leakage, fuzzy matching, Gift authority, transaction reversal or reward reversal. Historical customer links retain existing merge aliases. |
| Owner report review | Scoped active-account permission, saved outcome/note, audit and customer notification. Linked support validates the report again on the server. A failed status read offers retry. | Owner closure does not count as name proof or remove a valid pending check. Later proof is audited separately without replacing the owner's outcome/note. Unrelated reports and records stay intact. |
| Gift | Approvals bind the displayed session/revision/total. Current clients can open the same checkout on HTTPS and explicitly review again. Public QR links use configured public HTTPS. | Ownership/presentation-code proof, expiry, transfer/generation checks, amounts and settlement remain. Old installed bundles need the existing browser/QR/code recovery or an update; Refresh cannot replace bundled code. |

## Change boundaries and safety

Customer web, bundled iOS UI and owner/POS web/Windows UI are affected. New
server APIs/RPCs and five additive migrations support the end-to-end behavior.
No account/customer identity is reassigned by contact prefill, recovery or owner
report closure. Recovery targets keep a customer ID snapshot without a foreign
key that could block CRM consolidation; optional actor/outbox references permit
existing cleanup. Private links remain random capabilities; public recovery
only queues messages to current saved contact and returns the same generic receipt.

The recovery worker uses a separate request claim, then the existing message
outbox and provider sender. Its failure cannot strand an already claimed ordinary
confirmation. Sending rechecks current customer, contact, appointment time and
eligibility. Contact/channel changes bind a new client request; lost responses
retry the same request. Owner RPCs reject inactive accounts even with retained
memberships. Report replay, owner close, phone proof retirement and actual
check-in use scoped locks and idempotent request evidence.

The native recovery route is explicitly online-only in its route review and
inventory. Scoped route-inventory generation preserves all out-of-scope policies;
full regeneration retains its existing strict rejection of unclassified pages.
The older full generator already encounters unrelated /account/tax-documents;
this task does not reclassify Tax or silently cache new pages to bypass it.

## Deployment queue and ordering

Use DEPLOY_QUEUE.md and the immutable release-journal revision. Apply migrations
20261210000100 through 20261210000500, in order, before matching web/API source.
Keep the existing CRON_SECRET minute worker, shared email sender and each salon's
BookSMS settings/entitlement/allowance. These are release acceptance checks,
not claims that local fixtures delivered real email or text messages.

Include the updated iOS client bundle and 419 pinned commands in the next native
build. Existing HTTPS identity/task handling is reused; no Swift/signing/identity
change or universal mobile-checkout receiver is introduced. Refresh production
baseline and integrate the separate Walk-in/customer identity change by intent;
do not overlay this entire older source on a newer deployment.

## Verification evidence

The final receipt is artifacts/booking-account-continuity-r2/completion.json.
It references combined regression tests, isolated actual PostgreSQL/Auth/PostgREST
with every installed migration, API/native adapter tests, real-component Chrome
screenshots, lint, TypeScript, production webpack/offline assets and Safari16
bundle compilation. Exact migration/source hashes accompany the frozen revision.

The UI matrix includes 320, 360, 375, 390, 414 and 430 phone widths and landscape;
768, 820 and 1024 tablets in both orientations; 1280, 1366, 1440 and 1920 desktop
widths; and small/short-window cases. Tests cover overflow, 44px controls,
loading/error/retry, long/missing data and console errors. These are Chromium
viewports and actual JavaScript adapters with synthetic bridge boundaries, not
physical iOS/Safari/Windows-terminal or virtual-keyboard acceptance.

No live messages/OTP, real Gift debit, payment, production customer record,
production migration, deployment or app-store upload is exercised. Existing
lint warnings are recorded separately; new source must have zero lint errors.
