import {isolatedNextLink} from './helpers/isolated-client-boundaries.mjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const component='app/book/[salonId]/public-booking-client.tsx';
export const scenarios=['success','conflict-once','network','delay','slots-delay','slots-error','slots-empty','payment','payment-expired'];
const syntheticData={state:'ready',salon:{salonId:'00000000-0000-4000-8000-000000000001',name:'King Nails · Synthetic QA',logoUrl:null,coverUrl:null,city:'Milwaukee',state:'WI',publicProfileEnabled:true},settings:{anyProfessionalEnabled:true,splitStaffAppointmentEnabled:true,guestBookingEnabled:true,confirmationMode:'request_confirmation',timezoneIana:'America/Chicago',maximumAdvanceWindowDays:45,minimumLeadTimeMinutes:0,slotIntervalMinutes:15,sameDayBookingEnabled:true},currentUser:null,services:[{id:'gel',name:'Gel manicure',basePrice:40,durationMinutes:45,isAddOnOnly:false,addOnIds:['art'],category:'Nails',description:'Shape, cuticle care and gel color.'},{id:'pedi',name:'Classic pedicure',basePrice:35,durationMinutes:30,isAddOnOnly:false,addOnIds:[],category:'Nails',description:'Soak, care and polish.'},{id:'art',name:'Simple nail art',basePrice:10,durationMinutes:15,isAddOnOnly:true,addOnIds:[],category:'Nails',description:null}],staff:[{id:'linh',displayName:'Linh',avatarUrl:null},{id:'tracy',displayName:'Tracy',avatarUrl:null}],staffByService:{gel:['linh','tracy'],pedi:['linh'],art:['linh','tracy']},slots:[],initialSelection:{serviceId:null,serviceIds:[],staffId:null,staffMode:'any',date:'2099-12-11',dateExplicit:true,startAt:null,addOnSelections:[],addOnServiceIds:[],initialStep:0,source:'public_profile',lookId:null,inspiration:null}};
const safe=value=>JSON.stringify(value).replaceAll('<','\\u003c');
export async function buildPublicBookingFixture(){
 const bundle=await build({absWorkingDir:root,stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{PublicBookingClient}from'./${component}';createRoot(document.getElementById('root')).render(<PublicBookingClient data={window.fixtureData}/>);`,loader:'tsx',resolveDir:root},bundle:true,write:false,outdir:'fixture',jsx:'automatic',metafile:true,define:{'process.env.NODE_ENV':'"development"','process.env.NEXT_PUBLIC_BOOKING_STRIPE_PUBLISHABLE_KEY':'""'},plugins:[isolatedNextLink(),{name:'isolated-public-booking-boundary',setup(b){
  b.onResolve({filter:/^next\/navigation$|public-booking-(?:availability|submit)-client$/},args=>({path:args.path,namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='next/navigation'?`export const useRouter=()=>({replace(){},refresh(){}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);`:`const session=new URLSearchParams(location.search).get('session')||'guest';async function call(kind,input){const r=await fetch('/__fixture/'+kind+'?session='+encodeURIComponent(session),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});if(!r.ok)throw Error('Synthetic network interrupted');return r.json();}export const loadPublicBookingSlotsAction=input=>call('slots',input);export const loadPublicBookingAvailabilityHintsAction=input=>call('hints',input);export const createPublicBookingAction=input=>call('create',input);`}));
  b.onResolve({filter:/^server-only$/},()=>{throw Error('Server code reached isolated guest browser bundle');});
 }}]});
 const inputs=Object.keys(bundle.metafile.inputs).map(p=>p.replaceAll('\\','/'));assert.ok(inputs.includes(component));assert.ok(!inputs.some(p=>/node_modules\/next\//.test(p)));assert.ok(!inputs.some(p=>/supabase\/(server|service)/.test(p)));
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
 const global=(await postcss([tailwind()]).process(readFileSync(path.join(root,'app/globals.css'),'utf8'),{from:path.join(root,'app/globals.css')})).css;
 return{js,css:global+'\n'+bundle.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n'),sourceRoot:root,componentSha256:createHash('sha256').update(readFileSync(path.join(root,component))).digest('hex'),inputs};
}
export function publicFixtureSlots(selection){
 const services=selection.serviceIds.flatMap(id=>[syntheticData.services.find(s=>s.id===id),...(selection.addOnSelections??[]).filter(a=>a.parentServiceId===id).map(a=>syntheticData.services.find(s=>s.id===a.serviceId))]).filter(Boolean);
 if(!services.length)return[];
 return[0,1,2,3,4].map(n=>{let cursor=Date.parse(selection.date+'T16:00:00Z')+n*30*60000;const startAt=new Date(cursor).toISOString();const lines=services.map((s,i)=>{const start=cursor;cursor+=(s.durationMinutes+5)*60000;const staffId=selection.lineStaffIds?.[i]||selection.staffId||'linh';return{serviceId:s.id,serviceName:s.name,unitPrice:s.basePrice,durationMinutes:s.durationMinutes,cleanupBufferMinutes:5,displayOrder:i,lineType:s.isAddOnOnly?'add_on':'service',parentServiceId:s.isAddOnOnly?'gel':null,staffId,staffName:staffId==='tracy'?'Tracy':'Linh',startAt:new Date(start).toISOString(),endAt:new Date(cursor).toISOString()};});return{date:selection.date,startAt,endAt:new Date(cursor).toISOString(),label:new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'}).format(new Date(startAt)),lines};});
}
export function createPublicFixtureController(){
 const sessions=new Map();const session=key=>{if(!sessions.has(key))sessions.set(key,{scenario:'success',requests:[],pending:[]});return sessions.get(key);};
 const release=key=>{const s=session(key),held=s.pending.splice(0);held.forEach(resolve=>resolve());return held.length;};
 return{session,release,async call(key,kind,input){const s=session(key),scenario=s.scenario;s.requests.push({kind,input,scenario});if((kind==='create'&&scenario==='delay')||(kind==='slots'&&scenario==='slots-delay'))await new Promise(resolve=>s.pending.push(resolve));
  if((kind==='create'&&scenario==='network')||(kind==='slots'&&scenario==='slots-error'))return{status:503,body:{ok:false,message:'Synthetic connection interrupted. Retry.'}};
  if(kind==='slots')return{status:200,body:scenario==='slots-empty'?[]:publicFixtureSlots(input.selection)};
  if(kind==='hints')return{status:200,body:input.scopes.map(scope=>({key:scope.key,status:'available',startAt:'2099-12-11T16:00:00Z'}))};
  if(scenario==='conflict-once'&&s.requests.filter(r=>r.kind==='create').length===1)return{status:200,body:{ok:false,code:'unavailable_slot',message:'That time was just booked. Choose another time.'}};
  if(scenario==='payment'||scenario==='payment-expired')return{status:200,body:{ok:false,message:'Complete the payment to send your booking request.',payment:{checkout:'embedded',token:'00000000-0000-4000-8000-000000000999',amountCents:2000,totalCents:4000,currency:'usd',testMode:true,expiresAt:'2099-12-11T15:30:00Z'}}};
  return{status:200,body:{ok:true,bookingId:'synthetic-booking',manageToken:'synthetic-secure-token',confirmationStatus:'requested',status:'pending',message:'Your appointment request was sent. The salon will confirm it.'}};
 }};
}
async function readJson(req){let body='';for await(const chunk of req){body+=chunk;if(body.length>65536)throw Error('Fixture input too large');}return JSON.parse(body||'{}');}
export async function startPublicBookingFixture({port=0,compile=true}={}){
 let bundle=compile?await buildPublicBookingFixture():null;const controller=createPublicFixtureController();const paymentSessions=new Map();
 function reply(res,status,value,type='application/json'){res.writeHead(status,{'content-type':type,'cache-control':'no-store','x-reylumi-fixture':'public-booking-synthetic','referrer-policy':'no-referrer'});res.end(type==='application/json'?JSON.stringify(value):value);}
 const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://127.0.0.1'),key=url.searchParams.get('session')||'guest';const s=controller.session(key);
  if(url.pathname==='/__fixture/status')return reply(res,200,{synthetic:true,sourceRoot:root,componentSha256:bundle?.componentSha256,scenario:s.scenario,requests:s.requests,pending:s.pending.length});
  if(url.pathname==='/__fixture/release')return reply(res,200,{released:controller.release(key)});
  if(url.pathname==='/__fixture/control'){const input=await readJson(req);assert.ok(scenarios.includes(input.scenario));s.scenario=input.scenario;return reply(res,200,{ok:true});}
  if(url.pathname==='/__fixture/control-panel')return reply(res,200,`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Guest QA controls</title><label>Guest scenario<select id="scenario">${scenarios.map(v=>`<option ${v===s.scenario?'selected':''}>${v}</option>`).join('')}</select></label><button id="release">Release held request</button><p id="status" role="status"></p><script>document.querySelector('#scenario').onchange=async e=>{await fetch('/__fixture/control?session=${encodeURIComponent(key)}',{method:'POST',body:JSON.stringify({scenario:e.target.value})});document.querySelector('#status').textContent='Scenario changed';};document.querySelector('#release').onclick=async()=>{await fetch('/__fixture/release?session=${encodeURIComponent(key)}');document.querySelector('#status').textContent='Released';};</script>`,'text/html');
  if(/^\/__fixture\/(slots|hints|create)$/.test(url.pathname)){const result=await controller.call(key,url.pathname.split('/').at(-1),await readJson(req));if(result.body?.payment?.token)paymentSessions.set(result.body.payment.token,key);return reply(res,result.status,result.body);}
  if((url.pathname==='/api/booking-payment/test-confirm'||url.pathname==='/api/booking-payment/status')){const input=req.method==='POST'?await readJson(req):{token:url.searchParams.get('token')};const paymentSession=controller.session(paymentSessions.get(input.token)||key);return reply(res,200,paymentSession.scenario==='payment-expired'?{ok:false,code:'expired',message:'This payment session expired. Choose your time again.'}:{ok:true,bookingId:'synthetic-booking',manageToken:'synthetic-secure-token',confirmationStatus:'requested',message:'Request sent.'});}
  if(url.pathname==='/fixture.js')return reply(res,200,bundle.js,'text/javascript');if(url.pathname==='/fixture.css')return reply(res,200,bundle.css,'text/css');
  if(url.pathname!=='/')return reply(res,404,{error:'No product API exposed by fixture'});
  if(!compile)return reply(res,503,{error:'Controller-only fixture'});
  bundle=await buildPublicBookingFixture();s.scenario=url.searchParams.get('scenario')||s.scenario;assert.ok(scenarios.includes(s.scenario));const data=structuredClone(syntheticData);
  if(url.searchParams.get('linked')==='1'){data.initialSelection.serviceId='gel';data.initialSelection.serviceIds=['gel'];data.initialSelection.staffMode='specific';data.initialSelection.staffId='tracy';data.initialSelection.startAt='2099-12-11T16:30:00.000Z';data.initialSelection.initialStep=3;data.slots=publicFixtureSlots({serviceIds:['gel'],date:data.initialSelection.date,staffId:'tracy'});}
  if(s.scenario.startsWith('payment'))data.bookingDeposit={enabled:true,mode:'fixed',value:20,checkout:'embedded',testMode:true};
  res.setHeader('content-security-policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'");
  return reply(res,200,`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Public booking · exact source synthetic QA</title><link rel="stylesheet" href="/fixture.css"></head><body style="margin:0" data-synthetic-source="${component}"><div id="root"></div><script>window.fixtureData=${safe(data)};</script><script src="/fixture.js"></script></body></html>`,'text/html');
 }catch(error){reply(res,500,{synthetic:true,error:error.message});}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});return{origin:'http://127.0.0.1:'+server.address().port,controller,bundle,close:async()=>{for(const key of ['guest',...[]])controller.release(key);server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
if(process.argv.includes('--serve')&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){const f=await startPublicBookingFixture({port:Number(process.argv.find(v=>v.startsWith('--port='))?.split('=')[1])||0});console.log(JSON.stringify({url:f.origin+'/?session=guest',controls:f.origin+'/__fixture/control-panel?session=guest',sourceRoot:root,componentSha256:f.bundle.componentSha256,synthetic:true}));for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>f.close().then(()=>process.exit(0)));}
