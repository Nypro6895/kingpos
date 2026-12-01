# Compact customer booking UI — 2026-11-30 (America/Chicago)

Implemented in an isolated worktree from release commit `6b3bf3c`. This is an implementation handoff, not a deployment. Reconcile with the current live source before publication.

## Scope

Customer booking services, staff selection, date/time selection, review/contact details, confirmation, add-on dialog and payment handoff; includes the shared embedded quick-booking entry.

- Center the address beneath the salon name on one line. Resize its text to fit the available width (12px down to 10px); exceptionally long addresses truncate visually and retain the full accessible map link and title.
- Compact shared header and progress; remove the visible services heading and explanatory paragraph while retaining the accessible heading.
- Category filter button beside search, with an on-demand category picker. The default grouped catalog and configured service order remain intact.
- One-line description previews beneath duration, with chevrons and a single-open accordion. Description and service selection remain separate targets.
- Consistent teal selections, buttons, light borders, type hierarchy, summary and safe-area spacing across steps. Desktop uses the same centered booking shell throughout the journey.
- Keep the existing submission, availability, staff assignment, add-on, pricing, deposit, authentication, draft and notification logic. The empty-state Clear filters control now correctly returns the existing category state to null (All services).

## Verification

All checks below use the actual imported UI source with synthetic data and isolated availability/submission responses. They do not send booking, payment, SMS or email requests to production.

- Production build: PASS (`artifacts/booking-compact-all-20261130/build-final.log`). Includes TypeScript and offline asset generation.
- Chromium and WebKit flow matrix: PASS. Both engines at 320×568, 390×844, 430×932, 844×390, 768×1024, 1440×1000. Both booking confirmation and test-payment handoff. 24 full journey scenarios; checks include no horizontal overflow, primary action size/visibility, 16px inputs, centered single-line address, category picker, exclusive description expansion, independent selection, and submitted service/staff/contact values.
- Existing service description/media/add-on UI and ordering regressions: 6/6 PASS (`regression.log`). Includes long content, failed images, keyboard activation, desktop/mobile, optional photos and starting prices, and database ordering transaction tests in a local fixture.
- Actual quick-booking overlay keyboard regression: PASS, together with its existing grouped suite (6/6). Visual viewport shrink/offset, focused field, action reachability, retained draft and close behavior. This is keyboard geometry simulation, not an actual iOS software keyboard.
- ESLint: 0 errors; 6 unchanged warnings in the existing client (unused declarations and existing cache effect cleanup references). `git diff --check`: PASS.

Screenshots: `artifacts/booking-compact-all-20261130/screenshots/` (every flow stage, both engines/sizes), `service-details/screenshots/` (representative catalog), and `artifacts/social-booking-layout-20261119/` (keyboard/overlay).

## Limits and release status

- WebKit on Windows with mobile viewport sizes is not physical iPhone/iPad Safari or native WKWebView acceptance. No physical Apple device or native iOS simulator was exercised. Those acceptance checks remain pending.
- No deployment, push, TestFlight upload, schema migration, real appointment, payment or outgoing notification was performed.
- No Swift, native bridge, bundled native asset or app configuration change. This patch uses existing web capabilities; it does not itself require a new native binary.
- Live Preview was not running on this machine. It was left closed as instructed. No production page or mock fixture was registered as a working-source preview.
- Code is ready for integration into the current release baseline. Live and device acceptance remain separate from the local checks above.
