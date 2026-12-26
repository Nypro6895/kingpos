import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {chromium} from 'playwright-core';
import {readFileSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve,relative,dirname} from 'node:path';

const output='qa-evidence/settings-complete/team';
const fixture=String.raw`
import React,{useEffect,useState} from 'react';import{createRoot}from'react-dom/client';
import{TeamSettingsPanel,PayrollSettingsPanel}from'./app/settings/team-payroll-panels';
import{ShortcutsSettingsPanel}from'./app/settings/shortcuts-settings-panel';
import{SettingsChildPages}from'./app/settings/settings-child-pages';
import{RequestsWorkspace}from'./app/staff/requests-workspace';
import{PublicTeamSettingsEditor}from'./app/salon-settings/public-team-settings-editor';
import{StaffCreationPermission}from'./app/staff/appointments/staff-create-appointment';
const staff=(id,name,order)=>({id,updated_at:'2026-12-08T10:00:00.000Z',salon_id:'qa-salon',display_name:name,staff_profile_display_name:name,staff_profile_avatar_url:null,first_name:name,last_name:'Example',email:null,phone:null,job_title:'Technician',is_active:true,pos_enabled:true,online_booking_enabled:true,profile_display_order:order,salon_profile_content_posting_enabled:false,public_profile_visible:true,public_bio:null,specialties:[],account_user_id:null,user_id:null,connected_user:null,public_profile_photo_path:null});
const members=[staff('alice','Alice',5),staff('bob','Bob',9)];
const setup={salonId:'qa-salon',staff:members,services:[{id:'one',name:'Manicure',is_active:true,online_booking_enabled:true,booking_parent_service_id:null},{id:'two',name:'Pedicure',is_active:true,online_booking_enabled:true,booking_parent_service_id:null}],assignments:[{staff_id:'alice',service_id:'one',is_active:true,online_bookable:true}],availabilityRules:[],timeBlocks:[],timezone:'America/Chicago',readinessByStaffId:{alice:{ready:true,reasons:[],staffId:'alice'},bob:{ready:false,reasons:[],staffId:'bob'}},permissions:{canManageAssignments:true,canManageAvailability:true,canManageBooking:true,canManageServices:true,canManageStaff:true,canViewAssignments:true}};
const team={kind:'staff-team',salonId:'qa-salon',canManage:true,canManageLinkCodes:true,canManagePublicTeam:true,canManageStaffOnlineBooking:true,canManageCustomerContacts:true,customerContactsVisible:true,requests:[{id:"application",direction:"staff_application",status:"pending"}],staff:members,setup};
const inviteFromUrl=()=>new URLSearchParams(window.location.search).get("invite_staff");
const requestsFor=target=><RequestsWorkspace key={target} settingsPane canManageLinkCodes={team.canManageLinkCodes} initialInvite={Boolean(target)} entries={[...window.qaCodes.values()].map(({requestId,staffId,staffName,expiresAt})=>({id:requestId,group:"invitations",name:staffName,contact:"",status:"pending",date:"Today",kind:"Staff link code",detail:null,linkCode:{salonId:"qa-salon",staffId,staffName,hasContact:true,request:{id:requestId,expiresAt,expired:false}}})).concat([{id:'application',group:'applications',name:'Alex Applicant',contact:'',status:'pending',date:'Today',kind:'Application',detail:<p>Application details</p>}])} invite={<p>{target ? "Target staff: "+target : "Invite account form"}</p>}/>;
const paySetting={id:'pay-1',updated_at:'2026-12-01T00:00:00Z',effective_from:'2026-12-01',pay_type:'commission',commission_rate:60,fixed_pay_amount:0,check_rate:60,tax_rate:5,tax_tips:true,tax_bonus:false,cash_to_tax_company:false,apply_tax_to_fixed_pay:false,tip_payout_method:'cash',bonus_payout_method:'check'};
const payroll={kind:'payroll',salonId:'qa-salon',canManage:true,today:'2026-12-01',schedule:{cycle_type:'monthly',biweekly_anchor_date:null},staff:[{staff:members[0],staffProfileDisplayName:'Alice',setting:paySetting}]};
const shortcuts={selected:[{id:'bookings',label:'Bookings'},{id:'pos',label:'POS'}],available:[{id:'services',label:'Services'},{id:'reports',label:'Reports'}],maxSelected:4,loadError:null};
window.qaCodes=new Map();window.qaCalls=[];window.qaFail=false;window.qaTeam=team;window.qaReloadFail=false;
window.qaRecord=async(kind,args)=>{window.qaCalls.push({kind,args});if(window.qaFail)return{ok:false,error:'Fixture save failed'};if(kind==='staff'&&!args[1].staff_id){window.qaPendingStaff=staff(args[1].creation_request_id,args[1].display_name,10);return {ok:true,staffId:window.qaPendingStaff.id};}if(kind==='public-team'){args[2].forEach((id,index)=>{members.find(member=>member.id===id).profile_display_order=index;});}return{ok:true,staffId:'created'};};
function App(){const[view,setView]=useState('team'),[rev,setRev]=useState(0),[inviteTarget,setInviteTarget]=useState(inviteFromUrl);useEffect(()=>{const restore=()=>setInviteTarget(inviteFromUrl());window.addEventListener('popstate',restore);return()=>window.removeEventListener('popstate',restore);},[]);window.qaNavigateToInvite=href=>{history.pushState(history.state,'',href);setInviteTarget(inviteFromUrl());};window.qaRefresh=async()=>{if(window.qaReloadFail)throw Error('Fixture reload failed');if(window.qaPendingStaff){members.push(window.qaPendingStaff);window.qaPendingStaff=null;}setRev(value=>value+1);};window.qaChangeStaffRevision=()=>{members[0].updated_at='2026-12-08T11:00:00.000Z';setRev(value=>value+1);};window.qaView=kind=>{history.replaceState(null,'',location.pathname);setView(kind);setRev(value=>value+1);};return <><div className="fixture-caption">Actual Settings components · synthetic data/actions · Chromium only</div><div className="settings-style settings-hub compact-settings settings-compact-v2" data-revision={rev}><SettingsChildPages key={view} label="Settings" resetKey={view}>{view==='team'?<TeamSettingsPanel data={team} onSaved={window.qaRefresh} requestTools={window.__reylumiAppLocalContext ? undefined : requestsFor(inviteTarget)}/>:view==='payroll'?<PayrollSettingsPanel data={payroll} onSaved={window.qaRefresh}/>:<ShortcutsSettingsPanel salonId="qa-salon" configuration={shortcuts} onSaved={window.qaRefresh}/>}</SettingsChildPages></div></>;}
const root=createRoot(document.getElementById('root'));
window.qaOpenAccess=()=>{
 const permissions=members.map((m,i)=>({id:m.id,displayName:m.display_name,jobTitle:m.job_title,isActive:!i,onlineBookingEnabled:true,profileDisplayOrder:m.profile_display_order,salonProfileContentPostingEnabled:false}));
 const tools=<div className="grid min-w-0 gap-4"><StaffCreationPermission salonId={team.salonId}/><PublicTeamSettingsEditor members={permissions} canManageSettings permissionsSalonId={team.salonId} onSaved={async()=>{}}/></div>;
 root.render(<div className="settings-style settings-hub compact-settings settings-compact-v2"><SettingsChildPages label="Staff"><TeamSettingsPanel data={team} accessTools={tools} onSaved={async()=>{}}/></SettingsChildPages></div>);
};
root.render(<App/>);
`;
const stubs={
 '@/app/salon-settings/actions':`export async function updateStaffPublicTeamBatchAction(input){window.qaCalls.push(input);return window.qaFail?{error:'Server unavailable',updatedCount:0}:{error:null,updatedCount:input.changes.length}}`,
 '@/components/workspace-language':`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;export const useWorkspaceLocale=()=>"en-US";`,
 'next/navigation':`export const usePathname=()=>'/settings';export const useSearchParams=()=>new URLSearchParams();export const useRouter=()=>({refresh(){},replace(){}});`,
 'next/link':`export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>;}`,
 '@/app/staff/staff-link-code-actions':`export const issueStaffLinkCode=async(salonId,staffId,rotate)=>{window.qaCalls.push({kind:'issue-code',args:[salonId,staffId,rotate]});const issued=window.qaCodes.get(staffId);if(issued&&!rotate)return {ok:true,data:issued};const newCode={requestId:rotate?'code-2':'code-1',staffId,staffName:window.qaTeam.staff.find(s=>s.id===staffId).display_name,code:rotate?'084237':'012345',expiresAt:new Date(Date.now()+3600000).toISOString()};window.qaCodes.set(staffId,newCode);window.qaTeam.requests=window.qaTeam.requests.filter(x=>x.connection_method!=='link_code'||x.staff_id!==staffId).concat({id:newCode.requestId,staff_id:staffId,direction:'salon_invite',status:'pending',connection_method:'link_code',expires_at:newCode.expiresAt});return {ok:true,data:newCode};};export const viewStaffLinkCode=async(salonId,id)=>{window.qaCalls.push({kind:'view-code',args:[salonId,id]});return {ok:true,data:[...window.qaCodes.values()].find(code=>code.requestId===id)};};`,
 '@/app/settings/direct-settings-actions':`export const saveDirectStaff=(...a)=>window.qaRecord('staff',a);export const runDirectStaffRequest=(...a)=>window.qaRecord('invite',a);export const saveDirectPayroll=(...a)=>window.qaRecord('payroll',a);`,
 '@/app/settings/settings-extra-actions':`export const saveSettingsPublicTeamOrder=(...a)=>window.qaRecord('public-team',a);export const saveSettingsShortcuts=(...a)=>window.qaRecord('shortcuts',a);`,
 '@/app/staff/offline-binding-actions':`export const loadStaffAccountSettings=async()=>({scope:'test',revision:null}); export const confirmStaffAccountAccess=async(state)=>state;`,
 '@/app/settings/plugin-market-settings':`export const PluginMarketSettings=()=>null;`,
 '@/app/settings/direct-pos-actions':`export const resetDirectStaffPasscode=(...a)=>window.qaRecord('passcode',a);`,
 '@/app/settings/staff-customer-contact-actions':`export const saveStaffCustomerContacts=(...a)=>window.qaRecord('contacts',a);`,
 '@/app/settings/staff-hours-booking-actions':`export const saveStaffHoursBooking=(...a)=>window.qaRecord('booking',a);`,
 '@/app/settings/delete-unused-action':`export const deleteUnusedRecordAction=(...a)=>window.qaRecord('delete',a);`,
 '@/app/services/actions':`export const createServiceAction=(...a)=>window.qaRecord('create-service',a);export const saveServiceConfigsAction=(...a)=>window.qaRecord('services',a);`,
 '@/app/booking-setup/actions':`export const cancelStaffTimeBlockAction=(...a)=>window.qaRecord('timeoff-cancel',a);export const createStaffTimeBlockAction=(...a)=>window.qaRecord('timeoff-create',a);export const saveStaffWeeklyAvailabilityAction=(...a)=>window.qaRecord('hours',a);`,
 '@/app/staff/actions':`export const getStaffProfileAvatarUploadSessionAction=(...a)=>window.qaRecord('avatar',a);export const updateOwnStaffPasscodeAction=(...a)=>window.qaRecord('own-passcode',a);export const updateStaffPublicProfileAction=async()=>({error:null});`,
};
async function localFixture(){
 const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},outdir:'fixture',bundle:true,write:false,jsx:'automatic',define:{'process.env':'{}'},plugins:[{name:'local-boundaries',setup(b){b.onResolve({filter:/.*/},a=>{const key=a.path.startsWith('.')?'@/'+relative(process.cwd(),resolve(dirname(a.importer),a.path)).replaceAll('\\','/'):a.path;return key in stubs?{path:key,namespace:'stub'}:undefined;});b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'jsx',resolveDir:process.cwd()}));}}]});
 const global=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 const css=global+'\n'+readFileSync('components/settings-style.css','utf8')+'\n'+readFileSync('app/settings/settings-hub.css','utf8')+'\n'+built.outputFiles.find(f=>f.path.endsWith('.css')).text+'\n*{box-sizing:border-box}body{margin:0;font:14px Arial,sans-serif}.fixture-caption{padding:12px;font-size:11px;color:#666;border-bottom:1px solid #eee}.settings-hub{max-width:960px;margin:auto;padding:8px 12px}';
 const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text;
 const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript; charset=utf-8');res.end(js);}else if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css; charset=utf-8');res.end(css);}else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return{url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>server.close(resolve))};
}
const pause=page=>page.waitForTimeout(60);
const selectView=async(page,view)=>{await page.evaluate(view=>window.qaView(view),view);await pause(page);};
const teamStaff=(page,id)=>page.locator('#staff-'+id);
async function noOverflow(page){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);}

