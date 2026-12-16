import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer } from "node:http";
import { chromium } from "playwright-core";

const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = id(1), other = id(2), event = id(10), otherEvent = id(99);
const fixture = `import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{NotificationReadReceipt}from'./components/notification-read-receipt';import{NotificationCenterClient}from'./app/notifications/notification-center-client';
import{useNotificationSummary}from'./lib/notification-client';import{experienceResourceCache}from'./lib/experience-resource-cache';
window.fixture={viewer:'${actor}',scope:'verified-personal',workspace:'personal',mode:'fail',posts:[],pending:[],read:new Set(),filter:'all',key:0};window.badgeEvents=[];window.addEventListener('kingpos:notifications-count',e=>window.badgeEvents.push(e.detail.count));
const makeItem=(n,title)=>({id:'app:'+n,action:{type:'open-app',notificationId:n,href:'/my-bookings/'+n,workspaceId:null,label:'Open'},source:'app',notificationType:'booking_change',kindLabel:'Appointment',title,body:'Actual receipt and cache components',meta:'Just now',createdAt:'2026-12-08T12:00:00Z',status:'unread',unread:true});
const itemsA=[makeItem('${event}','Appointment A'),makeItem('${id(11)}','Appointment B'),makeItem('${id(12)}','Appointment C')],itemsB=[makeItem('${otherEvent}','Other account appointment')];
window.validationForces=[];window.contextSnapshot={context:{scope:window.fixture.scope,viewerId:window.fixture.viewer,authenticated:true},validate:async force=>{window.validationForces.push(force);return true},validationRevision:1};window.contextListeners=new Set();
window.fetch=async(input,options={})=>{const u=new URL(String(input),'http://fixture.invalid'),f=window.fixture,person=options.method==='POST'?f.viewer:(f.foreignRead??f.viewer);
 if(u.pathname!=='/api/notifications')throw Error('No other network is permitted');
 if(options.method==='POST'){const ids=JSON.parse(options.body).ids;f.posts.push({person,ids});if(f.mode==='fail')return Response.json({error:'Unavailable'},{status:503});return new Promise(resolve=>f.pending.push({person,ids,resolve}));}
 const source=person==='${actor}'?[...itemsA,...(f.extraArrival?[makeItem('${id(13)}','New actual arrival')]:[])]:itemsB;const all=source.map(x=>f.read.has(x.id)?{...x,unread:false,status:'read'}:x),rows=u.searchParams.get('filter')==='unread'?all.filter(x=>x.unread):all;
 return Response.json({items:rows,unreadCount:all.filter(x=>x.unread).length,cursor:null,scopeKey:person+':'+f.workspace});};
window.completeAck=(index=0,count)=>{const p=window.fixture.pending[index];p.ids.forEach(n=>window.fixture.read.add('app:'+n));p.resolve(Response.json({ids:p.ids,unreadCount:count??(p.person==='${actor}'?2:0),scopeKey:p.person+':'+window.fixture.workspace}));};
const summaryA={previewItems:itemsA.slice(1),bookingNotifications:3,total:3,reviewHref:'/notifications',items:[],staffInvites:0,staffApplications:0,managerApplications:0,beautyPublicationRequests:0};
const summaryB={...summaryA,previewItems:itemsB,bookingNotifications:1,total:1};
window.newArrival=()=>{const f=window.fixture;f.extraArrival=true;window.dispatchEvent(new CustomEvent('kingpos:notifications-seed',{detail:{summary:summaryA,scope:f.viewer+':'+f.workspace}}));};
function Count({person,workspace}){const n=useNotificationSummary(person==='${actor}'?summaryA:summaryB,person+':'+workspace);return <output data-testid='badge'>{n.total}</output>}
function App(){const[,draw]=useState(0);window.redraw=()=>draw(n=>n+1);const f=window.fixture,initial=f.viewer==='${actor}'?itemsA:itemsB;window.remount=filter=>{f.filter=filter;f.key++;window.redraw()};window.switchPerson=(person,readId)=>{window.dispatchEvent(new CustomEvent('reylumi:experience-reset',{detail:{reason:'identity'}}));f.viewer=person;f.scope='verified-'+person;f.workspace='staff';if(readId)history.replaceState(history.state,'','/bookings?date=2026-12-07&focusBookingId=${id(30)}&notificationReadId='+readId+'#input-history');window.contextSnapshot={context:{scope:f.scope,viewerId:person,authenticated:true},validate:async()=>true,validationRevision:2};window.contextListeners.forEach(fn=>fn());window.redraw()};return <><NotificationReadReceipt viewerId={f.viewer}/><Count person={f.viewer} workspace={f.workspace}/><NotificationCenterClient key={f.key} initialItems={initial} initialScope={f.scope} initialFilter={f.filter}/></>}
for(const filter of['all','unread'])experienceResourceCache.seed({scope:window.fixture.scope,key:'notifications?filter='+filter},{items:itemsA,cursor:null},{freshForMs:15000,retainForMs:600000,tags:['notification-center']});
createRoot(document.getElementById('root')).render(<App/>);`;

