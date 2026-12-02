import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { buildReadonlyPublisherGraph, readonlyPublisherBrowserServer, readonlyFixtureIds as ids, readonlyFixtureCopy } from "./helpers/market-publisher-readonly-browser.mjs";

const artifacts = path.resolve("artifacts/all-pending-release-20261201/market-readonly-ui");
const mutateButton = /^(?:Activate|Buy|Connect|Open and connect|Remove|Approve update|Kích hoạt|Mua|Kết nối|Gỡ|Chấp thuận)/i;

test("read-only publisher components have no mutation/server-action import graph", async () => {
  const result = await buildReadonlyPublisherGraph();
  const inputs = Object.keys(result.metafile.inputs).map(file => file.replaceAll("\\", "/"));
  assert.ok(inputs.some(file => file.endsWith("app/market/developer-app-details.tsx")));
  assert.ok(inputs.some(file => file.endsWith("app/market/publisher-profile.tsx")));
  assert.ok(inputs.some(file => file.endsWith("app/market/market.module.css")), "uses actual component CSS modules");
  assert.ok(inputs.some(file => file.endsWith("app/market/publisher-profile.module.css")));
  assert.deepEqual(inputs.filter(file => /(?:developer-apps\.tsx|developer-app-actions\.ts|developer-platform\/actions\.ts|market-platform\/commerce\.ts|market-platform\/server\.ts)$/.test(file)), []);
  fs.mkdirSync(artifacts, { recursive: true });
  fs.writeFileSync(path.join(artifacts, "readonly-import-graph.json"), JSON.stringify({ synthetic: true, typeOnlyServerImportsErased: true, inputs }, null, 2) + "\n");
});