test('Staff tools keep permission changes in the chosen salon and preserve edits on failure',{timeout:60000},async()=>{
 const fixture=await localFixture();
 const executablePath=process.env.TEST_BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
 const browser=await chromium.launch({executablePath,headless:true});
 try {
  const page=await browser.newPage({viewport:{width:320,height:568}});
  page.setDefaultTimeout(5000);
  const errors=[],writes=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.route('**/api/staff/create-appointment*',route=>{
    const request=route.request();
    if(request.method()==='POST')writes.push(request.postDataJSON());
    return route.fulfill({json:{enabled:request.method()!=='POST'}});
  });
  await page.goto(fixture.url);
  await page.evaluate(()=>window.qaOpenAccess());
  await page.getByLabel('Staff tools',{exact:true}).click();
  await page.getByRole('button',{name:'Booking & posting access',exact:true}).click();
  const panel=page.locator('#staff-booking-access');
  const toggle=panel.getByRole('switch',{name:'Staff can create appointments'});
  await toggle.click();
  await page.waitForFunction(()=>document.querySelector('#staff-appointment-permission [role=switch]')?.getAttribute('aria-checked')==='false');
  assert.deepEqual(writes,[{salonId:'qa-salon',action:'permission',enabled:false}]);
  assert.equal(await panel.getByText('Display order',{exact:true}).count(),0);
  await panel.getByText('Apply to all staff',{exact:true}).click();
  for(const [width,height] of [[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,1366]].flatMap(([w,h])=>[[w,h],[h,w]]).concat([[1280,720],[1366,768],[1440,900],[1920,1080]])){
    await page.setViewportSize({width,height});
    await noOverflow(page);
    assert.ok(await panel.getByRole('button',{name:'Salon Profile posting: On for active'}).isVisible());
    assert.deepEqual(await panel.locator('button:visible').evaluateAll(buttons=>buttons.filter(b=>b.getBoundingClientRect().height<44).map(b=>b.textContent)),[]);
  }
  await panel.getByRole('button',{name:'Salon Profile posting: On for active'}).click();
  await page.evaluate(()=>{window.qaFail=true});
  const save=panel.getByRole('button',{name:'Save changes'});
  await save.click();
  await panel.getByRole('alert').waitFor();
  assert.equal(await panel.getByRole('switch',{name:'Alice: Allow Salon Profile posting'}).isChecked(),true);
  assert.equal(await panel.getByRole('switch',{name:'Bob: Allow Salon Profile posting'}).isChecked(),false);
  await page.evaluate(()=>{window.qaFail=false});
  await save.click();
  await panel.getByText('1 staff setting saved.',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.qaCalls.at(-1)),{salonId:'qa-salon',changes:[{staffId:'alice',salonProfileContentPostingEnabled:true}]});
  assert.deepEqual(errors,[]);
 } finally {await browser.close();await fixture.close();}
});

