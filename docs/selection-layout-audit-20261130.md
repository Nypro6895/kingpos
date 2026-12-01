# Services selection layout audit — 2026-11-30

Scope: repair the owner screenshot showing add-on names/prices truncated while the group has unused space. Implementation only; no publication.

Baseline: production source 9716d20b0fd41ff98d41f9af3f4d4a08c1a08325, captured deployment dpl_CwXrLmQiTgghj4GjnSJMYq5fUNtz. Isolated branch fix/selection-layout-audit-20261130.

## Finding and repair

The shared booking-option-row grid reserved a 34px avatar column. Both ServiceAddOnPicker and ServiceBookingStaffPicker omit an avatar, so their text landed in that column. A browser reproduction measured 34px text width inside a 622px row before the patch.

Use a two-column checkbox/text row by default and an explicit with-avatar variant for existing staff assignment rows. Wrap complete names and metadata, including unbroken names. Add-on groups respond to available container width and align independently, avoiding a stretched empty panel.

All three consumers of booking-option-row were audited. Public booking and POS use independent layouts. No financial, persistence, visibility preference, booking eligibility or Save/Cancel behavior changes.

## Verification

Final result: 33/33 tests passed; production build including TypeScript and offline asset generation passed.

- Real React components with local fixtures and write actions blocked; no production records modified.
- Chromium and WebKit at widths 320, 360, 375, 390, 414, 430, 540, 600, 760, 768, 820, 834, 1024, 1280, 1440, 1600, 1920, 2560px.
- Complete name/price text, long unbroken names, checkbox interaction, real avatar assignment rows, narrow embedded container, no horizontal overflow and enlarged 20px text.
- Related existing suites cover grouped add-on drafts/search, initial category/staff selection, Settings/Campaign/Admin keyboard sizing, Beauty/Forum/quick-booking dialogs, public booking progression/address/details/images and POS photo/starting-price behavior.
- Screenshots and logs: artifacts/selection-layout-audit-20261130 (local, ignored). Responsive regression fixture is committed under tests/selection-row-responsive.test.mjs.
- ESLint: no errors; existing useEffect translation dependency warning at services-manager.tsx:595 remains.

Chromium/WebKit viewport checks are browser evidence, not physical iPhone/iPad, native iOS, installed Windows or production acceptance. Bundled clients need integration/publication through the existing release process. Optional Live Preview was not running and was not launched.
