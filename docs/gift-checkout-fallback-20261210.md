# Gift checkout compatibility and browser recovery

Gift confirmations still require the signed-in card owner and the exact displayed
session, revision and total. This change does not weaken or replace migration
`20261210000200_gift_approval_checkout_binding.sql`, issue a card, reserve an
amount, debit a balance, or confirm a payment during navigation.

Current wallet and personal-visit error states offer **Open this checkout online**
for an open, unexpired checkout. The URL retains the same `#mobile=<token>`
fragment on the configured public HTTPS authority. A changed checkout is read
again online and requires another explicit confirmation; opening it never
replays the rejected approval. Expired/closed checkout states ask the salon to
reopen Gift cards and show a new QR instead of offering a stale confirmation link.

The updated native adapter detects quote-less wallet/personal Gift requests
before attempting the unsupported approval. It invokes only the existing
read-only mobile/owned-visit operation, checks that its account scope is still
current, and opens the existing HTTPS hosted task through `openOnline`. The
native host keeps its existing identity/cookie authority. Checkout capability
fragments stay in the navigation payload; this change adds no token logging,
diagnostic storage or automatic claim/approval.

Already-installed older JavaScript/adapters cannot be patched by an API error or
Refresh. They continue to fail safely. Their available recovery is the salon's
same checkout QR opened in a browser, the existing owner presentation-code flow,
or an app update. API refusal now explains that recovery and supplies the same
validated checkout HTTPS URL where available. New quote-aware clients keep their
ordinary confirmation path. The `#mobile` checkout is still a hosted web task;
this does not add a public/universal-link native receiver for it. Existing
`#card` delivery handoff remains separate.

Gift share/QR links no longer inherit a localhost, loopback, native-bundle or
arbitrary page origin. They use public HTTPS (`https://reylumi.com` by default).
An explicitly configured non-local HTTPS `NEXT_PUBLIC_APP_URL` remains supported
for preview releases; HTTP/loopback configuration falls back to the production
public origin so another device never receives an unusable localhost QR.

Release requires the matching web/API source and new bundled client assets.
There is no Swift or signing/identity change. A new native build is required to
make the adapter/UI available in installed bundles; no upload, Apple processing,
store availability, physical Safari/iOS acceptance, hosted cookie handoff or
provider action is established by these local tests.

Verification uses selected exact SQL plus mocked APIs, the actual native host
and HTTP adapter with a synthetic bridge, and actual components/CSS in Chrome.
The browser matrix covers phone widths 320, 360, 375, 390, 414, 430 and landscape;
768, 820, 1024 tablet sizes in both orientations; desktop widths 1280, 1366,
1440, 1920; and an 800x600 small-window case. It checks the fallback's 44px touch
target, viewport fit, no horizontal clipping, page/console errors, and preserved
checkout fragment. All records and capabilities in fixtures are synthetic. No
production/provider request or real financial operation is performed.
