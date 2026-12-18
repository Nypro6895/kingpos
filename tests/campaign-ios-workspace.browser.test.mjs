import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { chromium, webkit } from "playwright-core";
import { browserServerBoundary } from "./helpers/browser-server-boundary.mjs";

const ios = "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 ReylumiIOS/1.0.1";
const safari = "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const chrome = process.env.TEST_BROWSER_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const engine = process.env.CAMPAIGN_WORKSPACE_WEBKIT === "1" ? webkit : chromium;
const executablePath = engine === chromium && existsSync(chrome) ? chrome : engine.executablePath();
const output = process.env.CAMPAIGN_WORKSPACE_EVIDENCE;
const sizes = [[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,1366]];
const matrix = [...sizes, ...sizes.map(([w,h]) => [h,w]), [1280,800],[1366,768],[1440,900],[1920,1080],[900,600],[900,650]];
const website = "Open Reylumi website";
const spending = /^(Create new|Create your first ad|Resume.*|Run again|Start approved ad|Reserve & submit|Save settings|Add credits.*)$/;
const actions = [...readFileSync("app/market/scoped-market-actions.ts", "utf8").matchAll(/export async function (\w+)/g)]
  .map(([, name]) => `export async function ${name}(salon,...args){
    if(salon!=="salon")throw Error("Unexpected salon");
    window.actions.push([${JSON.stringify(name)},...args]);
    switch(${JSON.stringify(name)}){
      case "loadOwnerCampaignsAction":return {campaigns:window.rows,hasMore:false};
      case "campaignWalletAction":return window.wallet;
      case "loadOwnerCampaignAction":return window.rows.find(row=>row.id===args[0]);
      case "changeOwnerCampaignAction":return {ok:true,message:"Campaign updated."};
      default:throw Error("Unexpected action: ${name}");
    }
  }`).join("\n");

