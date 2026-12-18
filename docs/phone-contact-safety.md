# Phone changes, booking delivery and staff invitations

Local implementation for F02–F04 and G01–G06. The server and SQL changes
apply to web, hosted iOS and Windows clients that use the same services.
This part changes no screen, native storage, authentication factor or device
pairing. No provider message or production operation was performed.

## What changes

| Situation | Behavior |
| --- | --- |
| Login security alert | The server rechecks the current signed-in user, active profile, Auth-confirmed number, contact policy and SMS preference. An unavailable check suppresses the alert and does not block sign-in. |
| Booking confirmation, edit, reminder, cancellation or recovery | The saved contact must match this booking and salon. Conflicting customer and booking account IDs block SMS. An account-bound number requires the authorized booking account. A guest may use an unclaimed number unless it has a hold or prior retirement. |
| Release under review, lost phone or dispute | The account policy blocks new SMS while the hold is active. A verified loss, dispute, release, confirmed replacement or removal invokes the private quarantine hook. An incoming review request alone does not revoke another account's invitations or already issued links. |
| Already queued or sent | Quarantine skips pending SMS, unconfigured messages and pending SMS recovery targets. It preserves accepted, unknown and in-flight records. A worker checks the private link again after reserving segments. Before a provider call, failed validation releases that reservation once or flags it for review. An uncertain provider outcome keeps the original reservation. |
| Old guest link | Rotation covers all salons with the same normalized contact and bookings found in historical SMS outbox or recovery records. Read, save, reschedule and cancel all use the same booking token. The previous link becomes invalid even if originally received by email. Changing a CRM phone in place also rotates the link. A formatting-only edit preserves it. |
| Reissue | A guest can request a new link at the existing booking recovery screen using the saved email or another currently authorized channel already on that booking. The public receipt never discloses a match. An authorized salon user can request delivery for a specific booking. If no eligible contact remains, verify the original customer independently before correcting the salon contact. |
| Deposit, rewards or offline checkout | Rotation never transfers the appointment, amount, payment method or deposit. Capability-only changes retain the booking version and skip reward and campaign conversion hooks. A hidden day-reset booking already denies guest access. Its private UUID is queued for rotation on restore, preserving the existing offline receipt evidence. A historical deposit result can contain a revoked URL and does not grant renewed access. |
| Staff history and invitations | Current Auth proof is required for phone matching. A receipt or earlier verification alone is insufficient. Quarantine revokes pending or expired targeted invitations, including account-only QR invites connected to the former holder's staff phone, and clears their credentials. Previously accepted staff connections remain unchanged. A retired phone by itself cannot expose an old staff profile in My Place or select it through personal QR. A fresh account-targeted owner code or independent verified email remains possible. |
| Owner, co-owner, administrator or payment operator | Personal phone possession grants no new salon role, ownership, schedule, payroll, POS or payment access. Restore the original account independently. Other owners continue under their own roles. Public salon contact and business-verification policy remain separate. Shared-device, session and MFA response follow the companion recovery controls. |

## Release and operations

Apply the reviewed phone migrations in numeric order together with the
compatible server and worker. The 210000 hook refuses a release until
210300 installs its implementation. The 210400 migration changes the private
retirement predicate to support hashed evidence and orphan cases. The contact
migration validates predecessor function definitions and rolls back if an
expected guard cannot be identified. It adds recipient lookup indexes. Check
index build time and deployment lock headroom on a representative copy.

The migration makes no bulk reassignment or historical booking updates.
Existing links with no recorded retirement or dispute need a verified case
before targeted quarantine. A normalized phone match can invalidate links
for multiple relatives or salons. This is deliberately conservative. Existing
booking rights and booked amounts stay with their original owners.

Messages already accepted by an external provider cannot be recalled.
The final database decision and provider HTTP request are separate operations.
An in-flight message can still contain text if the number changes in that
interval. Rotation invalidates the old booking link. Resolve ambiguous
provider responses against their original delivery and allowance records
before attempting another send. Do not restore old bearer tokens or re-enable
revoked invitations during rollback.

## Local checks

- `tests/phone-contact-safety.integration.test.mjs` runs the migration against
  isolated PGlite fixtures with the actual account contact policy, recovery,
  QR and candidate-discovery definitions. Conversion tests replace downstream
  campaign and reward work with counters. They distinguish private link rotation
  from a real booking edit, including a simulated day-reset restore.
- `tests/phone-contact-safety.test.mjs` exercises the login and staff server
  modules with synthetic boundaries. Conflicting exact matches and a second
  unmatched contact fail before any invitation is written or sent. Signed
  Auth callback tests cover the actual SMS destination, blocked recipients,
  expired signatures, duplicate delivery and unavailable policy checks.
- `tests/helpers/phone-contact-integration.mjs` adds a two-salon fixture to
  the combined isolated Auth/PostgREST run. It checks the complete booking
  row except the token, staff revocation and the four public guest operations
  before requesting a fresh link through the saved email.
- Booking continuity, recovery, login-security contract and membership runtime
  tests cover retained provider, scheduling, recovery and allowance behavior.

These focused tests do not establish live provider acceptance, actual physical
device reconnect behavior, production index timings or recovery of a specific
real account.