test('Team, public order, shortcuts and payroll preserve existing action payloads and compact child forms',{timeout:90000},async()=>{
 mkdirSync(output,{recursive:true});const fixture=await localFixture();const executablePath=process.env.TEST_BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);const browser=await chromium.launch({executablePath,headless:true});const results=[];
 try{for(const width of [390,1440]){
  const page=await browser.newPage({viewport:{width,height:900},isMobile:width<768,hasTouch:width<768}),errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',request=>{if(!request.url().startsWith(fixture.url))requests.push(request.url());});await page.goto(fixture.url);await page.locator('[data-staff-row]').first().waitFor();
  const roster=page.locator('.staff-workspace-roster');
  const alice=roster.locator('[data-staff-row]').filter({hasText:'Alice'});
  const search=roster.getByRole('searchbox',{name:'Search staff',exact:true});
  const detail=teamStaff(page,'alice');
  const back=detail.getByRole('button',{name:'‹ Staff',exact:true});
  assert.ok((await search.boundingBox()).width>130,'the search fills available toolbar width');
  const requestsHome=roster.getByRole('button',{name:/Staff invitations and requests.*1 to review/});
  assert.equal(await requestsHome.count(),1,'only one request entry and only actionable pending items in the count');
  await requestsHome.click();
  const requestsPane=page.locator('#staff-requests');
  await requestsPane.getByRole('button',{name:/Alex Applicant/}).click();
  await page.getByRole('dialog').getByText('Application details').waitFor();
  await page.getByRole('button',{name:'Close panel'}).click();
  await requestsPane.getByRole('button',{name:/Invite staff/}).click();
  await page.getByRole('dialog').getByText('Invite account form').waitFor();
  await page.getByRole('button',{name:'Close panel'}).click();
  await requestsPane.getByRole('button',{name:'‹ Staff',exact:true}).click();
  await alice.click();
  const name=detail.getByLabel('Display name',{exact:true});
  await name.fill('Alice draft');
  assert.equal(await roster.isVisible(),width>=920,'phone opens dedicated detail while Windows retains the roster');
  await back.click();
  await search.fill('Bob');
  assert.equal(await alice.isVisible(),false);
  await search.fill('');
  await alice.click();
  assert.equal(await name.inputValue(),'Alice draft','Back and search retain the mounted form draft');
  assert.equal(await teamStaff(page,'alice').getByRole('link',{name:/Working hours & time off/}).getAttribute('href'),'/settings?section=salon-qa-salon-booking&staffId=alice#booking-hours');
  assert.equal(await teamStaff(page,'alice').getByRole('link',{name:/Online services/}).getAttribute('href'),'/settings?section=salon-qa-salon-booking&staffId=alice#staff-services-alice');
  assert.equal(await teamStaff(page,'alice').getByRole('switch',{name:'Allow online booking',exact:true}).count(),0,'the Team form does not duplicate the Hours switch');
  await teamStaff(page,'alice').getByRole('button',{name:'QR code',exact:true}).click();await teamStaff(page,'alice').getByText('Book with Alice',{exact:true}).waitFor();
  await teamStaff(page,'alice').getByRole('button',{name:/Photo, bio & specialties/}).click();await teamStaff(page,'alice').getByLabel('Professional intro',{exact:true}).waitFor();assert.equal(await teamStaff(page,'alice').getByLabel('Nickname',{exact:true}).count(),0,'the public form has no second name field');assert.equal(await teamStaff(page,'alice').getByRole('button',{name:'Save Staff Profile',exact:true}).evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(15, 118, 110)','deep profile save matches teal primary');assert.ok((await teamStaff(page,'alice').locator('.settings-team-public-profile .h-16').boundingBox()).width<=40,'deep media uses compact thumbnail');await noOverflow(page);await page.screenshot({path:output+'/team-'+width+'.png',fullPage:true});
  await detail.getByRole('button',{name:'‹ Alice',exact:true}).click();
  await page.evaluate(()=>window.qaChangeStaffRevision());
  await detail.getByRole('button',{name:'Save staff',exact:true}).click();
  await page.waitForFunction(()=>window.qaCalls.some(c=>c.kind==='staff'));
  const stalePayload=await page.evaluate(()=>window.qaCalls.find(c=>c.kind==='staff').args[1]);
  assert.equal(stalePayload.expected_staff_updated_at,'2026-12-08T10:00:00.000Z','rerendering a known stale draft cannot silently replace its revision');
  assert.equal(stalePayload.online_booking_enabled,undefined);
  await detail.getByRole('button',{name:/Account & POS passcode/}).click();
  assert.equal(await detail.getByRole('link',{name:'Invite staff',exact:false}).count(),0);
  await detail.getByRole('button',{name:'Connect staff',exact:true}).click();
  await page.getByRole('dialog',{name:'Connect staff',exact:true}).waitFor();
  await page.getByRole('button',{name:'Close panel'}).click();
  await detail.getByRole('button',{name:'‹ Alice',exact:true}).click();
  if(width<768){await page.setViewportSize({width:320,height:700});await noOverflow(page);await page.setViewportSize({width,height:900});}
  await back.click();
  await page.evaluate(() => { window.location.hash = 'staff-00000000-0000-4000-8000-000000000099'; });
  await page.getByText('This staff member is no longer available in this salon.', { exact: true }).waitFor();
  await page.evaluate(() => { window.location.hash = ''; });
  await page.getByText('This staff member is no longer available in this salon.', { exact: true }).waitFor({ state: 'hidden' });
  // Public ordering sends only the expected order snapshot and the new order.
  await page.getByLabel('Staff tools',{exact:true}).click();await page.getByRole('button',{name:'Public team order',exact:true}).click();const ordering=page.locator('.settings-public-team-order');await ordering.getByRole('button',{name:'Move down: Alice',exact:true}).click();assert.deepEqual(await ordering.locator('.settings-reorder-label strong').allTextContents(),['Bob','Alice']);await ordering.getByRole('button',{name:'Save public team order',exact:true}).click();await page.waitForFunction(()=>window.qaCalls.some(c=>c.kind==='public-team'));const ordered=await page.evaluate(()=>window.qaCalls.find(c=>c.kind==='public-team').args);assert.equal(ordered[0],'qa-salon');assert.deepEqual(ordered[1],[{staffId:'alice',order:5},{staffId:'bob',order:9}]);assert.deepEqual(ordered[2],['bob','alice']);
  await ordering.locator('..').getByRole('button',{name:'‹ Staff',exact:true}).click();
  await roster.getByRole('button',{name:/Add staff/}).click();
  const add=page.locator('#staff-new');
  await add.getByLabel('Display name',{exact:true}).fill('New Staff QA');
  await page.evaluate(()=>window.qaReloadFail=true);
  await add.getByRole('button',{name:'Create staff',exact:true}).click();
  await add.getByText('Staff profile created. Reload Staff to open it.',{exact:true}).waitFor();
  assert.equal(await add.getByRole('button',{name:'Create staff',exact:true}).count(),0,'a confirmed write cannot be submitted again during a refresh failure');
  const created=await page.evaluate(()=>window.qaPendingStaff.id);
  await page.evaluate(()=>window.qaReloadFail=false);
  await add.getByRole('button',{name:'Reload saved values',exact:true}).click();
  await page.locator('#staff-'+created).getByRole('heading',{name:'New Staff QA',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='staff'&&!c.args[1].staff_id).length),1);
  assert.equal(await page.locator('#staff-'+created).getByLabel('Display name',{exact:true}).inputValue(),'New Staff QA');
  await page.locator('#staff-'+created).getByRole('button',{name:'‹ Staff',exact:true}).click();
  await roster.getByRole('button',{name:/Add staff/}).click();
  assert.equal(await add.getByLabel('Display name',{exact:true}).inputValue(),'','opening Add again starts a blank form');
  await add.getByLabel('Display name',{exact:true}).fill('Second Staff QA');
  await add.getByRole('button',{name:'Create staff',exact:true}).click();
  await page.getByRole('heading',{name:'Second Staff QA',exact:true}).waitFor();
  const creationIds=await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='staff'&&!c.args[1].staff_id).map(c=>c.args[1].creation_request_id));
  assert.equal(creationIds.length,2);
  assert.notEqual(creationIds[0],creationIds[1],'each intentional create gets its own retry-safe ID');
  await selectView(page,'shortcuts');const shortcut=page.locator('.settings-shortcuts-compact');assert.equal(await shortcut.getByRole('button',{name:'Save shortcut order',exact:true}).isVisible(),false,'no save bar before state-only draft');await shortcut.getByRole('button',{name:'Shortcut actions',exact:true}).count().catch(()=>{});await shortcut.getByLabel('Shortcut actions',{exact:true}).click();await shortcut.getByRole('button',{name:'Arrange shortcuts',exact:true}).click();await shortcut.getByLabel('Actions for Bookings',{exact:true}).click();await shortcut.getByRole('button',{name:'Move down',exact:true}).click();assert.deepEqual(await shortcut.locator('.settings-reorder-label strong').allTextContents(),['POS','Bookings']);
  const handles=shortcut.getByRole('button',{name:'Drag POS',exact:true}),target=shortcut.locator('[data-settings-order-row="bookings"]');await handles.scrollIntoViewIfNeeded();const a=await handles.boundingBox(),b=await target.boundingBox();await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.mouse.move(b.x+15,b.y+b.height/2,{steps:8});assert.equal(await page.locator('.settings-reorder-ghost').count(),1);await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await page.locator('.settings-reorder-ghost').count(),0);assert.deepEqual(await shortcut.locator('.settings-reorder-label strong').allTextContents(),['POS','Bookings'],'cancelled pointer drag keeps order');
  // A completed pointer drag uses the same draft order callback on mouse and native touch events.
  await handles.scrollIntoViewIfNeeded();const startBox=await handles.boundingBox(),targetBox=await target.boundingBox();const start={x:startBox.x+startBox.width/2,y:startBox.y+startBox.height/2},end={x:targetBox.x+20,y:targetBox.y+targetBox.height/2};
  if(width<768){const cdp=await page.context().newCDPSession(page);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...start,id:1}]});for(let step=1;step<=8;step++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+(end.x-start.x)*step/8,y:start.y+(end.y-start.y)*step/8,id:1}]});assert.equal(await page.locator('.settings-reorder-ghost').count(),1,'touch row follows finger');await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();}else{await page.mouse.move(start.x,start.y);await page.mouse.down();await page.mouse.move(end.x,end.y,{steps:8});await page.mouse.up();}
  assert.deepEqual(await shortcut.locator('.settings-reorder-label strong').allTextContents(),['Bookings','POS'],'pointer drop changes only draft');assert.equal(await page.evaluate(()=>window.qaCalls.some(c=>c.kind==='shortcuts')),false,'reorder does not write before Save');
  await shortcut.getByLabel('Actions for Bookings',{exact:true}).click();await shortcut.getByRole('button',{name:'Move down',exact:true}).click();
  await page.evaluate(()=>window.qaFail=true);await shortcut.getByRole('button',{name:'Save shortcut order',exact:true}).click();await shortcut.getByText('Fixture save failed',{exact:true}).waitFor();assert.deepEqual(await shortcut.locator('.settings-reorder-label strong').allTextContents(),['POS','Bookings'],'failed save preserves draft order');await page.evaluate(()=>window.qaFail=false);
