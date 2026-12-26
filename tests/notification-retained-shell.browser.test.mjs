import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const id=n=>`30000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const viewer=id(1),salon=id(2),notice=id(3),booking=id(4);
const source=`import React from'react';import{createRoot}from'react-dom/client';import{NotificationFeedList}from'./app/notifications/notification-list';import{NotificationPreview}from'./app/notifications/notification-preview';import{installAppLocalLinkNavigation}from'./lib/app-local-link-navigation';
window.retainedUI={validations:0,actions:[],viewed:[],nativeClicks:[],experience:{context:{authenticated:true,viewerId:'${viewer}',scope:'staff_origin_verified',workspaceId:'staff:${salon}',salonId:'${salon}'},validate:async()=>{retainedUI.validations++;return false;}}};
const item={id:'app:${notice}',source:'app',notificationType:'booking_change',kindLabel:'Appointment',title:'Review this appointment',body:'Feed hint only',meta:'Just now',createdAt:'2026-12-16T00:00:00Z',unread:true,status:'unread',booking:{id:'${booking}',updatedAt:'2026-12-16T10:00:00.000001Z',recipientKind:'owner_manager',actionable:true},action:{type:'open-app',notificationId:'${notice}',href:'/bookings?date=2026-12-16',workspaceId:'manage:${salon}',label:'Review booking'}};
if(new URL(location.href).searchParams.has('native'))installAppLocalLinkNavigation({navigate:path=>{throw Error('Popup must not navigate:'+path)},isLocalRoute:()=>false,openOnline:path=>retainedUI.nativeClicks.push(path)});
createRoot(document.getElementById('root')).render(<><main><h1>Retained Staff schedule</h1><input aria-label="Unsaved draft" defaultValue="Keep my draft"/><NotificationFeedList items={[item]}/></main><NotificationPreview viewerId="${viewer}"/></>);`;
const mocks={
 '@/lib/app-local-availability':`export const nativeAvailable=()=>new URL(location.href).searchParams.has('native');`,
 '@/lib/app-local-host':`export const getAppLocalHost=()=>({isNative:new URL(location.href).searchParams.has('native'),openOnline:async path=>window.retainedUI.nativeClicks.push(path)})`,
 'next/link':`import React from'react';export default function Link({href,prefetch,children,onClick,...props}){return<a {...props} href={href} onClick={onClick}>{children}</a>}`,
 'next/navigation':`const params=new URLSearchParams(location.search);export const usePathname=()=>location.pathname;export const useSearchParams=()=>params;export const useRouter=()=>({refresh:()=>{throw Error('Forbidden whole-route refresh')}});`,
 '@/components/experience-scope':`export const useExperienceScope=()=>window.retainedUI.experience;`,
 '@/components/workspace-language':`import React from'react';export const WorkspaceText=({text})=><>{text}</>;export const useWorkspaceLocale=()=>'en-US';export const useWorkspaceTranslation=()=>text=>text;`,
 '@/components/use-dialog-viewport':`export const useDialogViewport=()=>{};`,
 '@/components/overlay-dismissal':`export const useNativeDialogNavigation=()=>{};`,
 '@/lib/notification-client':`export const NOTIFICATIONS_VIEWED='fixture-viewed',NOTIFICATIONS_REFRESH='fixture-refresh';export const queueViewedNotification=()=>{};export const readFeedItems=items=>items;`,
 '@/lib/notification-read-sync':`let actor='${viewer}',scope='staff_origin_verified';export const activateNotificationReadContext=(a,s)=>{actor=a;scope=s};export const notificationReadState={subscribe:()=>()=>{},identity:()=>({viewerId:actor,scope}),status:()=>undefined};export const queueViewedNotification=id=>window.retainedUI.viewed.push(id);export const retryNotificationRead=()=>{};`,
 '@/app/notifications/actions':`export const runNotificationBookingAction=async input=>{retainedUI.actions.push(input);await new Promise(resolve=>setTimeout(resolve,80));return{ok:true,viewerId:'${viewer}',salonId:'${salon}',committedBooking:{id:'${booking}',status:'confirmed',confirmationStatus:'confirmed',updatedAt:'2026-12-16T10:00:00.000002Z'}}};`,
 '@/app/staff/actions':`export const acceptStaffInviteByRequestFormAction=()=>{};export const declineStaffInviteByRequestFormAction=()=>{};export const cancelStaffSalonApplicationFormAction=()=>{};`,
 '@/app/service-relay/notification-relay-summary':`export const NotificationRelaySummary=()=>null;`,
};
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',outdir:'fixture',jsx:'automatic',plugins:[{name:'retained-popup-boundaries',setup(api){
 api.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
 api.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'tsx',resolveDir:process.cwd()}));
}}]});
const js=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text,css=bundle.outputFiles.find(file=>file.path.endsWith('.css'))?.text??'';
async function withPage(native,run){
 const state={mode:'normal',delay:50,version:1,reads:[],documents:[]};
 const server=createServer((request,response)=>{
  if(request.url.startsWith('/api/notifications/preview')){
   const headers=request.headers;state.reads.push({url:request.url,ifNoneMatch:headers['if-none-match']});
   const mode=state.mode,etag='"version-'+state.version+'"';
   const payload={schemaVersion:2,viewerId:viewer,requestBinding:{id:headers['x-reylumi-notification-request'],originScope:headers['x-reylumi-notification-origin-scope']},scopeKey:viewer+':manage:'+salon,authorizationScope:'server_target_authority',presentation:'popup',target:{workspaceId:'manage:'+salon,salonId:salon,recipientKind:'owner_manager'},
    item:{id:'app:'+notice,source:'app',title:'Fresh server appointment',body:'Authorized private summary',meta:'Just now',notificationType:'booking_change',booking:{id:booking,updatedAt:'2026-12-16T10:00:00.000001Z',recipientKind:'owner_manager',actionable:true},action:{type:'open-app',notificationId:notice,href:'/bookings?date=2026-12-16',workspaceId:'manage:'+salon}},destination:{href:'/bookings?date=2026-12-16',workspaceId:'manage:'+salon}};
   setTimeout(()=>{if(response.destroyed)return;response.setHeader('content-type','application/json');response.setHeader('etag',etag);response.setHeader('x-reylumi-notification-viewer',viewer);response.setHeader('x-reylumi-notification-request',headers['x-reylumi-notification-request']);response.setHeader('x-reylumi-notification-origin-scope',headers['x-reylumi-notification-origin-scope']);
    if(mode==='revoked'){response.statusCode=404;response.end('{}');}else if(headers['if-none-match']===etag){response.statusCode=304;response.end();}else response.end(JSON.stringify(payload));},state.delay);return;
  }
  if(request.url.startsWith('/notifications/open/')){state.documents.push(request.url);response.end('Unexpected document navigation');return;}
  response.setHeader('content-type','text/html');response.end('<!doctype html><style>'+css+'</style><div id="root"></div><script>'+js+'</script>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch({headless:true,channel:'msedge'});
 try{const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/staff/appointments?date=2026-12-16'+(native?'&native=1':''));await page.getByRole('link',{name:/Review this appointment/}).waitFor();
  await page.evaluate(()=>{window.mainBefore=document.querySelector('main');window.urlBefore=location.href;});
  await run({page,state});assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
}
const push = (page, value) => page.evaluate(id => !window.dispatchEvent(new CustomEvent('reylumi:notification-open',{cancelable:true,detail:id})),value);
test('warm native push offers only an ID, keeps the draft and rechecks authority before paint', {timeout:30000},async()=>withPage(true,async({page,state})=>{
 await page.evaluate(()=>{window.__reylumiDiagnosticsEnabled=true});
 assert.equal(await push(page,'/notifications/open/'+notice),false);
 assert.equal(await push(page,notice),true);
 await page.getByText('Fresh server appointment',{exact:true}).waitFor();
 assert.equal(await push(page,notice),false);
 assert.equal(state.reads.length,1);assert.deepEqual(await page.evaluate(()=>retainedUI.nativeClicks),[]);
 assert.equal(await page.getByRole('textbox',{name:'Unsaved draft'}).inputValue(),'Keep my draft');
 assert.equal(await page.evaluate(()=>document.querySelector('main')===mainBefore&&location.href===urlBefore),true);
 await page.getByRole('dialog').getByRole('button',{name:'Confirm',exact:true}).click();
 await page.getByRole('dialog').waitFor({state:'detached'});
 const trace=await page.evaluate(()=>window.__reylumiDiagnostics.snapshot());
 assert.deepEqual(trace.map(row=>row.event).filter(name=>/^(booking|notification)\./.test(name)),['notification.open','notification.visible','booking.confirm','booking.committed']);
 for(const id of [viewer,salon,notice,booking])assert.equal(JSON.stringify(trace).includes(id),false);
}));
test('unsupported push returns to the verified opener without showing or acknowledging private content',{timeout:30000},async()=>withPage(true,async({page,state})=>{
 state.mode='revoked';assert.equal(await push(page,notice),true);
 await page.waitForFunction(()=>retainedUI.nativeClicks.length===1);
 assert.deepEqual(await page.evaluate(()=>retainedUI.nativeClicks),['/notifications/open/'+notice]);
 assert.deepEqual(await page.evaluate(()=>retainedUI.viewed),[]);
 assert.equal(await page.getByText('Fresh server appointment',{exact:true}).count(),0);
}));
test('actual popup opens in the retained Staff document and Confirm closes without global validation or navigation',{timeout:30000},async()=>withPage(false,async({page,state})=>{
 assert.equal(await push(page,notice),false);
 await page.getByRole('link',{name:/Review this appointment/}).click();await page.getByText('Fresh server appointment',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.querySelector('main')===mainBefore&&location.href===urlBefore),true);
 assert.equal(await page.getByRole('textbox',{name:'Unsaved draft'}).inputValue(),'Keep my draft');assert.equal(state.documents.length,0);assert.equal(state.reads.length,1);
 assert.equal(await page.getByRole('dialog').getByRole('link').getAttribute('href'),'/notifications/open/'+notice+'?mode=destination');
 await page.getByRole('dialog').getByRole('button',{name:'Confirm',exact:true}).evaluate(button=>{button.click();button.click();});await page.getByRole('heading',{name:'Notification',exact:true}).waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>retainedUI.actions.length),1);assert.equal(await page.evaluate(()=>retainedUI.validations),0);assert.equal(await page.evaluate(()=>retainedUI.experience.context.workspaceId),'staff:'+salon);
 assert.equal(await page.evaluate(()=>document.querySelector('main')===mainBefore&&location.href===urlBefore),true);
}));
test('installed native link interception leaves a retained popup inside the existing document',{timeout:30000},async()=>withPage(true,async({page,state})=>{
 await page.getByRole('link',{name:/Review this appointment/}).click();await page.getByText('Fresh server appointment',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>retainedUI.nativeClicks),[]);assert.deepEqual(state.documents,[]);assert.equal(await page.evaluate(()=>document.querySelector('main')===mainBefore),true);
}));
test('same-workspace Details identifies the freshly authorized booking rather than only focusing its list',{timeout:30000},async()=>withPage(false,async({page})=>{
 await page.evaluate(workspace=>{retainedUI.experience.context.workspaceId=workspace;},'manage:'+salon);
 await page.getByRole('link',{name:/Review this appointment/}).click();await page.getByText('Fresh server appointment',{exact:true}).waitFor();
 const href=await page.getByRole('dialog').getByRole('link').getAttribute('href');assert.equal(new URL(href,'https://fixture.invalid').searchParams.get('bookingId'),booking);
 assert.equal(await page.evaluate(()=>location.href===urlBefore),true);
}));
test('reopening waits for conditional authorization and a denied response cannot paint a cached private summary',{timeout:30000},async()=>withPage(false,async({page,state})=>{
 const open=()=>page.getByRole('link',{name:/Review this appointment/}).click(),close=()=>page.getByRole('button',{name:'Close notification'}).click();
 await open();await page.getByText('Fresh server appointment',{exact:true}).waitFor();await close();state.delay=200;await open();
 await page.getByText('Loading notification…',{exact:true}).waitFor();assert.equal(await page.getByText('Authorized private summary',{exact:true}).count(),0);
 await page.getByText('Fresh server appointment',{exact:true}).waitFor();assert.equal(state.reads.at(-1).ifNoneMatch,'"version-1"');await close();
 state.mode='revoked';await open();await page.getByText('This notification is no longer available.',{exact:true}).waitFor();assert.equal(await page.getByText('Authorized private summary',{exact:true}).count(),0);
}));
test('a scope reset dismisses the popup and rejects a delayed prior-scope response',{timeout:30000},async()=>withPage(false,async({page,state})=>{
 state.delay=350;await page.getByRole('link',{name:/Review this appointment/}).click();await page.getByText('Loading notification…',{exact:true}).waitFor();
 await page.evaluate(()=>window.dispatchEvent(new Event('reylumi:experience-scope-changed')));await page.getByRole('heading',{name:'Notification',exact:true}).waitFor({state:'detached'});
 await page.waitForTimeout(450);assert.equal(await page.getByText('Authorized private summary',{exact:true}).count(),0);assert.deepEqual(await page.evaluate(()=>retainedUI.viewed),[]);
}));
