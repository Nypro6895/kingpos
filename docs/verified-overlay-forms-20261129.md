# Verified hosted overlay repairs — 2026-11-29

Baseline: the exact live `dpl_GDpdqkDZhAAFMtAU9539LsEJyr4R` source, including the verified POS History and focus repairs. This adds UI-only parts of the previously queued layout hardening patch; it does not import that older checkout or redesign product pages.

## Reproduction and cause

Current-source component fixtures reproduce Settings avatar/phone actions blocked by the page footer, and focused fields/primary actions below a reduced visual keyboard viewport in social reports, My Place, Beauty, Forum, QuickBooking and support chat. Source inspection confirms affected overlays still used the layout viewport. Forum paint containment also clips an open card menu; Custom Service can exceed a short landscape screen.

An opt-in hook fits only an active affected overlay when the visual viewport is reduced. It coalesces resize/pan work, scrolls modal panels only, accounts for nested sticky edges, and restores owned inline styles/listeners on keyboard dismissal or unmount. Pinch zoom and already-resized layout viewports receive no second inset. Normal layout, underlying page scroll, drafts and calculation/request handlers remain intact.

Settings dialogs use the existing portal host to escape page containment. Their focus/Tab/Escape ownership yields to nested phone/email verification, preserves busy refusal and parent drafts, and cleans up on navigation/Activity. Account action positioning is static only inside that dialog context. Forum suspends containment only for the card with an open menu. Support chat follows incoming messages only when the user was already near the bottom.

## Integration boundaries

- 33 runtime files; public-booking changes are limited to the sticky-edge marker, preserving newer hosted booking behavior.
- Existing callback-focus repairs in QuickWorkspacePanel, Tax and PostSafety are retained.
- The hosted baseline has no `ReceiptSetupSection`. That independent feature is not added; its native-only fixture case is removed from this hosted test assembly.
- All added lines across the original 34 native runtime files are already present in the actual native release source based on uploaded build 106. No change to the running native workflow is required for this hosted completion.
- No provider, permission, SQL, financial formula, save action, price, request identity or routing contract changes.

## Verification

- Full Next production build including TypeScript: passed.
- Scoped ESLint: zero errors; four warnings lie on unchanged lines.
- Final overlay helper/lifecycle, Settings/Admin, Gift/workspace and social/booking suites: all selected records passed, no skips (see `artifacts/verified-overlay-forms/final-overlay.log`).
- Final financial UI, callback focus, account verification and actual-cache POS History cross-check: 35/35 passed, no skips (`final-cross-regression.log`).
- Financial fixtures cover ordinary/narrow/landscape/tablet sizes, keyboard height 360 with pan 0/60 and height 220, hit testing, typed drafts, Cancel/completion and navigation/unmount without real business writes.
- An initial financial fixture run included a receipt component absent from hosted source; that setup failure is retained in evidence and is not classified as a product defect. The final scoped assembly excludes that feature and passes.

Fixtures use actual imported client components/CSS with synthetic transport and business data. They do not prove Safari/WKWebView on physical devices. Actual live checks and exact uploaded-source verification are recorded separately after promotion.
