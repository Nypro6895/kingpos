# Explore error recovery and correlation — 2026-12-22

## Verified production baseline

- Domain: `reylumi.com`; observed production deployment `dpl_b5TXL9BmrcoRyjbxb32xXakfM4Wu`.
- The published `combined-20261217-2055-web` receipt maps that deployment to commit `5bba7a4607e3a027b3e4be7e04bb73552342ded1` and records deployed-archive verification.
- Production dependencies are Next.js **16.4.6** and React **19.2.9**. The older `main` branch is not this production source.
- Read-only baseline verification was repeated after the preview test; the domain still pointed at the same deployment. No production promotion, database operation, account operation or message delivery was performed.

## Confirmed defect and causal limits

The shipped Explore error component destructures `unstable_retry` and assigns it to `onClick`. Next 16.4.6 passes `retry`, not `unstable_retry`. The shipped button therefore has no click handler. This independently explains why clicking **Try again** did nothing, whereas a full document reload could recover.

The production log at 2026-12-22 20:45:00.560 America/Chicago contains `Explore search retried after database timeout`. The baseline helper emits this only for PostgreSQL `57014` and retries that read once. This proves a database timeout occurred. It does **not** establish the exception that originally activated the user's error boundary. A streamed response can also start with HTTP 200 and later fail.

The historical trigger remains unproven: the old boundary did not capture the browser error or digest. The synthetic timeout below validates recovery and diagnostics; it must not be reported as reproducing the original production database incident or fixing database performance.

## Changes

- Use Next 16.4's `retry` callback; if unavailable, the user-initiated button performs a document reload. No automatic reload loop, mutation replay or timeout increase.
- Replace the blanket connection diagnosis with neutral recovery text and a safe support reference.
- Proxy generates a fresh UUID for each Explore request, replaces any supplied correlation header, and forwards/returns `x-reylumi-explore-request-id`. No persistent user/device identity is added.
- Primary Explore identity, workspace, routing and startup failures emit `explore_error` with a phase, safe error classification, digest and request ID. Redirect/not-found control flow continues through `unstable_rethrow`.
- `onRequestError` records framework-render failures for Explore, including descendant routes. The existing background dispatcher is unchanged.
- The client boundary reports once per error occurrence to `/api/explore/errors`. The endpoint accepts same-origin JSON, reads at most 1024 streamed bytes within 1500 ms, and has a 30-per-minute per-instance budget. Logging/transport failure cannot disable retry.
- Logs contain fixed error categories, bounded digest/UUID fields and approved bundle locations. They omit raw messages, source samples, search strings, full URLs, cookies, tokens, user IDs and coordinates. Browser reports are explicitly labeled untrusted observations.
- Browser-only errors without a server digest have an independent `reportId`; originating `requestId` stays null rather than inventing a server correlation. Server-originated errors carry an `explore:<requestId>` reference that links all three observations.

## Safari verification

Isolated QA branch: `qa/explore-safari-errors-20261222`, commit `39e398efe370387aa1cb963c1c4d1d684d5dcf8b`.
Verified preview: `dpl_3bpGjM3uYgpWLFE87sAmwPXhBCEb`.
The QA tree contains only a synthetic fail-once app and the relevant production modules; no database/auth clients or background dispatcher. Never merge the QA-only tree into a release.

Observed directly in the user's Safari:

1. `/before/explore` throws one synthetic timeout and displays the frozen production error component. Clicking **Try again** leaves the error unchanged.
2. `/explore` throws the same kind of synthetic timeout through the repaired component and shows `Reference: explore:b56c8e65-0ddd-452a-8524-001ff5fa25bc`.
3. Clicking **Try again** changes the page to **Explore loaded successfully**, with no document reload required.
4. Vercel runtime logs show `server-read` (`phase: startup`, `kind: timeout`), `server-render` (`ReadConnectionError`, `kind: timeout`) and `browser-report` all carrying request ID `b56c8e65-0ddd-452a-8524-001ff5fa25bc` and the identical digest.
5. Server-render log ID: `01MAGDZXG2A4AXJ3BTEE9EFC1Y`; Vercel platform request ID: `gpt5h-1797995361654-7568927974ef`; observed at 21:09:21.794 America/Chicago.

The browser's category for this redacted server error is correctly generic (`render`); the linked server record provides the authoritative timeout classification.

## Local verification and reproduction

- Full application production build, including offline asset generation: passed on production-pinned dependencies.
- TypeScript and scoped ESLint: passed.
- Diagnostic unit/runtime tests cover correlation, private-field rejection, bounded reports, redirect preservation, proxy header replacement and real retry invocation. Existing Explore cancellation/operational metric suites remain passing.
- Local fixture production build: passed. Opening a localhost listener was denied by the execution sandbox (`listen EPERM`); Safari verification therefore used the isolated Vercel preview instead.

For an environment permitted to listen locally:

```sh
node --test tests/explore-error-diagnostics.test.mjs tests/explore-request-cancellation.test.mjs tests/explore-operational-metrics-runtime.test.mjs
cd tests/fixtures/explore-error-app
NEXT_TELEMETRY_DISABLED=1 REYLUMI_DISABLE_BACKGROUND_DISPATCH=1 npm run build
NEXT_TELEMETRY_DISABLED=1 REYLUMI_DISABLE_BACKGROUND_DISPATCH=1 npm start
```

Open `http://127.0.0.1:3137/before/explore` and `/after/explore` in a fresh browser session. A session cookie makes the synthetic failure happen only on the first request, including across server instances. The deployed QA-only tree maps the after route to `/explore` and maps `@/*` to its copied `production/*` modules.

## Release status and next incident

This is a web-compatible implementation; no native bundle/bridge change or iOS build is required. The repaired full application has not been promoted to `reylumi.com` by this task.

After an authorized release, match a visible `explore:<UUID>` support reference to `event: explore_error` in runtime logs for that deployment. Use `source` and `phase` to locate the failing read or render, and inspect that request's platform logs. A browser-only reference must be matched by `reportId`/numeric digest instead. Do not infer the historical cause from the synthetic QA timeout.
