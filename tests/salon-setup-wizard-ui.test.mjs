import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium, webkit } from "playwright-core";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { isolatedServerActions } from "./helpers/isolated-client-boundaries.mjs";

const salonId = "00000000-0000-4000-8000-000000000001";
const staffId = "00000000-0000-4000-8000-000000000002";
const serviceId = "00000000-0000-4000-8000-000000000003";
const accountId = "00000000-0000-4000-8000-000000000004";
const useWebKit = process.env.SALON_SETUP_TEST_BROWSER === "webkit";
const evidenceDir = useWebKit ? "work/salon-setup/webkit" : "work/salon-setup";
const screens = evidenceDir + "/screens";
const parts = ["info", "staff", "services", "opening", "shifts", "booking", "profile", "finish"];
const setting = { id: "setting", salon_id: salonId, business_name: "Lumi Nail Studio", phone: "+14145550123", address_line1: "123 Main Street", address_line2: "Suite 100", city: "Milwaukee", state: "WI", postal_code: "53202", country: "US", business_description: "A welcoming nail salon offering manicures, pedicures and thoughtful nail care.", allow_staff_applications: false, public_discovery_enabled: false, operating_timezone_iana: "America/Chicago" };
const weeklyHours = [1,2,3,4,5,6].map(dayOfWeek => ({dayOfWeek, opensAtLocal:"09:00", closesAtLocal:"19:00"}));
const member = { id: staffId, salon_id: salonId, display_name: "Linh", staff_profile_display_name: "Linh", job_title: "Owner / Nail professional", connected_user: {id:"owner"}, is_active:true, online_booking_enabled:true, public_profile_photo_path:null };
const service = { id:serviceId, salon_id:salonId, name:"Gel Manicure", category:"Nails", description:"Nail shaping, cuticle care and gel color.", base_price:40, duration_minutes:45, is_active:true, online_booking_enabled:true, bookingStaffIds:[staffId], addOnServiceIds:[], image_enabled:false, image_path:null, price_is_starting:false, readiness:{ready:true,needsSetup:false,reasons:[],bookingStaffCount:1,eligibleBookingStaffCount:1} };
const settings = {id:"booking",salon_id:salonId,booking_enabled:true,online_booking_visible:true,guest_booking_enabled:true,confirmation_mode:"instant_booking",slot_interval_minutes:15,default_cleanup_buffer_minutes:0,timezone_iana:"America/Chicago",any_professional_enabled:true,auto_assign_enabled:true,split_staff_appointment_enabled:false,same_day_booking_enabled:true,cancellation_window_minutes:1440,online_booking_window_enabled:true,minimum_lead_time_minutes:1440,maximum_advance_window_days:30,ticket_creation_mode:"manual",reminder_enabled:false,confirmation_email_enabled:false,confirmation_sms_enabled:false};
const setup = {salonId,timezone:"America/Chicago",staff:[member],services:[service],assignments:[{id:"a",salon_id:salonId,service_id:serviceId,staff_id:staffId,is_active:true,online_bookable:true,effective_start_date:null,effective_end_date:null,custom_duration_minutes:null,custom_price:null}],availabilityRules:weeklyHours.flatMap((row,index)=>[{id:"w"+index,salon_id:salonId,staff_id:staffId,rule_type:"working",day_of_week:row.dayOfWeek,starts_at_local:"10:00",ends_at_local:"19:00",timezone_iana:"America/Chicago",is_active:true,effective_start_date:null,effective_end_date:null},{id:"b"+index,salon_id:salonId,staff_id:staffId,rule_type:"break",day_of_week:row.dayOfWeek,starts_at_local:"12:00",ends_at_local:"13:00",timezone_iana:"America/Chicago",is_active:true,effective_start_date:null,effective_end_date:null}]),timeBlocks:[],permissions:{canManageAvailability:true,canManageBooking:true,canManageAssignments:true,canManageStaff:true,canManageServices:true,canViewAssignments:true},readinessByStaffId:{[staffId]:{staffId,ready:true,reasons:[],assignedServiceCount:1,onlineAssignedServiceCount:1,workingRuleCount:6,upcomingBlockCount:0}}};
const snapshot = {salonId,name:setting.business_name,phone:setting.phone,address:"123 Main Street, Suite 100, Milwaukee, WI 53202",description:setting.business_description,weeklyHours,published:false,profileLive:false,bookingLive:false,logoPath:null,coverPath:null,logoUrl:null,coverUrl:null,checks:[true,true,true,true,false],count:4,next:"profile",complete:false,staffCount:1,serviceCount:1,service:{name:service.name,duration:45,price:40}};

