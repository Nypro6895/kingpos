# Reviewed phone protection — local implementation, 2026-12-17

`20261217210400_phone_review_safety.sql` extends the existing authenticated
platform-admin Users recovery-case workflow. It does not transfer a number or
change Auth credentials, MFA, salon history, visits, payments, points or gift
owners. The existing fresh verification process remains mandatory after review.

An admin explicitly selects **keep protection** or **close protection** for one
lost/disputed hold in an original owner's recovery case. The server requires:

- Recovery management, sensitive user read, Auth management and case-update
  permissions; a live admin session with signed AAL2 assurance and a successful
  MFA AMR within ten minutes; no review of the admin's own account.
- An active identified original user, the exact hold's Auth owner, the same case
  subject and linked recovery request, and an approved/resolved recovery request.
- Independently documented identity verification in that case and the existing
  recovery-contact challenge verified within its current 24-hour window.
- An explicit decision/reason, exact hold version, unique retry ID and locks.
  Replay cannot repeat notices/audit or change another hold/owner/case/decision.

The decision records an immutable private event with the evidence digest and case
reference, plus the existing platform admin audit and phone-security notice
queue. It never uses `released` or gives the requester a privileged binding.
Evidence itself stays in the existing controlled recovery-case record.

The Users case editor contains the control and a link to the existing MFA login.
The Recovery page additionally lists opaque IDs/dates for unidentified erased
owners. It exposes neither a former identity nor a phone. Such orphan protections
cannot be closed through an unrelated owner's case or new SIM possession;
independent original-owner identification remains a manual support boundary.

## Erasure and contact retention

Before physical Auth deletion, after Auth soft deletion, or when the public
profile enters its final deleted/anonymized state:

- Quarantine relevant phone contacts and old booking capabilities, including a
  confirmed Auth number that has no pending protection request.
- Unresolved owner holds become opaque manual-review records. Remove their raw
  phone and owner/requester links; retain a private SHA-256 equality suppression
  so erasure cannot silently make an unresolved disputed number available.
- Mask raw phone/identity references in inactive closed/completed owner rows too.
  Requester-only erasure clears its link without creating an indefinite dispute
  against a different living owner or revoking that owner's contacts.
- Retirement records store a private equality digest and opaque marker instead
  of a raw contact. Existing retirement suppression stays effective through
  `phone_was_retired`; the backfill hashes existing retirement contacts. Old Auth
  identity references are cleared on final erasure.

This migration deliberately removes plaintext retirement contacts while retaining
the security decision. It changes no live database in this task. The private
digest tables have RLS and no direct anon/authenticated/service-role grants.

## Validation

`tests/phone-review-safety.test.mjs` executes the complete migration in isolated
PGlite with the actual predecessor availability/contact and recovery-contact
proof definitions. Five cases cover authorized replay; missing permission,
stale/AAL1 MFA, revoked session, unapproved/mismatched/expired evidence and stale
versions; erased-owner privacy/suppression; requester-only erasure; no-hold
erasure and closed-row masking. No provider or production calls occur.

`tests/phone-review-safety-ui.test.mjs` uses the actual existing case editor,
operation form and admin CSS at all 23 required phone/tablet/desktop/900×650
Windows viewport sizes. It verifies explicit confirmation before mutation,
scoped IDs/default keep decision, stale-result presentation, no horizontal
overflow, minimum 44 px new controls and no page errors. Evidence is under
`artifacts/phone-review-safety-ui/`. This is component/browser QA, not native,
physical-device, production-mail or production-MFA acceptance.

Common lint/type-check/build and full-schema isolated Auth/PostgREST verification
are coordinated by the owning task. No commits, deploys or real messages were
performed by this subtask.
