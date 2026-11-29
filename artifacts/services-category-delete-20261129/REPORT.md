# Services categories and confirmed bulk deletion — 2026-11-29

Implemented in C:/Reylumi-worktrees/services-category-bulk-delete-20261129 on top of 440aa63, preserving the preceding booking staff-cycle release. Not deployed. Migration not applied to any production database. No actual service/customer/appointment was deleted during this task.

Behavior:
- Services settings opens with category cards and service counts; choosing a category reveals its services. Uncategorized entries are included. Search/status filters refine matching categories and their contents; Back to categories returns to the category list.
- Select services enables individual selection and Select all visible services. Selected services can be deleted together; confirmation is tied to the exact selected IDs and salon, and changing the selection invalidates the earlier confirmation.
- Delete preflight checks current permission, salon ownership of all selected IDs, and the count of linked bookings. It cannot delete. The confirmation warns about linked bookings but permits deletion. Cancel performs no deletion.
- Confirm removes services from the catalog, disables public booking/POS availability, and deactivates their add-on links. It preserves service IDs and all existing booking/financial references and snapshots. The implementation records deleted_at rather than physically erasing historical reference rows. A trigger blocks stale drafts from clearing the deletion marker or reactivating a deleted service.
- Settings, booking setup, and profile selection readers exclude deleted catalog rows. Existing historical readers retain access to reference data. Staff deletion retains its existing historical protections.
- New services created inside a category default to that category. Service deep links can open their category after asynchronous data admission.
- Selected services with unsaved edits require Save/Cancel before deletion; existing drafts in other services are retained.

Verification:
- Six tests passed, including real React category/selection/confirmation flows on Chromium and WebKit at 390, 820 and 1440 widths, SQL execution in PGlite, permission/salon/confirmation action boundaries, service creation and add-on/POS regressions. Tests use isolated synthetic data and mock external mutations.
- SQL test proves linked bookings do not block confirmed removal, booking IDs/names/times/prices remain byte-equivalent, foreign-salon batches are atomic, missing permission fails, and deleted services cannot be reactivated by stale saves.
- TypeScript and local production build verification are recorded in types.log and final-build.log. No independent-session PostgreSQL concurrency or physical-device acceptance is claimed.
- Screenshots in this folder were inspected for category and warning/selection layouts. Optional Live Preview was not running; it was not launched.

Integration requires applying supabase/migrations/20261129020000_services_catalog_deletion.sql BEFORE publishing the updated reader/action/UI code. This is an additive migration; existing services default to undeleted. The generic settings server action name is retained; service deletion uses an array of IDs and an explicit confirmation flag. Production/native integration must assess current hosted/bundled source and preserve all other released work.

Final production build and TypeScript passed. ESLint reports zero errors and one pre-existing effect-dependency warning. Frozen source is ready for integration; production migration/deployment remain pending.