function statefulNewSalonBootstrap() {
  return `if(window.qaScenario==='new-salon'){
window.qaCreatedSalonId='';window.qaCreationKeys=[];window.qaOpeningHours=[];window.qaHoldCreate=false;
Object.assign(window.qaSetting,{business_name:'',phone:null,address_line1:null,address_line2:null,city:null,state:null,postal_code:null,business_description:null,public_discovery_enabled:false});
Object.assign(window.qaSettings,{online_booking_window_enabled:false,minimum_lead_time_minutes:120,maximum_advance_window_days:60,booking_enabled:false,online_booking_visible:false,guest_booking_enabled:true,confirmation_mode:'request_confirmation'});
Object.assign(window.qaSetup,{staff:[],services:[],assignments:[],availabilityRules:[],timeBlocks:[],readinessByStaffId:{}});
window.qaNewStatus=()=>{const published=window.qaSetting.public_discovery_enabled===true;const bookingLive=published&&window.qaSettings.booking_enabled&&window.qaSettings.online_booking_visible&&window.qaSettings.guest_booking_enabled;
 const progress=window.qaCalculateStatus({setting:window.qaSetting,salonStatus:'active',hours:{timeZone:window.qaSetting.operating_timezone_iana,weeklyHours:window.qaOpeningHours,specialHours:[],status:{localDate:'2026-12-15'}},setup:window.qaSetup,booking:window.qaSettings,profileLive:published,bookingLive});
 return {...window.qaSnapshot,...progress,name:window.qaSetting.business_name,phone:window.qaSetting.phone,address:[window.qaSetting.address_line1,window.qaSetting.address_line2,window.qaSetting.city,window.qaSetting.state,window.qaSetting.postal_code].filter(Boolean).join(', '),description:window.qaSetting.business_description,weeklyHours:structuredClone(window.qaOpeningHours),published,profileLive:published,bookingLive};};
window.qaStatefulCall=async(name,args)=>{
 const done=value=>({handled:true,value});
 if(name==='createSettingsSalon'){
  if(args[0]!=='${accountId}')throw Error('Creation account changed');
  const input=Object.fromEntries(args[2]);if(window.qaHoldCreate)await new Promise(resolve=>{window.qaReleaseCreate=resolve});
  if(window.qaCreatedSalonId){if(window.qaCreationKeys[0]!==args[1])throw Error('Duplicate creation used a different key');return done({ok:true,salonId:window.qaCreatedSalonId})}
  window.qaCreationKeys.push(args[1]);window.qaCreatedSalonId='${salonId}';
  Object.assign(window.qaSetting,{business_name:input.name,phone:input.phone,address_line1:input.address_line1,address_line2:input.address_line2,city:input.city,state:input.state,postal_code:input.postal_code});
  if(input.owner_is_staff==='yes')window.qaSetup.staff=[{...${JSON.stringify(member)},online_booking_enabled:false}];
  return done({ok:true,salonId:window.qaCreatedSalonId});
 }
 if(name==='loadSettingsSalonList')return null;
 const target=name==='loadDirectSettings'?args[1]:name==='saveStaffWeeklyAvailabilityAction'?args[0].expectedSalonId:name==='saveStaffHoursBooking'?args[0].salonId:name==='saveServiceConfigsAction'?args[1]:args[0];
 if(!window.qaCreatedSalonId||target!==window.qaCreatedSalonId)throw Error('Stateful action targeted an uncreated or different salon: '+name);
 if(name==='loadDirectSettings')return null;
 if(name==='loadSalonSetupStatus')return done(structuredClone(window.qaNewStatus()));
 if(name==='saveDirectSalonProfile'){if('public_discovery_enabled'in args[1])throw Error('Information save must not publish');Object.assign(window.qaSetting,args[1]);return done({ok:true})}
 if(name==='saveStaffHoursBooking'){const staff=window.qaSetup.staff.find(s=>s.id===args[0].staffId);if(!staff)throw Error('Unknown professional');staff.online_booking_enabled=args[0].enabled;return done({ok:true})}
 if(name==='saveServiceConfigsAction'){
  const ids=args[0].map((config,index)=>{const id=config.serviceId||'${serviceId}'.replace(/003$/,'00'+(index+3));
   const value={...${JSON.stringify(service)},id,name:config.name,base_price:config.basePrice,duration_minutes:config.durationMinutes,show_duration_on_booking:config.showDurationOnBooking,category:config.category,description:config.description,is_active:config.isActive,online_booking_enabled:config.onlineBookingEnabled,bookingStaffIds:[...config.bookingStaffIds],addOnServiceIds:[...config.addOnServiceIds]};
   window.qaSetup.services=window.qaSetup.services.filter(s=>s.id!==id).concat(value);
   window.qaSetup.assignments=window.qaSetup.assignments.filter(a=>a.service_id!==id).concat(config.bookingStaffIds.map(staff_id=>({id:'assignment-'+staff_id,service_id:id,staff_id,salon_id:'${salonId}',is_active:true,online_bookable:true,effective_start_date:null,effective_end_date:null,custom_duration_minutes:null,custom_price:null})));return id;});
  return done({ok:true,serviceIds:ids,message:'Saved'});
 }
 if(name==='saveDirectHours'){window.qaOpeningHours=structuredClone(args[1].weeklyHours);window.qaSetting.operating_timezone_iana=args[1].timeZone;return done({ok:true})}
 if(name==='saveStaffWeeklyAvailabilityAction'){const input=args[0];window.qaSetup.availabilityRules=window.qaSetup.availabilityRules.filter(r=>r.staff_id!==input.staffId).concat(input.rules.map((r,index)=>({id:'new-week-'+index,salon_id:'${salonId}',staff_id:input.staffId,rule_type:r.ruleType,day_of_week:r.dayOfWeek,starts_at_local:r.startsAtLocal,ends_at_local:r.endsAtLocal,timezone_iana:r.timezoneIana,is_active:true,effective_start_date:null,effective_end_date:null})));return done({ok:true})}
 if(name==='saveDirectBooking'){const p=args[1];Object.assign(window.qaSettings,{online_booking_window_enabled:p.onlineBookingWindowEnabled??window.qaSettings.online_booking_window_enabled,minimum_lead_time_minutes:p.minimumLeadTimeMinutes,maximum_advance_window_days:p.maximumAdvanceWindowDays,booking_enabled:p.bookingEnabled,online_booking_visible:p.onlineBookingVisible,guest_booking_enabled:p.guestBookingEnabled,confirmation_mode:p.confirmationMode,slot_interval_minutes:p.slotIntervalMinutes,default_cleanup_buffer_minutes:p.defaultCleanupBufferMinutes,timezone_iana:p.timezoneIana});return done({ok:true})}
 if(name==='finishSalonSetup'){const before=window.qaNewStatus();if(args[1].publish!==true||args[1].originalPublished!==before.published)throw Error('Explicit current publication consent required');if(!before.checks.slice(0,4).every(Boolean))return done(before);window.qaSetting.public_discovery_enabled=true;window.qaPublished=true;return done(structuredClone(window.qaNewStatus()))}
 throw Error('Unexpected new-salon action '+name);
};
}`;
}

