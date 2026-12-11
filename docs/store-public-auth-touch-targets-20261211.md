# Public auth and Explore touch targets — 2026-12-11 UTC

The Store readiness audit found public controls below the owner's 44 × 44 px target and a clipped desktop signup panel. This patch raises the existing controls and keeps the compact layouts usable through scrolling and wrapping.

## Scope and impact

- Auth: Login/Signup fields, password visibility, Remember me label, MFA/change-account/recovery actions, Forgot password, staff invitation form/actions and Tax auth navigation.
- Legal documents: dedicated policy navigation, table of contents and its mobile disclosure use 44 px targets. Policy wording, dates and operator identity retain the base source.
- Explore: carousel/chips, Share/Follow/Book/reference actions, nail filters/retry/nearby CTA, profile/avatar navigation, notice actions and shared post/salon menus. Compact editorial actions use two columns so four targets fit in a 138 px tile.
- The auth panel keeps its existing mobile/keyboard escape rules. Desktop content that exceeds the panel scrolls vertically; automatic block margins keep shorter forms centered.
- The change applies to shared web, bundled iOS and Windows-rendered views. Physical device acceptance remains separate. Existing authority, handlers, API requests and data behavior are preserved; the AST comparison verifies all 19 TSX files after narrowly removing the documented presentation attributes/tokens. There is no database migration.

## Validation and provenance

Base: `7898f6c52690fcdc7cb5cd56b1a022553d7b20ec`. The final patch has 24 product files; exact bytes are in the release snapshot and external final proof. The coordinator must preserve newer root metadata when integrating this patch.

- R4 production Next build and offline asset generation; TypeScript; 80 existing navigation/legal/auth/MFA/recovery/Beauty/search tests pass.
- Scoped lint retains exactly the base's one React effect error and 31 unused warnings; the exact diagnostic comparison proves zero new diagnostics. The raw lint command is not labeled successful.
- Actual owned Next routes: Privacy (including open table of contents), Login, Signup, Explore guest/unavailable, Forgot/Reset password and account recovery retain 322 green route/frame checks from R2, bound by identical source/dependency hashes. Final Tax acceptance: R4 passed 138 route/frame checks with zero touch, overflow, page exception or unexpected console findings after its scoped 44 × 44 navigation correction.
- Actual component fixtures: 1,104 auth/MFA/invitation/prompt state/frame checks and six focus/MFA/Escape flows; 322 compact Explore/social checks and two guest-local notice flows. Actual recovery route: 46 checks and four navigations. All are bound to final source hashes. Fixtures retain the owning component/CSS and replace transport/framework boundaries; they do not prove real Auth/provider delivery.
- Frames: portrait widths 320/360/375/390/414/430 and mirrored landscapes 568/640/667/844/896/932; tablets 768×1024, 820×1180, 1024×1366 and rotations; desktops 1280/1366/1440/1920 plus 900×600. Engines: Chromium and WebKit. Reduced 390×300 viewport focus/scroll checks are browser emulation, not an OS keyboard or physical iOS/Windows acceptance result.

Raw failed and superseded runs remain under `C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/`. R1/R2 touch/clipping findings led to fixes; R3 Tax found a 42.16 px Sign in link and the final scoped minimum-width correction follows it. The clipped screen-reader-only More inspiration helper is measured on keyboard focus rather than counted as an unlabeled visible control. Explicit blocked synthetic request failures are correlated in companion reports. One BotID WebGL-context-limit console entry in the bulk R2 browser run is retained; fresh-page Tax runs did not reproduce it. No SDK/security setting was weakened.

## Remaining acceptance

Use the final bundled build on physical iPhone/iPad and the smallest supported Windows window: open/close the keyboard, autofill long credentials, show/hide password, navigate MFA/change account/recovery, expand policy navigation, scroll a long signup/error state, and open/close post and salon menus in compact Explore cards. Verify touch, focus return, safe areas and rotation. Actual account erasure recovery, reviewer credentials, provider/payment/plugin behavior and Store privacy/SDK declarations remain governed by the main Store checklist and their independent evidence.

Final browser packet: 1,932 effective layout/state checks, with named source-bound proof reuse and targeted replacement runs. The immutable final proof is `C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/auth-explore-touch/r4/final-proof.json`.

Implementation is queued for coordinator integration/publication. Local QA and READY journal status do not establish deployment, TestFlight availability or Store submission.
