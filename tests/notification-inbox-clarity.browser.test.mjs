import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { build } from "esbuild";
import { chromium, webkit } from "playwright-core";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const sizes = [
  [320,568],[360,640],[375,812],[390,844],[414,896],[430,932],
  [568,320],[640,360],[812,375],[844,390],[896,414],[932,430],
  [768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],
  [1280,800],[1366,768],[1440,900],[1920,1080],[900,650],[900,600],
];

const shell = readFileSync("app/navigation-shell.tsx", "utf8");
const dropdown = shell.slice(shell.indexOf("function NotificationDropdown("), shell.indexOf("function CustomerDesktopHeader("));
const source = `
import React, {useState, useEffect, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import Link from 'next/link';
import {WorkspaceText,useWorkspaceTranslation} from '@/components/workspace-language';
import {NotificationFeedList} from './app/notifications/notification-list';
import {NotificationCenterFrame} from './app/notifications/notification-center-frame';
import {NOTIFICATIONS_REFRESH} from '@/lib/notification-client';
const DetailsPortal=({children})=>children;
import {WorkspaceNavigationIcon as Icon} from '@/components/workspace-navigation-icon';
const useDismissibleDetails=()=>useRef(null);
${dropdown}
const item={id:'app:notice',source:'app',notificationType:'public_booking_created',meta:'5m - Public Booking Created',
 title:'Lịch mới · Chờ duyệt',body:'Emma · 14:30, 26/12',appointmentSummary:'Thợ Linh và Mai · Gel manicure, Pedicure · Luna Nails',
 unread:true,status:'unread',createdAt:'2026-12-25T18:00:00Z',action:{type:'open-app',label:'View',notificationId:'notice',href:'/bookings'},
 booking:{recipientKind:'staff',id:'booking',updatedAt:'2026-12-25T17:00:00Z',actionable:true}};
const other={...item,id:'app:more',title:'Long'.repeat(32),body:'May 2026 · Summer Nails',notificationType:'admin_message',booking:undefined,appointmentSummary:undefined,meta:'2h - Admin Message',action:{...item.action,notificationId:'more'}};
const pending={id:'manager:pending-summary',source:'manager',kindLabel:'Staff application',title:'Staff applications need review',body:'2 pending staff applications',meta:'Needs action',status:'pending',action:{type:'manager-review',href:'/staff',label:'Review'}};
const summary={total:11,previewItems:[item,other,pending]};
const root=createRoot(document.getElementById('root'));
window.renderView=(lang,mode)=>{window.lang=lang;root.render(mode==='bell'
 ? <NotificationDropdown key={lang} notificationSummary={summary} triggerClassName="flex min-h-[58px] w-full flex-col items-center justify-center gap-1 rounded-xl px-1 text-center text-[9px] font-bold leading-none min-[360px]:text-[10px] min-[390px]:text-[11px] [&::-webkit-details-marker]:hidden" bottom />
 : <NotificationCenterFrame key={lang} filter='all' onFilterChange={()=>{}}><NotificationFeedList items={[item,other]}/></NotificationCenterFrame>)};
window.renderView('vi','list');`;

const mocks = {
  "next/link": `import React from 'react';export default function Link({prefetch, ...attrs}){return <a {...attrs}/>}`,
  "@/components/workspace-language": `
    import {translateVietnamese} from './lib/vietnamese-dictionary';
    export const useWorkspaceLocale=()=>window.lang==='vi'?'vi-VN':'en-US';
    export const useWorkspaceTranslation=()=>v=>typeof v==='string'?translateVietnamese(v,window.lang==='vi'):v;
    export const WorkspaceText=({text})=>useWorkspaceTranslation()(text);`,
  "@/components/experience-scope": `const scope={context:{scope:'verified',viewerId:'viewer',authenticated:true},validate:async()=>true};export const useExperienceScope=()=>scope;`,
  "@/lib/notification-client": `export const NOTIFICATIONS_REFRESH='refresh',NOTIFICATIONS_VIEWED='viewed',queueViewedNotification=()=>{},readFeedItems=rows=>rows;`,
  "@/components/submit-button": `export const SubmitButton=()=>null;`,
  "@/components/booking-ui/no-show-confirmation": `export const confirmNoShowHistory=async()=>false;`,
  "@/app/notifications/actions": `export const runNotificationBookingAction=()=>{throw Error('No writes allowed')};`,
  "@/app/staff/actions": `export const acceptStaffInviteByRequestFormAction=()=>{},declineStaffInviteByRequestFormAction=()=>{},cancelStaffSalonApplicationFormAction=()=>{};`,
};

