# Anonymous Walk-in customer correction

Implementation source: `C:\Reylumi-worktrees\walkin-customer-identity-20261209`, based on combined release commit `32d64f5f556c319eb1d8625dc4a91178eb5d45c4`. This task does not publish web, database, Windows or iOS changes.

## Result

An unidentified POS sale displays **Walk-in Customer** and stores no customer identity. New anonymous sales no longer insert placeholder customer profiles. Appointment, POS and ticket customer pickers exclude historical anonymous profiles before pagination. A real name without contact details remains valid; phone, email or a linked account protects generic-looking personal names.

Existing anonymous records are not merged, deleted or reassigned. An explicit historical visit or source booking retains its own customer ID so checkout completes the correct journey. Independent tickets, visit events, totals, staff turns and rewards remain separate. The historical Walk-in directory group remains a view of old records; new anonymous tickets are available through Tickets and Reports without a fabricated CRM profile.

See [the display audit](walkin-customer-display-audit-20261209.md) for the complete surface inventory, snapshot handling and privacy boundaries.

## Integration

Apply `supabase/migrations/20261209190000_walkin_customer_identity.sql` before serving the changed customer-option loaders. It adds `get_salon_selectable_customers`, filters existing search/exact lookup before pagination, and changes only customer resolution in the installed Portable and Owner receipt implementations. Existing authorization, operation replay, input-event, booking and Reward wrappers remain in place.

The transaction checks installed function definitions and stops for review if its expected anchors have changed. The baseline includes `20261119194501_pos_customer_lookup_security.sql`; do not replace its invoker security or customer-table RLS. No production data cleanup is required for this fix. Offline receipts queued with a placeholder-only `newCustomer` still sync once as anonymous sales.

Use the ordinary coordinated release process and current production source when integrating. Shared app-local UI/receipt code changed, so assess bundled Windows/iOS assets against the actually distributed native source; this task did not upload binaries.

## Local verification

- 25 focused runtime checks passed: identity classification, production CustomerName rendering, receipt/report projection, literal/RLS-safe customer lookup, actual SQL receipt and booking implementations, separate anonymous tickets, exact historical visits/bookings, no-show/duplicate rejection and offline replay.
- Entire migration applied successfully to isolated PostgreSQL without rewriting customer rows. A fresh task-owned fixture subsequently replayed all 488 source migrations with no egress or production credentials.
- TypeScript and scoped ESLint passed. Lint retained one existing unused `StatusBadge` warning in the customer directory view.
- Production build and offline asset generation passed: 559 assets. All 36 changed code/test/SQL source hashes remained unchanged during the final build.
- Actual authenticated Next.js `/bookings` browser QA passed against the fresh local backend at a 390 by 844 viewport: three historical anonymous choices excluded, all three named/contact/account identities retained, no page errors or horizontal overflow. Native select option text is recorded in `qa-browser-evidence.json`; the screenshot shows the actual appointment drawer.

Detailed evidence is under `artifacts/walkin-customer-identity-20261209/`. Browser QA and the frozen-source journal record are recorded with the completion receipt. Local Chromium evidence does not establish Safari, installed native-app or physical-device acceptance.
