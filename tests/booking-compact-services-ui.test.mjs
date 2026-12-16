import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium, webkit } from "playwright-core";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { isolatedNextLink } from "./helpers/isolated-client-boundaries.mjs";
import { releaseIsolatedActions } from "./helpers/release-isolated-actions.mjs";

const evidence = "work/salon-setup/compact-services-qa";
const salonId = "11111111-1111-4111-8111-111111111111";
const descriptions = {
  gel: "Nail shaping, cuticle care and gel polish.",
  classic: "A classic manicure finished with your choice of polish, careful shaping and cuticle care.\nRelax with a hand massage, warm towels and a beautiful finish. Tell your professional about your preferred length, shape and color before your appointment begins.",
  french: "Soft pink polish with classic white tips.",
};
const longName = "Signature spa pedicure with warm towels, extended massage and your preferred polish finish";
const unbrokenName = "LongServiceNameWithoutSpaces".repeat(5);
const thumbnail = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44"><rect width="44" height="44" rx="6" fill="#edd5ca"/><path d="M12 30V17a4 4 0 0 1 8 0v13m4 0V12a4 4 0 0 1 8 0v18" stroke="#9f5d50" stroke-width="5" stroke-linecap="round"/></svg>');
const service = (id, name, price, description, extra = {}) => ({ id, name, basePrice: price, durationMinutes: 45,
  showDurationOnBooking: false, category: "Manicures", description, addOnIds: [], isAddOnOnly: false, ...extra });
const services = [
  service("gel", "Gel Manicure", 40, descriptions.gel),
  service("classic", "Classic Manicure", 25, descriptions.classic),
  service("french", "French Manicure", 45, descriptions.french),
  service("pedicure", "Classic Pedicure", 35, "A warm soak, nail care and polish.", { category: "Pedicures" }),
  service("spa", "Spa Pedicure", 55, "Exfoliating scrub, hot towels and a foot massage.", { category: "Pedicures" }),
  service("gel-pedicure", "Gel Pedicure", 50, "Pedicure with long-lasting gel color.", { category: "Pedicures" }),
  service("deluxe", "Deluxe Pedicure", 65, "Warm towels, a hydrating mask and massage.", { category: "Pedicures" }),
  service("long", longName, 125, "A long service title must preserve the full accessible name and keep price and checkbox clear.", { category: "Other services" }),
  service("unbroken", unbrokenName, 95, "Long words remain inside the service row.", { category: "Other services" }),
  service("duration", "Visible duration with extended massage and detailed hand care", 45, "This service keeps its owner-selected duration visible beside a long title.", { category: "Other services", showDurationOnBooking: true }),
  service("legacy", "Existing duration", 30, "An older service response keeps its duration visible.", { category: "Other services", showDurationOnBooking: undefined }),
  service("uploaded-photo", "Uploaded service photo", 55, "The actual ServicePhoto component keeps its image inside the row.", { category: "Other services", imageEnabled: true, imagePath: `${salonId}/22222222-2222-4222-8222-222222222222.webp` }),
  service("photo", "Acrylic Full Set", 60, "A new set shaped to your preferred length and style.\nFinish with your choice of color and an optional gel upgrade.", { category: "Other services", imageUrl: thumbnail, addOnIds: ["addon"] }),
  service("empty", "Polish Change", 20, "   ", { category: "Other services" }),
  service("addon", "Gel upgrade", 10, null, { category: "Add-ons", isAddOnOnly: true }),
];
const data = { state: "ready", salon: { salonId, name: "Synthetic Compact Salon", logoUrl: null, publicProfileEnabled: true, city: "Milwaukee", state: "WI" },
  settings: { anyProfessionalEnabled: true, splitStaffAppointmentEnabled: true, guestBookingEnabled: true, confirmationMode: "instant_booking", timezoneIana: "America/Chicago", onlineBookingWindowEnabled: false, maximumAdvanceWindowDays: 60, minimumLeadTimeMinutes: 0, slotIntervalMinutes: 15, sameDayBookingEnabled: true },
  currentUser: null, services, staff: [{ id: "kim", displayName: "Kim", avatarUrl: null }],
  staffByService: Object.fromEntries(services.map(item => [item.id, ["kim"]])), slots: [], looks: [],
  initialSelection: { serviceId: "gel", serviceIds: ["gel"], staffId: null, staffMode: "any", date: new Date(Date.now() + 86400000).toISOString().slice(0, 10), addOnSelections: [], addOnServiceIds: [], initialStep: 0, source: "public_profile", inspiration: null } };

