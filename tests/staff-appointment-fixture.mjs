import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

export const sourceRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const component='app/staff/appointments/staff-create-appointment.tsx';
const customerComponent='app/staff/appointments/staff-customer-fields.tsx';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
export const ids={salon:id(1),self:id(2),colleague:id(3),gel:id(4),pedi:id(5),long:id(6),customer:id(7)};
export const scenarios=['success','conflict-once','availability-error','empty','delay-availability','delay-save','network','payment-required','disabled'];
const json=value=>JSON.stringify(value).replace(/</g,'\\u003c');

export async function buildStaffAppointmentFixture(){
  const entry=`
    import React from 'react';import{createRoot}from'react-dom/client';
    import{StaffCreateAppointment,StaffCreationPermission}from'./${component}';
    import{StaffCustomerContactPrivacy}from'./components/staff-customer-contact-privacy';
    import{StaffAppointmentActions}from'./app/staff/appointments/staff-appointment-payment-link';
    const session=new URLSearchParams(location.search).get('session')||'default';
    const realFetch=window.fetch.bind(window);window.fetch=(input,options)=>{
      const url=new URL(typeof input==='string'?input:input.url,location.href);
      if(url.origin!==location.origin)throw Error('This source fixture cannot contact external services');
      if(['/api/staff/create-appointment','/api/staff/customer-contact-policy'].includes(url.pathname))url.searchParams.set('session',session);
      return realFetch(url.href,options);
    };
    function App(){return <main data-staff-appointments-surface='staff' className='staff-appointments-page'>
      <div className='fixture-workspace'><h1>King Nails · Staff schedule</h1><p>Synthetic customer records · Local API boundary only</p>
      <StaffCustomerContactPrivacy salonId='${ids.salon}' scope={'fixture-staff:'+session}><StaffCreateAppointment salonId='${ids.salon}' date='2026-12-11'/></StaffCustomerContactPrivacy></div>
      {new URLSearchParams(location.search).get('recover')==='1'?<section className='fixture-workspace' aria-label='Existing pending appointment'><h2>Pending appointment</h2><StaffAppointmentActions appointment={{salonId:'${ids.salon}',bookingId:'${id(500)}',paymentStatus:'pending',status:'pending',confirmationStatus:'requested',noShowEligible:true,lineStatus:'scheduled',ticketId:null}}/></section>:null}
      {new URLSearchParams(location.search).get('permission')==='1'?<StaffCreationPermission salonId='${ids.salon}'/>:null}
    </main>;}createRoot(document.getElementById('staff-root')).render(<App/>);
  `;
  const bundled=await build({absWorkingDir:sourceRoot,stdin:{contents:entry,sourcefile:'staff-fixture-entry.tsx',resolveDir:sourceRoot,loader:'tsx'},bundle:true,write:false,outdir:'fixture-output',format:'iife',jsx:'automatic',metafile:true,define:{'process.env':'{}','process.env.NODE_ENV':'"development"'},plugins:[{name:'isolated-navigation-boundary',setup(builder){
    builder.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'staff-fixture'}));
    builder.onLoad({filter:/.*/,namespace:'staff-fixture'},()=>({loader:'js',contents:`
      export const usePathname=()=>'/staff/appointments';export const useSearchParams=()=>new URLSearchParams(location.search);
      export const useRouter=()=>({refresh(){fetch('/__fixture/event?session='+encodeURIComponent(new URLSearchParams(location.search).get('session')||'default'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind:'refreshed'})});},push(){throw Error('Unexpected navigation');},replace(){throw Error('Unexpected navigation');},back(){throw Error('Unexpected navigation');},prefetch(){}});
    `}));
    builder.onResolve({filter:/^next(?:\/|$)|^server-only$/},args=>{throw Error('Server runtime entered staff fixture: '+args.path);});
    builder.onLoad({filter:/\.tsx?$/},args=>{if(/^\s*['"]use server['"]/.test(readFileSync(args.path,'utf8')))throw Error('Server action entered staff fixture');});
  }}]});
  const inputs=Object.keys(bundled.metafile.inputs).map(file=>file.replaceAll('\\','/'));
  assert.ok(inputs.includes(component));assert.ok(inputs.includes(customerComponent));
  assert.ok(inputs.includes('components/use-overlay-viewport.ts'));assert.ok(inputs.includes('components/overlay-dismissal.tsx'));
  assert.ok(!inputs.some(file=>/supabase\/.*(?:server|service)|(?:^|\/)node_modules\/next\//.test(file)));
  const globals=await postcss([tailwind()]).process(readFileSync(path.join(sourceRoot,'app/globals.css'),'utf8'),{from:path.join(sourceRoot,'app/globals.css')});
  const js=bundled.outputFiles.find(file=>file.path.endsWith('.js')).text;
  const css=globals.css+'\n'+bundled.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n');
  const hash=file=>createHash('sha256').update(readFileSync(path.join(sourceRoot,file))).digest('hex');
  return {js,css,provenance:{sourceRoot,synthetic:true,component,componentSha256:hash(component),customerSha256:hash(customerComponent),cssSha256:createHash('sha256').update(css).digest('hex'),inputs}};
}

export function createStaffFixtureController(){
  const sessions=new Map();
  const session=key=>{if(!sessions.has(key))sessions.set(key,{scenario:'success',contactVisible:false,requests:[],events:[],pending:[],created:new Map(),saveCount:0});return sessions.get(key);};
  const control=(key,scenario)=>{assert.ok(scenarios.includes(scenario));session(key).scenario=scenario;};
  const snapshot=key=>{const s=session(key);return{synthetic:true,scenario:s.scenario,contactVisible:s.contactVisible,requests:s.requests,events:s.events,pending:s.pending.length,created:s.created.size};};
  const release=key=>{const s=session(key),pending=s.pending.splice(0);for(const resolve of pending)resolve();return pending.length;};
  function catalog(key){
    const s=session(key);return{enabled:s.scenario!=='disabled',staffId:ids.self,timezone:'America/Chicago',slotIntervalMinutes:5,customerContactVisible:s.contactVisible,
      services:[{id:ids.gel,name:'Gel manicure',price:40,minutes:45},{id:ids.pedi,name:'Classic pedicure',price:35,minutes:30},{id:ids.long,name:'Detailed seasonal nail art with extended design consultation',price:25,minutes:20}],
      staff:[{id:ids.self,name:'Linh'},{id:ids.colleague,name:'Tracy Nguyen with a longer professional display name'}],
      assignments:[{staffId:ids.self,serviceId:ids.gel},{staffId:ids.self,serviceId:ids.pedi},{staffId:ids.self,serviceId:ids.long},{staffId:ids.colleague,serviceId:ids.pedi}]};
  }
  async function post(key,input){
    const s=session(key);s.requests.push({kind:input.action,input:structuredClone(input),scenario:s.scenario});
    if(input.action==='payment-link'){
      if(s.scenario==='network')return{status:503,body:{message:'The payment link could not load. Please retry.'}};
      if(s.scenario==='empty')return{status:200,body:{paymentRequired:true,checkoutUrl:null,message:'No active staff-created payment link is available. Ask the appointment creator or salon owner for help.'}};
      return{status:200,body:{paymentRequired:true,checkoutUrl:'/booking-payment/synthetic-customer',expiresAt:'2099-12-11T12:00:00Z',message:'This appointment is waiting for customer payment.'}};
    }
    if(input.action==='permission')return{status:200,body:{enabled:input.enabled}};
    if(input.action==='customers')return{status:200,body:input.query.replace(/\D/g,'')==='4145550182'||s.contactVisible&&/mai/i.test(input.query)?[{id:ids.customer,name:'Mai Nguyen',phone:s.contactVisible?'4145550182':null}]:[]};
    if(input.action==='availability'){
      if(s.scenario==='delay-availability')await new Promise(resolve=>s.pending.push(resolve));
      if(s.scenario==='availability-error')return{status:503,body:{message:'Available times could not load. Please retry.'}};
      const slots=[];const minutes=input.serviceIds.reduce((total,service)=>total+(catalog(key).services.find(row=>row.id===service)?.minutes||0)+5,0);
      if(s.scenario!=='empty')for(let clock=9*60;clock+minutes<=18*60;clock+=5){
        if(clock>=12*60&&clock<13*60)continue;
        const local=`${input.date}T${String(Math.floor(clock/60)).padStart(2,'0')}:${String(clock%60).padStart(2,'0')}`;
        const start=new Date(`${input.date}T00:00:00Z`);start.setUTCMinutes(clock+360);
        slots.push({startLocal:local,startAt:start.toISOString(),endAt:new Date(start.getTime()+minutes*60000).toISOString(),lines:[]});
      }
      return{status:200,body:{timezone:'America/Chicago',checkedAt:new Date().toISOString(),slots}};
    }
    if(input.action!=='create')return{status:400,body:{message:'Unknown local action'}};
    s.saveCount++;
    if(s.scenario==='delay-save')await new Promise(resolve=>s.pending.push(resolve));
    if(s.scenario==='network')return{status:503,body:{message:'Synthetic connection interrupted. Please retry.'}};
    if(s.scenario==='conflict-once'&&s.saveCount===1)return{status:409,body:{message:'This time is unavailable. Choose another time or professional.'}};
    if(s.scenario==='disabled')return{status:403,body:{message:'The salon owner has turned off staff appointment creation.'}};
    if(s.scenario==='payment-required')return{status:200,body:{paymentRequired:true,bookingId:id(500),checkoutUrl:'/booking-payment/synthetic-customer',message:'Waiting for the customer to complete payment. This appointment is not confirmed yet.'}};
    if(!input.appointment?.name||!input.appointment?.phone)return{status:400,body:{message:'Enter customer name and phone'}};
    if(!s.created.has(input.appointment.key))s.created.set(input.appointment.key,id(500+s.created.size));
    return{status:200,body:{ok:true,bookingId:s.created.get(input.appointment.key),assignedToSelf:input.appointment.staffId===ids.self}};
  }
  return{session,control,snapshot,release,catalog,post,releaseAll(){for(const key of sessions.keys())release(key);}};
}
async function body(request){let text='';for await(const chunk of request){text+=chunk;if(text.length>65536)throw Error('Local request too large');}return JSON.parse(text||'{}');}
function reply(response,status,value,type='application/json; charset=utf-8'){response.writeHead(status,{'content-type':type,'cache-control':'no-store','x-reylumi-fixture':'staff-appointment-synthetic'});response.end(type.startsWith('application/json')?JSON.stringify(value):value);}
export async function startStaffAppointmentFixture({port=0,compile=true}={}){
  const controller=createStaffFixtureController();let bundle=compile?await buildStaffAppointmentFixture():null;
  const server=createServer(async(request,response)=>{try{
    const url=new URL(request.url,'http://127.0.0.1'),key=url.searchParams.get('session')||'default';
    if(url.pathname==='/__fixture/status')return reply(response,200,{...bundle?.provenance,...controller.snapshot(key)});
    if(url.pathname==='/__fixture/control'&&request.method==='POST'){controller.control(key,(await body(request)).scenario);return reply(response,200,controller.snapshot(key));}
    if(url.pathname==='/__fixture/release'&&request.method==='POST')return reply(response,200,{released:controller.release(key)});
    if(url.pathname==='/__fixture/event'&&request.method==='POST'){controller.session(key).events.push(await body(request));return reply(response,200,{ok:true});}
    if(url.pathname==='/api/staff/customer-contact-policy')return reply(response,200,{salonId:ids.salon,scope:url.searchParams.get('expectedScope'),visible:controller.session(key).contactVisible,revision:1});
    if(url.pathname==='/api/staff/create-appointment'){
      if(request.method==='GET')return reply(response,200,controller.catalog(key));
      const result=await controller.post(key,await body(request));return reply(response,result.status,result.body);
    }
    if(url.pathname==='/fixture.js'&&bundle)return reply(response,200,bundle.js,'application/javascript; charset=utf-8');
    if(url.pathname==='/fixture.css'&&bundle)return reply(response,200,bundle.css,'text/css; charset=utf-8');
    if(url.pathname==='/booking-payment/synthetic-customer')return reply(response,200,'<h1>Synthetic payment handoff</h1><p>No payment provider or actual booking was contacted.</p>','text/html; charset=utf-8');
    if(url.pathname!=='/')return reply(response,404,{message:'Not a local fixture endpoint'});
    if(!compile)return reply(response,503,{message:'Controller-only: no product UI'});
    bundle=await buildStaffAppointmentFixture();controller.control(key,url.searchParams.get('scenario')||'success');controller.session(key).contactVisible=url.searchParams.get('contacts')==='1';
    const controls=`<label>Local result <select id="scenario">${scenarios.map(s=>`<option${controller.session(key).scenario===s?' selected':''}>${s}</option>`).join('')}</select></label><button id="release">Release held request</button><output id="control-status"></output>`;
    response.setHeader('content-security-policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'");
    return reply(response,200,`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Staff booking · synthetic source QA</title><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#f3f4f5}.fixture-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:12px;padding:12px;font:13px/1.5 system-ui;background:#163b3e;color:white}.fixture-toolbar button,.fixture-toolbar select{background:white;color:#17252a;min-height:44px;padding:8px}.fixture-workspace{padding:24px;font:15px/1.5 system-ui}.fixture-workspace h1{font-size:21px}</style></head><body><header class="fixture-toolbar"><strong>SYNTHETIC QA · LOCAL WRITES ONLY</strong>${controls}</header><div id="staff-root"></div><script>window.__staffFixtureProvenance=${json(bundle.provenance)};const session=${json(key)};document.getElementById('scenario').onchange=async e=>{await fetch('/__fixture/control?session='+encodeURIComponent(session),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:e.target.value})});document.getElementById('control-status').textContent='Local result changed';};document.getElementById('release').onclick=async()=>{const r=await fetch('/__fixture/release?session='+encodeURIComponent(session),{method:'POST'});document.getElementById('control-status').textContent='Released '+(await r.json()).released;};</script><script src="/fixture.js"></script></body></html>`,'text/html; charset=utf-8');
  }catch(error){reply(response,500,{message:error.message,synthetic:true});}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return{origin:`http://127.0.0.1:${server.address().port}`,controller,provenance:bundle?.provenance,async close(){controller.releaseAll();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
if(process.argv.includes('--serve')&&process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  const port=Number(process.argv.find(arg=>arg.startsWith('--port='))?.split('=')[1]||0);const fixture=await startStaffAppointmentFixture({port});
  console.log(JSON.stringify({url:fixture.origin+'/?session=staff-cua',status:fixture.origin+'/__fixture/status?session=staff-cua',sourceRoot,synthetic:true}));
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>fixture.close().then(()=>process.exit(0)));
}
