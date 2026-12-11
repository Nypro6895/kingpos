# Shared guest and legal touch targets

The actual anonymous deletion-recovery route, including its legal/guest wrapper, exposed9shared controls below the existing44px requirement: Search32px, Login/Create account40px, six footer links24px. This patch only changes the4owning Tailwind class strings in GuestNavigationShell and LegalFooter.

Search and header auth links now use existing min-h-11. Footer links use inline-flex min-h-11 min-w-11 items-center justify-center, retaining existing text/font/padding/gaps/hrefs/focus and hover styles. Search remains centered inside its existing44px input; the guest header grows4px where auth links previously defined its height; footer rows grow to fit accessible targets and may wrap sooner.

Read owning components, all callers, existing history/blame and Next16.4.6 local CSS docs before editing. Shared callers include legal pages, login/signup, Settings footer, salon-switcher fallback and AppLocalShell. Navigation destinations, search submission, translations, admission/permissions, cookies, API/RPC/payment/Storage behavior and schema are unchanged. No code was removed.

This affects web and bundled iOS UI/CSS, so coordinator must include native116 after full native gates. No Windows host/IPC/config binary change. No migration, secrets, permission or legal declaration change.

Verification pending at initial implementation: actual recovery23viewports in Chromium/WebKit, sibling privacy/login/signup/Explore, scoped search/navigation/legal tests, lint/typecheck and production build. Coordinator owns deployment; physical-device keyboard/cutout/assistive-tech acceptance remains separate.