const bundle = await build({ stdin: { contents: fixture, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, platform: "browser", format: "iife", write: false, plugins: [{ name: "only-unrelated-ui-and-auth-io", setup(api) {
  const mocks = {
    "next/navigation": `export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);`,
    "@/components/experience-scope": `import{useSyncExternalStore}from'react';export const useExperienceScope=()=>useSyncExternalStore(fn=>{window.contextListeners.add(fn);return()=>window.contextListeners.delete(fn)},()=>window.contextSnapshot,()=>window.contextSnapshot);`,
    "@/components/workspace-language": `import React from'react';export const WorkspaceText=({text})=><>{text}</>;`,
    "@/components/salon-language-preferences": `export const LanguageNotifications=()=>null;`,
    "@/app/notifications/notification-list": `import React from'react';export const NotificationFeedList=({items})=><div>{items.map(x=><article key={x.id} data-id={x.id} data-unread={String(x.unread)}>{x.title}</article>)}</div>;`,
    "./notification-center-frame": `import React from'react';export const NotificationCenterLoading=()=>null;export const NotificationCenterFrame=({children,filter,onFilterChange})=><main><button onClick={()=>onFilterChange?.('all')}>All</button><button onClick={()=>onFilterChange?.('unread')}>Unread</button><output data-testid='filter'>{filter}</output>{children}</main>;`,
  };
  api.onResolve({ filter: /.*/ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: "fixture" } : undefined);
  api.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: mocks[args.path], loader: "tsx", resolveDir: process.cwd() }));
} }] });

async function withPage(run) {
  const script = bundle.outputFiles[0].text;
  const server = createServer((req, res) => { res.setHeader("Content-Type", req.url === "/app.js" ? "application/javascript" : "text/html"); res.end(req.url === "/app.js" ? script : "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head><body><div id='root'></div><script src='/app.js'></script></body></html>"); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH, headless: true, args: ["--no-proxy-server"], channel: process.env.TEST_BROWSER_PATH ? undefined : "chrome" });
  try { const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), errors = []; page.on("pageerror", e => errors.push(e.message)); await page.goto(`http://127.0.0.1:${server.address().port}/bookings?date=2026-12-07&focusBookingId=${id(30)}&notificationReadId=${event}#input-history`); await run(page); assert.deepEqual(errors, []); }
  finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}

