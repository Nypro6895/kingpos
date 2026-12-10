import {isolatedNextLink} from './helpers/isolated-client-boundaries.mjs';
import {releaseIsolatedActions} from "./helpers/release-isolated-actions.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {readFileSync,mkdirSync} from 'node:fs';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const fixture=`import React from 'react';import{createRoot}from'react-dom/client';import{PublicBookingClient}from'./app/book/[salonId]/public-booking-client';
 const thumb='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#f6d7df"/><g fill="#d68f9f" stroke="#fff" stroke-width="2"><rect x="14" y="25" width="14" height="50" rx="7" transform="rotate(20 21 50)"/><rect x="35" y="12" width="14" height="58" rx="7" transform="rotate(20 42 40)"/><rect x="57" y="20" width="14" height="55" rx="7" transform="rotate(20 64 45)"/></g></svg>');
 const service=(id,name,category,price,time,order,description=null,imageUrl=null,extra=false)=>({id,name,category,basePrice:price,durationMinutes:time,booking_category_order:category==='NAILS'?0:1,booking_service_order:order,description,imageUrl,isAddOnOnly:extra,addOnIds:id==='full'?['gel']:[]});
 window.calls={hints:0,slots:0,create:0};
 const data={state:'ready',salon:{salonId:'salon',name:'King Nails',logoUrl:null,publicProfileEnabled:true},settings:{anyProfessionalEnabled:true,splitStaffAppointmentEnabled:true,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'America/Chicago',maximumAdvanceWindowDays:60,minimumLeadTimeMinutes:0,slotIntervalMinutes:15,sameDayBookingEnabled:true},currentUser:null,
 services:[service('full','Full Set','NAILS',40,45,1,'A new set of acrylic nails, shaped to your preferred length and style.\\nFinish with your choice of color.',thumb),service('mani','Manicure','NAILS',25,25,0,'A classic manicure with shaping, cuticle care and polish.'),service('fill','Fill-in','NAILS',35,40,2),service('express','Express Pedicure','PEDICURE',25,25,0,'Refresh your feet with a quick pedicure.','data:image/png;base64,broken'),service('deluxe','Deluxe Pedicure','PEDICURE',45,45,1,'Relax with an extended massage and your choice of polish.'),service('gel','Gel polish','NAILS',15,15,0,null,null,true)],
 staff:[{id:'kim',displayName:'Kim',avatarUrl:null}],staffByService:{full:['kim'],mani:['kim'],fill:['kim'],express:['kim'],deluxe:['kim'],gel:['kim']},slots:[],looks:[],initialSelection:{serviceId:'mani',serviceIds:['mani'],staffId:null,staffMode:'any',date:'2099-12-08',addOnSelections:[],addOnServiceIds:[],initialStep:0,source:'public_profile',inspiration:null}};
 if(location.hash==='#long'){data.services.find(s=>s.id==='full').name='Full Set — '+ 'long service name '.repeat(8);data.services.find(s=>s.id==='full').description='<script>window.injected=true</script>\\n'+ 'VeryLongWord'.repeat(70);}
 if(location.hash==='#legacy-photo'){data.looks=[{id:'look',serviceId:'full',imageUrl:thumb}];delete data.services.find(s=>s.id==='full').imageUrl;}
 if(location.hash==='#generic')data.services.find(s=>s.id==='full').imageUrl='/images/nail-defaults/nails-01.webp';
 createRoot(document.getElementById('root')).render(<PublicBookingClient data={data} embedded={location.hash==='#embedded'}/>);`;

async function bundle(){
 const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{"process.env":"{}"},plugins:[isolatedNextLink(),releaseIsolatedActions,{name:'offline',setup(b){
  b.onResolve({filter:/explore-account-actions$/},()=>({path:'account',namespace:'stub'}));
  b.onResolve({filter:/app\/book\/actions$|public-booking-availability-client$|public-booking-submit-client$|next\/navigation$/},args=>({path:args.path,namespace:'stub'}));
  b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:args.path==='account'?'export const useExploreAuthenticated=()=>false;':args.path==='next/navigation'?"export const useSearchParams=()=>new URLSearchParams();export const usePathname=()=>'/book/salon';export const useRouter=()=>({replace(){}});":`export async function loadPublicBookingSlotsAction(){window.calls.slots++;return []}export async function loadPublicBookingAvailabilityHintsAction(input){window.calls.hints++;return input.scopes.map(s=>({key:s.key,status:'unavailable'}))}export async function createPublicBookingAction(){window.calls.create++;throw Error('No live mutation in fixture')}` }));
 }}]});
 const globals=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 return {js:built.outputFiles.find(f=>f.path.endsWith('.js')).text,css:globals+'\n'+(built.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'')};
}

test('approved Booking UI preserves independent description/selection, real-image fallback, grouped order, add-ons and desktop/iPhone layouts', {skip:!process.env.TEST_BROWSER_PATH,timeout:120000},async()=>{
 const built=await bundle(),browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH,headless:true});
 mkdirSync('qa-evidence/booking-service-details/screenshots',{recursive:true});
 async function load(page,hash=''){
  await page.goto('about:blank'+hash);
  await page.setContent(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${built.css}body{margin:0;font-family:Arial}.qa-note{padding:10px 16px;background:#fff;color:#71717a;font-size:12px}</style></head><body><div class="qa-note">Local UI QA · Synthetic service data and thumbnail</div><div id="root"></div></body></html>`);
  await page.addScriptTag({content:built.js});await page.getByRole('checkbox',{name:/Full Set/}).waitFor();
 }
 try{for(const size of [{name:'desktop',width:1440,height:1000},{name:'iphone',width:390,height:844}]){
  const page=await browser.newPage({viewport:{width:size.width,height:size.height},isMobile:size.name==='iphone',hasTouch:size.name==='iphone'});page.setDefaultTimeout(7000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await load(page);
  const full=page.locator('[data-booking-service="full"]'),checkbox=page.getByRole('checkbox',{name:'Full Set',exact:true});
  assert.deepEqual(await page.locator('[aria-label="NAILS"] strong').allTextContents(),['Manicure','Full Set','Fill-in']);
  assert.equal(await full.locator('img').count(),1);assert.equal(await checkbox.isChecked(),false);
  assert.equal(await page.locator('[data-booking-service="mani"] img').count(),0);
  await page.waitForFunction(()=>document.querySelector('[data-booking-service="express"] img')===null);
  assert.equal(await page.locator('[data-booking-service="fill"] button[aria-expanded]').count(),0,'no empty disclosure');
  const footer=page.locator('footer').filter({has:page.getByTestId('public-booking-next')});const initialSummary=await footer.textContent();
  await page.screenshot({path:'qa-evidence/booking-service-details/screenshots/'+size.name+'-collapsed.png',fullPage:true});
  const disclosure=page.getByRole('button',{name:'Show description for Full Set',exact:true});
  const descriptionId=await disclosure.getAttribute('aria-controls');const disclosureBox=await disclosure.boundingBox();assert.ok(disclosureBox.width>=44&&disclosureBox.height>=44);
  const targetBox=await checkbox.locator('..').boundingBox();assert.ok(targetBox.width>=44&&targetBox.height>=44);
  if(size.name==='iphone')await disclosure.tap();else await disclosure.click();assert.equal(await checkbox.isChecked(),false);assert.equal(await footer.textContent(),initialSummary);
  assert.equal(await page.locator('[id="'+descriptionId+'"]').isVisible(),true);
  await page.screenshot({path:'qa-evidence/booking-service-details/screenshots/'+size.name+'-expanded.png',fullPage:true});
  const hide=page.getByRole('button',{name:'Hide description for Full Set',exact:true});await hide.focus();await page.keyboard.press('Enter');
  assert.equal(await checkbox.isChecked(),false);assert.equal(await page.getByRole('button',{name:'Show description for Full Set',exact:true}).getAttribute('aria-expanded'),'false');
  await page.getByRole('button',{name:'Show description for Full Set',exact:true}).click();
  if(size.name==='iphone')await checkbox.locator('..').tap();else await checkbox.check();await page.getByRole('dialog').waitFor();await page.getByRole('dialog').getByRole('button',{name:'Done',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Hide description for Full Set',exact:true}).getAttribute('aria-expanded'),'true','selection does not close description');
  assert.equal(await checkbox.isChecked(),true);assert.match(await footer.textContent(),/65/);
  await page.getByRole('button',{name:/Options/}).click();const dialog=page.getByRole('dialog');
  await dialog.getByRole('checkbox',{name:/Gel polish/}).check();await dialog.getByRole('button',{name:'Done',exact:true}).click();
  assert.match(await footer.textContent(),/80/);assert.match(await footer.textContent(),/1 hr 25 min/);
  await page.getByRole('button',{name:/Filter service categories/}).click();
  await page.locator('[aria-label="Service categories"]').getByRole('button',{name:'PEDICURE',exact:true}).click();
  await page.getByRole('button',{name:/Filter service categories/}).click();
  await page.locator('[aria-label="Service categories"]').getByRole('button',{name:'NAILS',exact:true}).click();
  assert.equal(await checkbox.isChecked(),true);assert.equal(await page.getByRole('button',{name:'Hide description for Full Set',exact:true}).getAttribute('aria-expanded'),'true');
  await page.getByRole('searchbox',{name:'Search services',exact:true}).fill('preferred length');assert.equal(await checkbox.count(),1);await page.getByRole('searchbox',{name:'Search services',exact:true}).fill('');
  if(size.name==='desktop'){const list=await page.locator('[data-booking-service="full"]').boundingBox(),summary=await footer.boundingBox();assert.ok(summary.y>=list.y+list.height,'desktop summary is below list in consistent shell');}
  assert.equal(await page.getByTestId('public-booking-next').count(),1,'one primary action');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.getByTestId('public-booking-next').click();await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();
  await page.getByRole('button',{name:'Services',exact:true}).click();assert.equal(await checkbox.isChecked(),true);assert.equal(await page.getByRole('button',{name:'Hide description for Full Set',exact:true}).isVisible(),true);
  assert.equal(await page.evaluate(()=>window.calls.create),0);assert.deepEqual(errors,[]);await page.close();
 }
 const page=await browser.newPage({viewport:{width:320,height:768}});page.setDefaultTimeout(7000);
 await load(page,'#long');await page.getByRole('button',{name:/Show description for Full Set/}).click();
 assert.equal(await page.evaluate(()=>window.injected),undefined,'description renders as text');
 await page.getByRole('checkbox',{name:/Full Set/}).check();await page.getByRole('dialog').getByRole('button',{name:'Done',exact:true}).click();
 for(const viewport of [{width:320,height:768},{width:844,height:390},{width:768,height:1024}]){await page.setViewportSize(viewport);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'long content remains inside viewport');}
 await page.setViewportSize({width:320,height:768});const footerHeight=await page.locator('footer').filter({has:page.getByTestId('public-booking-next')}).evaluate(el=>el.getBoundingClientRect().height);const contentPadding=await page.getByTestId('public-booking-content').evaluate(el=>parseFloat(getComputedStyle(el).paddingBottom));assert.ok(contentPadding>=footerHeight,'long selected names cannot cover the last service');
 await load(page,'#legacy-photo');assert.equal(await page.locator('[data-booking-service="full"] img').count(),1,'legacy public look photo remains available');
 await load(page,'#generic');assert.equal(await page.locator('[data-booking-service="full"] img').count(),0,'no generic AI default substituted for service photo');
 await load(page,'#embedded');await page.getByRole('button',{name:'Show description for Full Set',exact:true}).click();assert.equal(await page.getByRole('checkbox',{name:'Full Set',exact:true}).isChecked(),false);
 assert.equal(await page.locator('footer').filter({has:page.getByTestId('public-booking-next')}).evaluate(el=>getComputedStyle(el).position),'sticky','embedded flow retains its own footer');await page.close();
 }finally{await browser.close();}
});
