# Portable glass UI — local implementation, 2026-11-30

## Scope and source

Approved reference: `portable-complete.html` in the owning chat's 2026-11-30 visualization directory. Implementation worktree: `C:/Reylumi-worktrees/portable-glass-ui-20261130`, branch `codex/portable-glass-ui-20261130`. Base: `281a9ab` (Windows 0.7.8 release worktree source). This is a scoped local implementation; no production source reconciliation, push, promotion, Windows installer publication, native build or deployment has been performed.

The changed UI is enabled only on `/pos/portable` and its child routes, and `/pos/customer-display` and its child routes, when the viewport is at least 768 CSS pixels wide. iPhone/iPod/Android/Windows Phone UAs, the ReylumiIOS UA and native iOS/app-local bridges are excluded. Browser iPad/iPad desktop UA remains eligible. Shared Owner, public-booking and personal/mobile pages do not receive the theme. Eligibility is presentation only, not an authorization mechanism.

## Delivered behavior

- Uniform 62px service cards with two-line names, a full-name title, price and starting-price `+`. Photos fill a background layer under a readable white scrim. Photo cards no longer consume two grid rows. Image opt-in/error fallback, category colors, main/add-on relationships, staff selection and service amounts remain owned by existing components.
- Four original soft-focus bokeh wallpaper images: Rose mist, Ocean mist, Peach glow, Lavender. SVG assets contain only authored vector shapes and blur filters, with no scripts/external images. Static imports place all four in the existing hashed offline build manifest. No worker security/cache policy was relaxed.
- Device-local, validated preferences for wallpaper, glass clarity and a matching or separate customer wallpaper. Existing promotion uploads remain separate. Cross-window changes on the same origin use `storage`; another device retains its own settings. Denied/quota-limited storage reports a save failure.
- Settings groups: Appearance, Input, Services, Customer display, and Application on Windows hosts. Keyboard, add-ons, promotion layouts/uploads/restore, customer-screen opening and Windows update/about/help controls retain their original implementations. Native/phone Settings use their original content arrangement.
- Shared visual tokens apply to the complete Portable shell, POS staff/receipt/catalog/amount controls, Tickets and correction controls, Bookings list/calendar/editor and nested customer/service/staff/time pickers, Check In, Reports and closing/history controls, pairing/enrollment, notifications, install help, held-ticket relay, gift-card and reward surfaces, native dialogs and body portals.
- Three columns on wider screens, two columns at 768–1000px: catalog/staff on the left, receipt and amount panel on the right. Original auto-scale is disabled only inside the opted-in Portable skin, avoiding clipped amount panels and reduced touch controls. Internal scrolling and pinned checkout actions are retained.
- Customer presentation is shared across welcome/phone, identity/profile, service selection, confirmation/receipt, checkout, rewards/gifts/custom tip, and completed states. The existing business state machine remains unchanged: check-in and cashier-initiated checkout are distinct. Appearance is a local-only control in the lower-left corner, clear of the existing lower-right brand.
- Focus, selected, disabled, error and status semantics remain available. A more opaque option and reduced-transparency fallback are provided. No business action, price calculation, permission check, pairing rule, API/RPC/schema, native source or release behavior was changed.

## Verification

Evidence folder: `artifacts/portable-glass-ui-20261130/`.

| Check | Result and practical limit |
|---|---|
| `node scripts/test.mjs` | 79 reported, 78 passed, 1 optional Next-server check skipped, 0 failed. Covers existing paired check-in/profile/service flows, real local workstation API/SQL, enrollment/permissions, reconnection, durable draft/tip recovery, image opt-in/normalization, add-ons, booking and install behavior. |
| Optional initial-HTML check | Ran separately against this worktree's real Next dev server using `PORTABLE_PWA_QA_URL` and `--test-name-pattern='actual Next server'`; 1 passed, 0 failed. Confirms initial manifest/Apple metadata on Portable, Tickets, enrollment, legacy setup and Explore. |
| New production-component UI matrix | Chromium: 1440×900, 1024×768, 768×1024. WebKit: 1194×834, 820×1180. Includes a simulated Windows bridge at 1440×900. See `browser/results.json` and `ui-matrix.log`. Both tests passed; zero uncaught browser errors. |
| UI interactions | Real staff/service selection produces a $40 receipt; photo/plain tile heights match; panel bounds fit; Custom service portal opens/closes; appearance persists through reload; settings groups/add-ons/promotions work; Windows Application remains accessible; booking editor, Tickets, Check In and Reports render; customer appearance, checkout/custom tip and completed states render. |
| Exclusions | Phone UA/390px, native ReylumiIOS UA/1194px and native app-local bridge/1194px produce no theme document attributes and no Appearance Settings group. |
| Build and types | `npm run build` using `.next-qa-build` with synthetic/unreachable provider configuration passed, including Next TypeScript and offline manifest generation. `npx tsc --noEmit` also passed before the production build. Final build log: `build.log`. |
| Lint | Targeted ESLint for all new TS/TSX modules and modified Settings component passed. |
| Actual Next local smoke | `/pos/portable` returns HTTP 200, renders Open POS and the workspace theme without browser exceptions. See `local-next-check.json` and `local-next-login.png`. |

UI screenshots are actual production React components rendered with isolated synthetic service boundaries, not the approved HTML mockup. Public assets and production styles are loaded locally. The test adapters replace framework navigation and unrelated server/provider calls; no customer messages, financial submissions, printer commands, installs or provider mutations are sent. Existing paired tests separately exercise actual workstation API/SQL and receipt/tip transport. The matrix is browser-engine coverage, not physical-device acceptance.

Screenshot selection under `artifacts/portable-glass-ui-20261130/browser/`:

- `chromium-1440x900-pos.png`: complete desktop POS, photo service and $40 receipt.
- `chromium-768x1024-pos.png`: complete tablet portrait layout with all panels inside the viewport.
- `chromium-1440x900-settings.png`, `chromium-1440x900-application.png`: grouped Settings and Windows controls.
- `webkit-1194x834-booking-editor.png`: nested booking editor.
- `webkit-820x1180-customer-checkout.png`: customer checkout portrait.
- `webkit-1194x834-customer-custom-tip.png`: custom-tip dialog with the same theme.
- `chromium-1024x768-customer-completed.png`: completed presentation.

Earlier `*-failure.*` files, if present, are retained diagnostics from fixture setup before the final passing runs. `results.json` and the final log are the current result.

## Local review and remaining acceptance

The source server is `http://127.0.0.1:57551/pos/portable` and is registered to this chat's Live Preview. The viewer was not launched. Its source/port receipt is `local-server.json`. The local server intentionally has no production credentials and uses an unreachable loopback backend; it opens at the real Portable entry screen. Authenticated/provider-connected manual acceptance requires an authorized isolated salon/session; it has not been represented as passed. The separate QA browser harness exercises the actual workspaces with fictional data and is not registered as the product preview.

No deploy is authorized in this task. A later release must reconcile this scoped patch with the exact then-current production source and follow the repository release policy. No native iOS/mobile acceptance or native binary update is part of this change.
