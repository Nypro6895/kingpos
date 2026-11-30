# Membership salon lookup and runtime benefits — 2026-11-24

Implemented in `C:/Reylumi-worktrees/admin-membership-salon-access-20261124` on branch `fix/admin-membership-salon-access-20261124`. Development baseline: `84d8b03e7806d00d5427bf252ee7c70d09d542d4` from the clean `combined-followup-20261120-r1` source. The canonical checkout does not contain the complete Membership subsystem and was not modified. This baseline is an implementation source, not a fresh verification of the production deployment.

## Salon selection

The Add salon form searches after two characters, with loading, empty, error/retry and keyboard selection. Searching matches the location name, the profile's `salon_settings.business_name`, a full salon UUID or an ID prefix of at least eight characters. Results show the full stable salon ID, profile name when different and city. Selection is required before confirmation. Stale responses cannot select a salon from an earlier query. Phone search and phone display keep the existing sensitive-read permission. Only active salons are returned; LIKE wildcard characters are literal text.

## Benefits after a grant

Membership is an independent entitlement with the published plan version and existing term boundaries. Official paid plugins require the existing published, fulfillment-ready catalog entry and known built-in plugin identity. Third-party, proposed and unpublished plugins are excluded. Existing installation switches, provider setup, Owner/staff permissions and user language consent remain applicable. Neutral settings rows let a newly enrolled salon configure eligible plugins without first starting an unrelated trial or creating a payment.

The bridge covers Booking Rules, Booking Deposit, Check-in Receipt and staff receipt scanning, Tax Company, BookSMS, Check Writer and Vietnamese language. The existing free/addable Payroll Data Download, Campaigns and Phone Checkin retain their own installation and access rules. Market identifies covered plugins and suppresses redundant trial/card purchase controls. It requests fresh plugin state when membership coverage expires.

BookSMS reserves actual GSM/UTF-16 segments from the current plan allowance, using the outbox message ID to prevent a second charge or send. Definite provider rejections return the original reservation once; uncertain responses retain the reservation for reconciliation. Independently paid/trial BookSMS quota remains a fallback under its existing rules. Credentials, sender configuration and delivery choices must still be configured. No real SMS was sent during verification.

Campaigns shows usable package credits plus wallet credits, with each source and the current allowance expiry identified separately. Reservations consume the current membership bucket first. Delivery, cap changes, cancellation, renewal and refunds keep their original funding allocation. Unused membership reserve returns to its original bucket, including after expiry/cancellation, and cannot become purchased or transferable credit. An already funded ad retains its funded period; new reservations require valid allowance or independent wallet funds. Automatic purchase intent/claim considers usable membership credit before an opted-in paid top-up.

Scheduled, expired, cancelled and inactive-salon terms grant no new access or spendable allowance. Existing separately purchased subscriptions and balances keep their independent lifecycle. No prices, allowance amounts, payment consent or production memberships were changed.

Email and AI buckets remain visible in the versioned plan model. This patch does not invent feature consumption adapters for those resources; their end-to-end usage is not established by this work.

## Integration and acceptance

Apply both additive migrations in order with the matching web source:

1. `202611240001_membership_salon_search.sql`
2. `202611240002_membership_entitlements.sql`

The entitlement migration extends the current owning SQL functions and aborts if expected function signatures or insertion predicates differ. Reconcile it with the actual release baseline before application; do not remove its guards to force a changed schema through. Private accounting helpers and tables are unavailable to anonymous/authenticated direct callers. New definer functions explicitly put temporary relations after public relations in their search path.

Local verification uses fictional PGlite data, actual migrated plugin functions and cumulative Campaign accounting migrations, plus actual React components in browser harnesses. It covers lookup permissions, selected-salon grants, all amended plugin gates, first use, catalog readiness, time/status boundaries, SMS reservations/refunds, Campaign mixed funding/refunds/renewal/automatic-purchase prevention, rollover, request isolation and mobile layout. Full TypeScript and production-build verification use a source copy with the baseline's matching Next 16.4.6 dependency installation. Logs and screenshots are under `artifacts/membership-salon-access-20261124`, `artifacts/membership-salon-picker`, `artifacts/membership-market-ui` and `artifacts/membership-desktop`.

Final checks: 154 tests passed, zero failed or skipped; the focused salon-picker browser check and the full Membership Settings/Manage browser check passed; changed-source ESLint passed; the exact-source production build passed compilation, full TypeScript, all 312 static pages and offline-asset generation. The new SQL integration suite was rerun after removing an unused test parameter and passed 17/17. Build warnings concern workspace-root inference and webpack cache serialization; they did not fail the build. These are local checks, not provider or live deployment acceptance.

No deployment, production migration, production-account mutation or provider transaction occurred. Hosted Supabase/PostgREST and real provider acceptance remain release checks. Shared Market client and Portable language code also affect locally bundled app assets: the release coordinator must assess/build the corresponding native bundle before claiming installed-app availability. No native archive, TestFlight upload or physical-device acceptance is claimed here. The optional Live Preview viewer was not running; no viewer or other chat's server was started or changed.
