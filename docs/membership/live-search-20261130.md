# Membership live search release — November 30, 2026

The current deployed source `dpl_CwXrLmQiTgghj4GjnSJMYq5fUNtz` / `9716d20b0fd41ff98d41f9af3f4d4a08c1a08325` still contained the old Add salon form. The toolbar Search filters existing memberships. It does not search the salon directory for a new enrollment.

The reported salon, King Nails Spa LLC in Milwaukee, exists and is active. Actual runtime logs recorded SQLSTATE `57014`, statement timeout in `reylumi_membership_salons`. The old form put the generic error below the grant controls and had no loading or empty-result feedback.

The search migration evaluates sensitive-read permission once per call, uses location and profile names, and supports full/prefix salon IDs without changing authorization. After the guarded migration, the existing authenticated admin page returned the exact salon through its real Next Server Action, without reloading or granting membership. No lookup benchmark is claimed.

The new picker searches after typing and also has an explicit **Search salons** button. Enter searches unselected input; arrow keys and Enter select a highlighted result. Manual searches cancel the pending debounce and invalidate older replies. Retry reopens results dismissed with Escape. Loading, empty and error states are adjacent to the field. A result must be selected before Confirm membership can grant anything.

The prepared package also integrates the existing versioned Membership plugin rights and SMS/Campaign allowances. BookSMS's separate paid-sales gate remains closed; a published official BookSMS plugin can use its published Membership allowance while retaining Owner installation, encrypted sender configuration and message consent. No prices, plan limits, paid subscriptions, wallet funds, provider credentials or real Membership grants are changed by deployment.

Both migrations were applied in one guarded transaction, pinned SHA256 `b21d571ea6f79d8e9c2d9f26f9a774ea3ee6586620c8a4a5c08b452a6153013f`. The wrapper checked 25 production function preimages, migration IDs, ACLs and preservation fingerprints. Local rehearsal proved success, duplicate/drift rejection and full rollback on an injected intermediate failure. Postapplication read-only verification matched 39 function fingerprints, both original migration ledger bodies and private/RLS accounting boundaries.

Published current allowances are Essential: 0 SMS / 0 Campaign; Growth: 39 SMS / 99 Campaign; Premium: 99 SMS / 1,000 Campaign, monthly, without rollover. No allowance or price was changed. No SMS or payment was sent during these checks. Email/AI consumption adapters remain outside this implementation.

Source assembly uses the actual deployed upload archive: its SHA1 matches Vercel's source-part UID, and all 4,414 extracted file hashes match the deployed manifest. The release preserves newer hosted layout and iOS billing behavior. Native integration separately starts from the last verified uploaded binary, TestFlight 1.0.1 (107), preserving its printing-unavailable and payment-deferred gates.

Validation and publication receipts are stored under `artifacts/membership-live-20261130-r1`. A local build or an uploaded native binary alone does not establish hosted deployment, TestFlight availability or physical-device acceptance.
