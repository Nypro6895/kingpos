# Booking UI follow-up audit — 2026-11-30, America/Chicago

Scope: review the compact customer-booking implementation and every booking entry or adjacent booking surface found in the source. This audit builds on `fd41aca` in `C:/Reylumi-worktrees/booking-compact-all-20261130`. It does not deploy anything.

## Findings and fixes

1. **Keyboard could skip Confirm reschedule after availability loaded.** The existing customer modal captured its focusable controls once, before asynchronous availability enabled the confirmation button. Reproduced with the new regression test (`artifacts/booking-audit-20261130/manage-before.log`). The focus trap now reads the current enabled, visible controls on each Tab. This was an existing issue in the adjacent manage screen, not a pricing/scheduling change introduced by the compact service list.
2. **Customer reschedule/cancel modals did not size themselves for a reduced visual viewport.** Applied the existing overlay viewport helper to the modal frame and kept the inner panel scrollable. Verified focused fields and action reachability in standalone, a native dialog host, and the actual HistoryDetailsDrawer. Keyboard simulation is not physical-device acceptance.
3. **Adjacent customer screens were visually inconsistent and had small controls.** Guest manage, personal reschedule/cancel, and quick-book loading/retry now use the compact teal styling. Guest inputs and customer modal inputs use 16px text; customer buttons/slots use at least 44px targets. Destructive cancellation remains visibly distinct.
4. **The category filter used a fixed ARIA ID.** Replaced it with React useId so separate mounted booking instances do not share a filter target.
5. **Address fitting was local to the wizard.** Extracted a small shared BookingAddress used in both the wizard/payment header and guest management. The guest salon name/address are centered; the address occupies one line. Normal fitting uses 12–10px text; exceptional addresses truncate visually while keeping their full link text/title.

Only presentation, accessibility, focus and viewport handling changed. No backend, database, availability, pricing, add-on rules, identity, payment processing, notification or booking mutation functions were changed. Customer styling is scoped; the shared owner booking theme was not edited.

## Surface inventory and checks

| Surface | Owning UI / result |
| --- | --- |
| Direct `/book/[salonId]` | PublicBookingClient: services, staff, time, review, confirmation and payment handoff tested |
| Salon profile/website, service and team menus | Booking URLs/intents converge on QuickBooking; preselected services/staff and add-ons tested |
| Explore/showcase/post, Beauty/reward booking entries | Shared quick-book intent path audited; repeated intents, post changes, auth/contact gate, retry, navigation and timezone chips tested |
| Native app local shell | Uses the same QuickBooking UI; source integration checked; no native code changed |
| Guest `/booking/manage/[token]` | Actual GuestManageClient tested for reschedule success/conflict and cancelling the cancellation UI without a mutation |
| My bookings / account history | Actual BookingDetailActions and HistoryDetailsDrawer tested, including nested dialogs and keyboard focus |
| Deposit/checkout/receipt | Existing payment handoff tested with isolated test responses; no real Stripe checkout, card entry or charge performed |
| Owner bookings / booking settings | Actual owner agenda, menus, configuration views, confirmation and link copy tested with local stubs |
| Staff appointment creation | Actual form, customer selection, assignment, retry/idempotency and owner permission UI tested with local API fixtures |
| POS / Portable bookings | Actual list tested across narrow/desktop layouts, long data, row actions and vertical scrolling |
| Booking setup / policy / subscription configuration | Source ownership reviewed; customer-scoped styles do not alter these independent settings flows |

## Verification evidence

All runtime tests use actual imported product UI with synthetic records and isolated requests. No real appointment, cancellation, charge, customer notification or live permission change was sent.

- `customer-regression.log`: **11/11 tests passed**, including 24 Chromium/WebKit full-journey cases (six viewport sizes × confirmation/payment), selected-value payload assertions, service media, add-ons, grouped ordering, authentication/draft/conflict recovery and entry behavior.
- `manage-history.log`: **passed**, expanded to **32 scenarios** (Chromium/WebKit × 320×568, 390×844, 844×390, 1440×1000 × guest, standalone customer, native-dialog host, actual history drawer). Includes dynamic Tab order, 16px inputs, 44px confirmation controls, error handling, one-line guest address and simulated keyboard geometry. Supersedes the smaller manage matrix in customer-regression.log.
- `isolation-final.log`: **5/5 tests passed** for owner, staff, POS and booking route privacy/intent. Historical test harnesses were adapted to current contracts: navigation hook stubs, `Bookings` table label, explicit customer-contact permission in fixture data, current confirmation result UI, and canonical public booking-link origin. Early failures from those stale fixture assumptions are retained in `isolation.log`/`isolation-adapted.log`; no owner/staff/POS product changes were made to satisfy them.
- `build-final.log`: final production build, TypeScript and offline assets passed.
- `lint.log`: 0 errors; the same 6 pre-existing warnings in the large booking client. `git diff --check`: passed.

Evidence directory: `C:/Reylumi-worktrees/booking-compact-all-20261130/artifacts/booking-audit-20261130/`. Screenshots are in `manage/`, `owner-screenshots/`, `service-details/`, plus the existing wizard screenshot directories. The isolated owner/staff/POS validation scripts are retained under `isolation-tests/`.

## Acceptance and release limits

The scoped UI now follows a consistent compact visual style, and the exercised customer and back-office flows show no regression from this patch. This is not proof that every production account, salon configuration or real payment provider state has been exercised.

WebKit on Windows and viewport/keyboard emulation are not Safari on a physical iPhone/iPad, nor native WKWebView acceptance. Physical Apple-device acceptance remains pending. This machine's Live Preview viewer was closed and was left closed. No mock or production page was registered as a working-source preview.

No push, deployment, TestFlight upload, schema migration or native configuration change. Integrate this revision and its original compact-booking dependency with the current release baseline before publication.
