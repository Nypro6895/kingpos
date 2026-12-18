# Appointment check-in, Waiting priority and staff assignment

Owner-authorized implementation on 2026-12-16. Local implementation only; no
production migration, deployment, push, notification send or store upload.

The source baseline is commit `1a38954bad94c67e7028ef8caadf087272a1f0ac`,
verified against the live alias `dpl_Di35TfReikV2ArWcavrcFPAyB2C8` at task start.
Worktree: `C:/Reylumi-worktrees/appointment-checkin-assignment-20261216`.

## Resulting behavior

- Time alone never admits an appointment into Waiting. Canonical queue reads,
  Portable protocol 1/2, Staff Today and shared-ticket reads follow this rule.
- A physical phone, kiosk or personal-QR check-in creates/reuses one real visit,
  links its confirmed appointment and preserves its booked services. Existing
  ambiguous-booking handling still asks the front desk rather than guessing.
- Checked-in appointments precede walk-ins before limits and downstream JSON
  aggregation. Within each group, check-in time is the tie-breaker. Only an
  unaccepted, unpriced walk-in offer may be released to honor appointment
  priority; existing working/priced services are never interrupted.
- Each booked service keeps its booked staff, including bookings with different
  staff or repeated services. Any Staff chooses an eligible professional once
  and keeps that assignment. A decline/60-second expiry never switches the
  appointment to another staff member.
- Wrong-staff claim, QR/Scan, Accept and service-save paths reject stale or
  mismatched ownership at the database boundary.
- Owner POS and Portable/POS Waiting expose Change staff for individual booked
  services. The existing POS permission or signed Portable capability is
  required. An independent revision prevents stale/concurrent reassignment.
  Unstarted affected invitations expire; the same visit/ticket identity stays.
  Started/priced work uses the existing authorized ticket-correction flow.
- POS opening, held-ticket restore, per-service selection and paired customer
  snapshots prefill effective booked staff without carrying staff from the
  previous ticket. An explicit staff selection remains under user control.
- An upgraded client ignores the old optional scheduled-Waiting cache through a
  new cache key. Cart, Saved, recovery drafts and outbox are not cleared.

## Impact and safety

The additive migration is
`20261216120000_appointment_checkin_assignment.sql` (SHA256
`751297b4a145f0501cc67cda12527f2c8cd0a879e39be6312bc2f47bc73e35ff`).
It adds private assignment state/overrides and per-booking-line associations,
preserving existing RPC signatures and return columns. Extra JSON metadata is
optional for old clients. Internal helpers/tables are not publicly readable.
The new read/change RPCs enforce salon authorization before accessing visits.

No totals, payment contracts, earnings formula or closed receipt is changed.
Existing unambiguous accepted/priced work retains its actual staff through an
auditable `source='existing_work'` override. Old unarrived automatic admissions
are hidden and retained for safe reuse; no customer/booking/visit is deleted.
Ambiguous active historical work aborts the migration transaction for review.

Affected surfaces: customer check-in and personal QR, Staff Today/Scan, Owner
POS/Waiting, Portable POS/Waiting, paired customer display and their web/native
bundled clients. Walk-in rotation, reporting identity, Gift/Reward and receipt
settlement remain on their existing paths.

## Verification

- Real isolated PostgreSQL + Supabase Auth/PostgREST: all 543 migrations applied;
  21/21 tests (20 behavior groups), zero skips. Includes concurrent check-ins,
  early/repeat QR, priority before limits, unaccepted-offer reclaim, no
  preemption, A/B ownership, repeated service lines, add-ons, decline/expiry,
  manual overrides, permission/signature/revision failures, no-relay salons,
  old automatic rows and actual historical-work preservation/ambiguity rollback.
  Exact SQL/test hashes are in
  `artifacts/appointment-checkin-assignment/appointment-checkin-assignment-results.json`.
- Browser verification uses actual components with synthetic transport. Owner
  Waiting and Change staff cover 24 sizes: 320/360/375/390/414/430 portrait and
  their landscape counterparts; 768/820/1024 tablet portrait and landscape;
  desktop 1280/1366/1440/1920; Windows-sized 900x600 and 900x650. Checks include
  bounds, horizontal overflow, 44px controls, long names, errors, loading,
  retries, disabled states, stale responses and Vietnamese copy.
- The final core frontend/action/protocol/prefill/POS run passes 53/53 tests,
  zero skips. Actual main POS browser regressions cover unfinished carts, customer/QR
  replacement, shared Save/Submit recovery and narrow/desktop drawer captures.
  Related check-in/receipt/notification/add-on/identity suites were run as well.
- Changed-source ESLint, TypeScript and production/offline build pass. Full
  repository lint reports 25 errors/186 warnings in 57 files whose contents
  match the baseline; these are not newly introduced findings. See
  `artifacts/appointment-checkin-assignment/lint-baseline-comparison.json`.
- Safari 16 local-bundle validation: 445 pinned actions, zero unsupported
  actions; no signed/bundled assets written by verification. The reviewed server
  command registry includes the four new scoped assignment actions.

Full-repository tests are not claimed green. Prior failing fixture runs and
the final focused reruns remain in the artifact directory. No physical iOS,
Windows installation, real provider delivery or two-device salon acceptance
was performed. Chromium viewport checks do not establish native/Safari QA.

## Release checklist

1. Reconcile this patch against the then-current exact production source using
   the normal release coordinator/journal rules. Do not deploy this worktree
   wholesale over newer releases.
2. Run `docs/sql/appointment-checkin-assignment-preflight-20261216.sql` read-only.
   `ambiguous_work_groups` must be zero; otherwise stop for data review. Never
   auto-delete or merge active work. The migration repeats this guard atomically.
3. Apply the additive migration after the baseline migrations, reload PostgREST,
   then publish the matching server/UI and command registry. No new environment
   variable is needed. Do not remove the former RPCs used by old clients.
4. A new iOS local JS bundle/build is required to ship the new bundled POS UI;
   preserve the latest actually uploaded native source and existing channel.
   No Swift/bridge permission change or Windows native installer change was made.
5. Verify real phone/QR check-in, A-only Today invitation, priority, manual
   A-to-B reassignment and stale A rejection on two devices. Check web/Windows
   and supported native clients, including an older client compatibility pass.
6. Leave this item pending until the exact event is published and independently
   verified per channel. The local tests and queue entry are not publication.