async function bundle() {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import {createRoot, hydrateRoot} from "react-dom/client";
      import {renderToString} from "react-dom/server";
      import {CampaignWorkspace} from "./app/campaigns/campaign-workspace";
      import {MarketTargetProvider} from "./app/market/scoped-market-client";
      import {OwnerCampaignRuntime} from "./components/owner-campaign-runtime";
      import {PostActions} from "./app/salon-profile/post-actions";
      import {DEFAULT_OWNER_CAMPAIGN_SETTINGS as defaults} from "./types/owner-campaign";
      const settings={...defaults,enabled:true,promptsEnabled:true};
      const old=new Date(Date.now()-86400000).toISOString(),next=new Date(Date.now()+86400000).toISOString();
      const base={id:"running",title:"Summer manicure",salon_id:"salon",source_type:"custom",source_id:"post",status:"running",
        area:"city",location:"Madison",state:"WI",country:"US",city:"Madison",days:3,daily_views:500,daily_price_cents:100,
        total_price_cents:300,views:10,clicks:1,likes:0,comments:0,bookings:1,spent_cents:4,created_at:old,starts_at:old,
        ends_at:next,approved_at:old,keep_running:true};
      const paused={...base,id:"paused",status:"paused",owner_paused_at:old,pause_episode_id:"12345678-0000-4000-8000-000000000001"};
      window.rows=window.empty?[]:[base,paused,{...base,id:"waiting",status:"awaiting_payment",approved_at:null},
        {...base,id:"saved",status:"awaiting_payment"},{...paused,id:"new-period",status:"completed",ends_at:old},
        {...base,id:"repeat",status:"completed",ends_at:old,keep_running:false}];
      window.wallet={installed:true,available_credits:0,reserved_credits:500,auto_topup_enabled:false,threshold_credits:100,
        topup_credits:500,monthly_limit_cents:3000,has_payment_method:true,payment_ready:true};
      const target={sourceType:"salon_profile_look",sourceId:"post",salonId:"salon",title:"Summer manicure"};
      const app=<MarketTargetProvider salonId="salon">{window.social?<><OwnerCampaignRuntime scope="salon:owner"
        settings={settings} location={{city:"Madison",state:"WI",country:"US"}}/><PostActions viewerId="owner" target={target}/></>:
        <CampaignWorkspace initialCampaigns={window.rows} initialError="" settings={settings} wallet={window.wallet}/>}</MarketTargetProvider>;
      const root=document.getElementById("root");
      if(window.hydrate){root.innerHTML=renderToString(app);window.initialText=root.textContent;hydrateRoot(root,app);}
      else createRoot(root).render(app);
    ` }, bundle: true, write: false, outdir: "fixture", jsx: "automatic", alias: { "@": process.cwd() },
    plugins: [{ name: "local-owner", setup(b) {
      const modules = {
        "scoped-market-actions": actions,
        "preview-actions": "export const loadCampaignPreviewAction=async()=>({creative:{caption:'Summer color'}})",
        "post-moderation/actions": "export const postModerationAction=async()=>({data:{canPromote:true,canManage:true}})",
        "campaigns/actions": "export const ownerCampaignPromptAction=async()=>{window.actions.push(['prompt']);return null};export const dismissCampaignPromptAction=async()=>{}",
        "post-safety": "export function PostSafetyDialog(){return null}",
        "salon-report-dialog": "export function SalonReportDialog(){return null}",
        "workspace-language": `import {translateVietnamese} from "./lib/vietnamese-dictionary";const t=x=>translateVietnamese(x,window.vi);
          export const WorkspaceText=({text})=>t(text);export const useWorkspaceTranslation=()=>t;`,
        "next/navigation": "const router={refresh(){}};export const useRouter=()=>router;export const usePathname=()=>window.social?'/my-place':'/campaigns';export const useSearchParams=()=>new URLSearchParams()",
        "next/link": "export default function Link(props){return <a {...props}/>}",
      };
      b.onResolve({ filter: /.*/ }, ({ path }) => {
        const key = Object.keys(modules).find(key => path.endsWith(key));
        if (key) return { path: key, namespace: "local" };
      });
      b.onLoad({ filter: /.*/, namespace: "local" }, ({ path }) => ({ contents: modules[path], loader: "tsx", resolveDir: process.cwd() }));
    } }, browserServerBoundary()],
  });
  return [".js", ".css"].map(ext => result.outputFiles.find(f => f.path.endsWith(ext)).text);
}

test("Campaigns management in the native shell", { skip: !existsSync(executablePath), timeout: 120000 }, async t => {
  const [js, css] = await bundle();
  const browser = await engine.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  if (output) mkdirSync(output, { recursive: true });
  const button = (scope, name) => scope.getByRole("button", { name, exact: typeof name === "string" });
  async function inspect(options, run) {
    const page = await browser.newPage({ userAgent: options.ua || ios, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    const errors = [];
    page.setDefaultTimeout(4500);
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", e => { if (e.type() === "error") errors.push(e.text()); });
    await page.route("**/*", route => {
      if (route.request().url() === "http://127.0.0.1/fixture" && route.request().method() === "GET")
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' });
      errors.push("Unexpected network request"); return route.abort();
    });
    try {
      await page.goto("http://127.0.0.1/fixture");
      await page.evaluate(options => {
        Object.assign(window, options, { actions: [], bridge: [] });
        if (options.allowed !== undefined) window.webkit = { messageHandlers: { reylumiCampaignWebsite: {
          async postMessage(...args) { window.bridge.push(args); return window.allowed; },
        } } };
      }, options);
      await page.addStyleTag({ content: "*{box-sizing:border-box}body{margin:0;font:16px Arial}button{font:inherit}" + css });
      await page.addScriptTag({ content: js });
      await page.locator(options.social ? "summary" : "main").waitFor();
      await run(page);
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
  async function noSpending(page) {
    assert.equal(await button(page, spending).count(), 0);
    assert.equal(await page.locator("input,form,a[href]").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.actions.filter(([name,,verb]) =>
      !name.startsWith("load") && name !== "campaignWalletAction" && !(name === "changeOwnerCampaignAction" && ["pause","cancel"].includes(verb)))), []);
  }
  await t.test("Unknown or denied storefronts keep management only, with no actionable purchase during hydration", async () => {
    for (const options of [{ hydrate: true }, { allowed: false }, { allowed: "true", empty: true }]) {
      await inspect(options, async page => {
        if (options.hydrate) assert.doesNotMatch(await page.evaluate(() => window.initialText), /Create new|Reserve & submit|Open Reylumi website/);
        if (options.empty) await page.getByText("Your campaigns will appear here.").waitFor();
        else await button(page, "Pause").waitFor();
        await noSpending(page);
        assert.equal(await button(page, website).count(), 0);
        await button(page, "History").click(); await noSpending(page);
      });
    }
  });
  await t.test("US handoff, pause, read-only limits and cancel respect the current salon", async () => {
    await inspect({ allowed: true }, async page => {
      await button(page, website).click();
      assert.deepEqual(await page.evaluate(() => window.bridge), [["available"], ["open"]]);
      await page.evaluate(() => { window.allowed = false; window.dispatchEvent(new Event("reylumi:foreground")); });
      await button(page, website).waitFor({ state: "detached" });
      await button(page, "Pause").click();
      await page.getByText("Campaign updated.").waitFor();
      await button(page.locator("article").first(), "Settings").click();
      await page.getByText("Keep running is on.").waitFor(); await noSpending(page);
      await button(page, "Cancel this campaign").click();
      await button(page, "Cancel campaign").click();
      await page.locator("dialog").waitFor({ state: "detached" });
      assert.deepEqual(await page.evaluate(() => window.actions.filter(([name]) => name === "changeOwnerCampaignAction").map(([,id,verb]) => [id, verb])),
        [["running","pause"],["running","cancel"]]);
      await noSpending(page);
    });
  });
  await t.test("Safari retains create, reserve, resume and repeat, while stale UI cannot submit under the native marker", async () => {
    await inspect({ ua: safari, allowed: true }, async page => {
      for (const name of ["Create new","Reserve & submit","Start approved ad","Resume","Resume in new period"]) await button(page, name).waitFor();
      assert.deepEqual(await page.evaluate(() => window.bridge), []);
      await button(page, "History").click(); await button(page, "Run again").waitFor();
      await page.evaluate(ua => { Object.defineProperty(navigator, "userAgent", { configurable: true, value: ua }); }, ios);
      for (const name of ["Run again","Resume","Resume in new period","Reserve & submit","Start approved ad"]) {
        await button(page, name).click();
      }
      assert.equal(await page.locator("dialog").count(), 0);
      assert.deepEqual(await page.evaluate(() => window.actions), []);
      // The synthetic user-agent change does not rerender by itself.
      await button(page, "Campaigns").click();
      await button(page, "Create new").waitFor({ state: "detached" });
      await noSpending(page);
    });
  });
  await t.test("Native post menus retain owner actions but suppress advertising prompts, including manually dispatched events", async () => {
    for (const ua of [ios, safari]) await inspect({ ua, social: true }, async page => {
      await page.locator("summary").click();
      await page.getByRole("menuitem", { name: "Edit post" }).waitFor();
      assert.equal(await page.getByRole("menuitem", { name: "Let more people see it" }).count(), ua === ios ? 0 : 1);
      if (ua === ios) {
        await page.evaluate(() => window.dispatchEvent(new CustomEvent("reylumi:promote-post", { detail: { salonId: "salon" } })));
        await page.waitForTimeout(2100);
        assert.deepEqual(await page.evaluate(() => window.actions), []);
        assert.equal(await page.locator("dialog").count(), 0);
      }
    });
  });
  await t.test("Native campaign list, history and settings fit phone, tablet and desktop widths", async () => {
    const checks = [];
    for (const vi of [false, true]) await inspect({ allowed: true, vi }, async page => {
      await button(page, vi ? "Mở trang web Reylumi" : website).waitFor();
      for (const screen of ["list", "history", "settings"]) {
        if (screen === "history") await page.locator("main > div").first().locator("button").nth(1).click();
        if (screen === "settings") {
          await page.locator("main > div").first().locator("button").first().click();
          await page.locator("article").first().locator("button").nth(1).click();
          await page.locator("dialog").waitFor();
        }
        for (const [width,height] of matrix) {
          await page.setViewportSize({ width, height });
          const result = await page.evaluate(() => {
            const dialog = document.querySelector("dialog");
            const root = dialog || document.documentElement;
            const clipped = [...root.querySelectorAll("button")].filter(el => el.offsetHeight > 0 &&
              (el.offsetHeight < 44 || el.offsetWidth < 44 || el.getBoundingClientRect().left < -1 || el.getBoundingClientRect().right > innerWidth + 1));
            return { overflow: root.scrollWidth > root.clientWidth + 1, clipped: clipped.map(el => el.textContent) };
          });
          assert.deepEqual(result, { overflow: false, clipped: [] }, JSON.stringify({ vi, screen, width, height, result }));
          checks.push({ vi, screen, width, height, ...result });
          if (output && [320,390,820,1440].includes(width)) await page.screenshot({ path: path.join(output, (vi ? "vi-" : "en-") + screen + "-" + width + ".png") });
        }
      }
    });
    if (output) writeFileSync(path.join(output, "geometry.json"), JSON.stringify(checks, null, 2));
  });
});
