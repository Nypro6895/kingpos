# Booking review account Edit/Done touch target

Base: `97abc4f3d34d43441b24ff19ef8253eecc6f5f72`, runtime T. The signed-in embedded review account Edit/Done is a standalone button at `public-booking-client.tsx:1852`. Actual T measures Edit 22.66 × 44 px; neither pseudo-element expands it and clicking outside does not toggle. The account container has no edit handler.

The compact stylesheet supplies the existing 44 px minimum height. Add only `.auth > button.textLink { min-width:44px; justify-content:center; }` to give this one account action a complete target. This preserves all JSX/handlers, current data, APIs, identity, validation, permissions, financial calculations and flows. The longer target can use 21 px more horizontal space; responsive account guidance must wrap without overflow.

`compact.textLink` has 13 uses in PublicBookingClient: eight button sites, four anchors and one date label. The new selector matches only the account Edit/Done button; inline content links, date labels, Add more, Options, staff/availability recovery actions and other stylesheet importers keep their rules. Existing CSS importers are PublicBookingClient, BookingServiceRow and BookingAddOnGroups; the latter two do not use textLink. No shared global stylesheet is changed.

Regression: extend the existing actual booking client/saved-contact browser test to check Edit and Done at least 44 × 44, current contact values and return to the summary. Actual Chromium/WebKit responsive review/all-step proof, related suites, type/build and scoped lint are required before READY; results will be recorded in a completion revision. No provider calls, production writes, native upload or Store operations are performed by this implementation.
