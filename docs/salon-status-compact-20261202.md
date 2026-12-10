# Approved compact temporary-closure UI — December 2, 2026

The owner approved the four-state image in this chat, then explicitly authorized implementation. This revision replaces the two separate hours/status buttons with one transparent PNG pencil immediately after the operating-status text. Both profile layouts use the same trigger. Normal public hours viewing remains available.

The centered rounded popup is titled **Temporary closure**. Its initial state contains two compact From/Reopen rows, a Reopen manually checkbox, one orange save action, and a single **Operation hours** text link at the bottom. The calendar is hidden until a date is requested. Choosing a start date automatically advances to the reopen date in the same calendar; no intermediate Done, secondary date picker, or Schedule change step exists. Empty end-date selection requires choosing a date or explicitly selecting manual reopening before any write.

Saved active/scheduled overrides show a compact summary, **Return to regular hours**, and **Edit closure**. Returning to regular hours removes the override; it does not force the salon open. Normal weekly/special hours and lifecycle restrictions keep their existing priority. The existing server permission checks, salon-time-zone dates, exclusive reopen date, duplicate-write guard, loading isolation, and saved-write/read-failure recovery are preserved.

## Source and integration

- Worktree: `C:/Reylumi-worktrees/salon-status-compact-20261202`.
- Base: `14034bb`, including the original status feature and its regression fixes. Do not integrate only the earlier pre-audit status snapshot.
- Dependency: `salon-status-settings-20261130`, including its existing additive migration `202611300001_salon_status_overrides.sql`. This revision introduces no migration or backend change.
- Merge the scoped revision into the exact release baseline through the normal release policy. The worktree is a feature source, not a complete current production release source.
- Web-compatible changes only; no Swift, bridge, entitlements or native configuration changes. No deployment or production data writes were performed.

## Verification

- `node tests/salon-status-editor.browser.mjs` runs the current compact suite (`tests/salon-status-compact.browser.mjs`). It extracts the actual profile Modal and trigger, bundles the real header/editor/calendar, compiles the real app CSS, and substitutes only external data/identity/translation services.
- Browser coverage: single transparent trigger and PNG alpha, compact initial popup, continuous start/end selection and one final write, manual closure, saved summary/reset/edit, footer placement, focus trap/Escape/focus restoration, save failure draft retention, duplicate submit, permission denial, saved-write/read-failure recovery, salon switch, midnight rollover, keyboard navigation, touch, and narrow/landscape/desktop layouts.
- `node --test tests/salon-status-override.test.mjs`: ten runtime/calendar/PostgreSQL checks.
- Targeted ESLint and production build/TypeScript; evidence in `artifacts/salon-status-compact/`.
- Screenshots: `profile-mobile.png`, `close-now-mobile.png`, `range-mobile.png`, `manual-summary-mobile.png`, `range-desktop.png`. These are actual components with synthetic data, not authenticated live acceptance.
- Build uses placeholder public backend configuration and disables background dispatch. No hosted-provider, Safari or physical-iOS acceptance is claimed.
- The optional Live Preview viewer was not running; it was not launched and no other chat's server was reused.
