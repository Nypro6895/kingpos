# Booking primary staff — 2026-11-30 (America/Chicago)

Implementation-only; no deployment, push, migration or native binary changes.
Base: 605ff3e, booking compact frozen handoff. Requires integration with the current production source and other completed booking work before release.

## Behavior

Only primary services create staff groups. Add-ons stay in the service options, total price, duration, review and submission. Split bookings send each add-on the staff chosen for its own primary service. Server slot planning ignores obsolete independent extra choices and assigns extras to the primary staff, including Any available. Automatic primary candidates must qualify for selected extras. Existing service assignment eligibility remains enforced. Legacy saved drafts discard separate add-on staff choices.

## Verification

- Nine real slot-planning fixture tests passed: prices, custom durations, buffers, busy periods, add-on group rules, stale staff choice, two primary staff, automatic staff eligibility.
- Booking UI test passed on Chromium (installed Edge executable) and Playwright WebKit: six viewport sizes, ordinary/payment fixture flows, 24 scenarios. A selected Gel add-on creates no staff group or radio; submission retains the selected add-on. Browser fixture stubs network and payment: no live booking or charge.
- Screenshot inspected: artifacts/booking-compact-all-20261130/screenshots/chromium-390-staff.png.
- ESLint: zero errors; six existing warnings in the booking client. git diff --check passed.
- Full production build and physical iOS/Android acceptance are pending integration. Optional Live Preview process was not running; viewer was not launched.

## Phone link audit

Read-only live GET https://reylumi.com/.well-known/apple-app-site-association returned only /check-in/* for WJ4VQ4529Z.com.reylumi.ios. Source matches this response.

The inspected iOS source has associated domains for reylumi.com and www.reylumi.com, but incoming URLs are routed to receiveCheckin; booking URLs have no native route handler. Android main manifest contains only the launcher intent filter and has no VIEW/BROWSABLE booking handler. Booking currently has no app/browser choice UI or installed-app probe in this source.

Therefore a booking app-opening flow is not configured in the inspected source; the current live iOS association also excludes booking. Installed-app behavior has not been tested on a phone. A browser cannot be treated as proof of installed app presence. A future implementation requires validated booking URL handling plus iOS association/native changes and Android App Links configuration, with web fallback and explicit choice UI if desired. Universal Link routing is managed by the operating system; an app/browser question should not be assumed to appear on every tap.

Apple reference: https://developer.apple.com/documentation/xcode/supporting-universal-links-in-your-app
