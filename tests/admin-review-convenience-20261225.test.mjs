import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import * as runtime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import ts from "typescript";

test("forum pending count is permission-gated, bounded and never includes report bodies", async () => {
  const file = "app/(app)/admin/forum/page.tsx";
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let permitted = false, rowCount = 2, reads = 0;
  const modules = {
    "react/jsx-runtime": runtime,
    "next/link": { default: "a" },
    "@/components/experience-page": { withExperiencePage: component => component },
    "../_components/admin-ui": { AdminPageHeader: () => null },
    "@/lib/platform-admin/permissions": { PLATFORM_ADMIN_PERMISSIONS: { forumModerate: "moderate", teamRead: "team" } },
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async permission => {
      assert.equal(permission, "moderate");
      if (!permitted) throw Error("Denied");
      return { permissions: ["moderate"] };
    } },
    "@/lib/forum/server": { forumRpc: async (rpc, body) => {
      reads++;
      assert.equal(rpc, "forum_read");
      assert.deepEqual(body, { mode: "reports" });
      if (rowCount === null) throw Error("Internal details");
      return Array.from({ length: rowCount }, () => ({ preview: "Private content" }));
    } },
  };
  const exports = {};
  new Function("exports", "require", source)(exports, name => modules[name]);
  await assert.rejects(exports.default(), /Denied/);
  assert.equal(reads, 0);
  permitted = true;
  for (const count of [0, 2, 50, null]) {
    rowCount = count;
    const html = renderToStaticMarkup(await exports.default());
    assert.match(html, /\/forum\?view=manage/);
    if (count === null) assert.match(html, /count unavailable/);
    else assert(html.includes(">" + (count === 50 ? "50+" : count) + "</strong>"));
    assert.doesNotMatch(html, /Internal details|Private content|\/admin\/team/);
  }
});

test("ad approval, date selection, review warnings and reward retry use isolated UI boundaries", async () => {
  const mocks = {
    "next/navigation": "export const useRouter=()=>({refresh:()=>{window.refreshes++}})",
    "next/link": "export default function Link({href,children}){return <a href={href}>{children}</a>}",
    "next/image": "export default function Image(){return null}",
    "./actions": "export const manageCampaignAction = async input => {window.commands.push(input);return {ok:true,message:'Saved'}}",
    "@/app/claim/actions": "export const reviewBusinessClaimAction=()=>{throw Error('Disabled')};export const businessClaimAttachmentAction=()=>{}",
  };
  const result = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: [
      "import {createRoot} from 'react-dom/client';",
      "import {CampaignList} from './app/(app)/admin/plugins/campaigns/campaign-list';",
      "import {CampaignDateFilter} from './app/(app)/admin/plugins/campaigns/date-filter';",
      "import {ClaimReviewControls} from './app/(app)/admin/claims/review-controls';",
      "import {RewardAdmin} from './components/rewardlumi/reward-admin';",
      "const ad={id:'ad-01',salon_id:'biz',salonName:'Lakeview Spa',source_type:'custom',title:'New service',caption:'Saved copy',status:'pending_review',days:7,location:'Chicago',country:'US',cycle_credit_limit:600,total_price_cents:1000,spent_cents:0,updated_at:'revision',created_at:'2026-12-23',views:0,bookings:0,likes:0};",
      "createRoot(document.getElementById('root')).render(<>",
      "<CampaignList campaigns={[ad]}/>",
      "<CampaignDateFilter status='running' query='spa' month='2026-12' from='' to='' invalid={false} clearHref='/clear'/>",
      "<ClaimReviewControls canApprove={null} requestId='case' salon='Sample' applicant='Person' waitingForReply={false}/>",
      "<RewardAdmin/></>);",
    ].join("\n") },
    bundle: true, write: false, outdir: "isolated", platform: "browser", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "local-admin-review", setup(api) {
      api.onResolve({ filter: /.*/ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: "fixture" } : null);
      api.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: mocks[args.path], loader: "tsx", resolveDir: process.cwd() }));
    } }],
  });
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe", chromium.executablePath()].find(path => path && existsSync(path));
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await browser.newPage({ timezoneId: "America/Los_Angeles" });
    page.setDefaultTimeout(3500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.abort());
    await page.setContent("<!doctype html><div id='root'></div>");
    await page.evaluate(() => {
      window.commands = []; window.refreshes = 0; window.requests = [];
      window.fetch = async (url, options) => {
        const payload = JSON.parse(options.body);
        window.requests.push({ url, ...payload });
        if (window.requests.length === 1) return Response.json({ error: "private failure" }, { status: 503 });
        return Response.json({ promotions: [], activeSalons: 0, members: 12, paidConversions: 4 });
      };
    });
    await page.addScriptTag({ content: result.outputFiles.find(file => file.path.endsWith(".js")).text });
    const button = name => page.getByRole("button", { name, exact: true });
    await button("Retry").waitFor();
    assert.equal(await page.getByText("Active salons").count(), 0);
    await button("Retry").click();
    await page.getByText("No internal campaigns yet.").waitFor();
    assert.match(await page.locator("body").textContent(), /America\/Los_Angeles/);
    assert.equal(await page.getByText("Active salons").locator("strong").textContent(), "0");
    assert.deepEqual(await page.evaluate(() => window.requests), Array(2).fill({ url: "/api/rewards", scope: "admin", op: "load", args: {} }));
    await page.getByLabel("Internal name").fill("Sample");
    await page.getByLabel("Starts").fill("2026-12-20T10:00");
    await page.getByLabel("Ends").fill("2026-12-19T10:00");
    assert(await button("Save internal campaign").isDisabled());
    await page.getByLabel("Ends").fill("2026-12-22T10:00");
    assert(await button("Save internal campaign").isEnabled());
    const warning = page.getByText(/Ownership could not be verified/);
    assert((await warning.boundingBox()).y < (await page.locator('[name="reason"]').boundingBox()).y);
    assert(await button("Approve claim").isDisabled());
    await page.locator(".campaign-date-filter summary").click();
    const dates = () => page.locator(".campaign-date-filter form").evaluate(form => Object.fromEntries(new FormData(form)));
    assert.deepEqual(await dates(), { status: "running", q: "spa", month: "2026-12" });
    await button("Date range").click();
    await page.locator('input[name="from"]').fill("2026-12-01");
    await page.locator('input[name="to"]').fill("2026-12-20");
    assert.deepEqual(await dates(), { status: "running", q: "spa", from: "2026-12-01", to: "2026-12-20" });
    await button("Month").click();
    assert.equal((await dates()).month, "2026-12");
    assert.equal(await button("Delete").count(), 0);
    await button("Details").click();
    await button("Delete").click();
    await button("Delete ad").waitFor();
    await button("Cancel").click();
    await button("Decline").click();
    await page.getByLabel("Reason for the salon").fill("Unsent rejection");
    await button("Cancel").click();
    await button("Approve").click();
    const dialog = page.getByRole("dialog");
    const preview = await dialog.innerText();
    for (const phrase of ["Lakeview Spa", "New service", "Saved copy", "720 credits", "7 days"]) assert(preview.includes(phrase));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() => window.commands), []);
    await button("Approve").click();
    await button("Confirm approval").click();
    await page.waitForFunction(() => window.refreshes === 1);
    assert.deepEqual(await page.evaluate(() => JSON.parse(JSON.stringify(window.commands))), [{ id: "ad-01", expected: "revision", action: "approve" }]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