await shortcut.getByRole('button',{name:'Save shortcut order',exact:true}).click();await page.waitForFunction(()=>window.qaCalls.some(c=>c.kind==='shortcuts'));assert.deepEqual(await page.evaluate(()=>window.qaCalls.find(c=>c.kind==='shortcuts').args),['qa-salon',['pos','bookings']]);await noOverflow(page);await page.screenshot({path:output+'/shortcuts-'+width+'.png',fullPage:true});
  await selectView(page,'payroll');const pay=page.locator('.settings-payroll-panel');await pay.locator('.settings-inline-disclosure').first().locator(':scope > button').click();await pay.getByLabel('Pay cycle',{exact:true}).selectOption('biweekly');await pay.getByLabel('Anchor date (required for every two weeks)',{exact:true}).fill('2026-12-01');await pay.getByRole('button',{name:'Save pay cycle',exact:true}).click();await page.waitForFunction(()=>window.qaCalls.some(c=>c.kind==='payroll'));assert.deepEqual(await page.evaluate(()=>window.qaCalls.find(c=>c.kind==='payroll').args),['qa-salon',{cycleType:'biweekly',biweeklyAnchorDate:'2026-12-01'}]);
  await pay.getByRole('button',{name:/Alice Commission/}).click();await pay.getByLabel('Commission (%)',{exact:true}).fill('62');await pay.getByRole('button',{name:'Tax company settings',exact:true}).click();await pay.getByLabel('Default tax rate (%)',{exact:true}).fill('7');await pay.getByRole('button',{name:'Tip & bonus payouts',exact:true}).click();await pay.getByLabel('Tip payout',{exact:true}).selectOption('check');await noOverflow(page);await page.screenshot({path:output+'/payroll-'+width+'.png',fullPage:true});await pay.getByRole('button',{name:'Save changes',exact:true}).click();await page.waitForFunction(()=>window.qaCalls.filter(c=>c.kind==='payroll').length===2);const saved=await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='payroll')[1].args);assert.equal(saved[0],'qa-salon');const {requestId,itemTaxSettings,...staffPay}=saved[1];assert.match(requestId,/^[0-9a-f-]{36}$/i);assert.equal(typeof itemTaxSettings,'object');assert.deepEqual(staffPay,{staffId:'alice',expectedSettingId:'pay-1',expectedUpdatedAt:'2026-12-01T00:00:00Z',effectiveFrom:'2027-01-01',notifyStaff:false,payType:'commission',commissionRate:62,fixedPayAmount:0,checkRate:60,taxRate:7,taxTips:true,taxBonus:false,cashToTaxCompany:false,applyTaxToFixedPay:false,tipPayoutMethod:'check',bonusPayoutMethod:'check'});
  await page.setViewportSize({width:320,height:568});await noOverflow(page);assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);results.push({width,errors,externalRequests:requests.length});await page.close();
 }}finally{await browser.close();await fixture.close();}writeFileSync(output+'/results.json',JSON.stringify({status:'passed',scope:'Actual Team/Payroll/Shortcuts children with local synthetic actions; no hosted/native acceptance',results},null,2));
});

