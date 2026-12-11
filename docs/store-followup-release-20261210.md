# Store follow-up release

Web source `bebb822b6ba5095f95f7571c07c2e08a02384d2a` was published at `2026-12-11T02:31:23.718Z` to deployment `dpl_B4vwws6aMz2iVdZECB2WpDNbrhHn`. Exact uploaded source5408files has aggregate `cc55a111dcaa979abe6305f0d33f030a1f845e896f67aa93411c7b0c407e9b51`. The prior G source and unrelated changes were preserved.

The four exact READY web revisions are recorded by release event `8b435bc8-5eff-4267-9425-fad822b099bd`:

- Clarify the existing precise-GPS search-session storage in Privacy using the owner-approved sentence. No new location permission, collection or tracking behavior.
- Restore receipt/recovery and cancellation of the actor's own pending account-deletion request using fresh authentication/MFA and a separate hosted route. Active-only admission, RLS/Storage and revocation of old sessions remain unchanged. Due/attempted/processing requests cannot be recovered through this route. The receipt cookie grants no cancellation authority.
- Enlarge shared guest header/footer action targets to44px.
- Enlarge auth, legal and Explore action targets; allow desktop Signup panel scrolling and compact Explore action wrapping. Presentation only; no API, authorization or money changes.

Validation: production build/types and actual uploaded source/archive passed;1932browser layout/state checks over23viewport configurations in Chromium/WebKit,80focused tests,16real isolated account-erasure/recovery groups,9actual Next HTTP cookie/redirect checks,0new scoped lint diagnostics. Protected candidate and live HTTPS checks each passed15/15. Browser and simulator evidence do not establish physical-device acceptance. A retained SDK WebGL-context diagnostic in an earlier bulk harness is not relabeled fixed.

One forward migration `20261211230000_pending_account_deletion_recovery.sql` was applied once; ledger is520, aggregate `f8778a3c864d5b076bab8e2233228d71bd52150b90f115357aff398828fd3248`. After web publication,12extended catalog fields and1743unaffected functions matched the validated postflight;387financial rows and51current unknown-message rows were preserved. No production account deletion, payment or notification send was performed for QA. Do not replay earlier migrations.

Windows uses the updated hosted web; its public installer remains0.7.10. A fresh post-publication stream verified111796592bytes, SHA256 `5a530a774b7ff8767245efe2e69bebc17224c107354ba13607731e7e89ff1957` and matching feed SHA512. No new EXE was needed. The local installed shell0.7.8 is not acceptance of0.7.10.

GPS Privacy was separately verified in TestFlight1.0.1(115), source `46fedee6ebaa05cae20ac654fabb4c409bbdcfd4`, Apple build `ccd27b58-24e3-42d3-a7ee-dc2ccb3240c8`; its native release event is `8749d468-6ecb-4293-acfb-2bf0467eb00c`.

Final sourceT is now verified in TestFlight1.0.1(116), Apple build `c73d5597-6ec9-43da-8218-98d7396b021e`, release event `8fa0bd9e-4a53-4282-9f22-afa5224a787c`. Both iPhone and iPad ran fresh full287/287cases through16hosts plus1cold-POSpreflight and archive, with no reuse of earlier test runs.4531source files,95native files and381bundle files matched. Signed upload was accepted, Apple returned VALID, and an independent GET confirmed IN_BETA_TESTING plus actual association with both existing internal groups. Only the two exact shared/auth/Explore/legal touch READY iOS events were closed. No tester or group changes, App Store submission, or physical-device acceptance are claimed.

Read-only reviewer-access verification passed with the existing draft's credentials: login, identity, account admission and local logout of only the new session. This is not proof of every demo workspace/role. The App Store draft remains unsubmitted; AppPrivacy/provider/tracking attestation, current screenshot-pixel review, provider/hardware acceptance and current-release physical-device checks remain separate gates.

Detailed immutable evidence is under `C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/release/web-final/`, especially `web-release-verified.json`, `windows-installer-stream-verification.json` and the release history linked above. The broader preceding combined release remains described in `C:/Reylumi/artifacts/release-20261210/release-feature-list-final-vi.md`; older unfinished revisions are not silently marked published.
