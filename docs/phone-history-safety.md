# Phone contact and salon history safety — 2026-12-17

Local implementation only. No production reads/writes, migrations, messages or
deployment were performed by this subtask. Apply the additive migration with the
compatible web source when the owner later authorizes a coordinated release.

## Behavior and scope

- A number searches salon CRM; it does not establish historical identity.
  `canonical_customer_for_phone` is now a read-only resolver. It never merges,
  creates, claims or rewrites contacts. Automatic consolidation returns zero;
  explicit, authorized reviewed merging remains available.
- Counter check-in preserves each CRM ID and its appointments. Shared numbers
  offer explicit profile selection or a separate new customer. The hosted and
  paired local-checkout adapters carry that selection and replay the same request
  without duplicating a new customer. Name matching is exact, not fuzzy ownership.
- OTP completion does not claim any historical rows. History discovery returns
  already-owned records only; selecting an unclaimed ID fails closed. Existing
  owned records remain available even after a profile contact changes.
- Account QR check-in reuses an already account-linked CRM row or creates a fresh
  owned row. The old phone/name-based history-claim branch is removed, retaining
  request replay, service validation, visits, appointments and report wrappers.
- A separately issued salon claim token still links its one CRM record, after
  checking both CRM ownership and existing booking/claim ownership. It does not
  verify a phone, claim other salons, transfer another owner or move a wallet.
  A database trigger also protects hidden booking/claim ownership in old adapters.
- Profile contact changes/clearing no longer fan out across salons. Old phone
  proof is retired only when Auth no longer has the same confirmed number;
  hiding a public contact retains the still-current authentication proof.
- Owner/booking customer creation permits separate same-phone people. A new
  account does not acquire an old unclaimed customer via matching contact/name.

Existing receipt/visit access and the reward late-link trigger are consequential
dependencies: stopping phone-only claims prevents unproven receipt disclosure and
retroactive reward credits. Gift owners/controllers, reward ledgers, payments,
amounts and existing booking ownership are not migrated. Lost-wallet recovery
must restore the original account through the separate recovery workflow.

## Verification and limits

`node --test tests/phone-history-safety.test.mjs` executes the complete additive
migration in isolated PGlite, including its guarded QR patch and actual late
reward-link trigger. Cases cover E01–E09/E11 and F01/F05–F08 boundaries: shared,
recycled, mixed and hidden booking ownership; OTP no-op claims; changing/clearing
contacts; separate active visits; token proof; account QR; booking creation;
paired selection/new-person request replay; report-gate rejection; private helper
grants. It does not replay production data or use a real messaging provider.

`tests/phone-history-safety-ui.test.mjs` renders the actual changed profile-choice
component and project CSS in Chrome. It checks selection, separate-person action,
disabled/empty states, long and twenty-name lists, keyboard activation, no
horizontal overflow, minimum 44 px controls and no external requests/page errors
at 320/360/375/390/414/430 portrait+landscape; 768/820/1024 tablet portrait+landscape;
1280/1366/1440/1920 desktop; and Windows minimum 900×650. Evidence is in
`artifacts/phone-history-safety-ui/matrix.json` and screenshots. This component
fixture is test evidence, not a live product preview registration.

Full lint/type-check/build and release journal/queue are coordinated by the
owning task. Real touch hardware, native iOS/Safari, virtual keyboards/safe areas,
full-database migration integration and actual OTP/delivery are separate checks.
E10 retains the existing report/name/app-approval wrappers; E12 retains existing
front-desk no-phone entry and full-number normalization without suffix matching.
These statements do not claim physical-device or provider acceptance.