const viewports = [
  [320, 768], [360, 800], [375, 812], [390, 844], [414, 896], [430, 932],
  [568, 320], [667, 375], [844, 390], [932, 430],
  [768, 1024], [1024, 768], [820, 1180], [1180, 820], [1024, 1366], [1366, 1024],
  [900, 600], [1280, 800], [1366, 768], [1440, 900], [1920, 1080],
];
let fixtureBundle;
async function bundle() {
  if (fixtureBundle) return fixtureBundle;
  fixtureBundle = (async () => {
    const fixture = `import React from 'react';import{createRoot}from'react-dom/client';
      import{PublicBookingClient}from'./app/book/[salonId]/public-booking-client';
      import{QuickBooking}from'./components/quick-booking';
      window.qaBookingData=${JSON.stringify(data)};window.qaMutations=[];
      window.qaSlots=(selection={})=>{const startAt=window.qaBookingData.initialSelection.date+'T16:00:00.000Z';let cursor=+new Date(startAt);const ordered=(selection.serviceIds??[selection.serviceId]).filter(Boolean).flatMap(id=>[id,...(selection.addOnSelections??[]).filter(extra=>extra.parentServiceId===id).map(extra=>extra.serviceId)]);const lines=ordered.map((id,index)=>{const item=window.qaBookingData.services.find(service=>service.id===id),begin=cursor;cursor+=item.durationMinutes*60000;return{serviceId:id,serviceName:item.name,staffId:'kim',staffName:'Kim',startAt:new Date(begin).toISOString(),endAt:new Date(cursor).toISOString(),durationMinutes:item.durationMinutes,unitPrice:item.basePrice,showDurationOnBooking:item.showDurationOnBooking,lineType:item.isAddOnOnly?'add_on':'service',displayOrder:index,cleanupBufferMinutes:0}});return[{startAt,endAt:new Date(cursor).toISOString(),label:'10:00 AM',lines}]};
      createRoot(document.getElementById('root')).render(location.pathname.startsWith('/book/')?<PublicBookingClient data={window.qaBookingData}/>:<><a id="open-quick" href="/book/${salonId}">Book this salon</a><QuickBooking/></>);`;
    const built = await build({ stdin: { contents: fixture, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false,
      outdir: "fixture", jsx: "automatic", define: { "process.env": "{}", "process.env.NEXT_PUBLIC_SUPABASE_URL": '"https://compact-qa.invalid"' }, plugins: [isolatedNextLink(), releaseIsolatedActions, {
        name: "compact-booking-isolated-transport", setup(builder) {
          builder.onResolve({ filter: /explore-account-actions$|public-booking-availability-client$|public-booking-submit-client$|next\/navigation$/ }, args => ({ path: args.path, namespace: "compact-stub" }));
          builder.onLoad({ filter: /.*/, namespace: "compact-stub" }, args => ({ contents: args.path.endsWith("explore-account-actions")
            ? "export const useExploreAuthenticated=()=>true;"
            : args.path === "next/navigation"
              ? "export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({replace(){},refresh(){}});"
              : "export async function loadPublicBookingSlotsAction(input){return window.qaSlots(input.selection)}export async function loadPublicBookingAvailabilityHintsAction(input){return input.scopes.map(scope=>({key:scope.key,startAt:window.qaBookingData.initialSelection.date+'T16:00:00.000Z'}))}export async function createPublicBookingAction(input){window.qaMutations.push(input);throw Error('No booking mutations permitted in compact UI fixture')}" }));
        },
      }] });
    const globals = (await postcss([tailwind()]).process(readFileSync("app/globals.css", "utf8"), { from: "app/globals.css" })).css;
    const font = readFileSync("app/fonts/Manrope.woff2").toString("base64");
    const css = globals + "\n" + readFileSync("components/booking-ui/public-booking.css", "utf8") + "\n" + (built.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "")
      + `\n@font-face{font-family:CompactQaManrope;src:url(data:font/woff2;base64,${font});font-weight:200 800;font-display:swap}:root{--font-booking-sans:CompactQaManrope}body{margin:0}#open-quick{display:inline-flex;min-height:44px;align-items:center;margin:16px;padding:8px 16px}`;
    return { js: built.outputFiles.find(file => file.path.endsWith(".js")).text, css };
  })();
  return fixtureBundle;
}

async function startFixture() {
  const built = await bundle();
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/api/public-booking/context") { response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify(data)); return; }
    if (url.pathname === "/fixture.js") { response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }); response.end(built.js); return; }
    if (url.pathname === "/favicon.ico") { response.writeHead(204); response.end(); return; }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic compact booking QA</title><style>' + built.css + '</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) };
}

