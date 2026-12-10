# Walk-in customer identity and display audit — 2026-12-09

Source: isolated task worktree `C:\Reylumi-worktrees\walkin-customer-identity-20261209`, based on combined release source `32d64f5`. This is a local implementation and audit; publication and physical-device acceptance are separate.

## Identity rule

**Walk-in Customer** is a display category for an unidentified customer, not one reusable personal profile. A record is anonymous only when its name is empty or a legacy generic placeholder and it has no phone, email, or linked account. A named person with no contact details remains a named person. An appointment/check-in source of `walk_in` does not erase a known identity.

New anonymous POS work must keep `customer_id` null. Existing generic customer records and their ticket/visit history remain intact. Never merge unrelated anonymous records into one customer ID, and never collapse distinct sales or check-in events merely because their display label matches.

## Surfaces corrected

| Surface | Files / handling |
| --- | --- |
| New appointment existing-customer selector | `lib/bookings.ts` supplies selectable identities; `app/bookings/booking-workspace-client.tsx` also filters anonymous placeholders defensively. Existing generic rows cannot be selected as a known returning person. Named and contact/account-backed generic names remain available. |
| Appointment cards, calendar, table, edit/detail drawer, review step and agenda | `app/bookings/booking-workspace-client.tsx`, `app/bookings/owner-agenda-row.tsx` use the shared display helper with the customer object. Accessible appointment labels follow the same display value. |
| Owner POS customer search and cart identity | `app/pos/owner-pos-client.tsx` keeps one explicit Walk-in Customer choice, filters anonymous search rows, and uses the canonical display label for the current cart. |
| POS Desk selected customer, search results, submit summary | `app/pos/pos-desk-client.tsx` passes whole customer objects to CustomerName, preserving contact/account-backed names; an empty customer's submit summary uses Walk-in Customer. |
| Ticket edit/correction customer heading | `app/pos-tickets/closed-ticket-correction-form.tsx` passes the whole customer to CustomerName. |
| Ticket detail and saved receipt | `app/pos-tickets/ticket-detail-view.tsx`, `components/app-local-ticket-detail.tsx`, `lib/pos-ticket-receipt.ts` use the shared display helper. Receipt money, payment sources, status and ticket identity are unchanged. |
| Customer directory and customer history detail | `lib/customers.ts`, hosted `/customers` and `/customers/[customerId]` routes, `lib/app-local-owner-customers-view.tsx`, `lib/app-local-owner-customer-detail-view.tsx` show one Walk-in Customer category. The directory no longer says that the number of historical anonymous records is a number of identified customers. Existing grouped-history links and permissions remain. |
| Today booking names | `lib/today-dashboard.ts` loads customer account/contact metadata and uses the shared display helper. |
| Daily accounting overview | `lib/daily-report-overview.ts` loads identity metadata; `lib/daily-report-overview-model.ts` normalizes anonymous display labels and avoids repeated generic names within one recorded multi-customer ticket. Independent tickets and every visit event still count separately; all amounts and relationship-based grouping remain unchanged. |
| Portable booking calendar/detail/table; Report; Staff My Work/Tickets | Shared `CustomerName` plus canonical empty-name fallback in `booking-day-calendar.tsx`, `booking-views.tsx`, `operational-report-dashboard.tsx`, `staff-daily-overview.tsx`, `staff-tickets.tsx`. |
| Portable/local/offline receipt printing | `lib/portable-receipt-print.ts`, `lib/provisional-receipt-print.ts` use Walk-in Customer when no captured name exists. Nonempty captured names are preserved because old DTOs can lack account/contact metadata. |
| All CustomerName consumers | `components/customer-name.tsx` centralizes generic style and fallback. Full identity objects permit classification; name-only historical snapshots retain ambiguous personal names. |

The server read selectors include linked account metadata where anonymous filtering requires it. SQL write protections and replay validation are covered by the task's identity migration and SQL integration tests.

## Reviewed surfaces intentionally retaining their existing behavior

- **Public/customer booking and guest-manage forms:** these operate on entered or authenticated customer information. They do not offer historical anonymous rows as returning identities. Required contact/account validation and guest access remain unchanged.
- **Staff appointment contact RPC and schedule:** the privacy-filtered DTO can deliberately expose only “Customer”. That protected placeholder is retained; the UI does not infer an identity or fetch extra private fields to replace it.
- **Customer display phone identity search, check-in receipt, Staff Scan, service relay and visit pass:** these show the resolved person/visit name from their admitted check-in flow. A known walk-in visitor keeps their name. New anonymous POS tickets do not fabricate a check-in to supply a name.
- **Portable local tickets, sync queue, booking notifications and existing print snapshots:** these are recorded operation/appointment names, not a customer-directory identity list. New anonymous operations use the canonical category; nonempty old snapshots are not rewritten based on a name alone.
- **Activity/history, receipt HTML and native print bridges:** these consume the receipt or admitted activity projection. Financial identity, receipt ID, escaping, print validation and historical record references remain intact.
- **Support inbox, account/social identity and ownership transfer:** these names identify actual correspondents/accounts and are outside anonymous POS customer classification.

## Verification and remaining boundaries

Focused runtime checks in `tests/walkin-customer-display.test.mjs` cover saved receipt labels, contact/account-backed aliases, named customers without contact data, independent anonymous tickets, repeated legacy aliases on one ticket, preserved visit counts, amounts and source immutability. Existing `tests/shared-receipt-print.test.mjs` covers canonical money/payment projections, provisional admission, native print acknowledgement and print safety. These 12 checks passed locally, including actual CustomerName TSX rendering with only the translation context stubbed. Rendering checks preserve whole-object named/contact/account identities and ambiguous name-only snapshots.

Task-level SQL/runtime checks, TypeScript, lint, build and browser evidence are recorded by the coordinating agent. No customer records were merged/deleted by this UI work. No deployment, SMS/email, real sale or physical iPhone/iPad acceptance is implied by local verification.