function fixtureBootstrap() {
  return `window.qaCalls=[];window.qaNavigation=[];window.qaRefreshes=0;window.qaScenario=new URLSearchParams(location.search).get('scenario')||'';window.qaPublished=false;
window.qaSetting=${JSON.stringify(setting)};window.qaSettings=${JSON.stringify(settings)};window.qaSetup=${JSON.stringify(setup)};window.qaSnapshot=${JSON.stringify(snapshot)};
if(new URLSearchParams(location.search).get('setupStep')==='finish'){Object.assign(window.qaSnapshot,{published:true,profileLive:true,bookingLive:true,checks:[true,true,true,true,true],count:5,next:'finish',complete:true});window.qaSetting.public_discovery_enabled=true;window.qaPublished=true;}
if(window.qaScenario==='booking-off'){window.qaSettings.online_booking_visible=false;Object.assign(window.qaSnapshot,{published:true,profileLive:true,bookingLive:false,checks:[true,true,true,false,true],count:4,next:'booking',complete:false});window.qaSetting.public_discovery_enabled=true;}
${statefulNewSalonBootstrap()}
window.qaCall=async(name,args)=>{window.qaCalls.push({name,args:structuredClone(args.map(value=>value instanceof FormData?Object.fromEntries(value):value))});
 if(window.qaStatefulCall){const result=await window.qaStatefulCall(name,args);if(result?.handled)return result.value;}
 if(name==='loadSalonSetupStatus')return structuredClone(window.qaSnapshot);
 if(name==='loadDirectSettings'){const kind=args[0];if(args[1]!=='${salonId}')throw Error('Unscoped salon read');const common={kind,salonId:'${salonId}',salonName:window.qaSetting.business_name,canManage:true,canManageStaffOnlineBooking:true};
 if(kind==='salon-profile')return {...common,setting:structuredClone(window.qaSetting),hours:{timeZone:window.qaSetting.operating_timezone_iana,weeklyHours:structuredClone(window.qaOpeningHours??${JSON.stringify(weeklyHours)}),specialHours:[],override:null,status:{localDate:'2026-12-15'}},readiness:{canEnable:true,missingLabels:[],items:[]},mapLocation:{providerConfigured:false}};
 if(kind==='staff-team')return {...common,staff:structuredClone(window.qaSetup.staff),setup:structuredClone(window.qaSetup),requests:[],customerContactsVisible:false};
 if(kind==='services')return {...common,workspace:{salonId:'${salonId}',canManage:true,canManageStaff:true,services:structuredClone(window.qaSetup.services),addOnLinks:[],staff:window.qaSetup.staff.map(s=>({id:s.id,displayName:s.display_name,isActive:s.is_active,onlineBookingEnabled:s.online_booking_enabled,bookingReady:true}))}};
 if(kind==='booking')return {...common,settings:structuredClone(window.qaSettings),setup:structuredClone(window.qaSetup)};throw Error('Unknown direct settings '+kind);}
 if(name==='loadSettingsSalonList')return {accountId:'${accountId}',accounts:[{id:'${accountId}',name:'Linh',canCreate:true}],canCreate:true,canManage:true,salons:[],createRequestKey:crypto.randomUUID()};
 if(name==='createSettingsSalon')return {ok:true,salonId:'${salonId}'};
 if(name==='saveDirectSalonProfile'){Object.assign(window.qaSetting,args[1]);window.qaSnapshot.name=window.qaSetting.business_name;window.qaSnapshot.description=window.qaSetting.business_description;return {ok:true};}
 if(name==='saveDirectBooking'){const p=args[1];Object.assign(window.qaSettings,{booking_enabled:p.bookingEnabled,online_booking_visible:p.onlineBookingVisible,guest_booking_enabled:p.guestBookingEnabled,confirmation_mode:p.confirmationMode,slot_interval_minutes:p.slotIntervalMinutes,default_cleanup_buffer_minutes:p.defaultCleanupBufferMinutes,timezone_iana:p.timezoneIana});window.qaSnapshot.checks[3]=p.bookingEnabled&&p.onlineBookingVisible&&p.guestBookingEnabled;return{ok:true};}
 if(name==='saveDirectHours')return{ok:true};
 if(name==='saveStaffWeeklyAvailabilityAction')return{ok:true};
 if(name==='saveDirectStaff')return{ok:true,staffId:crypto.randomUUID()};
 if(name==='saveStaffHoursBooking')return{ok:true};
 if(name==='saveServiceConfigsAction')return{ok:true,serviceIds:args[0].map(s=>s.serviceId||crypto.randomUUID()),message:'Saved'};
 if(name==='finishSalonSetup'){if(window.qaScenario==='profile-save-failure')throw Error('Synthetic publication failed');if(args[1].publish!==true)throw Error('Consent required');window.qaPublished=true;Object.assign(window.qaSnapshot,{published:true,profileLive:true,bookingLive:true,checks:[true,true,true,true,true],count:5,next:'finish',complete:true});window.qaSetting.public_discovery_enabled=true;return structuredClone(window.qaSnapshot);}
 if(name==='loadSalonSetupClaim')return {status:'pending',salon:{id:'${salonId}',name:'Lumi Nail Studio'},requests:[]};
 throw Error('Unexpected transport '+name);
};`;
}

