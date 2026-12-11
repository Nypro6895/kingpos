# Precise GPS search-session privacy clarification — review candidate

Base: `fb6ce9b18b5b3bec192602670d5b9ec117d7e6d7`. Isolated source: `C:/Reylumi-worktrees/store-privacy-clarification-20261210`. **Awaiting owner approval of legal/public disclosure. Not deployed, not integrated into root, not submitted or attested in App Store Connect.**

The product patch appends exactly one approved-for-review English sentence to the existing Location and maps paragraph in `lib/legal-policies.ts`:

> When GPS is used for search, search-session records can also retain the coordinates returned by your device, including exact coordinates, with account or viewer identifiers to keep distance calculations, results, sorting, and pagination consistent.

It makes existing retained GPS behavior explicit: current search SQL stores exact GPS in canonical/rank origin/region plan alongside account/viewer. It changes no data collection, permission, tracking, retention, authorization, payment, record or API. Existing policy dates, operator, routes, anchors and every other byte of product source are preserved. Authenticated/guest web and bundled native legal content share this module. Windows hosted content follows the reviewed web release; no new shell code is proposed.

Translation review: public LegalDocumentPage renders raw policy strings directly, without WorkspaceText. Root HTML is en; the VI context catalog has no current policy paragraph/title mapping. Workspace translations require explicit wrapper use, not a document-wide translator. Therefore no Vietnamese product string was invented or added. The companion review packet contains a natural Vietnamese explanation for the owner, not a false claim of a VN legal page.

Validation:

- Existing legal privacy/render and approved retention suites: **13/13 PASS**; dates, policy anchors, linked data/security disclosures, deletion wording and approved retention boundary stay intact.
- Actual local Next route `http://127.0.0.1:51946/privacy`: HTTP 200 and exact candidate sentence verified from this worktree with both background-dispatch flags disabled. Own server was stopped after QA; no other server was touched. Live Preview viewer was not running and was not launched.
- Chromium actual page/CSS: **23 viewport sizes × 2 browser locales = 46 PASS**. No horizontal text overflow or paragraph clipping; en-US and vi-VN browser settings both retain existing English-only policy content. Mobile portrait 320/360/375/390/414/430 with mirrored landscapes 568/640/667/844/896/932; tablet 768×1024, 820×1180, 1024×1366 and rotations; desktop 1280×800, 1366×768, 1440×900, 1920×1080, 900×600. Representative 320/820 screenshots inspected. This is browser automation, not physical iOS, Safari or Windows minimum-window acceptance.
- Scoped ESLint: 0 errors / 0 warnings. CRLF-aware diff whitespace check PASS. Exact before→after byte comparison confirms one sentence only. No full app build repeated for this string-only candidate; owning tests compile actual module and renderer.
- Existing Next dev connection()/uncached-route diagnostic appeared 4 times in browser logs. Its owning ExperiencePage/privacy/layout source is byte-identical to base; this patch changes only text. No additional browser errors were observed. Do not label the console entirely clean or treat this as a new approved source fix.

Proofs: `C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/privacy-patch/`: legal-tests.log, scoped-eslint.log, dev-source-verification.json, viewport-report.json, scope-and-qa-proof.json, screenshots and frozen patch/hash manifest. The Next dev command generated AGENTS/next-env changes; those automatic changes were restored byte-for-byte from base before handoff and are not included.

Review/publication gate: `docs/release-policy.txt` requires a separate decision for unresolved legal/App Store declarations. The candidate is now concrete and tested. Coordinator must obtain approval of this exact sentence/precise-location disclosure before integrating/publishing or attesting labels. Do not ask again about Reylumi LLC, US distribution or the established support email. After approval, follow normal baseline/bundle release coordination; current live G/TestFlight 114 remain unchanged by this worktree.