const chromiumPath = process.env.TEST_BROWSER_PATH || [chromium.executablePath(), ...(process.platform === "win32"
  ? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"]
  : process.platform === "darwin" ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    : ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"])].find(path => existsSync(path));
const webkitPath = process.env.TEST_WEBKIT_PATH || (existsSync(webkit.executablePath()) ? webkit.executablePath() : undefined);
const profiles = [
  { name: "chromium-desktop", engine: chromium, viewport: { width: 1440, height: 900 }, mobile: false,
    launch: { executablePath: chromiumPath } },
  { name: "chromium-mobile", engine: chromium, viewport: { width: 390, height: 844 }, mobile: true,
    launch: { executablePath: chromiumPath } },
  { name: "webkit-mobile", engine: webkit, viewport: { width: 390, height: 844 }, mobile: true, launch: { executablePath: webkitPath } },
];

async function geometry(rows) {
  return rows.evaluateAll(elements => elements.map(element => {
    const rect = node => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom }; };
    const checkbox = element.querySelector('input[type="checkbox"]');
    const title = element.querySelector("strong");
    const price = [...element.querySelectorAll("span,strong")].filter(node => /^\$[\d,.]+\+?$/.test(node.textContent.trim())).at(-1);
    const disclosure = element.querySelector("button[aria-expanded]");
    const description = disclosure?.getAttribute("aria-controls") ? document.getElementById(disclosure.getAttribute("aria-controls")) : null;
    const duration = [...element.querySelectorAll("small")].find(node => /\b(?:min|hr)\b/.test(node.textContent));
    const image = element.querySelector("img");
    const options = [...element.querySelectorAll("button")].find(node => /^Options\b/.test(node.textContent.trim()));
    return { id: element.dataset.bookingService, row: rect(element), title: rect(title), price: rect(price), checkbox: rect(checkbox), nativeCheckbox: getComputedStyle(checkbox).appearance,
      disclosure: disclosure ? rect(disclosure) : null, description: description ? rect(description) : null,
      duration: duration ? rect(duration) : null, thumbnail: image ? rect(image) : null,
      options: options ? rect(options) : null,
      lineHeight: description ? parseFloat(getComputedStyle(description).lineHeight) : null };
  }));
}
const overlaps = (a, b) => a.x < b.right - 0.5 && a.right > b.x + 0.5 && a.y < b.bottom - 0.5 && a.bottom > b.y + 0.5;