const navigation = `import{useMemo,useSyncExternalStore}from'react';const subscribe=fn=>{addEventListener('qa:navigation',fn);addEventListener('popstate',fn);return()=>{removeEventListener('qa:navigation',fn);removeEventListener('popstate',fn)}};const changed=()=>dispatchEvent(new Event('qa:navigation'));function move(path,replace=false){window.qaNavigation.push(path);history[replace?'replaceState':'pushState']({},'',path);changed();}const router={push:p=>move(p),replace:p=>move(p,true),back:()=>history.back(),forward:()=>history.forward(),refresh:()=>{window.qaRefreshes++;changed()},prefetch:async()=>{}};export const useRouter=()=>router;export function useSearchParams(){const search=useSyncExternalStore(subscribe,()=>location.search,()=>location.search);return useMemo(()=>new URLSearchParams(search),[search]);}export const usePathname=()=>useSyncExternalStore(subscribe,()=>location.pathname,()=>location.pathname);export const useParams=()=>({});export const redirect=p=>move(p,true);export const notFound=()=>{throw Error('Not found')};`;
const link = `import React from'react';import{useRouter}from'next/navigation';export default function Link({href,children,prefetch,replace,scroll,onClick,...props}){const router=useRouter();return <a {...props} href={href} onClick={e=>{onClick?.(e);if(!e.defaultPrevented&&!props.target&&!e.metaKey&&!e.ctrlKey&&typeof href==='string'&&href.startsWith('/')){e.preventDefault();router[replace?'replace':'push'](href)}}}>{children}</a>};`;
const nextImage = `import React from'react';export default function Image({src,alt,fill,priority,unoptimized,quality,loader,sizes,...props}){return <img {...props} alt={alt} src={typeof src==='string'?src:src.src}/>}`;

