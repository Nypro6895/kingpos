# Verified layout and form repairs — hosted web, 2026-11-29

Scope: repair reproduced defects and shared causes. No redesign of Today, Payroll, Services, navigation menus or Personal pages. No formula, price, permission, server action, database, provider or financial-state changes.

## Source

Captured current `reylumi.com` alias under the shared release lock: `dpl_27zd1sPSbqAbXMJL3CBX86hFjnJK`, CLI source metadata commit `0469dd2b5316cb46d2f9ad181708aa8d4d80fc5e`. Verified all 4,400 published source files against Vercel SHA1s. Eight native source files required restoring exact published bytes, including mixed line endings; they remain byte-identical to the deployment and are not new native changes. Frozen baseline is in `artifacts/verified-layout-forms/baseline-source`.

Inventory covers 387 pre-existing worktrees and 2,565 journal events. Detailed status was recovered with bounded, read-only per-command Git trust for named workspace paths; no global Git configuration, resets, stashes, cleans, moves or other chat servers were used. Unrelated changes remain outside this bug-scoped release.

## Diagnosis and consequences

| Defect and cause | Result after repair | Logic boundary and verification |
|---|---|---|
| Retained POS panels only subscribed to popstate/custom location events, missing Next router query commits. | Today/Next/calendar and report/ticket filters follow the current browser URL. | Shared location subscription only; read guards and keys unchanged. Real Frame/Outlet fixture covers Back/Forward, retained checkout mount and draft. |
| Broad compact-POS CSS hid all h1 elements, including the selected booking date. | Only the meaningful date heading is exempted; compact shell remains. | No query/date calculation changes. Tested at 320/390/820/1440. |
| Dialog focus effects depended on fresh close callbacks or Settings row objects; typing/countdowns restarted initialization. | Focus runs on opening/actual row identity, while effect events read the latest callback/busy state. | Seven original dialog functions failed the current-source regression before repair; all pass afterward on Chromium and WebKit. No OTP/SMS provider or verification-attempt logic changed. |
| Account verification remained inside Settings clipping/stacking and did not fit the visual keyboard viewport or clear on all retained-page navigation. | Dedicated existing portal host, viewport-bounded scrollable layer, focus containment/restoration, route/hash/Activity cleanup. | Profile draft stays intact; provider actions untouched. All 11 actual-account fixture records failed before and passed after. |
| Availability interval keys included their editable start/end values. Editing a time destroyed the native input node. | Stable controlled-row identity retains focus while editing. | Add/remove preserves the remaining row's times; no autosave, time-rule or server-payload changes. |
| Staff availability and profile-hours interval actions had undersized targets. | 44px actions with limited narrow-screen reflow; native time fields retain space. | Original validation/Save/Cancel handlers remain. Staff invalid-range/no-autosave/save fixtures pass in both engines. |
| Profile-hours accessible labels used the array's global index, announcing a second Sunday interval as interval 8. | Labels count ranges within that day. | Update/remove handlers still use the original global data index; tests verify other days remain unchanged. |

## Verification

- Production Next build, TypeScript and static generation passed with an invalid QA backend URL, placeholder public key, dispatch disabled and no provider credentials.
- POS retained-shell regressions: 2/2, Chromium/WebKit, original handlers extracted from the current Booking component. Resources/Next subscription adapter are synthetic; this is not authenticated runtime evidence.
- Focus regressions: 7/7, each on Chromium/WebKit at 390/1440, including middle edits, countdown rerenders, latest close callback and success dismissal guard.
- Account portal/viewport/lifecycle: 11/11 fixture records, including narrow/landscape/tablet, keyboard resize/pan, navigation, retained-page lifecycle and drafts.
- Time forms: 18 engine/form/width cases (Opening Hours, Profile Hours, Availability; Chromium/WebKit; 320/390/820). Checks include no overflow, stable input focus, unchanged other days, add/remove, Cancel and in-memory save payloads. Existing Opening Hours already fit, so its product code was left unchanged.
- Staff Booking settings fixtures pass on both engines at 320/390/820/1440: 44px buttons, native time field width, no autosave, invalid range rejection, capture of five saved rules and close.
- Scoped ESLint: zero errors, one existing translation-effect dependency warning on an unchanged effect. CR-at-EOL-aware whitespace check used to preserve source conventions.

## Boundaries

The Payroll tax component shown in the owner's image exists in uploaded native build 106, but is absent from this hosted baseline. Its layout repair is integrated separately into the verified native source; the newer financial feature is not imported into hosted web merely to ship a CSS fix. The original More page-title proposal also remains deferred as a design refinement.

Local fixtures do not establish physical Safari/iPhone/iPad/POS or every role/state/button acceptance. Candidate source verification, live smoke and publication evidence must be recorded separately after deployment.

## Follow-up from actual hosted History verification

The first hosted candidate fixed Next/Today but actual Back exposed another layer: CSS-hidden RSC children remained mounted behind the authorized local panels. Their live wrapper observed global search parameters while retaining old server props, seeding the old day under the destination's shared cache key. This was not reproduced by the original navigation fixture because it replaced the live read wrapper.

The new `owner-pos-managed-history-ui` regression retains the actual Booking live wrapper, `useExperienceResource` and shared resource cache; only presentation, transport and persistence boundaries use synthetic data. A newer Today fallback followed by Back/Forward failed in both engines before repair and passes after it. The frame now disconnects that unused fallback when authorized local panels own the view. The checkout and local panels stay mounted as before; non-local/non-owner fallback rendering remains conditional exactly on the original local-route guard. No global cache reset, cache-policy or financial-read implementation changes are used.

The first candidate's HTTP URLs redirected to Vercel authentication and are not counted as verified pages. Public live-origin HTTP checks succeeded after promotion. A test harness now rejects an unexpected final origin and ignores sanitized placeholder booking URLs. The final follow-up release must verify the corrected History behavior on live before completion.

The final regression also seeds a previously corrupted secondary snapshot under the destination's key. Booking rejects a different day and does not reuse its timestamp or restore it from persistence. Reports applies the same check to salon/viewer/date/range. Valid newer same-context data remains accepted; the Booking test confirms a later legitimate two-booking snapshot still updates the view. No global cache reset is used. The final POS suite passes 4/4 in both source assemblies. The follow-up web baseline is the verified first candidate `dpl_4P6qqeFCAPcxQxPSMtSyRR5EGLtG`, with all 4,406 uploaded source files preserved.