test("actual read-only details, publisher pages and restored Market entry work on desktop and phones", { timeout: 180000 }, async () => {
  fs.mkdirSync(artifacts, { recursive: true });
  const fixture = await readonlyPublisherBrowserServer();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" });
  const report = { synthetic: true, actualComponents: ["DeveloperAppDetails", "PublisherProfile", "MarketClient"], fixtureBoundaries: ["Next link/image/navigation", "workspace translation backed by actual dictionaries", "strict throwing server-action stubs"], networkPolicy: "Block all non-loopback requests and every non-GET request", sourceHashes: fixture.sourceHashes, cases: [], blockedRequests: [], pageErrors: [] };
  try {
    for (const [width, language] of [[1440, "en"], [390, "en"], [390, "vi"], [320, "vi"]]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      await page.addInitScript(language => sessionStorage.setItem("publisher-fixture-language", language), language);
      page.on("pageerror", error => report.pageErrors.push({ width, language, message: error.message }));
      await page.route("**/*", route => {
        const request = route.request(), url = new URL(request.url());
        if (request.method() !== "GET" || url.origin !== fixture.origin) {
          report.blockedRequests.push({ method: request.method(), origin: url.origin, pathname: url.pathname });
          return route.abort("blockedbyclient");
        }
        return route.continue();
      });
      const visit = pathname => page.goto(fixture.origin + pathname);
      const suffix = `salon=${ids.salon}&lang=${language}`;
      const translated = (en, vi) => language === "vi" ? vi : en;
      const assertNoMutation = async (scope = page) => {
        assert.equal(await scope.getByRole("button", { name: mutateButton }).count(), 0, "no activation/payment/connection/removal control");
        assert.equal(await scope.locator("form").count(), 0, "read-only surfaces contain no submit form");
        assert.deepEqual(await page.evaluate(() => window.__publisherQa.actionCalls), []);
      };
      const assertWithinViewport = async () => {
        const overflow = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth, dialogs: [...document.querySelectorAll("dialog[open]")].map(dialog => ({ scroll: dialog.scrollWidth, client: dialog.clientWidth })) }));
        assert.ok(overflow.document <= overflow.width + 1, `page overflow at ${width}: ${JSON.stringify(overflow)}`);
        assert.ok(overflow.dialogs.every(dialog => dialog.scroll <= dialog.client + 1), `dialog overflow at ${width}: ${JSON.stringify(overflow)}`);
      };
      await visit(`/_fixture/details?${suffix}`);
      await page.getByRole("button", { name: translated("View details", "Xem chi tiết"), exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor({ state: "visible" });
      assert.match(await dialog.innerText(), /Synthetic QA Salon/);
      assert.equal(await dialog.getByRole("combobox", { name: "Developer app version" }).inputValue(), ids.currentVersion);
      await dialog.getByRole("heading", { name: readonlyFixtureCopy("Newly requested access", language), exact: true }).waitFor();
      await dialog.getByRole("combobox", { name: "Developer app version" }).selectOption(ids.olderVersion);
      assert.equal(await dialog.getByRole("combobox", { name: "Developer app version" }).inputValue(), ids.olderVersion);
      await assertNoMutation(dialog); await assertWithinViewport();
      await page.screenshot({ path: path.join(artifacts, `details-${width}-${language}.png`), fullPage: true });
      await dialog.getByRole("button", { name: "Close developer app", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: translated("View details", "Xem chi tiết"), exact: true }).click();
      await dialog.waitFor({ state: "visible" });
      assert.equal(await dialog.getByRole("combobox", { name: "Developer app version" }).inputValue(), ids.currentVersion, "closing clears the previous version selection");
      await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: translated("View details", "Xem chi tiết"), exact: true }).click();
      await dialog.waitFor({ state: "visible" });
      const publisherLink = dialog.getByRole("link", { name: /Synthetic Studio/ });
      const publisherHref = await publisherLink.getAttribute("href");
      assert.equal(new URL(publisherHref, fixture.origin).searchParams.get("salon"), ids.salon);
      await publisherLink.click();
      await page.waitForURL(`**/market/publishers/developer-${ids.publisher}?salon=${ids.salon}`);
      await page.getByRole("heading", { name: "Synthetic Studio", exact: true }).waitFor();
      assert.equal(await page.locator("html").getAttribute("lang"), language, "fixture language survives document navigation");
      assert.equal(await page.getByRole("dialog").count(), 0);
      const externalProduct = page.getByRole("link", { name: /View in Market|Xem trong Market/ });
      const productHref = await externalProduct.getAttribute("href");
      const productUrl = new URL(productHref, fixture.origin);
      assert.equal(productUrl.searchParams.get("salon"), ids.salon);
      assert.equal(productUrl.searchParams.get("plugin"), `external:${ids.app}`);
      await assertNoMutation(); await assertWithinViewport();
      await page.screenshot({ path: path.join(artifacts, `publisher-external-${width}-${language}.png`), fullPage: true });
      await externalProduct.click();
      await page.getByRole("dialog").waitFor({ state: "visible" });
      assert.match(await page.getByRole("dialog").innerText(), /Synthetic Public Menu/);
      await assertNoMutation(page.getByRole("dialog"));
      await page.screenshot({ path: path.join(artifacts, `market-deeplink-${width}-${language}.png`), fullPage: true });
      await page.keyboard.press("Escape"); await page.getByRole("dialog", { name: "Synthetic Public Menu" }).waitFor({ state: "hidden" });
      const card = page.locator(`[data-developer-app="${ids.app}"]`);
      await card.getByRole("button", { name: readonlyFixtureCopy("View details", language), exact: true }).click();
      await page.getByRole("dialog", { name: "Synthetic Public Menu" }).waitFor({ state: "visible" });
      await assertNoMutation(page.getByRole("dialog", { name: "Synthetic Public Menu" }));
      const helpers = await page.evaluate(() => window.__publisherQa.helpers);
      assert.equal(helpers.matching.status, "ready"); assert.equal(helpers.foreign.status, "select-salon"); assert.equal(helpers.foreignCount, 0);
      await visit(`/_fixture/details?salon=${ids.otherSalon}&lang=${language}`);
      assert.equal(await page.locator(`[data-developer-app="${ids.app}"]`).count(), 0, "wrong-salon observation is hidden");
      assert.equal(await page.getByRole("dialog").count(), 0);
      await assertNoMutation();
      await visit(`/market/publishers/reylumi?${suffix}`);
      await page.getByRole("heading", { name: "Reylumi", exact: true }).waitFor();
      await page.getByRole("status").filter({ hasText: readonlyFixtureCopy("Print Check is not available.", language) }).waitFor();
      const internalHref = await page.getByRole("link", { name: /View in Market|Xem trong Market/ }).getAttribute("href");
      const internalUrl = new URL(internalHref, fixture.origin);
      assert.equal(internalUrl.searchParams.get("salon"), ids.salon); assert.equal(internalUrl.searchParams.get("plugin"), "internal:print-check");
      await assertNoMutation(); await assertWithinViewport();
      await page.screenshot({ path: path.join(artifacts, `publisher-official-${width}-${language}.png`), fullPage: true });
      report.cases.push({ width, language, passed: true, detailsVersionCloseEscape: true, publisherNavigation: true, explicitSalonLinks: true, actualMarketExternalDeepLink: true, wrongSalonHidden: true, printCheckUnavailable: true, mutationActionCalls: 0 });
      await page.close();
    }
    assert.deepEqual(report.pageErrors, []);
    assert.deepEqual(report.blockedRequests, [], "UI made no external or write requests");
    assert.ok(fixture.requests.every(request => request.method === "GET"));
    report.passed = true;
  } finally {
    fs.writeFileSync(path.join(artifacts, "browser-report.json"), JSON.stringify(report, null, 2) + "\n");
    await browser.close(); await fixture.close();
  }
});
