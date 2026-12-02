# Device notification delivery

Implementation is prepared; provider activation and real-device acceptance are separate release gates. No test sends a real notification or requests a real system permission.

## Source and identity

The native changes preserve the exact uploaded native baseline `ce87b87` before adding the notification bridge. `public.users.id` is the recipient; business `account_id`, selected workspace and selected role are not recipient identities. A device registration has an installation ID and generation. Rebinding to another person/token or revoking a device invalidates old outbox claims.

Permission is requested only by the explicit Settings action. Installed and hosted controllers use a main-frame, owned-origin/bundle, version and nonce-checked bridge. App-local requests retain the current authenticated scope/epoch/cookie fences. Logout revokes the server device before clearing session cookies; native logout unregisters the token and clears delivered alerts. A workspace switch does not revoke the person-wide subscription.

Provider payloads carry exactly one `notificationId` or `summaryId`. Native reconstructs `/notifications/open/<uuid>` or `/notifications?digest=<uuid>`; it never follows a payload URL or performs a financial command. A hosted task retains the installed DOM/drafts underneath; an already-open authentication/payment task finishes before the pending notification is opened.

## Configuration names

Provider delivery is off unless `REYLUMI_APNS_ENABLED=true` and all validated server configuration is present: `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` (P-256), `APNS_BUNDLE_ID=com.reylumi.ios`, `APNS_ENVIRONMENT=production` or `development`. These are server-only settings; never place a private key in the local bundle, public variables, logs or this document.

The POST worker uses `NOTIFICATION_WORKER_SECRET`; the Vercel every-minute GET cron uses `CRON_SECRET`. Existing booking email/SMS is independent. A one-minute cron is only a digest/retry/fallback mechanism: the canonical relay offer can expire in 60 seconds.

For immediate committed-event wakeup, deployment must enable existing Supabase `pg_net` support and populate the service-role-only `notification_worker_configuration` singleton with the exact first-party HTTPS worker endpoint and its bearer secret through a secure configuration channel. The table is empty by default. `pg_net` queues HTTP only after commit. It is never called by local preview/client code. If unconfigured or unavailable, queued metadata remains for the cron; do not claim immediate turn delivery from cron alone.

The distribution profile must include production Push Notifications capability. `testflight.sh` stops before archive/upload if that entitlement is absent. App Store Connect API credentials do not establish APNs readiness. Simulator signing retains its separate fixture entitlements.

## Delivery state and quiet hours

`pending/deferred/sending/accepted/retry/failed/unknown/skipped/summarized` are transport states, independent of viewed/Attention Ignore. Provider acceptance is not proof of device display, sound, vibration or reading. Lost responses and abandoned claims remain unknown instead of automatically replaying an ambiguous alert.

After-insert triggers capture metadata from committed business notifications; financial own-staff reasons are resolved after their transaction finishes. The worker checks current preferences, recipient access, device generation, expiry and viewed state, and prepares the current sanitized payload again immediately before I/O. Concrete booking/relay content uses authorized canonical names, services, date/time and price. Sensitive-preview choices suppress financial amounts without changing underlying records.

Quiet hours use the person's timezone and one logical person/window summary shared across devices. Only still-eligible unseen device-enabled events are included; read items, expired offers/reminders and low-priority social/marketing backlog are excluded. Preparing/sending/opening a summary does not mark its events viewed or ignored. No time-sensitive/critical bypass is used.

## Verification and limits

Local fake-provider/SQL tests cover activation gates, ES256, concrete UUID-only payloads, authorization/read/device-generation fences, unknown outcomes, current-payload preparation, one summary across devices and spring/fall DST. JavaScript bridge fixtures never contact a network or request system permission.

Native compilation and the two isolated notification XCTest cases are recorded under `artifacts/notification-account-center/native-qa`. That compile uses the exact inherited `ce87b87` static bundle while exercising the new Swift source. The final regenerated installed bundle requires its own source-provenance verification and integration QA. Real APNs configuration, physical locked/background/terminated-device behavior, Focus/sounds/vibration and store distribution remain unverified until their actual acceptance steps.
