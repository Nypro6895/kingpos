# Personal staff booking links

Implemented locally on 2026-12-01. No deployment, hosted data change, booking, payment or notification was performed.

## Source and integration

- Worktree: `C:/Reylumi-worktrees/staff-booking-links-20261201`.
- Base: `d345cc70c5cd07dad5d635176acde8fb3ad4044b`.
- The base already contains the pending compact booking UI, category/service ordering and media, primary-service staff selection with inherited add-ons, and phone app/browser choice. Do not replace these files with the older canonical checkout or older Settings snapshots.
- Preserve the dependencies when assembling a release: `settings-services-booking-order-20261130` (integrated event `46e4430a-af67-417a-b661-f616ec99baaf`), `booking-compact-all-20261130` (`41b238b8-24ff-4e8e-8404-42c7e829fca1`), `booking-primary-staff-20261130` (`8254ba68-6b9c-45ae-9a8d-0fa7f0b33b8c`), and `booking-phone-links-20261201` (`8c26b5db-f773-43dd-8ca9-646ee0bcd9cd`). These identifiers describe source dependencies, not publication status.
- Apply only this feature's recorded files against the release baseline. Existing media/order migration and native phone-link release requirements remain with their own tasks; this feature adds no migration or native protocol.

## Behavior

Canonical share URL: `https://reylumi.com/book/<salonId>?staffId=<staffId>`.

- Staff Book exposes My booking link with Copy link, inline QR and View page. Owner Staff Settings exposes the same tools in the existing Online booking section. Readiness stays adjacent to the link. Copying a paused link remains possible and is labeled accordingly.
- The customer sees the linked public staff identity. Only that staff's primary services and eligible add-ons are listed. Multiple primary services and their add-ons use the same staff; Services goes directly to Time, then Confirm.
- Back and Add more retain the linked staff. View other staff explicitly releases the personal selection and keeps the selected services/contact fields for the normal salon flow.
- Missing, inactive, disabled or primary-service-ineligible staff do not silently fall back to another professional. The customer gets a Book with salon link; private/deactivated salon and booking gates remain intact.
- Empty dates offer Find first available without changing staff. If the booking window has no availability, that result is explicit.
- Compatible staff/service links enter Time; a stale incompatible service is cleared while the staff remains selected.
- Session/durable drafts revalidate services and add-ons against the linked staff. Staff intent is separated across staff, salons and accounts; explicit release is retained. Sign-in/signup return URLs preserve the personal staff and initial service/date/time context. No contact details, payment data or capability tokens were added to storage.
- Existing confirmation, identity, deposit, guest permissions and scheduling mutations are reused.

## Validation

- Production build: `KINGPOS_BUILD_OUTPUT=.next-staff-booking-build`, both background dispatch flags disabled; `npm run build` passed, including TypeScript, all 313 static pages and offline assets.
- Scoped ESLint: no errors; six existing warnings in the public booking client.
- Runtime/browser suite: `node --test tests/staff-booking-entry.test.mjs tests/staff-booking-draft.test.mjs tests/staff-booking-ui.test.mjs tests/staff-booking-share-ui.test.mjs tests/service-addon-scheduling.test.mjs tests/booking-app-links.test.mjs tests/booking-compact-all-ui.test.mjs tests/booking-app-choice-ui.test.mjs`.
- New actual-component browser checks cover Chromium and WebKit at 320x568, 390x844, 844x390 and 1440x1000; the share tools additionally cover 320/390/1280 widths with actual app/staff/settings CSS, clipboard denial recovery and decoding the generated QR back to the exact URL.
- Existing compact flow regressions cover guest review/confirmation and test payment presentation on Chromium/WebKit. External actions are stubbed; no live submission occurs.
- Evidence: `artifacts/staff-booking-links/{build,tests,lint}.log`, `artifacts/staff-booking-links/screenshots/`, and the staff/owner share screenshots in `artifacts/staff-booking-links/`.

These checks establish local source/browser behavior. They do not establish hosted acceptance, physical iOS/Android acceptance or publication. The optional Live Preview viewer was not running and was not launched.

## Approved share layout polish

The owner approved the illustrated layout on 2026-12-01. Copy link now sits beside the section title with a copy icon; QR code and View page are secondary text actions below. Success replaces the icon/label with a check and Copied in reserved space. An accessible live announcement remains hidden visually. Clipboard-denial recovery still exposes the selectable URL.

Owner Staff Settings shows one readiness status beneath Online booking, with subtle dividers around the link controls. Staff Book retains its existing status beside My booking link. Booking services, hours, permissions and mutations are unchanged.

The updated share browser checks passed 2/2 at 320/390/1280 widths, including identical region/control bounds before and after copying, exact URL/QR, denied clipboard fallback, and a single owner status. Screenshots are `artifacts/staff-booking-links/owner-390-polished.png` and `owner-390-copied-polished.png` (also staff, 320 and 1280 variants). The production rebuild passed, including TypeScript, all 313 static pages and offline assets; its log is `artifacts/staff-booking-links/build-polished.log`. Scoped ESLint for the modified components passed with no errors or warnings. The previous 31-test functional validation remains documented above; this presentation revision reran the two relevant share browser tests.