test("bilingual inbox and bell keep staff, time, action review and long text readable", { timeout: 120000 }, async () => {
  const bundle = await build({
    stdin: { resolveDir:process.cwd(), loader:"tsx", contents:source },
    write:false, bundle:true, jsx:"automatic", outdir:"fixture",
    plugins:[{name:"local-only",setup(b){
      b.onResolve({filter:/.*/}, a=> Object.hasOwn(mocks,a.path)?{path:a.path,namespace:"mock"}:undefined);
      b.onLoad({filter:/.*/,namespace:"mock"},a=>({contents:mocks[a.path],resolveDir:process.cwd(),loader:"tsx"}));
    }}],
  });
  const css = (await postcss([tailwind()]).process(readFileSync("app/globals.css","utf8"),{from:"app/globals.css"})).css;
  const script = bundle.outputFiles.find(f=>f.path.endsWith(".js")).text;
  const dir = "artifacts/notification-clarity-20261225/inbox";
  mkdirSync(dir,{recursive:true});
  for (const engine of ["chromium","webkit"]) {
    const browser=await (engine==="chromium"?chromium.launch({channel:"chrome",headless:true}):webkit.launch({headless:true}));
    try {
      const page=await browser.newPage({viewport:{width:390,height:844}});
      page.setDefaultTimeout(5000);
      const errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      await page.route("**/*",route=>route.abort());
      await page.setContent('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>#root:has(details){position:fixed;bottom:0;right:0;width:20vw}</style><div id="root"></div>');
      await page.addStyleTag({content:css});
      await page.addScriptTag({content:script});
      await page.getByText("Thợ Linh và Mai",{exact:false}).waitFor();
      const body=await page.locator("body").innerText();
      assert.match(body,/Lịch hẹn · 5 phút trước/);
      assert.match(body,/Hỗ trợ · 2 giờ trước/);
      assert.doesNotMatch(body,/Public Booking Created|Admin Message/);
      assert.match(body,/May 2026 · Summer Nails/);
      assert.equal((body.match(/Thợ Linh và Mai/g)??[]).length,1);
      const check=async mode=>{
        for(const [width,height] of sizes){
          await page.setViewportSize({width,height});
          const failures=await page.evaluate(()=>{
            const visible=[...document.querySelectorAll("article, article span, header, button, a, summary, .workspace-mobile-panel")].filter(n=>n.getClientRects().length);
            return visible.filter(n=>{
              const r=n.getBoundingClientRect();
              return r.left < -1 || r.right>innerWidth+1 ||
                (n.clientWidth>0&&n.scrollWidth>n.clientWidth+1) ||
                (n.matches("button,a,summary")&&(r.width<43.9||r.height<43.9)) ||
                (n.matches(".workspace-mobile-panel")&&(r.top< -1||r.bottom>innerHeight+1));
            }).map(n=>[n.tagName,n.className,n.getBoundingClientRect().width,n.scrollWidth]);
          });
          assert.deepEqual(failures,[],[engine,mode,width,height,JSON.stringify(failures)].join(" "));
          if([320,390,820,1440].includes(width))await page.screenshot({path:`${dir}/${mode}-${engine}-${width}.png`});
        }
      };
      await check("inbox");
      await page.evaluate(()=>window.renderView("en","list"));
      await page.getByText("Appointments · 5m").waitFor();
      await page.getByRole("button",{name:"Cancel",exact:true}).click();
      await page.getByText("This cancels the entire appointment",{exact:false}).waitFor();
      assert.equal(await page.getByRole("button",{name:"Confirm",exact:true}).count(),0);
      assert.equal(await page.evaluate(()=>document.activeElement.textContent),"Keep appointment");
      await page.getByRole("button",{name:"Keep appointment"}).click();
      assert.equal(await page.evaluate(()=>document.activeElement.textContent),"Cancel");
      await page.evaluate(()=>window.renderView("vi","bell"));
      await page.locator("summary").click();
      await page.getByText("Cần xử lý",{exact:true}).waitFor();
      await page.getByText("2 đơn đang chờ",{exact:true}).waitFor();
      assert.equal(await page.locator('a[href="/notifications"]').count(),1);
      assert.deepEqual(await page.locator("h3").allTextContents(),["Cần xử lý","Cập nhật gần đây"]);
      await check("bell");
      assert.deepEqual(errors,[]);
    } finally { await browser.close(); }
  }
});
