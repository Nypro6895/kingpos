import {isolatedServerActions} from './helpers/isolated-client-boundaries.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {readFileSync,existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve,dirname,relative} from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import sharp from 'sharp';

const out='qa-evidence/settings-compact-complete/salon';
const sampleImage=await sharp({create:{width:480,height:320,channels:3,background:'#d8c4b7'}}).png().toBuffer();
const stubs={
 '@/components/workspace-language':`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;`,
 'next/navigation':`export const useSearchParams=()=>new URLSearchParams();export const usePathname=()=>'/settings';export const useRouter=()=>({replace(){},refresh(){}});`,
 'next/link':`export default function Link({href,children,prefetch,...props}){return <a href={href} {...props}>{children}</a>}`,
 '@/components/overlay-dismissal':`export const useTransientOverlay=()=>{};export const useNativeDialogNavigation=()=>{};export const useOverlayPortalHost=()=>document.body;`,
 '@/app/salon-profile/actions':`export const createSalonProfileLookAction=async()=>{};export const createSalonProfileUpdateAction=async()=>{};export const deleteSalonProfileLookAction=async()=>{};export const deleteSalonProfileMediaAction=async()=>{};export const getSalonProfileMediaUploadSessionAction=async()=>{throw Error('No provider writes in UI fixture')};export const pinSalonProfileLookAction=async()=>{};export const setSalonProfileLookStatusAction=async()=>{};export const setSalonProfilePublicationAction=async()=>{};export const updateSalonProfileIdentityAction=async()=>{};`,
 '@/app/salon-profile/salon-profile-view':`export const SalonProfileView=()=>null;`,
 '@/app/salon-profile/operating-hours-actions':`export const loadProfileOperatingHours=async()=>({error:'Unavailable in this fixture'});export const saveProfileStatusOverride=async()=>{throw Error('No status changes in this fixture')};`,
 '@/app/settings/direct-settings-actions':`export const saveDirectHours=(...args)=>window.qaCall('hours',args);export const saveDirectSalonProfile=(...args)=>window.qaCall('salon',args);export const saveDirectSpecialHours=(...args)=>window.qaCall('special',args);export const saveDirectBooking=(...args)=>window.qaCall('booking',args);`,
 '@/app/settings/direct-pos-actions':`export const saveDirectPosGroup=(...args)=>window.qaCall('pos',args);export const saveDirectPortableAccess=(...args)=>window.qaCall('portable',args);`,
 '@/app/pos/settings/actions':`export const savePosSettingsGroup=(...args)=>window.qaCall('pos',args);`,
 '@/app/settings/settings-extra-actions':`export const saveSettingsProfileIdentity=(...args)=>window.qaCall('identity',args);export const refreshSettingsMap=(...args)=>window.qaCall('map',args);`,
 '@/app/settings/salon-profile-preferences-actions':`export const loadSalonProfilePreferencesAction=async()=>({preferences:window.qaPreferences});export const saveSalonProfilePreferencesAction=async(...a)=>{await window.qaCall('preferences',a);return{preferences:a[0]}};`,
 '@/app/settings/salon-verification-actions':`export const loadSalonVerificationAction=async()=>({requests:[]});export const beginSalonVerificationAction=(...a)=>window.qaCall('begin-verification',a);export const confirmSalonVerificationAction=(...a)=>window.qaCall('confirm-verification',a);`,
 '@/app/settings/plugin-settings-actions':`export const loadBookingRulesSettingsAction=async()=>({state:{active:true,subscribed:true,published:false,content:'Existing rules'}});export const loadBookSmsSettingsAction=async()=>({state:{installed:true,active:true,enabled:true,confirmation:true,reminders:true,tokenConfigured:true,accountSid:'local-fixture',from:'local-fixture'}});export const saveBookingRulesSettingsAction=(...a)=>window.qaCall('rules',a);export const saveBookSmsSettingsAction=(...a)=>window.qaCall('sms',a);`,
 '@/app/market/booking-deposit-actions':`export const loadBookingDepositAction=async()=>({state:window.qaDeposit});export const saveBookingDepositAction=(...a)=>window.qaCall('deposit',a);`,
 '@/app/settings/staff-hours-booking-actions':`export const saveStaffHoursBooking=(...a)=>window.qaCall('staff',a);`,
 '@/app/booking-setup/actions':`export const cancelStaffTimeBlockAction=(...a)=>window.qaCall('remove-timeoff',a);export const createStaffTimeBlockAction=(...a)=>window.qaCall('timeoff',a);export const saveStaffWeeklyAvailabilityAction=(...a)=>window.qaCall('availability',a);`,
 '@/app/settings/plugin-market-settings':`export const PluginMarketSettings=()=> <div>Plugin management</div>;`,
 '@/app/pos/portable/portable-native-mode-settings':`export const PortableNativeModeSettings=()=>null;`,
 // Isolate unrelated new plugin/server action boundaries; render the actual PortablePairSettings UI.
 '@/app/settings/vietnamese-plugin-settings':`export const VietnamesePluginSettings=()=>null;`,
 '@/app/pos/portable-pairs-actions':`export const managePortablePairAction=async(salon,input)=>{window.qaPairCalls??=[];window.qaPairCalls.push({salon,input});if(input.action!=='list')throw Error('No mutation permitted in this fixture');return {pairs:[{id:'11111111-1111-4111-8111-111111111111',accessId:'qa-pos',pairMode:true,isActive:true,pos:{label:'Front desk',lastSeenAt:null},customer:null}]}};`,
};
const fixture=String.raw`
import React from 'react';import{createRoot}from'react-dom/client';
import{SalonDetailsPanel,SalonHoursPanel,BookingSettingsPanel}from'./app/settings/salon-settings-panels';
import{PosSettingsPanel}from'./app/settings/pos-settings-panel';
import{SalonProfilePreferencesPanel}from'./app/settings/salon-profile-preferences-panel';
import{SettingsChildPages}from'./app/settings/settings-child-pages';
import './app/settings/settings-compact-complete.css';
const member={id:'kim',salon_id:'qa',display_name:'Kim',is_active:true,online_booking_enabled:true,public_profile_photo_path:null};
const setup={staff:[member],services:[],assignments:[],availabilityRules:[],timeBlocks:[],timezone:'America/Chicago',readinessByStaffId:{},permissions:{canManageAvailability:true,canManageStaff:true,canManageAssignments:true,canManageBooking:true,canManageServices:true}};
const setting={business_name:'Example Salon',phone:'000',email:'salon@example.com',website:'https://example.com',address_line1:'Example street',city:'Milwaukee',state:'WI',postal_code:'00000',country:'US',public_discovery_enabled:true,allow_staff_applications:false};
const salon={kind:'salon-profile',salonId:'qa',setting,hours:{timeZone:'America/Chicago',weeklyHours:[{dayOfWeek:1,opensAtLocal:'09:00',closesAtLocal:'19:00',sortOrder:0}],specialHours:[]},canManage:true,canManageSalon:true,mapLocation:{providerConfigured:false},readiness:{items:[]},publicProfileAvailable:true};
const booking={kind:'booking',salonId:'qa',settings:{booking_enabled:true,online_booking_visible:true,guest_booking_enabled:true,same_day_booking_enabled:true,auto_assign_enabled:false,any_professional_enabled:true,split_staff_appointment_enabled:false,reminder_enabled:true,confirmation_email_enabled:true,confirmation_sms_enabled:false,confirmation_mode:'request_confirmation',minimum_lead_time_minutes:60,maximum_advance_window_days:30,slot_interval_minutes:15,default_cleanup_buffer_minutes:5,cancellation_window_minutes:60,ticket_creation_mode:'manual',timezone_iana:'America/Chicago'},setup,canManage:true,canManagePlugins:true,canManageStaffOnlineBooking:true};
const pos={kind:'pos-display',salonId:'qa',canManage:true,canManagePlugins:false,canManagePortable:true,serviceCategories:['Pedicure'],snapshot:{workspace_preferences:{serviceCategoriesEnabled:true,serviceCategoryColors:{Pedicure:'#112233'}},staff_check_in_enabled:true,tip_suggestions:[5,10,15,20]},view:{staffCheckInEnabled:true,largeTurnThreshold:25,tipSuggestions:[5,10,15,20],customerPromoTitle:'Welcome'},portable:{schemaReady:true,keys:[{id:'key',label:'Front desk',access_id:'qa-pos',is_active:true,capabilities:[],last_used_at:'2026-12-01',last_login_at:'2026-12-01'}]}};
window.qaCalls=[];window.qaPreferences={layout:'booking',show_customer_reviews:true,customer_review_count:3,show_featured:true,show_services:true,show_team:true,allow_staff_posts:true,allow_sharing:true,allow_saves:true,allow_comments:true};window.qaDeposit={installed:true,active:true,testMode:false,connected:false,enabled:false,mode:'fixed',value:10,checkout:'both'};
window.qaCall=async(kind,args)=>{window.qaCalls.push({kind,args:args.map(a=>a instanceof FormData?Object.fromEntries(a):a)});return{ok:true}};
const root=createRoot(document.getElementById('root'));let renderSeq=0;window.render=(kind)=>{window.history.replaceState(null,'','/settings');window.qaCalls=[];window.qaPairCalls=[];const el=kind==='salon'?<SalonDetailsPanel data={{...salon,canEditMedia:true}} onSaved={async()=>{}}/>:kind==='public'?<SalonDetailsPanel data={{...salon,kind:'public-profile'}} onSaved={async()=>{}}/>:kind==='hours'?<SalonHoursPanel data={salon} onSaved={async()=>{}}/>:kind==='booking'?<BookingSettingsPanel data={booking} onSaved={async()=>{}}/>:kind==='pos'||kind==='manager-pos'?<PosSettingsPanel allowPortable={kind==='pos'} data={pos} onSaved={async()=>{}}/>:<SalonProfilePreferencesPanel expectedSalonId='qa'/>;root.render(<div key={kind+'-'+(++renderSeq)} className='settings-style settings-compact-v2'><SettingsChildPages label='Settings' resetKey={kind}>{el}</SettingsChildPages></div>);};window.render('salon');
`;
async function serve(){
 const result=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,define:{'process.env':'{}'},loader:{'.svg':'dataurl'},outdir:'fixture',jsx:'automatic',plugins:[{name:'settings-offline',setup(b){b.onResolve({filter:/.*/},a=>{const key=a.path.startsWith('.')?'@/'+relative(process.cwd(),resolve(dirname(a.importer),a.path)).replaceAll('\\','/').replace(/\.tsx?$/,''):a.path;return key in stubs?{path:key,namespace:'qa'}:undefined});b.onLoad({filter:/.*/,namespace:'qa'},a=>({contents:stubs[a.path],loader:'jsx',resolveDir:process.cwd()}));}},isolatedServerActions()]});
 const js=result.outputFiles.find(f=>f.path.endsWith('.js')).text;const bundleCss=result.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const global=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 const css=global+'\n'+readFileSync('components/settings-style.css','utf8')+'\n'+readFileSync('app/settings/compact-settings.css','utf8')+'\n'+bundleCss+'\n*{box-sizing:border-box}body{margin:0;padding:12px;font:14px Arial,sans-serif;background:#fff}.qa-info{font-size:11px;padding-bottom:12px;border-bottom:1px solid #eee;margin-bottom:8px;color:#64716b}';
 const server=createServer((req,res)=>{if(/\.(webp|png|jpg|jpeg)$/.test(req.url??'')){res.setHeader('Content-Type','image/png');res.end(sampleImage);return;}res.setHeader('Content-Type',req.url==='/fixture.js'?'text/javascript; charset=utf-8':req.url==='/fixture.css'?'text/css; charset=utf-8':'text/html; charset=utf-8');res.end(req.url==='/fixture.js'?js:req.url==='/fixture.css'?css:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div class="qa-info">Actual components · synthetic local data · no production acceptance</div><div id="root"></div><script src="/fixture.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));return{url:'http://127.0.0.1:'+server.address().port+'/settings',close:()=>new Promise(r=>server.close(r))};
}
async function open(page,text){await page.getByRole('button',{name:new RegExp('^'+text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))}).first().click();}
async function reset(page,kind){await page.evaluate(k=>window.render(k),kind);await page.waitForTimeout(80);}
async function overflow(page){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}

test('Salon information opens the media editor, and POS settings expose Portable only to owners',{timeout:60000},async()=>{
 const source=await serve();
 const executablePath=process.env.TEST_BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
 const browser=await chromium.launch({executablePath,headless:true});
 try {
  const page=await browser.newPage({viewport:{width:320,height:568}});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url().startsWith(new URL(source.url).origin)?route.continue():route.abort());
  await page.goto(source.url);
  const media=page.getByRole('link',{name:/Logo & cover/});
  assert.equal(await media.getAttribute('href'),'/settings?section=salon-qa-public-profile#salon-media');
  await reset(page,'public');
  await page.evaluate(()=>{location.hash='salon-media'});
  await page.locator('#salon-media-body').waitFor();
  await reset(page,'manager-pos');
  assert.equal(await page.locator('a[href="/pos/portable"]').count(),0);
  await reset(page,'pos');
  assert.equal(await page.locator('a[href="/pos/portable"]').count(),1);
  await open(page,'Data & sync');
  await page.getByText(/Reports update after each device reconnects/).waitFor();
  await open(page,'Customer display');
  await open(page,'Salon settings');
  assert.equal(await page.getByText('Default image',{exact:true}).count(),2);
  for(const [width,height] of [[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,1366]].flatMap(([w,h])=>[[w,h],[h,w]]).concat([[1280,720],[1366,768],[1440,900],[1920,1080]])){
   await page.setViewportSize({width,height});
   await overflow(page);
   assert.deepEqual(await page.locator('.settings-pos-image-field input:visible, a[href="/pos/portable"]').evaluateAll(nodes=>nodes.filter(node=>node.getBoundingClientRect().height<44).map(node=>node.name||node.textContent)),[]);
  }
  assert.deepEqual(errors,[]);
 } finally {await browser.close();await source.close();}
});