test('targeted Staff invite adopts the committed deep link and browser Back returns to the selected account', {timeout:15000}, async () => {
  const fixture=await localFixture();
  const executablePath=process.env.TEST_BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    await page.goto(fixture.url);
    await page.waitForFunction(()=>Boolean(window.qaTeam));
    await page.evaluate(()=>{window.qaTeam.canManageLinkCodes=false;return window.qaRefresh();});
    await page.locator('[data-staff-row]').filter({hasText:'Alice'}).click();
    const alice=teamStaff(page,'alice');
    await alice.getByRole('button',{name:/Account & POS passcode/}).click();
    const destination=new URL(await alice.getByRole('link',{name:'Invite staff'}).getAttribute('href'),fixture.url);
    const prior=await page.evaluate(()=>history.length);
    // Simulate a committed Next query/hash change without a hashchange event,
    // while the previous local Staff account child is still active.
    await page.evaluate(href=>window.qaNavigateToInvite(href),destination.search+destination.hash);
    await page.getByRole('dialog').getByText('Target staff: alice',{exact:true}).waitFor({timeout:3000});
    assert.equal(await page.evaluate(()=>history.length),prior+1,'adopting the deep link does not add another history entry');
    await page.goBack();
    await alice.getByRole('heading',{name:'Account & POS passcode',exact:true}).waitFor({timeout:3000});
    assert.equal(await page.getByRole('dialog').count(),0);
    await page.goto(fixture.url+destination.search+destination.hash);
    await page.getByRole('dialog').getByText('Target staff: alice',{exact:true}).waitFor({timeout:3000});
    await page.close();
  } finally { await browser.close(); await fixture.close(); }
});

