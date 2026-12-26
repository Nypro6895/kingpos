# Public booking deposit reconciliation

## Scope and release order

The scheduling fix applies to new public bookings and existing prepared quotes on their next legitimate finalization. It does not edit historical orders. Deploy the database migration `20261225010000_public_booking_group_cycle.sql` before the web server. Older clients may mark extras automatic. The database accepts that shape and rotates once per main service. Keep the database fix if the web server rolls back. Removing it can reintroduce paid bookings that fail at commit. If a function guard stops the migration, inspect the installed definitions and revalidate on an isolated copy before proceeding.

For reviewed bookings the database checks effective staff pricing, service duration and the cleanup buffer at insertion. A professional explicitly chosen by the customer stays fixed. With Any available, another qualified professional may take the turn only on the same terms. If the terms have changed, a direct confirmation returns `PBQ01` for a fresh review. A verified payment that cannot be booked enters the existing refund-pending flow. Neither a refund request nor a successful database migration proves the provider has returned money. Previously prepared orders keep their original request key and legacy price handling.

## Read-only check

1. An authorized payments operator runs [the aggregate query](sql/public-booking-deposit-reconciliation-20261225.sql) in a new read-only session before rollout and after webhook retries settle. Use a role with visibility over the intended salons. Empty output under a restricted role cannot establish that all orders are reconciled.
2. Compare groups by channel, age, status and booking state. The 15-minute bucket separates fresh activity for triage only. It is neither a deadline nor permission to retry. A payment can be temporarily unlinked between the separate payment and finalization calls. Counts cover recorded paid or refund-pending orders with a missing link or result. They exclude test orders, provider payments never recorded locally, and completed bookings.
3. Check provider events separately for missed deliveries. Use the authorized payment console and restricted internal records to compare connected account, session, payment intent, amount, currency, existing refunds, appointment, request key and customer-confirmed time. Keep identifiers, receipts, contact data, order arguments and tokens out of shared logs. Amounts from the query are database snapshots, not a refund instruction or proof of settlement.

## Disposition

- Recheck new rows after in-flight work finishes. Escalate an older or unknown-age paid order with no appointment to the payments owner. Confirm that the time is still valid and the customer still wants the visit before authorizing any recovery. Do not create a second checkout.
- A matching appointment, a missing provider reference, a partial refund, a manual hold, or conflicting records need individual review. Do not replay the public flow for manual bookings. A matching key alone does not establish identity or a valid appointment.
- A refund-pending order needs provider verification. Never convert it back to paid or send a second refund. Only authorized recovery via the existing verified payment flow may reconcile a verified order. Opening the payment status page or resending a webhook can create a booking or initiate a real refund. Neither is a read-only check.
- Record aggregate totals and dispositions in the restricted incident record. Repeat the snapshot and reconcile each remaining discrepancy with the provider. Pause affected paid booking intake through the release owner if unresolved orders continue to grow. Do not clear rows, change ledger status by hand, or bulk replay old checkouts.
