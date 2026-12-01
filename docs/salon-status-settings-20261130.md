# Salon profile settings and continuous date-range status editor

Implementation requested November 30, 2026 (America/Chicago). Local implementation only: no deployment or production database changes.

## Source and scope

Worktree: `C:/Reylumi-worktrees/salon-status-settings-20261130`, branch `feature/salon-status-settings-20261130`. Starting baseline: `0de9b78`; publication must reconcile the then-current production source. Other worktrees and servers were not changed.

The owner approved a single-calendar design after reviewing a three-state illustration, with the explicit requirement to match the app's visual style. This revision replaces the intermediate accordion design.

## Final behavior

- Profile settings groups cover/logo buttons together, gives save/cancel a clear footer, and styles the full-settings link as a navigation row.
- The salon website owner header shows the opening-hours pencil and Status action beside the current open/closed display. The alternate profile layout also has Status.
- One existing profile Modal contains Close/Open selection, a start/end summary and one shared calendar. It uses the app's typography, global color/surface tokens, shared Settings controls, 9px control borders and existing popup frame. Desktop popup width is 440px; mobile keeps the existing scrollable sheet behavior with a sticky primary action.
- Start defaults to Now. Tapping a future calendar day selects when regular hours resume directly, without opening a second picker.
- Tapping the start summary then a date changes the start and automatically advances to end selection. No per-date Done or date modal. An earlier/same end tap becomes a new start. Range highlighting excludes the date regular hours resume.
- Reopen manually is an inline selected/unselected control, not a dropdown. Clearing the end retains an indefinite override.
- One final submit sends one complete override. Date selections do not write intermediate states. An in-flight guard prevents duplicate writes, and failures retain the draft.
- Open supports the same current/future start and optional end, with one final action. Resume regular hours deletes the override and follows the weekly/holiday schedule; it does not force opening outside those hours. Hour setting opens the existing weekly editor.
- The current saved status remains distinct from the unsaved draft. Permanently closed/inactive lifecycle restrictions take priority. Existing appointments and the underlying weekly/holiday schedules are preserved.
- Calendar has explicit date labels, current/selected dates, disabled past days, one tab stop and arrow/Home/End/PageUp/PageDown navigation. Optional inline date typing remains available. Month arithmetic uses local date keys with UTC arithmetic across DST/year/leap boundaries.
- Controls and instructions use the existing Vietnamese workspace translation provider.

## Storage and release dependency

Apply `supabase/migrations/20261130231100_salon_status_overrides.sql` through the normal release process before enabling writes. This additive migration creates one override row per salon under existing salon-settings permissions/RLS. A single upsert/delete changes that row; schedules and appointments are not changed.

The public operating-status RPC retains its existing signature and public visibility/lifecycle gates. A tagged override object shares its special-hours JSON envelope and is mapped separately from holiday rows. Anonymous callers cannot directly read/write the table. Public profile and Explore status reads honor the override, and future closures suppress false next-opening labels.

No native/bridge/configuration changes were made. A hosted web-compatible publication does not require a new native build.

## Validation

- Production build and TypeScript passed: `artifacts/salon-status-settings/range-build-final.txt`.
- Targeted ESLint passed: `range-lint.txt`.
- Eight runtime/PostgreSQL/calendar checks passed: `range-tests.txt`. Includes strict dates, immediate/future/manual changes, local reopening midnight, lifecycle priority, holidays, overnight behavior, PostgreSQL migration/RLS/public gates, public adapter mapping and leap/month/keyboard calculations.
- Actual source editor/calendar browser fixture passed: `range-browser.txt`. Includes continuous start→end selection, default Now→end selection, no writes before submit, immediate/manual/scheduled changes, range boundaries, error retention, typing alternative, keyboard month movement, duplicate-submit guard, hour link, 390px/320px overflow and permission denial.
- Inspected source-component screenshots: `status-range-mobile.png`, `status-range-desktop.png`, `status-range-now-mobile.png`. Fixture uses the app's actual root tokens and imported shared CSS plus its dialog geometry, with synthetic server actions. It is not an authenticated hosted backend acceptance test.

No physical iOS, Safari or production acceptance is claimed. Migration is not applied to production. Optional Live Preview was not running and was not launched or registered to a fixture.

## Follow-up regression audit

See `docs/salon-status-qa-20261130.md` for reproduced edge cases and repairs. The latest revision also guards malformed year input, refreshes safely after a successful save, isolates drafts per salon, honors future manual opening labels, and keeps Now current across local midnight. Latest verification: 10 runtime/database/calendar tests, extended browser/touch checks, targeted lint and final production build. Evidence uses the `qa-*` files in the same artifacts folder. Not deployed.
