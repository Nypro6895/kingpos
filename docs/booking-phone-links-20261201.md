# Phone booking app/browser flow — 2026-12-01

Implementation-only. No deployment, push, app upload, production booking or payment.
Frozen revision 2 uses a modal so the phone choice does not push the full-height booking layout below the viewport. Source starts from 38ad440, preserving the earlier primary-service staff patch. This task's overlay contains only phone-link files; integrate with the current production and most recently uploaded native sources before release.

## User flow

Direct `/book/<salon UUID>` links opened in an iPhone or Android browser show a dismissible modal with “Open in Reylumi” and “Continue in browser”. Escape or the browser choice dismisses the prompt in place, retaining the current booking form. The prompt does not appear for native Reylumi user agents, standalone installed web apps, desktop browsers, or `openIn=browser` fallback URLs. Embedded booking flows remain inside their existing host.

The app button is an explicit user gesture, never an automatic app probe or timed redirect. Public query selections carried by the incoming link are retained: serviceId, staffId, date, startAt, inspiration, lookId and source. Unsupported identity, capability and redirect parameters are stripped. Form edits made only in the browser are kept there when continuing in the browser; they are not transferred to the app.

The dedicated `reylumi-booking://book/<UUID>` scheme is newly registered by the native update. This avoids sending customers into an older iPhone app that recognizes the old scheme but cannot route a booking. iOS's system confirmation may appear; if the app cannot open, a visible message keeps the browser option available. Android uses a package-targeted Intent with the same dedicated scheme and an HTTPS fallback to the booking with `openIn=browser`. Browsers that restrict launching external apps can still use the browser option.

This flow does not promise installed-app detection or change the phone's default browser. “Continue in browser” means the current browser, including a browser embedded in another app.

## Native routing

- iOS: registered the new scheme without removing the existing one. Validated booking routes enter the existing public destination machinery on cold and warm delivery, preserve the installed workspace, open hosted-only routes online, retain explicit exit controls, and deduplicate delivered sequences. Check-in and Market returns remain wired.
- Android: added the BROWSABLE booking scheme, singleTop delivery, cold/warm intent handling, and pending offline-link state across recreation. The QA-local variant ignores external production booking intents.
- Both parsers require a trusted HTTPS host or the explicit booking scheme, an exact UUID route, no userinfo/port/fragment, and bounded nonduplicate supported query fields. Unknown fields cannot become destinations or authorization.
- The current Apple association remains check-in-only. Deliberately do not claim `/book/*` as an automatic Universal Link: older installed iOS versions would swallow booking links without a handler. Android has no invented App Links signing fingerprint or new HTTPS ownership association. HTTPS booking opens the web choice first; the button invokes the updated app.

## Verification

Passed:
- TypeScript `tsc --noEmit --incremental false --pretty false` (no diagnostics).
- ESLint on the changed web modules (no warnings/errors).
- Three pure web link/platform tests plus the real BookingAppChoice + PublicBookingClient fixture on Chromium (Edge executable) and Playwright WebKit: iPhone and Android user agents, 320x568 / 390x844 / 844x390; native, desktop and fallback suppression; no automatic navigation; selected service survives browser continuation. Network and app launch are intercepted; no live writes.
- Final Android `testDebugUnitTest lintDebug assembleDebug`: successful; ten unit tests passed. Debug APK: android/app/build/outputs/apk/debug/app-debug.apk. This is a debug build, not a release/Play upload.
- Screenshots inspected: artifacts/booking-phone-links/webkit-ios.png and the final width-specific files under that directory.
- Whitespace check passed after normalizing the edited page's line endings.

Pending:
- Xcode compile and XCTest execution: unavailable on this Windows machine. Added iOS parser tests and cold/warm hosted booking tests in NavigationPolicyTests and LocalHostedReturnTests; these have not been executed here.
- Actual app launch, iOS system confirmation, Android browser Intent fallback, offline retry/rotation, and app/browser interoperability on physical phones. Browser fixtures do not prove these.
- Current release integration and full production build; native updates are required for both platforms. Do not publish this as already available in an installed older app.

Optional Live Preview was not running and was not launched. The project journal schema currently accepts web/ios channels only; the completion event lists all Android source files and verification, with Android publication remaining separate.

References consulted:
- https://developer.chrome.com/docs/android/intents — user-gesture launch and browser fallback.
- https://developer.apple.com/documentation/xcode/allowing-apps-and-websites-to-link-to-your-content — Universal Link behavior and user choice.