test("actual receipt failure keeps page/marker/unread intact, retries exact ID, then All/Unread and remount cannot resurrect it", { timeout: 60000 }, async () => withPage(async page => {
  await page.getByText("Could not save the viewed status yet.").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("notificationReadId"), event);
  assert.equal(await page.locator(`[data-id='app:${event}']`).getAttribute("data-unread"), "true");
  assert.equal(await page.getByTestId("badge").textContent(), "3");
  await page.getByRole("button", { name: "Unread", exact: true }).click();
  await page.evaluate(() => { window.fixture.mode = "hold"; });
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.waitForFunction(() => window.fixture.pending.length > 0);
  assert.equal(await page.locator(`[data-id='app:${event}']`).getAttribute("data-unread"), "true", "No optimistic acknowledgement");
  await page.evaluate(() => window.completeAck(0, 2));
  await page.waitForFunction(() => !new URL(location.href).searchParams.has("notificationReadId"));
  assert.equal(new URL(page.url()).searchParams.get("date"), "2026-12-07"); assert.equal(new URL(page.url()).hash, "#input-history");
  assert.equal(await page.locator(`[data-id='app:${event}']`).getAttribute("data-unread"), "false", "Current Unread reading window stays in place");
  await page.waitForFunction(() => document.querySelector('[data-testid=badge]')?.textContent === "2");
  await page.getByRole("button", { name: "All", exact: true }).click();
  assert.equal(await page.locator(`[data-id='app:${event}']`).getAttribute("data-unread"), "false");
  await page.getByRole("button", { name: "Unread", exact: true }).click();
  assert.equal(await page.locator(`[data-id='app:${event}']`).count(), 0);
  await page.evaluate(id => {
    window.staleFrame = false;
    const probe = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType === 1 && (node.dataset.id === id || node.querySelector(`[data-id="${id}"]`))) window.staleFrame = true;
      }
    });
    probe.observe(document.body, { subtree: true, childList: true });
    window.stopProbe = () => probe.disconnect();
    window.remount("unread");
  }, "app:" + event);
  await page.getByText("Appointment B", { exact: true }).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => { window.stopProbe(); return window.staleFrame; }), false, "No stale unread row even on the initial remount frame");
  assert.equal(await page.locator(`[data-id='app:${event}']`).count(), 0, "Stale initial props cannot resurrect the accepted read");
  const countEventStart = await page.evaluate(() => window.badgeEvents.length);
  await page.evaluate(person => window.switchPerson(person), actor);
  await page.waitForFunction(() => document.querySelector('[data-testid=badge]')?.textContent === "2");
  assert.equal((await page.evaluate(index => window.badgeEvents.slice(index), countEventStart)).includes(3), false, "A stale summary cannot restore an outside-preview accepted read to the badge");
  await page.evaluate(() => window.newArrival());
  await page.waitForFunction(() => document.querySelector('[data-testid=badge]')?.textContent === "3");
  assert.equal(await page.evaluate(() => window.fixture.extraArrival), true, "A newly authoritative higher GET count supersedes the ledger instead of waiting for polling");
  assert.ok((await page.evaluate(() => window.fixture.posts)).every(x => x.ids.length === 1 && x.ids[0] === "10000000-0000-4000-8000-000000000010"));
}));

test("actual React account switch rejects late old ACK/count and only clears the new person's marker after their own ACK", { timeout: 60000 }, async () => withPage(async page => {
  await page.evaluate(() => { window.fixture.mode = "hold"; }); await page.waitForFunction(() => window.fixture.pending.length === 1);
  await page.evaluate(({ person, id }) => window.switchPerson(person, id), { person: other, id: otherEvent });
  await page.getByText("Other account appointment", { exact: true }).waitFor();
  await page.waitForFunction(() => window.fixture.pending.length === 2);
  await page.evaluate(() => window.completeAck(0, 0)); await page.waitForTimeout(50);
  assert.equal(new URL(page.url()).searchParams.get("notificationReadId"), otherEvent);
  assert.equal(await page.getByTestId("badge").textContent(), "1");
  assert.equal(await page.locator(`[data-id='app:${otherEvent}']`).getAttribute("data-unread"), "true");
  await page.evaluate(() => window.completeAck(1, 0)); await page.waitForFunction(() => !new URL(location.href).searchParams.has("notificationReadId"));
  await page.waitForFunction(() => document.querySelector('[data-testid=badge]')?.textContent === "0");
  assert.equal(await page.locator(`[data-id='app:${event}']`).count(), 0);
}));

test("actual center rejects a foreign-account GET before cache/render and asks for fresh authority", { timeout: 60000 }, async () => withPage(async page => {
  await page.getByText("Appointment A", { exact: true }).waitFor();
  await page.evaluate(person => { window.fixture.foreignRead = person; window.dispatchEvent(new CustomEvent("kingpos:notifications-refresh", { detail: { force: true } })); }, other);
  await page.waitForFunction(() => window.validationForces.includes(true));
  assert.equal(await page.getByText("Other account appointment", { exact: true }).count(), 0);
  assert.equal(await page.locator("article").count(), 0, "The stale account view is withdrawn, not filled with another person's rows");
}));
