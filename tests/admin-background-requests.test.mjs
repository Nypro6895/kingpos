import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const dependencies = {
  "next/navigation": "export const useRouter = () => ({ ...window.router });",
  "next/link": "export default ({children,href,onClick}) => <a href={href} onClick={onClick}>{children}</a>;",
  "./admin-icon": "export const AdminIcon = () => null;",
  "@/components/action-feedback": "export const ActionFeedback = ({children}) => children;",
  "@/components/overlay-dismissal": "export const useTransientOverlay = () => {};",
  "@/components/use-overlay-viewport": "export const useOverlayViewport = () => {};",
  "../advertising/reviews/actions": "export const campaignAdminNoticesAction = id => window.getNotices(id);",
  "./admin-conversation-chat": `
    export function AdminConversationChat({conversation,onRefresh,onDraftChange}) {
      return <div><span>{conversation.summary}</span><input aria-label="Chat draft" onChange={e => onDraftChange(!!e.target.value)}/>
        <button onClick={onRefresh}>After send</button></div>;
    }
  `,
};

const bundle = await build({
  stdin: { loader:"tsx", resolveDir:process.cwd(), contents:`
    import {createRoot} from "react-dom/client";
    import {AdminSupportHub} from "./app/(app)/admin/_components/admin-support-hub";
    import {CampaignReviewAlerts} from "./app/(app)/admin/_components/campaign-review-alerts";
    import {InboxRefresh} from "./app/(app)/admin/inbox/inbox-refresh";
    const root = createRoot(document.getElementById("root"));
    window.stopAdmin = () => root.unmount();
    root.render(<><AdminSupportHub canReadReports={false}/><CampaignReviewAlerts/><InboxRefresh/></>);
  ` },
  bundle:true, write:false, platform:"browser", format:"iife", jsx:"automatic",
  define:{ "process.env.NODE_ENV":'"production"' },
  plugins:[{name:"isolated-admin-notices",setup(builder) {
    builder.onResolve({filter:/.*/}, args => Object.hasOwn(dependencies, args.path) ? {path:args.path,namespace:"fixture"} : null);
    builder.onLoad({filter:/.*/,namespace:"fixture"}, args => ({contents:dependencies[args.path],loader:"tsx",resolveDir:process.cwd()}));
  }}],
});

async function fixture(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  await page.route("**/*", route => {
    if (route.request().url() === "https://admin-fixture.test/") return route.fulfill({contentType:"text/html",body:'<!doctype html><div id="root"></div>'});
    errors.push("unexpected network request");
    return route.abort();
  });
  await page.goto("https://admin-fixture.test/");
  await page.evaluate(() => {
    window.counts = { feed:0, chat:0, notices:0, marks:0, routes:0, pushes:0, writes:0 };
    window.router = { refresh() { counts.routes++; }, push() { counts.pushes++; } };
    window.timers = new Map();
    let last = 0;
    window.setInterval = (fn,ms) => { timers.set(++last,{fn,ms}); return last; };
    window.clearInterval = id => timers.delete(id);
    window.tick = ms => { for (const timer of [...timers.values()]) if (timer.ms===ms) timer.fn(); };
    window.hide = flag => {
      Object.defineProperty(document, "visibilityState", {configurable:true, value:flag?"hidden":"visible"});
      document.dispatchEvent(new Event("visibilitychange"));
    };
    window.signal = name => window.dispatchEvent(new Event(name));
    const id="b3a84326-4e12-4c79-b933-b4bbbec83dd3";
    window.activity = {id,kind:"new_request",title:"Test request",can_chat:true,report_id:id,created_at:"2026-12-22T10:00:00Z",unread:true};
    window.ads = {unread:1, items:[{id,title:"Review ad",campaign_id:id,created_at:activity.created_at,read_at:null}]};
    window.getNotices = async read => {
      if (read) {
        counts.writes++;
        ads={unread:0,items:[{...ads.items[0],read_at:activity.created_at}]};
      } else counts.notices++;
      const data=ads;
      if (window.pauseAds && !read) await new Promise(resolve => { window.releaseAds=resolve; });
      return data;
    };
    window.fetch = async (url,options) => {
      if (url.startsWith("/admin/api/support-conversation?")) {
        counts.chat++;
        if (window.holdChat) await new Promise(resolve => { window.releaseChat=resolve; });
        return Response.json({id,summary:"Private message"},{headers:{etag:'"v1"'}});
      }
      if (url !== "/admin/api/support-activity") throw Error("unexpected endpoint");
      if (options.method==="POST") { counts.marks++; activity.unread=false; return Response.json({ok:true}); }
      counts.feed++;
      if (window.feedDenial) return Response.json({}, {status:403});
      const data = structuredClone(activity);
      if (window.pauseFeed) await new Promise(resolve => {
        window.releaseFeed=resolve;
        options.signal.addEventListener("abort",()=>{window.aborted=true; resolve();});
      });
      return Response.json({items:[data],unread_count:Number(data.unread)});
    };
  });
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.waitForFunction(() => counts.feed===1 && counts.notices===1 && timers.size===3);
  await page.locator(".admin-team-count").waitFor();
  return {page,errors};
}
const counts = page => page.evaluate(() => window.counts);
const button = (page,name) => page.getByRole("button",{name,exact:true});

