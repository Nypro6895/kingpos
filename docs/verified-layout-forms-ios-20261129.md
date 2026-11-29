# Verified layout and form repairs — installed app, 2026-11-29

Native baseline: actual uploaded TestFlight 1.0.1 (106), commit `1d5e91b3f8e10c43e7e7d99aa7b4a30cb1fd72bd`, successful workflow `46232839766`. Latest TestFlight workflow inventory confirms this is the most recent successful upload source before this task. Preserve all bundled functionality, Swift/bridge/signing and permissions from that source.

This release repairs defects; it does not redesign Today, Payroll, Services or menus. No backend financial calculation, action contract, permission, database or provider changes are included.

## Payroll screenshot root cause

The installed bundle contains `PayrollTaxItemFields`, unlike the current hosted source. Generic Settings rules stretch/reverse checkbox rows and apply two-column labels to independent controls. At 320px the baseline's Show label measured 97px high (text 76px), and Apply tax 177px high (text 156px), reproducing the vertically collapsed labels in the owner's screenshot.

The earlier local two-file layout repair was insufficient under the complete Settings child-page CSS: checkbox width used host `!important` rules and the Rate row still overlapped. The integrated repair gives each item independent Show / Apply tax / Rate rows and makes generic child-form control rules opt out of this explicitly marked component. Ordinary Settings controls retain their existing styles.

The existing four items, event handlers, nullable legacy overrides, hidden-field serialization and rate fallback remain unchanged. No new tax/privacy behavior is introduced. Both actual editors preserve independent Show/Apply, explicit zero, blank default rates, Tip/Bonus values and save payloads.

An immediate test-only DOM snapshot during React's derived-state commit initially appeared to change sharing after switching pay type. A bounded post-paint check and an actual immediate Save both preserve displayed sharing choices. This was a test-timing false positive; no financial-rule change was made to satisfy it.

## Other repaired families

- POS shared location subscription follows router query commits while retaining checkout and drafts; only the meaningful booking-date heading is exempted from compact-header hiding.
- Callback-driven focus initialization is stabilized across Settings, Booking, Tax, Studio, moderation, generic actions and workspace/auth overlays. Existing native viewport helpers are retained during integration. Account's existing verification layer was already present in build 106 and is preserved.
- Availability time edits retain the native input node; controlled values and server rules are unchanged.
- Staff Booking/Profile Hours interval actions have usable 44px targets and narrow-screen reflow. Profile Hours labels count within the day while data handlers keep their global indices.

## Local verification

- Payroll: 11/11 Chromium records including calculation/serialization controls and actual Save immediately after pay-type change; 5/5 WebKit UI records. Full actual Settings child-page CSS is loaded after component CSS. Widths 320/390/430/820/1280.
- Seven dialog-focus regressions pass on both engines at 390/1440. Native viewport behavior is covered separately by its existing helper/tests, not the no-op viewport stub in the focus-only extraction fixture.
- POS retained Frame/Outlet: 2/2 Chromium/WebKit; synthetic resources and faithful router subscription adapter, not authenticated native runtime.
- Time forms: 18 Chromium/WebKit/form/width cases; editing, add/remove, Cancel, no autosave, in-memory save payload and unchanged other days.
- Staff Booking fixtures pass on both engines at 320/390/820/1440, with invalid-range rejection and five-rule save capture.
- Installed bundle compiles for Safari16 with 405 pinned actions, zero unsupported actions and no package assets written during verify-only. Runtime source changes require a new source-bound signed bundle; the existing TestFlight workflow rebuilds and verifies it before archive/upload.
- Scoped ESLint: zero errors; one unchanged translation-effect dependency warning.

## Publication boundary

Local tests are not upload, Apple acceptance, TestFlight availability or physical-device acceptance. The existing workflow chooses a build greater than Apple's current maximum and keeps marketing version 1.0.1. Record actual archive version/build/commit, Apple processing and existing-group availability after upload. Do not invite testers or claim App Store publication.

## Shared History ownership guard

Actual hosted Back verification found a dormant fallback reader could reseed old props under a destination cache key. The shared frame now disconnects unused fallback children while authorized local panels own the view, preserving checkout, local panel state, read guards and all native viewport helpers. An additional regression runs the real Booking live wrapper and shared cache in both engines. This extends the earlier navigation-only fixture; it does not change cache policy or any financial query implementation.

Workflow 46316504467 for the first source revision was intentionally canceled after that finding. Its simulator/archive step was canceled and its Sign/upload step was skipped; it did not upload a binary. The corrected source is frozen and dispatched as a new revision.

The final POS suite passes 4/4, including a preexisting mislabeled secondary snapshot and a valid newer same-day update. Booking rejects foreign-day snapshots and timestamps/restores; Reports rejects a foreign salon/viewer/date/range while retaining manual same-context updates. Cache policy, permission gates and financial calculations remain unchanged. The native baseline stays the actual uploaded build 106; the canceled workflow is not treated as an uploaded baseline.
