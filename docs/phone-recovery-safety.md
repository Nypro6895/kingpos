# Account access and phone recovery safety — 2026-12-17

Local implementation in `C:\Reylumi-worktrees\phone-access-safety-20261217`. No deployment, production database query/mutation, provider message, or real customer session was used for implementation/QA.

## Behavior and impact

- Sign-in still requires the original account's email/password and, when enrolled, verified MFA. An enrolled authenticator is preferred over sending SMS. The sign-in form lists only already verified methods and lets the user explicitly switch; selection reloads the account's factors and remains bound to its pending continuation. SMS failures never remove MFA or silently sign anyone in. Only phone suffixes reach the form.
- Recovery-code redemption matches both the identifier and an unused, unrevoked code across every matching profile; normalized shared phones no longer choose the oldest user. Multiple accounts with the same matching proof fail closed. The selected code is locked and checked again before one-time use. Success creates a support case, never a session or identity/ownership change.
- Redemption is now service-role-only behind the existing server recovery abuse preflight. Responses remain generic. The original code, account match, digest and user identity are never returned publicly.
- Recovery guidance covers lost phone, unavailable factors, lost email, forgotten account, loss of all channels, compromise, disputed phone changes, pending deletion, restrictions and business/representative authority. The selected issue follows the request to support. Compromise, phone disputes and pending-deletion assistance get urgent triage, without automatically naming/locking/transferring an account.
- Saved recovery contacts are explicitly unverified information for support. Saving them does not enable password reset or replace enrolled MFA. Independent support identity/contact verification remains required.
- Pending deletion gets a visible assistance route and an urgent support category. The form explicitly states a report does not pause a deadline or guarantee restoration. Existing live-session, MFA, grace-period, erasure-job and credential-status guards remain enforced. No new restoration bypass is introduced.
- Phone security notices lead to Settings → Login, devices & security → Account phone → Manage account phone. The same existing phone-only editor is supplied by the web/native settings section and the dedicated Login Security page. It remains available with an existing phone and both factors already enrolled, and uses the established QuickDialogShell rather than depending on a hub-only backdrop stylesheet.

Account IDs, salon memberships, customer links, appointment history, rewards and Gift ownership are untouched by these changes. A new safe contact or a newly registered account never receives another account's history.

## Inventory coverage

| Cases | Outcome |
| --- | --- |
| C01, C15 | Existing email-reset session/status checks and global sign-out retained and regression-tested. Guidance explains newest valid link and subsequent MFA. |
| C02, C06, C11 | Original email/password remains the entry point. Safe-session guidance directs session/trusted-device review before signing out. Existing Secure account actions retained. |
| C03–C05 | Explicit choice among verified phone/TOTP factors. A reset password is never presented as removing MFA. Recovery help is available directly from the MFA form. |
| C07–C10, C16–C17 | Clear safe-contact/support route, original-account requirement and no promise from a new mailbox or phone. No phone-only password reset or account merge. |
| C12–C13 | Generic result, server abuse checks, one-use code locking, duplicate-phone-safe identifier/code matching, ambiguous-proof rejection. |
| C14 | Unverified contact status is explicit in both security views; no automatic recovery privileges are claimed. |
| D01–D03, D05–D07 | Independent safe-device/contact guidance and issue-specific urgent review. Existing support evidence, role checks, verified-contact link, session containment and completion guards retained. Untrusted reports grant no authority. |
| D04, D08 | Account phone reauthentication and transfer/release alerts are owned by the companion phone/transfer changes. These recovery routes provide an independent dispute channel. |
| H01 | Restricted/deleted accounts are directed to support; credential-state guards remain intact. |
| H02–H04 | Explicit pending-deletion assistance and non-restoration boundaries; cancellation remains owner-session/MFA/grace/erasure gated. |
| H05–H06 | Business and representative authority is reviewed separately from personal identity; phone/SIM possession is not authority. |
| G06 | Existing secure-session/trusted-device revocation kept. This branch does not change Portable device data retention or claim physical stolen-device reconnect acceptance. |

## Files and migration

`supabase/migrations/20261217210200_phone_recovery_safety.sql` replaces code redemption and adds a narrowly scoped service-only support wrapper. It performs no historical account/contact/customer rewriting. Existing `submit_support_contact` handles rates and idempotency; replay cannot overwrite an operator's review context. Existing credential/recovery/deletion functions and general RLS are not relaxed.

Deploy the reviewed migration and compatible web action together. Migration-first temporarily makes an old anonymous redemption action unavailable until the updated server action is live; it fails closed. New service-only functions must never be granted directly to anonymous/authenticated clients. Apply only through the project's reviewed release process.

## Verification

- `tests/phone-recovery-safety.test.mjs`: actual MFA helper and local PGlite migration tests for enrolled method selection, unavailable SMS, invalid/revoked factors, shared/formatted phone, wrong/revoked/ambiguous code, replay, urgent review and support idempotency/authority boundaries.
- Existing MFA continuation, recovery completion, login-security contract and pending-deletion runtime suites retained.
- Scoped ESLint and root-coordinated TypeScript/build checks.
- `tests/phone-recovery-safety.browser.test.mjs`: real changed React controls and project Tailwind CSS, isolated synthetic provider/action boundaries. Every required mobile/tablet/desktop width and landscape orientation; changed component controls checked for 44px minimum and horizontal bounds. The Manage entry is exercised on the actual security panel, with its injected editor boundary represented by a synthetic field; the companion phone implementation owns complete PhoneSafety/editor validation. Screenshots/results under `artifacts/phone-recovery-safety-ui/`.

Chromium component/viewport QA does not establish Safari/native iOS, physical Windows/Electron, OS keyboard/safe-area, real SMS/email delivery, support staffing or live provider-factor behavior. No support request can guarantee recovery when independent original-account proof is unavailable. No support request stops final erasure.
