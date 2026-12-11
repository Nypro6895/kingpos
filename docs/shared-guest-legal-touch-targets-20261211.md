# Shared guest and legal touch targets

The actual anonymous deletion-recovery route, including its legal/guest wrapper, exposed9shared controls below the existing44px requirement: Search32px, Login/Create account40px, six footer links24px. This patch only changes the4owning Tailwind class strings in GuestNavigationShell and LegalFooter.

Search and header auth links now use existing min-h-11. Footer links use inline-flex min-h-11 min-w-11 items-center justify-center, retaining existing text/font/padding/gaps/hrefs/focus and hover styles. Search remains centered inside its existing44px input; the guest header grows4px where auth links previously defined its height; footer rows grow to fit accessible targets and may wrap sooner.

Read owning components, all callers, existing history/blame and Next16.4.6 local CSS docs before editing. Shared callers include legal pages, login/signup, Settings footer, salon-switcher fallback and AppLocalShell. Navigation destinations, search submission, translations, admission/permissions, cookies, API/RPC/payment/Storage behavior and schema are unchanged. No code was removed.

This affects web and bundled iOS UI/CSS, so coordinator must include native116 after full native gates. No Windows host/IPC/config binary change. No migration, secrets, permission or legal declaration change.

Verification completed for this exact two-file scope:

- Production Next16.4.6 build:576 offline assets/12,918,916 bytes; standalone TypeScript passes; scoped ESLint0errors/0warnings. Existing search/navigation/legal suites39passed,0failed,0skipped. Webpack cache serialization performance notices remain in the build log.
- Actual anonymous recovery page including legal/GuestNavigationShell:23viewports × Chromium/WebKit =46frames,0under44px controls/0overflow/0obscured recovery links,4actual login/privacy navigations pass. Source hashes unchanged;46anonymous screenshots retained.
- Independent sibling privacy/login/signup/Explore actual routes:184frames,1,284observations of this scope's shared targets all>=44px,0horizontal overflow,8navigation/keyboard flows pass,0page exceptions or unexpected console entries. Raw sibling suite remains FAILED for other components described below; it has not been relabeled a whole-page pass.
- QA uses actual production HTML/JS/CSS with synthetic fail-closed loopback Supabase configuration, browser external/mutation fences and background dispatch disabled. No production/provider calls or account/data/financial writes. Explore is unavailable/guest-state coverage, not normal-feed/provider acceptance. Raw expected CSP Report-Only notices and blocked-report resource logs retained and classified separately from app errors.

Additional preexisting controls were found outside this patch: login/signup inputs/submit at about40px on short viewports,40px password toggles, Explore Browse nearby40px and editorial Find salon41px. The coordinator and independent Store agent own their separate followup; this READY record only covers the two shared files above. No claim all sibling controls are resolved.

Evidence under C:/Reylumi/artifacts/release-20261210/store-readiness-20261210-followup/shared-touch: producer-validation.json, recovery-route46-r2/actual-route46-proof.json and sibling-scoped-validation.json; raw independent sibling audit is ../shared-touch-sibling-ui/proof.json.

Coordinator owns deployment and native116 full gates. Physical-device keyboard/cutout/assistive-tech acceptance remains separate.