export async function startSalonSetupFixture({ port = 0 } = {}) {
  const contents = `import React from'react';import{SettingsHubClient}from'./app/settings/settings-hub-client';import{createRoot}from'react-dom/client';import{SalonSetup}from'./app/salon-setup/salon-setup';import{SetupStatus}from'./app/salon-setup/setup-status';import{WorkspaceLanguageProvider}from'./components/workspace-language';import{useSearchParams}from'next/navigation';import{salonSetupReadiness}from'./lib/salon-setup-readiness';window.qaCalculateStatus=salonSetupReadiness;
const pageMode = new URLSearchParams(location.search).get("mode");
function Hub(){
  const user={id:'user',display_name:'Linh'};
  const owner=window.qaScenario!=='manager';
  const index={accounts:[{id:'${accountId}',canCreate:owner}],managed:[{id:'${salonId}',accountId:'${accountId}',name:'Lumi Nail Studio',status:'active',address:'123 Main Street, Milwaukee, WI 53202',role:owner?'Owner':'Manager',owner,owners:[],permissions:{'booking.view':true,'salon_settings.view':true}}],staff:[],hasBusinessWorkspace:true};
  return <SettingsHubClient user={user} index={index} createdAtLabel="2026" initialSection={'salon-${salonId}'}/>;
}
function App(){const query=useSearchParams();return <WorkspaceLanguageProvider enabled={query.get('locale')!=='en'} portableEnabled={false} expiresAt={null} scope="owner:synthetic">{pageMode==='hub'?<Hub/>:query.get('mode')==='status'?<main className="su-wizard"><SetupStatus salonId="${salonId}"/></main>:<SalonSetup accountId="${accountId}"/>}</WorkspaceLanguageProvider>};createRoot(document.getElementById('root')).render(<App/>);`;
  const stubs = { "next/navigation":navigation,"next/link":link,"next/image":nextImage,
    ...Object.fromEntries(Object.entries({
      "@/app/account/account-profile-editor":"AccountProfileEditor", "./personal-public-profile-panel":"PersonalPublicProfilePanel",
      "./deferred-personal-section":"DeferredPersonalSection","./notification-preferences-panel":"NotificationPreferencesPanel",
      "./connections-panel":"ConnectionsPanel","./blocked-users-panel":"BlockedUsersPanel","./direct-settings-panel":"DirectSettingsPanel",
    }).map(([path,name])=>[path,"export function "+name+"(){return null}"])),
    "@/app/salon-profile/salon-profile-studio":`import React from'react';export function SalonMediaUploader({onUploaded,label}){return <button type="button" onClick={()=>onUploaded('synthetic/media.webp')}>{label}</button>}` };
  const bundle = await build({stdin:{contents,loader:"tsx",resolveDir:process.cwd()},bundle:true,write:false,outdir:"fixture",jsx:"automatic",metafile:true,define:{"process.env.NODE_ENV":'"development"',"process.env.NEXT_PUBLIC_APP_URL":'"https://reylumi.com"'},plugins:[{name:"framework-and-upload-boundaries",setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:"stub"}:undefined);b.onLoad({filter:/.*/,namespace:"stub"},args=>({contents:stubs[args.path],loader:"jsx",resolveDir:process.cwd()}));}},isolatedServerActions()]});
  const css = (await postcss([tailwind()]).process(readFileSync("app/globals.css","utf8"),{from:resolve("app/globals.css")})).css + "\n" + bundle.outputFiles.filter(file=>file.path.endsWith(".css")).map(file=>file.text).join("\n");
  const js=bundle.outputFiles.find(file=>file.path.endsWith(".js")).text;
  const server=createServer((req,res)=>{
    const url=new URL(req.url,"http://127.0.0.1");res.setHeader("cache-control","no-store");
    if(url.pathname==="/fixture.js"){res.setHeader("content-type","text/javascript; charset=utf-8");return res.end(js)}
    if(url.pathname==="/fixture.css"){res.setHeader("content-type","text/css; charset=utf-8");return res.end(css)}
    if(url.pathname==="/api/business-claims/matches"){res.setHeader("content-type","application/json");return res.end(JSON.stringify({matches:[],error:null}))}
    if(url.pathname==="/api/location/suggestions"){res.setHeader("content-type","application/json");return res.end(JSON.stringify({suggestions:[],available:true}))}
    const file=resolve("public",url.pathname.slice(1));
    if(file.startsWith(resolve("public")+"\\")&&existsSync(file)){res.setHeader("content-type",file.endsWith(".svg")?"image/svg+xml":file.endsWith(".png")?"image/png":file.endsWith(".woff2")?"font/woff2":"application/octet-stream");return res.end(readFileSync(file))}
    res.setHeader("content-type","text/html; charset=utf-8");return res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Salon setup · source fixture</title><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script>'+fixtureBootstrap()+'</script><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve=>server.listen(port,"127.0.0.1",resolve));
  return{origin:`http://127.0.0.1:${server.address().port}`,salonId,sourceRoot:process.cwd(),inputs:Object.keys(bundle.metafile.inputs),close:async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}

if(process.argv.includes("--serve")){
  const fixture=await startSalonSetupFixture({port:Number(process.argv.find(v=>v.startsWith("--port="))?.split("=")[1])||0});
  console.log(JSON.stringify({url:fixture.origin+`/salons/new?salonId=${salonId}&setupStep=opening`,sourceRoot:fixture.sourceRoot,synthetic:true}));
  for(const signal of["SIGINT","SIGTERM"])process.on(signal,()=>fixture.close().then(()=>process.exit(0)));
}else test("complete source SalonSetup shell, guarded finish and actual responsive forms",{timeout:180000},async t=>{
  mkdirSync(screens,{recursive:true});
  const fixture=await startSalonSetupFixture();
  const executablePath=process.env.TEST_BROWSER_PATH??["C:/Program Files/Google/Chrome/Application/chrome.exe","C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
  const browser=useWebKit ? await webkit.launch({headless:true}) : await chromium.launch({executablePath,headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:912},...(useWebKit ? {hasTouch:true, isMobile:true} : {permissions:["clipboard-write","clipboard-read"]})});
  const page=await context.newPage(),errors=[];page.on("pageerror",error=>errors.push(error.message));
  page.on("console",message=>{if(message.type()==="error")errors.push(message.text())});
  const evidence=[];
  async function open(part,params=""){
    await page.goto(fixture.origin+`/salons/new?salonId=${salonId}&setupStep=${part}${params}`);
    await page.waitForSelector(".su-wizard");
    await page.waitForFunction(()=>document.documentElement.lang==="vi");
    await page.waitForFunction(()=>!document.querySelector('[aria-busy="true"]'));
    await page.locator(part==="finish"?".su-success":"form").first().waitFor();
  }
  try{
    await t.test("all eight real steps render with no overflow at every required size",async()=>{
      const failures=[];
      const sizes=[[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[568,320],[800,360],[812,375],[844,390],[896,414],[932,430],[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,800],[1366,768],[1440,912],[1920,1080],[900,600]];
      for(const part of parts){
        await open(part);
        for(const[width,height]of sizes){
          await page.setViewportSize({width,height});
          if (part === "shifts") {
            const phone = width <= 759 || (width <= 999 && height <= 480);
            await page.locator(`.su-hours-shifts-layout[data-schedule-view="${phone ? "week" : "day"}"]`).waitFor({timeout:4000});
            assert.equal(await page.locator(".su-hours-summary").count(), phone ? 0 : 1);
            assert.equal(await page.locator(".su-hours-week > .su-hours-day").count(), phone ? 7 : 0);
            if (phone) {
              assert.equal(await page.locator(".su-hours-week [role=switch]").count(), 7);
              assert.equal(await page.getByText("Giờ có thể nhận hẹn", {exact:true}).count(), 0);
            }
          }
          const metrics=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,outside:[...document.querySelectorAll('.su-wizard input,.su-wizard select,.su-wizard button')].flatMap(node=>{const r=node.getBoundingClientRect();return r.width&&r.height&&(r.left<-.5||r.right>innerWidth+.5)?[{tag:node.tagName,left:r.left,right:r.right,label:node.getAttribute('aria-label')||node.textContent.slice(0,40)}]:[]})}));
          evidence.push({part,width,height,...metrics});if(metrics.scroll>width+1||metrics.outside.length)failures.push({part,width,height,...metrics});
          if (part !== "finish") {
            const reachable = await page.evaluate(async () => {
              window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
              await new Promise(requestAnimationFrame);
              const hint = document.querySelector(".su-hint").getBoundingClientRect();
              const save = document.querySelector(".su-actions button[type=submit]").getBoundingClientRect();
              return hint.bottom <= save.top + 1 && save.bottom <= innerHeight + 1 && save.height >= 44 && save.width >= 44;
            });
            assert(reachable, part + " hint and save must both be accessible after scrolling at " + width + "x" + height);
          }
          if(width===1440&&height===912||width===390&&height===844)await page.screenshot({path:`${screens}/${parts.indexOf(part)+1}-${part}-${width}x${height}.png`,fullPage:true});
          await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
        }
      }
      writeFileSync(evidenceDir+"/responsive-evidence.json",JSON.stringify({sourceRoot:fixture.sourceRoot,syntheticTransport:true,evidence,pageErrors:errors,failures},null,2));assert.deepEqual(errors,[]);assert.deepEqual(failures,[],"No shell/form controls may extend outside a required viewport");
    });
    await t.test("a new private salon traverses every real step before explicitly publishing",async()=>{
      await page.setViewportSize({width:1440,height:912});
      await page.goto(fixture.origin+"/salons/new?scenario=new-salon&locale=en");
      await page.getByRole("textbox",{name:"Salon name",exact:true}).waitFor();
      await page.waitForFunction(()=>document.documentElement.lang==="en");
      assert.equal(new URL(page.url()).searchParams.has("salonId"),false);
      await page.getByRole("textbox",{name:"Salon name",exact:true}).fill("New Owner Nail Studio");
      await page.getByRole("textbox",{name:"Salon phone",exact:true}).fill("+14145550124");
      await page.getByRole("combobox",{name:"Street address",exact:true}).fill("456 Test Avenue");
      await page.getByRole("textbox",{name:"City",exact:true}).fill("Milwaukee");
      await page.getByRole("textbox",{name:"State",exact:true}).fill("WI");
      await page.getByRole("textbox",{name:"ZIP code",exact:true}).fill("53202");
      await page.getByRole("textbox",{name:"Short introduction",exact:true}).fill("A new nail salon offering manicures and friendly, careful service.");
      await page.locator('input[name="owner_is_staff"]').check();
      await page.evaluate(()=>{window.qaHoldCreate=true});
      await page.getByRole("button",{name:/Save & continue/}).click();
      await page.waitForFunction(()=>typeof window.qaReleaseCreate==="function");
      assert.equal(await page.evaluate(()=>window.qaCreatedSalonId),"");
      assert.equal(new URL(page.url()).searchParams.has("salonId"),false,"the UI must wait for the creation authority's assigned ID");
      await page.evaluate(()=>{document.querySelector('form').requestSubmit()});
      assert.equal(await page.evaluate(()=>window.qaCalls.filter(call=>call.name==="createSettingsSalon").length),1,"an in-flight repeat submit must not create twice");
      await page.evaluate(()=>{window.qaHoldCreate=false;window.qaReleaseCreate()});
      await page.locator('.su-wizard[data-step="staff"]').waitFor();
      await page.getByRole("switch",{name:"Allow online booking for Linh",exact:true}).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("salonId"),salonId);
      assert.equal(await page.getByRole("switch",{name:"Allow online booking for Linh",exact:true}).isChecked(),false,"owner-as-staff creation must not silently enable booking");
      const privateChecks=[];
      async function assertPrivate(step){
        const value=await page.evaluate(()=>({published:window.qaSetting.public_discovery_enabled,publicationConfirmed:window.qaPublished,complete:window.qaNewStatus().complete,finishCalls:window.qaCalls.filter(call=>call.name==="finishSalonSetup").length}));
        assert.equal(value.published,false,step);assert.equal(value.publicationConfirmed,false,step);assert.equal(value.complete,false,step);assert.equal(value.finishCalls,0,step);privateChecks.push({step,...value});
      }
      await assertPrivate("created");
      await page.getByRole("switch",{name:"Allow online booking for Linh",exact:true}).check();
      await page.getByRole("button",{name:/Save & continue/}).click();
      await page.locator('.su-wizard[data-step="services"]').waitFor();
      await page.getByRole("textbox",{name:"Service name",exact:true}).fill("New Gel Manicure");
      await page.getByRole("spinbutton",{name:"Price ($)",exact:true}).fill("45");
      await page.getByRole("spinbutton",{name:"Duration (minutes)",exact:true}).fill("45");
      const duration = page.getByRole("switch", {name:/Show duration to customers/});
      assert.equal(await duration.isChecked(),true);
      assert.match(await page.locator(".su-service-preview-price").innerText(),/45 min/);
      await duration.uncheck();
      assert.doesNotMatch(await page.locator(".su-service-preview-price").innerText(),/min|·/);
      assert.equal(await page.getByRole("spinbutton",{name:"Duration (minutes)",exact:true}).inputValue(),"45");
      assert.equal(await page.locator(".su-service-person input").isChecked(),true,"the one eligible owner is selected for this new service");
      await page.getByRole("button",{name:/Save & continue/}).click();
      await page.locator('.su-wizard[data-step="opening"]').waitFor();
      await page.getByLabel("Monday · Start 1",{exact:true}).waitFor();
      await assertPrivate("service saved");
      await page.getByRole("button",{name:/Save & continue/}).click();
      await page.locator('.su-wizard[data-step="shifts"]').waitFor();
      await page.getByLabel("Booking shift · Start 1",{exact:true}).waitFor();
      await page.getByRole("button",{name:/Save & continue/}).click();
      await page.locator('.su-wizard[data-step="booking"]').waitFor();
      const online=page.getByRole("switch",{name:/Accept online appointments/});await online.waitFor();assert.equal(await online.isChecked(),false);
      await assertPrivate("hours and shifts saved");
      await online.check();
      const limits=page.getByRole("switch",{name:/Limit how far ahead/});
      assert.equal(await limits.isChecked(),false);
      await limits.check();
      await page.getByLabel("Minimum notice",{exact:true}).fill("1");
      await page.getByLabel("Notice unit",{exact:true}).selectOption("1440");
      await page.getByLabel("Book up to (days ahead)",{exact:true}).fill("1");
      assert.equal(await page.locator("[name=booking_window_days]").evaluate(input=>input.validity.rangeUnderflow),true);
      await page.getByLabel("Book up to (days ahead)",{exact:true}).fill("30");
      await page.getByRole("combobox",{name:"Appointment confirmation",exact:true}).selectOption("instant_booking");
      await page.getByRole("button",{name:/Save & continue/}).click();
      await page.locator('.su-wizard[data-step="profile"]').waitFor();
      await page.getByRole("switch").waitFor();assert.equal(await page.getByRole("switch").isChecked(),false,"Explore remains an explicit opt-in after booking setup");
      await assertPrivate("booking enabled");
      assert.deepEqual(await page.evaluate(()=>window.qaNewStatus().checks),[true,true,true,true,false]);
      await page.getByRole("button",{name:/Save & finish/}).click();
      await page.getByRole("alert").filter({hasText:"Turn on Explore"}).waitFor();
      await assertPrivate("finish attempted without publication consent");
      await page.getByRole("switch").check();
      assert.equal(await page.evaluate(()=>window.qaSetting.public_discovery_enabled),false,"consent itself must not publish before Save & finish");
      await page.getByRole("button",{name:/Save & finish/}).click();
      await page.locator(".su-success").waitFor();
      const result=await page.evaluate(()=>({calls:window.qaCalls,status:window.qaNewStatus(),setting:window.qaSetting,settings:window.qaSettings,setup:window.qaSetup,creationKeys:window.qaCreationKeys}));
      assert.equal(result.calls.filter(call=>call.name==="createSettingsSalon").length,1);
      const creation=result.calls.find(call=>call.name==="createSettingsSalon");assert.equal(creation.args[0],accountId);assert.equal(creation.args[2].owner_is_staff,"yes");assert.equal(result.creationKeys.length,1);
      assert.equal(result.setup.staff.length,1);assert.equal(result.setup.staff[0].id,staffId);assert.equal(result.setup.staff[0].online_booking_enabled,true);
      assert.equal(result.setup.services[0].show_duration_on_booking,false);
      assert.equal(result.status.service.duration,null);
      assert.equal(result.settings.online_booking_window_enabled,true);
      assert.equal(result.settings.minimum_lead_time_minutes,1440);
      assert.equal(result.settings.maximum_advance_window_days,30);
      assert.equal(result.setup.services.length,1);assert.equal(result.setup.services[0].name,"New Gel Manicure");assert.equal(result.setup.services[0].duration_minutes,45);assert.equal(result.setup.assignments[0].staff_id,staffId);
      assert.equal(result.status.weeklyHours.length,6);assert.equal(result.setup.availabilityRules.filter(rule=>rule.rule_type==="working").length,6);
      assert.equal(result.status.complete,true);assert.equal(result.status.profileLive,true);assert.equal(result.status.bookingLive,true);assert.deepEqual(result.status.checks,[true,true,true,true,true]);
      for(const call of result.calls){
        if(call.name==="loadDirectSettings")assert.equal(call.args[1],salonId);
        else if(["saveDirectSalonProfile","saveDirectHours","saveDirectBooking","finishSalonSetup","loadSalonSetupStatus"].includes(call.name))assert.equal(call.args[0],salonId);
        else if(call.name==="saveStaffHoursBooking")assert.equal(call.args[0].salonId,salonId);
        else if(call.name==="saveStaffWeeklyAvailabilityAction")assert.equal(call.args[0].expectedSalonId,salonId);
        else if(call.name==="saveServiceConfigsAction")assert.equal(call.args[1],salonId);
      }
      const finish=result.calls.filter(call=>call.name==="finishSalonSetup");assert.equal(finish.length,1);assert.equal(finish[0].args[1].publish,true);assert.equal(finish[0].args[1].originalPublished,false);
      writeFileSync(evidenceDir+"/new-salon-chain-evidence.json",JSON.stringify({sourceRoot:fixture.sourceRoot,syntheticTransport:true,locale:"en",privateChecks,...result},null,2));
      assert.deepEqual(errors,[]);
    });
    await t.test("publication failure cannot show success; retry keeps the same salon and consent",async()=>{
      await page.setViewportSize({width:1440,height:912});await open("profile","&scenario=profile-save-failure");
      const consent=page.getByRole("switch");if(!await consent.isChecked())await consent.check();
      await page.locator('button[type="submit"]').click();await page.getByRole("alert").first().waitFor();
      assert.equal(await page.locator(".su-success").count(),0);assert.equal(await page.evaluate(()=>window.qaPublished),false);assert.equal(await consent.isChecked(),true);
      await page.evaluate(()=>{window.qaScenario=""});await page.locator('button[type="submit"]').click();await page.locator(".su-success").waitFor();
      const finish=await page.evaluate(()=>window.qaCalls.filter(call=>call.name==='finishSalonSetup'));
      assert.equal(finish.length,2);assert(finish.every(call=>call.args[0]===salonId&&call.args[1].publish===true));
    });
    await t.test("booking off resumes setup instead of exposing a completed status",async()=>{
      await page.goto(fixture.origin+`/salons/new?salonId=${salonId}&setupStep=finish&scenario=booking-off&mode=status`);await page.getByRole("link",{name:/Tiếp tục thiết lập/}).waitFor();
      assert.equal(await page.locator(".su-success").count(),0);const href=await page.getByRole("link",{name:/Tiếp tục thiết lập/}).getAttribute("href");assert(href.includes("setupStep=booking"));assert(href.includes(salonId));
    });
    await t.test("owner status is first under the selected salon, opens detail and stays hidden for managers",async()=>{
      for (const width of [390,1440]){
        await page.setViewportSize({width,height:width===390?844:912});
        await page.goto(fixture.origin+"/settings?mode=hub&setupStep=finish");
        const row=page.locator(".su-status-row");
        await row.locator(".su-meter").waitFor({timeout:6000});
        assert.equal(await row.count(),1);
        assert(await row.evaluate(node=>Boolean(node.compareDocumentPosition(document.querySelector(".settings-category-grid")) & Node.DOCUMENT_POSITION_FOLLOWING)));
        await page.screenshot({path:screens+"/9-settings-"+width+".png",fullPage:true});
        await row.click();
        await page.locator(".su-success").waitFor({timeout:6000});
        assert(page.url().includes("salon-"+salonId+"-setup-status"));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
        await page.screenshot({path:screens+"/10-status-"+width+".png",fullPage:true});
        await page.getByRole("link",{name:/Cấu hình POS Portable/}).click();
        assert(page.url().includes("salon-"+salonId+"-pos-display#device-pairs"));
      }
      await page.goto(fixture.origin+"/settings?mode=hub&scenario=manager");
      await page.locator(".settings-category-grid").waitFor({timeout:6000});
      assert.equal(await page.locator(".su-status-row").count(),0);
      assert.equal(await page.evaluate(()=>window.qaCalls.filter(c=>c.name==="loadSalonSetupStatus").length),0);
    });
    await t.test("completed shortcuts target setup rather than checkout and copy the booking link",async()=>{
      await open("finish");const portable=page.getByRole("link",{name:/Cấu hình POS Portable/});const href=await portable.getAttribute("href");assert(href.includes(`salon-${salonId}-pos-display`));assert(!href.startsWith("/pos/portable"));
      const status=page.getByRole("link",{name:/Setup status/}).last();assert((await status.getAttribute("href")).includes(`salon-${salonId}-setup-status`));
      // Headless WebKit does not support granting the clipboard-read permission.
      if (useWebKit) { assert(await page.getByRole("button",{name:/Sao chép link đặt lịch/}).isEnabled()); return; }
      await page.getByRole("button",{name:/Sao chép link đặt lịch/}).click();await page.getByRole("status").filter({hasText:"Đã sao chép"}).waitFor();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),`https://reylumi.com/book/${salonId}`);
    });
    assert.deepEqual(errors, [], "The setup and Settings flows should not log browser errors");
  }finally{await context.close();await browser.close();await fixture.close();}
});
