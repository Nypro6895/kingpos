import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, webkit } from "playwright-core";

function launch() {
  if (process.env.TEST_WEBKIT) return webkit.launch({ headless: true });
  const executable = process.env.TEST_BROWSER_PATH
    ? { executablePath: process.env.TEST_BROWSER_PATH }
    : { channel: "chrome" };
  return chromium.launch({ headless: true, ...executable });
}

const target = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const available = [{
  staffId: target, salonId: "20000000-0000-4000-8000-000000000001",
  salonName: "Fixture Nail Studio", staffName: "Fixture Staff", requestId: "30000000-0000-4000-8000-000000000001",
}, {
  staffId: other, salonId: "20000000-0000-4000-8000-000000000002",
  salonName: "Fixture Second Salon", staffName: "Fixture Second Staff", requestId: null,
}];

const captureDirectory = new URL("../qa/runtime/staff-link-code-recipient-20261209/", import.meta.url);

async function capture(page, file) {
  if (process.env.REYLUMI_QA_CAPTURE_RECIPIENT !== "1") return;
  mkdirSync(captureDirectory, { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL(file, captureDirectory)), animations: "disabled", caret: "hide" });
}

const stubs = {
  "@/app/account/phone-change-actions": "export const authorizePhoneChangeAction = () => { throw Error('unexpected phone change'); };",
  "@/components/workspace-language": `
    import copy from './lib/vietnamese-staff-link-code.json';
    const translate = value => window.fixture.locale === 'vi' ? copy[value] ?? value : value;
    export const WorkspaceText = ({text}) => translate(text);
    export const useWorkspaceTranslation = () => translate;`,
  "@/components/salon-member-badge": "export const SalonName = ({name}) => name;",
  "@/components/overlay-dismissal": "export const useNativeDialogNavigation = () => {}; export const useTransientOverlay = () => {};",
  "@/app/staff/staff-link-code-actions": `
    export async function listStaffLinkCodeCandidates() {
      window.fixture.reads++;
      if (window.fixture.unsettled) return new Promise(() => {});
      return window.fixture.candidates;
    }
    export async function acceptStaffLinkCode(id, code) {
      window.fixture.attempts.push({ id, code });
      if (code === '012345') return { ok: false, reason: 'invalid' };
      if (code === '654321') return { ok: false, reason: 'expired' };
      return { ok: true, data: { staffId: id, salonId: window.fixture.candidates.data.find(candidate => candidate.staffId === id).salonId } };
    }`,
  "@/app/account/actions": "export const sendAccountPhoneVerificationOtpAction = () => null; export const verifyAccountPhoneOtpAction = () => null;",
  "./actions": `
    export async function loadSignupHistoryAction() { return { profiles: [] }; }
    export async function finishSignupPhoneAction({ nextPath }) { window.fixture.completed++; return { redirectTo: nextPath }; }`,
  "next/navigation": `
    import { useSyncExternalStore } from 'react';
    function subscribe(changed) { window.addEventListener('fixture-navigation', changed); return () => window.removeEventListener('fixture-navigation', changed); }
    export const useSearchParams = () => new URLSearchParams(useSyncExternalStore(subscribe, () => location.search));
    export const useRouter = () => ({ replace(path) { history.replaceState(null, '', path); window.dispatchEvent(new Event('fixture-navigation')); }, refresh() {} });`,
};

