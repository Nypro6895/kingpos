# Salon status editor regression audit — November 30, 2026

Source: `C:/Reylumi-worktrees/salon-status-settings-20261130`, initially `2f25334`. This audit covers the approved continuous-calendar implementation and its operating-status backend. Local/synthetic data only; no production writes or publication.

## Findings and repairs

1. **Malformed typed dates could crash the calendar.** A five-digit year produced `Invalid time value`. Reproduced in `qa-browser-before.txt`. Both date fields now reject unsupported/malformed values before changing calendar state. Upper-bound month/key navigation cannot leave the supported four-digit year range.
2. **Future manual openings were missing from next-opening labels.** Reproduced with no weekly hours: next-opening time was null despite an override starting tomorrow. The resolver now includes the manual opening at local midnight while preserving regular openings that occur sooner, lifecycle restrictions and exclusive override end dates. Before evidence: `qa-tests-before.txt`.
3. **Changing salon props retained the previous salon draft/permission while loading.** Reproduced in `qa-context-before.txt`. The editor is now keyed by salon ID; switching salons remounts a loading-only editor until the selected salon's settings/permission arrive.
4. **Post-save reads could overwrite a newly started draft or leave misleading stale controls.** Mutation controls now remain locked through the read after a successful write. If that read fails, the editor explicitly reports that the write succeeded and provides a read-only Retry. The retry does not issue another write. Browser regressions exercise delayed reads and failure recovery.
5. **Now could retain yesterday when a popup crossed salon-local midnight.** A Now draft is now explicitly linked to the current salon date at final submission. Future scheduled start dates stay fixed. A clock-controlled regression verifies the submitted date across midnight.

## Verification

- `node --test tests/salon-status-override.test.mjs`: 10 passed. Includes PostgreSQL migration/RLS/public visibility, runtime schedules/overrides/lifecycle/overnight boundaries, strict dates, month/leap/DST arithmetic, scheduled manual opening labels and upper date bounds.
- `node tests/salon-status-editor.browser.mjs`: passed with synthetic server actions against the actual editor/calendar, app tokens and shared CSS. Covers continuous selection, one final write, manual/automatic reopening, open/close, range boundaries, save failure draft retention, duplicate submission, typing/keyboard, load retry, slow refresh, salon switch, malformed dates, maximum year, midnight, touch and small/landscape viewports.
- Targeted ESLint passed. Final production build and TypeScript passed.
- Evidence under `artifacts/salon-status-settings/`: `qa-tests.txt`, `qa-browser.txt`, `qa-lint.txt`, `qa-build-final.txt`; extended browser evidence is also recorded by `range-browser.txt`.

Live database migration and authenticated hosted acceptance are still pending. Chromium touch/viewport tests do not establish Safari or physical iOS acceptance. No deployment was performed and the optional Live Preview viewer was not running or launched.