test("Admin background requests in an isolated browser", async t => {
  const executablePath=[process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe","C:/Program Files/Google/Chrome/Application/chrome.exe",chromium.executablePath()].find(p=>p && existsSync(p));
  assert(executablePath,"An installed browser is required.");
  const browser=await chromium.launch({executablePath,headless:true});
  async function run(name,scenario) {
    await t.test(name,async()=>{
      const {page,errors}=await fixture(browser);
      try {
        await scenario(page);
        await page.evaluate(() => window.stopAdmin());
        assert.equal(await page.evaluate(() => timers.size),0);
        assert.deepEqual(errors,[]);
      } finally { await page.close(); }
    });
  }
  try {
    await run("visible cadence, overlapping reads, hidden/offline pause and a single resume",async page=>{
      assert.deepEqual(await page.evaluate(()=>[...timers.values()].map(t=>t.ms).sort((a,b)=>a-b)),[5000,30000,30000]);
      await page.evaluate(()=>{window.pauseFeed=true; tick(5000); tick(5000); signal("focus");});
      assert.equal((await counts(page)).feed,2);
      await page.evaluate(()=>{hide(true); tick(5000); tick(30000); signal("focus"); signal("campaign:reviewed");});
      assert.equal(await page.evaluate(()=>window.aborted),true);
      assert.equal(await page.evaluate(()=>timers.size),0);
      assert.deepEqual(await counts(page),{feed:2,chat:0,notices:1,marks:0,routes:0,pushes:0,writes:0});
      await page.evaluate(()=>{window.pauseFeed=false; hide(false); signal("pageshow"); signal("focus");});
      await page.waitForFunction(()=>counts.feed===3 && counts.notices===2 && counts.routes===1);
      await page.evaluate(()=>{Object.defineProperty(navigator,"onLine",{configurable:true,value:false});signal("offline");tick(5000);tick(30000);});
      assert.equal(await page.evaluate(()=>timers.size),0);
      await page.evaluate(()=>{Object.defineProperty(navigator,"onLine",{configurable:true,value:true});signal("online");signal("focus");});
      await page.waitForFunction(()=>counts.feed===4 && counts.notices===3 && counts.routes===2);
    });
    await run("opening, sending and minimizing a chat avoid duplicate conversation reads",async page=>{
      await button(page,"Team notifications").click();
      assert.equal(await page.getByText("All support cases").count(),0);
      await page.getByText("Test request").click();
      await button(page,"After send").waitFor();
      await page.waitForFunction(()=>counts.marks===1);
      assert.equal((await counts(page)).chat,1);
      await button(page,"After send").click();
      assert.equal((await counts(page)).chat,2);
      await button(page,"Minimize conversation").click();
      await page.evaluate(()=>tick(5000));
      assert.equal((await counts(page)).chat,2);
      await button(page,"Restore conversation").click();
      assert.equal((await counts(page)).chat,3);
      await page.evaluate(()=>tick(5000));
      await page.waitForFunction(() => counts.chat === 4);
      await button(page,"Close conversation").click();
      await button(page,"Team notifications").click();
      await page.getByText("Test request").click();
      assert.equal((await counts(page)).marks,1);
    });
    await run("a write during a slow poll gets one fresh read after the old snapshot",async page=>{
      await button(page,"Team notifications").click();
      await page.evaluate(()=>{window.pauseFeed=true;tick(5000);});
      await page.getByText("Test request").click();
      await page.waitForFunction(()=>counts.marks===1);
      assert.equal((await counts(page)).feed,2);
      await page.evaluate(()=>{window.pauseFeed=false;releaseFeed();});
      await page.waitForFunction(()=>counts.feed===3);
      await page.locator(".admin-team-count").waitFor({state:"detached"});
      await page.evaluate(()=>{window.holdChat=true;tick(5000);});
      await page.waitForFunction(()=>typeof window.releaseChat==="function");
      await button(page,"After send").click();
      assert.equal((await counts(page)).chat,2);
      await page.evaluate(()=>{window.holdChat=false;releaseChat();});
      await page.waitForFunction(()=>counts.chat===3 && counts.feed===5);
    });
    await run("incoming reply waits for the draft, resets the inbox timer, and denial clears private activity",async page=>{
      const oldTimers=await page.evaluate(()=>[...timers.keys()]);
      await page.evaluate(()=>{
        document.body.dataset.adminDraft="true";
        activity={...activity,id:"reply",kind:"user_reply"};
        tick(5000);tick(30000);
      });
      await button(page,"Open conversation").waitFor();
      assert.equal((await counts(page)).routes,0);
      await page.evaluate(()=>{delete document.body.dataset.adminDraft;tick(5000);});
      await page.waitForFunction(()=>counts.routes===1);
      assert.equal(await page.evaluate(keys=>keys.filter(k=>!timers.has(k)).length,oldTimers),1);
      await button(page,"Open conversation").click();
      await page.getByText("Private message").waitFor();
      await page.evaluate(()=>{window.feedDenial=true;tick(5000);});
      await page.getByText("Private message").waitFor({state:"detached"});
      assert.equal(await page.locator(".admin-team-count").count(),0);
      await page.evaluate(()=>{window.feedDenial=false;tick(5000);});
      await page.getByText("Private message").waitFor();
    });
    await run("slow campaign reads coalesce; an acknowledgement wins over an older response",async page=>{
      await page.evaluate(()=>{window.pauseAds=true;tick(30000);tick(30000);});
      assert.equal((await counts(page)).notices,2);
      await page.locator(".admin-ad-alerts summary").click();
      await page.getByText("Review ad",{exact:true}).click();
      await page.waitForFunction(()=>counts.pushes===1);
      await page.evaluate(()=>{window.pauseAds=false;releaseAds();});
      await page.locator('summary[aria-label="Ad review notifications: 0 unread"]').waitFor();
      assert.equal((await counts(page)).writes,1);
      await page.evaluate(()=>{window.pauseAds=true;tick(30000);signal("campaign:reviewed");signal("campaign:reviewed");});
      assert.equal((await counts(page)).notices,3);
      await page.evaluate(()=>{window.pauseAds=false;releaseAds();});
      await page.waitForFunction(()=>counts.notices===4);
    });
  } finally { await browser.close(); }
});