test('installed Staff Invite and Review pass exact hosted intents through the bridge and retry the same target', {timeout:15000}, async () => {
  const fixture=await localFixture();
  const executablePath=process.env.TEST_BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    await page.addInitScript(() => {
      // WKWebView's installed page has a hierarchical custom-scheme URL
      // whose origin is the literal string "null".
      const StandardURL=window.URL;
      window.URL=class extends StandardURL {
        constructor(input,base) {
          const hostedIntent=typeof input==='string' && input.startsWith('/settings?');
          super(input,hostedIntent && base===window.location.href ? 'reylumi-app://bundle/settings' :
            hostedIntent && base===window.location.origin ? 'null' : base);
        }
      };
      window.qaHostedAttempts=[];
      window.qaHostedFail=true;
      window.__reylumiAppLocalContext={version:1,nonce:'fixture',scopeEpoch:1,generation:'fixture'};
      window.__reylumiAppLocalTransport={async request(message) {
        if(message.kind!=='online' || message.name!=='open') throw new Error('Unexpected fixture bridge command');
        window.qaHostedAttempts.push(message.args.path);
        if(window.qaHostedFail) throw new Error('Fixture bridge unavailable');
      }};
    });
    await page.goto(fixture.url);
    await page.waitForFunction(()=>Boolean(window.qaTeam));
    await page.evaluate(()=>{window.qaTeam.canManageLinkCodes=false;return window.qaRefresh();});
    await page.locator('[data-staff-row]').filter({hasText:'Alice'}).click();
    const alice=teamStaff(page,'alice');
    await alice.getByRole('button',{name:/Account & POS passcode/}).click();
    await alice.getByRole('button',{name:'Invite staff',exact:true}).click();
    const alert=alice.getByRole('alert');
    await alert.getByText(/Staff invitations could not open/).waitFor({timeout:3000});
    await page.evaluate(()=>window.qaHostedFail=false);
    await alert.getByRole('button',{name:'Retry',exact:true}).click();
    await alert.waitFor({state:'hidden',timeout:3000});
    assert.deepEqual(await page.evaluate(()=>window.qaHostedAttempts),Array(2).fill('/settings?section=salon-qa-salon-staff-team&invite=1&invite_staff=alice&hosted=1#staff-requests'));
    await alice.getByRole('button',{name:'‹ Alice',exact:true}).click();
    await alice.getByRole('button',{name:'‹ Staff',exact:true}).click();
    await page.evaluate(()=>window.qaTeam.requests.push({id:'pending-bob',staff_id:'bob',direction:'salon_invite',status:'pending'}));
    await page.locator('[data-staff-row]').filter({hasText:'Bob'}).click();
    const bob=teamStaff(page,'bob');
    await bob.getByRole('button',{name:/Account & POS passcode/}).click();
    await bob.getByRole('button',{name:'Review staff invitation',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.qaHostedAttempts.at(-1)), '/settings?section=salon-qa-salon-staff-team&invite_request=pending-bob&hosted=1#staff-requests');
    await page.close();
  } finally { await browser.close(); await fixture.close(); }
});