test('salon/booking/POS compact children retain action payloads and distinct UI save boundaries',{timeout:90000},async()=>{
 mkdirSync(out,{recursive:true});const source=await serve();const path=process.env.TEST_BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);const browser=await chromium.launch({executablePath:path,headless:true});
 try{for(const width of [390,1440,320]){
 const context=await browser.newContext({viewport:{width,height:900}});const page=await context.newPage();page.setDefaultTimeout(7000);const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('QA browser error',e.message)});await page.route('**/*',r=>r.request().url().startsWith(source.url.split('/settings')[0])?r.continue():r.abort());await page.goto(source.url);
 await page.locator('[data-settings-child-id="salon-information"] > .settings-child-launch').click();await page.getByLabel('Salon name',{exact:true}).fill('Example changed');await open(page,'Address');await page.getByLabel('City',{exact:true}).fill('Madison');await overflow(page);await page.screenshot({path:out+'/address-'+width+'.png',fullPage:true});assert.equal(await page.locator('.settings-child-back').count(),0,'ordinary inline sections avoid child-page back loop');assert.equal(await page.getByLabel('Salon name',{exact:true}).inputValue(),'Example changed');await page.getByRole('button',{name:'Save changes',exact:true}).click();const saved=await page.evaluate(()=>window.qaCalls.at(-1));assert.equal(saved.kind,'salon');assert.equal(saved.args[0],'qa');assert.equal(saved.args[1].city,'Madison');assert.equal(saved.args[1].business_name,'Example changed');
 await reset(page,'hours');await open(page,'Opening hours');const monday=page.getByRole('switch',{name:'Monday: Open',exact:true});assert.equal(await monday.isChecked(),true);await page.getByLabel('Monday: Opens 1',{exact:true}).fill('10:00');await monday.uncheck();assert.equal(await page.getByLabel('Monday: Opens 1',{exact:true}).count(),0);await monday.check();assert.equal(await page.getByLabel('Monday: Opens 1',{exact:true}).inputValue(),'10:00');await overflow(page);await page.screenshot({path:out+'/hours-edit-'+width+'.png',fullPage:true});await page.getByRole('button',{name:'Save opening hours',exact:true}).click();assert.equal((await page.evaluate(()=>window.qaCalls.at(-1))).args[1].weeklyHours[0].opensAtLocal,'10:00');await page.screenshot({path:out+'/hours-'+width+'.png',fullPage:true});
 await reset(page,'hours');await open(page,'Holiday & special hours');assert.equal(await page.getByLabel('Opens (custom hours)',{exact:true}).isVisible(),false);await page.getByLabel('Schedule',{exact:true}).selectOption('custom_hours');assert.equal(await page.getByLabel('Opens (custom hours)',{exact:true}).isVisible(),true);await page.getByLabel('Opens (custom hours)',{exact:true}).fill('09:00');await page.getByLabel('Closes (custom hours)',{exact:true}).fill('15:00');await page.getByLabel('Schedule',{exact:true}).selectOption('closed');await page.getByLabel('Date',{exact:true}).fill('2026-12-25');await page.getByRole('button',{name:'Add special hours',exact:true}).click();const special=await page.evaluate(()=>window.qaCalls.at(-1));assert.equal(special.kind,'special');assert.equal(special.args[1].status,'closed');assert.equal(special.args[1].opensAtLocal,'09:00','hidden fields retain existing payload semantics');
 await reset(page,'booking');writeFileSync(out+'/booking-debug.html',await page.locator('body').innerHTML());await open(page,'Online booking');await page.getByLabel('Cleanup buffer (minutes)',{exact:true}).fill('15');assert.equal(await page.evaluate(()=>window.qaCalls.length),0,'editing does not save until explicit submit');await page.getByRole('button',{name:'Save booking rules',exact:true}).click();const booking=await page.evaluate(()=>window.qaCalls.at(-1));assert.equal(booking.kind,'booking');assert.equal(booking.args[1].defaultCleanupBufferMinutes,15);assert.equal(booking.args[1].minimumLeadTimeMinutes,60,'retired legacy value is preserved');assert.equal(booking.args[1].confirmationMode,'request_confirmation');
 await reset(page,'booking');await open(page,'Working hours & time off');const availability=page.locator('.availability-compact');await availability.getByRole('button',{name:/Kim/}).first().click();await availability.locator('[data-testid="availability-day-1"] > button').click();await availability.getByRole('button',{name:'+ add hours',exact:true}).click();await availability.getByRole('button',{name:'+ add break',exact:true}).click();await overflow(page);await page.screenshot({path:out+'/availability-hours-'+width+'.png',fullPage:true});await availability.getByRole('button',{name:'Save changes',exact:true}).click();const weekly=await page.evaluate(()=>window.qaCalls.at(-1));assert.equal(weekly.kind,'availability');assert.equal(weekly.args[0].expectedSalonId,'qa');assert.equal(weekly.args[0].staffId,'kim');assert.deepEqual(weekly.args[0].rules.map(r=>r.ruleType),['working','break']);await availability.locator('.availability-timeoff-title button').click();await availability.getByLabel('From',{exact:true}).fill('2027-01-02');await availability.getByLabel('To',{exact:true}).fill('2027-01-03');await availability.getByLabel('Reason (optional)',{exact:true}).fill('QA time off');await overflow(page);await page.screenshot({path:out+'/availability-timeoff-'+width+'.png',fullPage:true});await availability.getByRole('button',{name:'Add time off',exact:true}).click();const timeoff=await page.evaluate(()=>window.qaCalls.at(-1));assert.equal(timeoff.kind,'timeoff');assert.equal(timeoff.args[0].expectedSalonId,'qa');assert.equal(timeoff.args[0].overrideConflicts,false);assert.equal(timeoff.args[0].startLocal,'2027-01-02T00:00');assert.equal(timeoff.args[0].endLocal,'2027-01-03T23:59');
 await reset(page,'booking');await page.getByRole('switch',{name:'Require deposit when booking',exact:true}).click();await page.getByRole('dialog',{name:'Booking Deposit',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaCalls.length),0,'activation gate does not issue a save');await page.getByRole('button',{name:'Close dialog',exact:true}).click();await open(page,'Deposit settings');await overflow(page);await page.screenshot({path:out+'/booking-'+width+'.png',fullPage:true});
 await reset(page,'public');await open(page,'Logo & cover');await open(page,'Change cover');const media=page.locator('.settings-media-picker-content').filter({has:page.locator('input[type=file]')}).first();await media.locator('input[type=file]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:sampleImage});await media.getByRole('button',{name:'Adjust crop',exact:true}).waitFor();await media.getByLabel('Zoom',{exact:true}).fill('1.2');await media.getByLabel('Horizontal',{exact:true}).fill('0.2');await media.getByLabel('Vertical',{exact:true}).fill('-0.1');await media.getByRole('button',{name:'Adjust crop',exact:true}).click();await overflow(page);await page.screenshot({path:out+'/media-crop-'+width+'.png',fullPage:true});assert.equal(await page.evaluate(()=>window.qaCalls.length),0,'crop preparation never writes to provider');
 await reset(page,'preferences');await open(page,'Salon verification');await page.getByRole('button',{name:'Verify salon',exact:true}).click();await page.locator('dialog[aria-labelledby="salon-verification-title"]').waitFor({state:'visible'});await overflow(page);await page.screenshot({path:out+'/verification-'+width+'.png',fullPage:true});await page.getByRole('button',{name:'Close',exact:true}).click();assert.equal(await page.evaluate(()=>window.qaCalls.length),0,'opening/closing verification does not send SMS or mutate');
 await reset(page,'preferences');await open(page,'Customer website layout');await page.getByRole('radio',{name:/Visual portfolio/}).check();await page.screenshot({path:out+'/layouts-'+width+'.png',fullPage:true});await open(page,'Profile appearance');await overflow(page);await page.screenshot({path:out+'/appearance-'+width+'.png',fullPage:true});await page.getByRole('button',{name:'Save profile settings',exact:true}).click();assert.equal((await page.evaluate(()=>window.qaCalls.at(-1))).args[0].layout,'portfolio');
 await reset(page,'pos');await open(page,'Customer display');await open(page,'This device');const localPrefs=page.locator('.settings-pos-local');const beforeLocal=await page.evaluate(()=>JSON.stringify(localStorage));await localPrefs.getByRole('button',{name:/^Turn (off|on)$/}).first().click();assert.notEqual(await page.evaluate(()=>JSON.stringify(localStorage)),beforeLocal);assert.equal(await page.evaluate(()=>window.qaCalls.length),0,'device-local preferences do not submit salon settings');await overflow(page);await page.screenshot({path:out+'/pos-local-'+width+'.png',fullPage:true});await open(page,'Salon settings');await overflow(page);await page.screenshot({path:out+'/pos-display-'+width+'.png',fullPage:true});assert.equal(await page.getByText('Images are saved on this device. Up to 4 images.',{exact:true}).count()>0,true);await page.getByLabel('Welcome title',{exact:true}).fill('QA welcome');await page.locator('form').filter({has:page.getByLabel('Welcome title',{exact:true})}).getByRole('button',{name:'Save changes',exact:true}).click();const pos=await page.evaluate(()=>window.qaCalls.at(-1));assert.equal(pos.kind,'pos');assert.equal(pos.args[0],'qa');assert.equal(pos.args[1].group,'display');assert.equal(pos.args[1].customer_promo_title,'QA welcome');
 await reset(page,'pos');await open(page,'Checkout & workspace');
 const tip=page.getByLabel('Tip option 1',{exact:true});
 const grouping=page.getByLabel('Group and color services by category',{exact:true});
 const color=page.getByLabel('Category color · Pedicure',{exact:true});
 const checkout=page.locator('form').filter({has:tip});
 assert.equal(await grouping.isChecked(),true);
 assert.equal(await color.inputValue(),'#112233');
 await tip.fill('7');
 await page.evaluate(()=>{
   const current={workspace_preferences:{serviceCategoriesEnabled:false,serviceCategoryColors:{Pedicure:'#445566'}},tip_suggestions:[5,10,15,20]};
   window.qaCall=async(kind,args)=>{
     const [salon,form]=args;
     window.qaCalls.push({kind,salon,expected:JSON.parse(form.get('expected')),changed:form.getAll('_pos_checkout_changed'),tip:form.get('tip_suggestion_1')});
     return window.qaCalls.length===1?{ok:false,conflict:current}:{ok:true,snapshot:{...current,tip_suggestions:[7,10,15,20]}};
   };
 });
 await checkout.getByRole('button',{name:'Save changes',exact:true}).click();
 await checkout.getByRole('button',{name:'Keep my changes',exact:true}).click();
 assert.equal(await grouping.isChecked(),false,'keeping tip edit must load the newer grouping value');
 assert.equal(await color.inputValue(),'#445566','keeping tip edit must load the newer color');
 assert.equal(await tip.inputValue(),'7','the local tip edit is retained');
 await checkout.getByRole('button',{name:'Save changes',exact:true}).click();
 assert.deepEqual(await page.evaluate(()=>window.qaCalls.at(-1)),{kind:'pos',salon:'qa',expected:{workspace_preferences:{serviceCategoriesEnabled:false,serviceCategoryColors:{Pedicure:'#445566'}},tip_suggestions:[5,10,15,20]},changed:['tip_suggestion_1'],tip:'7'});
 await overflow(page);
 await reset(page,'pos');await open(page,'Device pairs');const pair=page.getByRole('article',{name:'Portable ID qa-pos',exact:true});await pair.getByRole('button',{name:'Manage',exact:true}).click();await page.getByRole('dialog',{name:'Manage Portable ID',exact:true}).waitFor();await overflow(page);assert.equal(await page.getByRole('button',{name:'Change passcode',exact:true}).count(),1);assert.equal(await page.getByRole('button',{name:'Sign out ID',exact:true}).count(),1);assert.equal(await page.getByRole('button',{name:'Delete ID',exact:true}).count(),1);assert.ok(await page.evaluate(()=>window.qaPairCalls.every(call=>call.salon==='qa'&&call.input.action==='list')),'opening Device pairs only reads the selected salon');await page.screenshot({path:out+'/devices-'+width+'.png',fullPage:true});
 assert.deepEqual(errors,[]);await context.close();
 }}finally{await browser.close();await source.close();}
 writeFileSync(out+'/result.json',JSON.stringify({status:'passed',widths:[390,1440,320],scope:'Actual components/CSS, synthetic local data, stubbed backend actions; no production or native acceptance'},null,2));
});
