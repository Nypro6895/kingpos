# Customer check-in service categories — local review

Settings > Services > Customer check-in contains Show service categories and Include add-ons, using the existing device-add-ons-switch style. Defaults preserve the previous unfiltered list. Category tabs are glass buttons with a 44px touch target and horizontal overflow; changing tabs preserves selections. Disabling add-ons removes hidden extras from selection and submission totals.

Preferences are device-local on the employee POS, shared with same-origin customer tabs and projected into the existing signed paired workstation preview. Receipt revisions and acknowledgment authority remain unchanged. Customer catalog enrichment reads only IDs already admitted by the token-scoped RPC and identifies owned extras and active add-on links, including extras outside an Add-ons category. No schema migration.

Scope: Windows Portable and iPad browser/customer display. New settings and filtering are gated by the Portable eligibility hook; native iOS/mobile visuals remain unchanged. No deployment or push. Screenshots use actual components with synthetic QA data. Physical iPad acceptance and live backend verification are outside local evidence.

Validation and screenshots: artifacts/checkin-categories-20261130. Includes Chromium Windows-sized, WebKit iPad landscape/portrait, preference persistence and cross-tab change, selection across categories, hidden add-on removal, catalog admission tests and existing glass/workstation regressions.