test('owner connects an active unlinked staff profile and revisits the same code from Invitations', {timeout:30000}, async () => {
  const fixture=await localFixture();
  const executablePath=process.env.TEST_BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    for (const width of [320, 1365]) {
      const context=await browser.newContext({viewport:{width,height:850},permissions:['clipboard-read','clipboard-write']});
      const page=await context.newPage();
      await page.goto(fixture.url);
      const roster=page.locator('.staff-workspace-roster');
      await roster.getByRole('button',{name:/Connect staff.*Alice/}).click();
      const dialog=page.getByRole('dialog');
      await dialog.getByText('Add a phone number or email to this staff profile before creating a link code.').waitFor();
      assert.equal(await dialog.getByRole('button',{name:'Create link code',exact:true}).count(),0);
      await dialog.getByRole('button',{name:'Edit phone or email',exact:true}).click();
      const alice=teamStaff(page,'alice');
      const email=alice.getByLabel('Email',{exact:true});
      await email.waitFor();
      await page.waitForFunction(()=>document.activeElement?.getAttribute('name')==='email');
      await page.evaluate(()=>{window.qaTeam.staff[0].email='alice@example.invalid';void window.qaRefresh();});
      await alice.getByRole('button',{name:'Connect staff',exact:true}).click();
      await dialog.getByText(/Create a one-time code for this staff profile/).waitFor();
      assert.equal(await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='issue-code').length),0);
      await dialog.getByRole('button',{name:'Create link code',exact:true}).click();
      await dialog.getByLabel('Staff link code',{exact:true}).getByText('012345',{exact:true}).waitFor();
      assert.ok(await dialog.locator('time').getAttribute('datetime'));
      await dialog.getByRole('button',{name:'Copy code',exact:true}).click();
      await dialog.getByText('Link code copied.',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'012345');
      assert.equal(new URL(page.url()).href.includes('012345'),false);
      await dialog.getByRole('button',{name:'Create new link code',exact:true}).click();
      await dialog.getByText(/Any previous code for this staff profile/).waitFor();
      assert.equal(await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='issue-code').length),1);
      await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
      await dialog.getByLabel('Staff link code',{exact:true}).getByText('012345',{exact:true}).waitFor();
      await dialog.getByRole('button',{name:'Create new link code',exact:true}).click();
      await dialog.getByRole('button',{name:'Create new link code',exact:true}).click();
      await dialog.getByLabel('Staff link code',{exact:true}).getByText('084237',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='issue-code').map(c=>c.args)),[
        ['qa-salon','alice',false],['qa-salon','alice',true],
      ]);
      await dialog.getByRole('button',{name:'Close panel',exact:true}).click();
      assert.equal(await page.locator('.staff-link-code-digits').count(),0);
      await alice.getByRole('button',{name:'‹ Staff',exact:true}).click();
      await roster.getByRole('button',{name:/Staff invitations and requests/}).click();
      const requests=page.locator('#staff-requests');
      await requests.getByRole('button',{name:/Invitations/}).click();
      await requests.getByRole('button',{name:/Alice.*Staff link code/}).click();
      await dialog.getByLabel('Staff link code',{exact:true}).getByText('084237',{exact:true}).waitFor();
      assert.ok(await page.evaluate(()=>window.qaCalls.some(c=>c.kind==='view-code'&&c.args[1]==='code-2')));
      assert.equal(await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='issue-code').length),2);
      assert.equal(await page.evaluate(()=>!!document.querySelector('input[value="084237"]')),false);
      await noOverflow(page);
      await context.close();
    }
  } finally { await browser.close(); await fixture.close(); }
});