async function checkLayout(page, surface, metrics, label, compact = true) {
  const viewport = page.viewportSize();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${label}: document overflow`);
  const rows = surface.locator("[data-booking-service]");
  const readings = [];
  for (const bounds of await geometry(rows)) {
    const id = bounds.id;
    assert.ok(bounds.row.x >= -1 && bounds.row.right <= viewport.width + 1, `${label}: ${id} row fits viewport`);
    assert.ok(bounds.title.x >= bounds.row.x - 1 && bounds.title.right <= bounds.row.right + 1, `${label}: ${id} title fits row`);
    for (const [part, box] of [["price", bounds.price], ["checkbox", bounds.checkbox]]) {
      assert.ok(box.x >= bounds.row.x && box.right <= bounds.row.right + 1 && box.y >= bounds.row.y - 1 && box.bottom <= bounds.row.bottom + 1, `${label}: ${id} ${part} fits row`);
      assert.equal(overlaps(bounds.title, box), false, `${label}: ${id} title does not overlap ${part}`);
    }
    assert.equal(overlaps(bounds.price, bounds.checkbox), false, `${label}: ${id} price and checkbox independent`);
    assert.ok(Math.abs(bounds.price.y + bounds.price.height / 2 - bounds.checkbox.y - bounds.checkbox.height / 2) <= 3, `${label}: ${id} price/check vertically aligned`);
    assert.ok(bounds.checkbox.width >= 18 && bounds.checkbox.height >= 18, `${label}: ${id} native checkbox remains visible`);
    assert.notEqual(bounds.nativeCheckbox, "none", `${label}: ${id} retains a normal checkbox`);
    if (bounds.disclosure) {
      assert.ok(bounds.disclosure.width >= 44 && bounds.disclosure.height >= 44, `${label}: ${id} independent 44px disclosure target`);
      assert.equal(overlaps(bounds.disclosure, bounds.checkbox), false, `${label}: ${id} disclosure does not cover checkbox`);
    }
    for (const [part, box] of [["description", bounds.description], ["duration", bounds.duration]]) if (box && box.height > 0) {
      if (overlaps(bounds.title, box)) {
        const prefix = `${evidence}/${label.replace(/[^a-z0-9]+/gi, "-")}-${id}-${part}-overlap`;
        await page.screenshot({ path: `${prefix}-viewport.png` });
        const offending = surface.locator(`[data-booking-service="${id}"]`);
        await offending.screenshot({ path: `${prefix}-row.png` });
        writeFileSync(`${prefix}.json`, JSON.stringify({ before: bounds, afterScrollIntoView: await geometry(offending), viewport }, null, 2));
      }
      assert.equal(overlaps(bounds.title, box), false, `${label}: ${id} title and ${part} text do not overlap`);
      assert.equal(overlaps(bounds.price, box), false, `${label}: ${id} price and ${part} text do not overlap`);
      assert.equal(overlaps(bounds.checkbox, box), false, `${label}: ${id} checkbox and ${part} text do not overlap`);
      if (bounds.options) assert.equal(overlaps(bounds.options, box), false, `${label}: ${id} Options and ${part} text do not overlap ${JSON.stringify({ options: bounds.options, text: box })}`);
    }
    if (bounds.duration && bounds.description) assert.equal(overlaps(bounds.duration, bounds.description), false, `${label}: ${id} duration and description do not overlap`);
    if (bounds.thumbnail) {
      assert.ok(Math.abs(bounds.thumbnail.width - 44) <= 1 && Math.abs(bounds.thumbnail.height - 44) <= 1, `${label}: ${id} thumbnail keeps the approved square size`);
      assert.equal(overlaps(bounds.title, bounds.thumbnail), false, `${label}: ${id} thumbnail does not overlap the name`);
    }
    if (id === "empty") assert.ok(bounds.row.height >= 44 && bounds.row.height <= 66, `${label}: empty description adds no blank row`);
    if (compact && ["gel", "classic", "french", "pedicure", "spa", "gel-pedicure", "deluxe"].includes(id)) {
      assert.ok(Math.abs(bounds.row.height - 65) <= 1, `${label}: ${id} compact row is 65px (actual ${bounds.row.height})`);
      assert.ok(bounds.description && bounds.description.height <= bounds.lineHeight + 1, `${label}: ${id} collapsed description is one line`);
    }
    readings.push({ id, height: bounds.row.height, priceRight: bounds.price.right, checkRight: bounds.checkbox.right });
  }
  assert.ok(Math.max(...readings.map(row => row.priceRight)) - Math.min(...readings.map(row => row.priceRight)) <= 1.5, `${label}: all price right edges align`);
  assert.ok(Math.max(...readings.map(row => row.checkRight)) - Math.min(...readings.map(row => row.checkRight)) <= 1.5, `${label}: all checkbox right edges align`);
  metrics.push({ label, viewport, rows: readings });
}

async function checkFooter(page, surface, label) {
  const next = surface.getByTestId("public-booking-next"), footer = next.locator("xpath=ancestor::footer[1]");
  await next.scrollIntoViewIfNeeded();
  const action = await next.boundingBox(), viewport = page.viewportSize();
  assert.ok(action && action.height >= 44 && action.x >= -1 && action.x + action.width <= viewport.width + 1 && action.y >= -1 && action.y + action.height <= viewport.height + 1, `${label}: footer primary action remains inside viewport`);
  assert.equal(await next.evaluate(element => { const box = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); }), true, `${label}: footer can receive clicks`);
  const last = surface.locator("[data-booking-service]").last();
  await last.evaluate(element => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent.scrollTo({ top: parent.scrollHeight, behavior: "instant" });
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const row = await last.boundingBox(), bar = await footer.boundingBox();
  if (!(row.y + row.height <= bar.y + 1)) {
    const debug = await page.evaluate(() => ({ scrollY, height: innerHeight, documentHeight: document.documentElement.scrollHeight, dialogs: [...document.querySelectorAll("dialog[open]")].map(element => ({ scrollTop: element.scrollTop, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight })) }));
    await page.screenshot({ path: `${evidence}/${label.replace(/[^a-z0-9]+/gi, "-")}-footer-failure.png`, fullPage: true });
    assert.fail(`${label}: last service is not covered by footer at scroll end ${JSON.stringify({ row, bar, debug })}`);
  }
}

for (const profile of profiles) test(`compact service regression · ${profile.name}`, { timeout: 180000 }, async t => {
  const path = profile.launch.executablePath;
  if (!path || !existsSync(path)) { t.skip(`${profile.name} is not installed. Use TEST_BROWSER_PATH or TEST_WEBKIT_PATH, or install Playwright browsers.`); return; }
  mkdirSync(evidence, { recursive: true });
  const fixture = await startFixture();
  let browser;
  try {
    browser = await profile.engine.launch({ ...profile.launch, headless: true });
    for (const mode of ["direct", "quick"]) await t.test(mode, async () => {
      const context = await browser.newContext({ viewport: profile.viewport, isMobile: profile.mobile, hasTouch: profile.mobile, deviceScaleFactor: profile.mobile ? 2 : 1 });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      const errors = [], metrics = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      try {
        await page.route("https://compact-qa.invalid/**", route => route.fulfill({ status: 200, contentType: "image/svg+xml", body: decodeURIComponent(thumbnail.split(",")[1]) }));
        await page.goto(fixture.origin + (mode === "direct" ? `/book/${salonId}?openIn=browser` : `/explore/salons/${salonId}`));
        if (mode === "quick") await page.locator("#open-quick").click();
        const surface = mode === "quick" ? page.getByRole("dialog", { name: "Quick booking", exact: true }) : page.getByTestId("public-booking-root");
        await surface.locator('[data-booking-service="gel"]').waitFor(); await page.evaluate(() => document.fonts.ready);
        assert.match(await surface.evaluate(element => getComputedStyle(element.querySelector('[data-testid="public-booking-root"]') ?? element).fontFamily), /CompactQaManrope/);
        assert.equal(await surface.getByTestId("public-booking-next").count(), 1);
        assert.equal(await surface.locator('[data-booking-service="gel"]').getByRole("checkbox").isChecked(), true);
        assert.doesNotMatch(await surface.locator('[data-booking-service="classic"]').innerText(), /\b45 min\b/);
        assert.match(await surface.locator('[data-booking-service="duration"]').innerText(), /45 min/);
        assert.match(await surface.locator('[data-booking-service="legacy"]').innerText(), /45 min/, "legacy flag omission remains visible");
        assert.equal(await surface.locator('[data-booking-service="empty"] button[aria-expanded]').count(), 0, "whitespace description adds no empty disclosure");
        await surface.locator('[data-booking-service="photo"] img').scrollIntoViewIfNeeded();
        await page.waitForFunction(() => document.querySelector('[data-booking-service="photo"] img')?.naturalWidth > 0);
        await surface.locator('[data-booking-service="uploaded-photo"] img').waitFor();
        await surface.locator('[data-booking-service="uploaded-photo"] img').scrollIntoViewIfNeeded();
        await page.waitForFunction(() => document.querySelector('[data-booking-service="uploaded-photo"] img')?.naturalWidth > 0);
        for (const [width, height] of viewports) {
          await page.setViewportSize({ width, height });
          await checkLayout(page, surface, metrics, `${mode} collapsed ${width}×${height}`);
          await checkFooter(page, surface, `${mode} ${width}×${height}`);
        }
        await page.setViewportSize(profile.viewport); await surface.locator('[data-booking-service="classic"]').scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${evidence}/${profile.name}-${mode}-collapsed.png`, fullPage: true });

        const classic = surface.locator('[data-booking-service="classic"]'), checkbox = classic.getByRole("checkbox"), title = classic.getByText("Classic Manicure", { exact: true });
        await title.click(); assert.equal(await checkbox.isChecked(), true, "title selects service");
        const disclose = classic.getByRole("button", { name: "Show description for Classic Manicure", exact: true });
        assert.equal(await disclose.getAttribute("aria-expanded"), "false", "title selection does not expand description");
        await disclose.click(); assert.equal(await checkbox.isChecked(), true, "disclosure does not change selection");
        assert.equal(await classic.getByRole("button", { name: "Hide description for Classic Manicure", exact: true }).getAttribute("aria-expanded"), "true");
        assert.ok((await classic.boundingBox()).height > 65, "expanded description grows the row");
        const expandedControl = classic.getByRole("button", { name: "Hide description for Classic Manicure", exact: true });
        await expandedControl.focus(); await page.keyboard.press("Enter"); assert.equal(await checkbox.isChecked(), true, "keyboard disclosure preserves selection");
        assert.equal(await classic.getByRole("button", { name: "Show description for Classic Manicure", exact: true }).getAttribute("aria-expanded"), "false");
        await checkbox.uncheck(); assert.equal(await checkbox.isChecked(), false, "normal checkbox toggles directly");

        const photo = surface.locator('[data-booking-service="photo"]');
        await photo.getByText("Acrylic Full Set", { exact: true }).click();
        const options = page.getByRole("dialog", { name: "Acrylic Full Set options", exact: true });
        await options.waitFor(); await options.getByRole("checkbox", { name: /Gel upgrade/ }).check(); await options.getByRole("button", { name: "Done", exact: true }).click();
        assert.equal(await photo.getByRole("checkbox").isChecked(), true);
        await photo.getByRole("button", { name: /Options/ }).click(); await options.waitFor(); assert.equal(await options.getByRole("checkbox", { name: /Gel upgrade/ }).isChecked(), true, "add-on selection survives reopening");
        await options.getByRole("button", { name: "Done", exact: true }).click();
        await photo.getByRole("button", { name: "Show description for Acrylic Full Set", exact: true }).click();
        await surface.locator('[data-booking-service="long"]').getByText(longName, { exact: true }).click();
        assert.equal(await surface.locator('[data-booking-service="long"]').getByRole("checkbox", { name: longName, exact: true }).isChecked(), true);
        for (const [width, height] of [...viewports].reverse()) {
          await page.setViewportSize({ width, height });
          await checkLayout(page, surface, metrics, `${mode} expanded/options ${width}×${height}`, false);
          await checkFooter(page, surface, `${mode} expanded ${width}×${height}`);
        }
        await page.setViewportSize(profile.viewport); await photo.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${evidence}/${profile.name}-${mode}-expanded.png`, fullPage: true });
        const next = surface.getByTestId("public-booking-next"); await next.click();
        await surface.getByRole("heading", { name: "Choose time & staff", exact: true }).waitFor();
        if (mode === "quick") {
          const footer = next.locator("xpath=ancestor::footer[1]");
          assert.ok(await next.evaluate(element => { const box = element.getBoundingClientRect(), parent = element.parentElement, style = getComputedStyle(parent); return box.width >= parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2; }), "embedded time footer has a full-width primary action");
          assert.equal(await footer.locator("[hidden]").isVisible(), false, "embedded time footer metadata stays hidden");
        }
        await surface.getByTestId("public-booking-slot").first().click(); await next.click();
        await surface.getByRole("heading", { name: "Review & confirm", exact: true }).waitFor();
        if (mode === "quick") assert.ok(await next.evaluate(element => { const box = element.getBoundingClientRect(), parent = element.parentElement, style = getComputedStyle(parent); return box.width >= parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2; }), "embedded review footer has a full-width primary action");
        await surface.getByRole("button", { name: "Back to previous step", exact: true }).click();
        await surface.getByRole("button", { name: "Back to previous step", exact: true }).click();
        assert.equal(await photo.getByRole("checkbox").isChecked(), true, "footer navigation retains service state");
        assert.equal(await page.evaluate(() => window.qaMutations.length), 0, "no booking, payment, account or provider mutation");
        assert.deepEqual(errors, [], "no browser console or runtime errors");
        writeFileSync(`${evidence}/${profile.name}-${mode}-metrics.json`, JSON.stringify({ synthetic: true, engine: profile.name, mode, checks: metrics, errors, noProductionCalls: true }, null, 2));
      } finally { await context.close(); }
    });
  } finally { await browser?.close(); await fixture.close(); }
});