const bundle = build({
  stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
    import { createRoot } from 'react-dom/client';
    import { StaffLinkCodeChoices } from './app/my-place/staff-link-code-choices';
    import { SignupPhoneForm } from './app/signup/phone/signup-phone-form';
    const root = createRoot(document.getElementById('root'));
    function render() {
      if (location.pathname === '/welcome/phone') {
        const nextPath = new URLSearchParams(location.search).get('next') || '/activity';
        root.render(<SignupPhoneForm initialPhone="" initiallyVerified nextPath={nextPath} offerStaffLink />);
      } else if (location.pathname === '/my-place') {
        root.render(<StaffLinkCodeChoices normalized="" empty={<p>Apply to a salon</p>} canOpen onConnected={() => { window.fixture.connected++; }} />);
      } else {
        root.render(<main>{location.pathname === '/activity' ? 'Activity' : 'Booking'}</main>);
      }
    }
    window.addEventListener('fixture-navigation', render);
    render();`,
  },
  bundle: true,
  jsx: "automatic",
  loader: { ".module.css": "local-css" },
  outdir: "fixture",
  write: false,
  plugins: [{ name: "isolated-actions", setup(builder) {
    builder.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(stubs, path) ? { path, namespace: "fixture" } : undefined);
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: stubs[path], loader: "tsx", resolveDir: process.cwd() }));
  } }],
});

async function runFixture(browser, props, run) {
  const { width = 390, route = "/my-place", candidates = available, unsettled = false, locale = "en" } = props;
  const { outputFiles } = await bundle;
  const page = await browser.newPage({ viewport: { width, height: 760 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (request) => {
    const url = new URL(request.request().url());
    if (url.origin !== "https://staff-link-recipient.test") return request.abort();
    if (url.pathname.startsWith("/ui.")) {
      const css = url.pathname.endsWith(".css");
      return request.fulfill({ contentType: css ? "text/css" : "text/javascript", body: outputFiles.find(({ path }) => path.endsWith(css ? ".css" : ".js")).text });
    }
    return request.fulfill({ contentType: "text/html", body: `<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/ui.css">
      <style>*{box-sizing:border-box}body{font:16px Arial;margin:0;padding:12px}button{font:inherit;border:none}h2,p{margin:0}ul{padding:0;list-style:none}label{display:grid;gap:6px}.text-sm{font-size:.875rem}.font-semibold,.font-medium{font-weight:600}</style>
      <div id="root"></div>
      <script>window.fixture={candidates:${JSON.stringify({ ok: true, data: candidates })},locale:${JSON.stringify(locale)},unsettled:${unsettled},reads:0,attempts:[],completed:0,connected:0}</script><script src="/ui.js"></script>` });
  });
  try {
    await page.goto(`https://staff-link-recipient.test${route}`);
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

test("eligible targeted Staff code opens one compact dialog and handles paste, retry, expiry and success", { timeout: 60_000 }, async () => {
  const browser = await launch();
  try {
    for (const width of [320, 390, 1365]) {
      await runFixture(browser, { width, route: `/my-place?staff=${target}#staff` }, async (page) => {
        const dialog = page.getByRole("dialog", { name: "Enter staff link code" });
        await dialog.waitFor();
        await capture(page, `staff-code-${width}.png`);
        assert.equal(await dialog.getByText("Fixture Second Salon").count(), 0);
        const bounds = await dialog.boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, `${width}px modal overflow`);
        const input = dialog.getByRole("textbox", { name: "Staff link code" });
        assert.equal(await input.getAttribute("inputmode"), "numeric");
        assert.equal(await input.getAttribute("autocomplete"), "one-time-code");
        await input.evaluate((element) => {
          const data = new DataTransfer();
          data.setData("text/plain", "012 345");
          element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
        });
        assert.equal(await input.inputValue(), "012345");
        const submit = dialog.getByRole("button", { name: "Connect staff profile" });
        await submit.click();
        await dialog.getByRole("alert").getByText("That code didn’t work. Check it and try again.").waitFor();
        await input.fill("654321");
        await submit.click();
        await dialog.getByRole("alert").getByText("This code has expired.", { exact: false }).waitFor();
        await input.fill("456789");
        await submit.click();
        await dialog.waitFor({ state: "hidden" });
        await page.getByText("Ask the salon owner for your link code.").waitFor();
        assert.deepEqual(await page.evaluate(() => window.fixture.attempts), ["012345", "654321", "456789"].map(code => ({ id: target, code })));
        assert.equal(new URL(page.url()).searchParams.has("staff"), false);
        assert.equal(await page.evaluate(() => window.fixture.connected), 1);
      });
    }
    await runFixture(browser, { route: `/my-place?staff=${target}#staff`, candidates: [available[1]] }, async (page) => {
      await page.getByText("This staff profile is no longer available to connect.").waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(await page.getByText("Fixture Nail Studio").count(), 0);
    });
    await runFixture(browser, { route: `/my-place?staff=${target}&staff=${other}#staff` }, async (page) => {
      await page.getByText("Fixture Second Salon").waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
    });
  } finally {
    await browser.close();
  }
});

test("verified signup offers one match with Later and leaves explicit destinations and ambiguous matches alone", { timeout: 60_000 }, async () => {
  const browser = await launch();
  try {
    await runFixture(browser, { route: "/welcome/phone", candidates: [available[0]] }, async (page) => {
      await page.getByRole("button", { name: "Continue to my history" }).click();
      const offer = page.getByRole("dialog", { name: "Staff profile found" });
      await offer.waitFor();
      await capture(page, "signup-offer-390.png");
      assert.equal(await page.evaluate(() => window.fixture.completed), 1);
      await offer.getByRole("button", { name: "Yes, enter code" }).click();
      await page.getByRole("textbox", { name: "Staff link code" }).waitFor();
      await capture(page, "signup-entry-later-390.png");
      await page.getByRole("button", { name: "Later" }).click();
      await page.waitForURL("**/activity");
      await page.getByRole("main").getByText("Activity").waitFor();
      assert.equal(await page.evaluate(() => window.fixture.attempts.length), 0);
    });
    for (const [route, destination, candidates, reads] of [
      ["/welcome/phone", "/activity", available, 1],
      ["/welcome/phone?next=%2Fbook%2Ffixture-salon", "/book/fixture-salon", [available[0]], 0],
    ]) {
      await runFixture(browser, { route, candidates }, async (page) => {
        await page.getByRole("button", { name: "Continue to my history" }).click();
        await page.waitForURL(`**${destination}`);
        assert.equal(await page.evaluate(() => window.fixture.reads), reads);
        assert.equal(await page.getByRole("dialog").count(), 0);
      });
    }
    await runFixture(browser, { route: "/welcome/phone", unsettled: true }, async (page) => {
      await page.getByRole("button", { name: "Continue to my history" }).click();
      await page.waitForURL("**/activity", { timeout: 7_000 });
      assert.equal(await page.evaluate(() => window.fixture.reads), 1);
      assert.equal(await page.getByRole("dialog").count(), 0);
    });
    await runFixture(browser, { route: "/welcome/phone", candidates: [available[0]], locale: "vi" }, async (page) => {
      await page.getByRole("button", { name: "Continue to my history" }).click();
      const offer = page.getByRole("dialog", { name: "Tìm thấy hồ sơ nhân viên" });
      await offer.getByRole("button", { name: "Đúng, nhập mã" }).waitFor();
      await capture(page, "signup-offer-vi-390.png");
      await offer.getByRole("button", { name: "Để sau" }).click();
      await page.waitForURL("**/activity");
      await page.getByRole("main").getByText("Activity").waitFor();
    });
  } finally {
    await browser.close();
  }
});
