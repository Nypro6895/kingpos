# Responsive Customer check-in — 2026-12-16

Change ID: `customer-checkin-responsive-20261216`.
Source: `C:/Reylumi-worktrees/customer-checkin-unavailable-20261216`.
Starting source: `e7b3f93` (includes the separately frozen Windows Origin fix).

## Problem and behavior

The Windows Customer screen's numeric keys grew with monitor width and viewport
height, while the form also needed space for its title, input, Continue button
and Gift footer. At 1366×768 the real-component reproduction had 44px of avoidable
panel overflow and Continue extended beyond the panel. At 1920×1080 each key was
about 242×89px. The idle layout intentionally disables whole-page transform
scaling; restoring that transform would also shrink touch targets.

The existing form is now centered within a maximum width of 384px, using the
product's existing spacing, colors and panel design. Desktop keys follow the
actual phone panel's height through a named size container, with compact spacing
for short panels and key heights between 44px and 64px. At 1366×768 they measure
about 123×48px, and the panel no longer scrolls. At 1920×1080 they measure about
123×64px. Small single-column layouts keep natural document scrolling so controls
remain reachable when the viewport genuinely cannot contain the whole screen.

The Customer alphabet keyboard's key rows are capped at 768px; its background
dock remains full-width. Its buttons and keyboard behavior are unchanged. The
shared keyboard gains a role data attribute so the new width rule affects only
Customer, not the employee keyboard. While it is open, the Customer glass shell
stops reserving another 88px for the Gift toolbar, which sits behind the keyboard.
The existing measured keyboard inset still protects the active input.
In short wide windows, Continue sits beside the name field above the keyboard,
using the available width instead of pushing the action below the form. Helpful
text and errors remain available in the remaining space.

A companion low-landscape correction keeps service selection usable at heights
of 480px or less. Its header and confirmation footer previously left the service
list a zero-height grid track at 568×320. That complete step now scrolls as one
document, retaining all service choices and confirmation controls.

## Scope, dependencies and safety

Product files:

- `app/pos/customer-display/customer-idle-screen.css`
- `app/pos/customer-display/customer-display-responsive.css`
- `app/pos/portable/touch-keyboard.tsx`
- `app/pos/portable/touch-keyboard.module.css`
- `components/portable-glass.css`

These shared Customer display components serve browser/Windows and applicable
iPad/native views. Responsive QA covers narrow screens as well as desktop; the
employee POS layout and keyboard retain their existing styles. The optional
Live Preview viewer was not running; it was not launched or pointed at a fixture.

No customer lookup, validation, identity, request IDs, services, price calculation,
receipt, rewards, authorization, API, database or payment logic changes. There
are no migrations or new environment variables. No production/customer data was
written by these layout tests. The earlier Windows Origin fix remains in its own
immutable snapshot and deployment record.

## Verification

The actual `CustomerDisplayClient`, keyboard, Gift control and production styles
are rendered with isolated synthetic transport boundaries. Evidence lives at
`artifacts/customer-checkin-responsive-20261216/`; no fixture page is substituted
for a production preview or shipped as product UI.

The regression includes phone/name/service navigation, keyboard/input bounds,
44px touch targets, horizontal overflow, desktop panel scrolling, partial-phone
retention during real viewport resizing, long salon/customer/service text,
pending and retry/error states. Desktop before/after screenshots document the
specific overflow correction. Final test/build results are recorded in the
verification receipt and completion event.

Final results: 5/5 dedicated responsive tests passed (25 flow viewports, 3 density
cases, 4 same-document resizes and 4 wide-name direct-completion cases). The six
related keyboard/POS/Gift/reward browser tests passed, including Chromium and
WebKit coverage. After the final name-form refinement, the existing Customer
phone/name matrix passed again; the dedicated direct-completion test also passed
using actual on-screen key presses. No page/console errors occurred in the
dedicated suite. Scoped lint, TypeScript and the web build passed (593 offline
assets). The Safari16-target bundle verified 441 pinned actions / 1292 modules /
0 unsupported actions, without writing native assets.

The requested viewport matrix includes mobile widths 320/360/375/390/414/430
and landscape; tablet widths 768/820/1024 in both orientations; desktop
1280×720, 1366×768, 1440×900, 1920×1080; Windows-sized 900×600, 900×650 and
1100×800. Browser density checks at 1.25/1.5/2 do not establish physical Windows
DPI, touchscreen, monitor, Safari or native-iOS acceptance.

## Release handoff

No deployment, upload, migration or installed-app replacement was performed.
Queue the hosted UI with the next authorized web release. Windows receives this
layout through its ordinary hosted/guarded web-generation update; this layout
patch does not itself require another Electron binary. The separately queued
Origin repair **does** require the Windows installer described in its own report.

`lib/app-local-display-registry.tsx` and the local Portable workspace import these
shared components into the iOS bundle. Refresh that bundle and rebuild native at
the next coordinated native release to include this layout in bundled routes.
The Safari16-target bundle check validates compilation, not an uploaded binary
or real iOS devices. Preserve newer native changes during integration and verify
the salon's actual monitor/keyboard setup after installation/publication.
