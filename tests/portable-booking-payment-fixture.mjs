import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import path from 'node:path';
const root=process.cwd(),component='app/pos/portable/book/portable-book-workspace.tsx';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const synthetic={id:id(10),customerName:'Held customer',customerPhone:'4145550101',startAt:'2099-12-11T15:00:00Z',endAt:'2099-12-11T15:35:00Z',serviceIds:[id(1)],serviceNames:['Gel manicure'],staffName:'Linh',status:'pending'};
const payment={paymentRequired:true,bookingId:id(10),checkoutUrl:'https://example.test/booking-payment/synthetic',expiresAt:'2099-12-11T14:00:00Z',message:'Appointment held while the customer completes payment. Share the secure checkout link with the customer.'};
export async function startPortableBookingPaymentFixture(){
  const entry=`
    import React from'react';import{createRoot}from'react-dom/client';import{PortableBookWorkspace}from'./${component}';
    const c=window.__config;const session=new URLSearchParams(location.search).get('session')||'default';
    const request=async(kind,input)=>{const r=await fetch('/__fixture/action?session='+encodeURIComponent(session),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind,input})});return r.json();};
    const action=input=>request('create',input),paymentLinkAction=bookingId=>request('payment-link',{bookingId}),manageAction=input=>request('manage',input);
    const slotsAction=async()=>[{startAt:'2099-12-11T15:00:00Z',endAt:'2099-12-11T15:35:00Z',label:'09:00',staffName:'Linh',lines:[{serviceId:'${id(1)}',serviceName:'Gel manicure',staffId:'${id(2)}',staffName:'Linh',startAt:'2099-12-11T15:00:00Z',endAt:'2099-12-11T15:35:00Z',price:40}]}];
    const data={date:'2099-12-11',timezone:'America/Chicago',salonName:'Synthetic salon',appointments:c.existing?[${JSON.stringify(synthetic)}]:[],canCreate:!c.cancelOnly,canCancel:true,canCreateTicket:true,setupMessage:null,
      services:[{id:'${id(1)}',name:'Gel manicure',duration_minutes:30,base_price:40,category:'Nails',is_active:true}],staff:[{id:'${id(2)}',display_name:'Linh',is_active:true}],staffServiceAssignments:[{serviceId:'${id(1)}',staffId:'${id(2)}',from:null,through:null}],bookingPolicy:{sameDayBookingEnabled:false,minimumLeadTimeMinutes:99999,maximumAdvanceWindowDays:0,slotIntervalMinutes:15,manualDepositRequired:c.required,autoAssignEnabled:true}};
    createRoot(document.getElementById('root')).render(<PortableBookWorkspace data={data} action={action} paymentLinkAction={paymentLinkAction} manageAction={manageAction} slotsAction={slotsAction}/>);
  `;
  const built=await build({absWorkingDir:root,stdin:{contents:entry,resolveDir:root,sourcefile:'portable-payment-fixture.tsx',loader:'tsx'},bundle:true,write:false,outdir:'fixture-output',format:'iife',jsx:'automatic',metafile:true,define:{'process.env.NODE_ENV':'"development"'},plugins:[{name:'portable-state-boundaries',setup(builder){
    builder.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'portable-fixture'}));
    builder.onResolve({filter:/^@\/app\/pos\/portable\/portable-workspace-state$/},()=>({path:'workspace',namespace:'portable-fixture'}));
    builder.onResolve({filter:/^@\/lib\/portable-operations$/},()=>({path:'operations',namespace:'portable-fixture'}));
    builder.onResolve({filter:/^@\/lib\/pos-workspace-sync$/},()=>({path:'sync',namespace:'portable-fixture'}));
    builder.onLoad({filter:/.*/,namespace:'portable-fixture'},({path})=>({loader:'js',contents:path==='navigation'?`export const usePathname=()=>'/pos/portable/book';export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({refresh(){}});`:path==='workspace'?`export const usePortableWorkspaceState=()=>window.__config.offline?{offlineEnabled:true,scope:'local-qa'}:null;`:path==='operations'?`export const PORTABLE_OPERATIONS_CHANGED='local-operations-changed';export async function listPortableOperations(){return[];}export async function savePortableOperation(scope,kind,payload){await fetch('/__fixture/action?session='+encodeURIComponent(new URLSearchParams(location.search).get('session')||'default'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind:'enqueue',input:{scope,kind,payload}})});return{payload};}`:`export function subscribePosChanges(){return()=>{};}`}));
    builder.onResolve({filter:/^next(?:\/|$)|^server-only$/},args=>{throw Error('Unexpected server runtime entered fixture: '+args.path);});
    builder.onLoad({filter:/\.tsx?$/},args=>{if(/^\s*['"]use server['"]/.test(readFileSync(args.path,'utf8')))throw Error('Server action entered fixture');});
  }}]});
  const inputs=Object.keys(built.metafile.inputs).map(file=>file.replaceAll('\\','/'));assert.ok(inputs.includes(component));assert.ok(inputs.includes('app/pos/portable/book/booking-editor.tsx'));assert.ok(inputs.includes('app/pos/portable/book/booking.module.css'));
  const globals=await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:path.join(root,'app/globals.css')});
  const js=built.outputFiles.find(file=>file.path.endsWith('.js')).text,css=globals.css+'\n'+built.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n');
  const sessions=new Map();const state=key=>{if(!sessions.has(key))sessions.set(key,{calls:[],failOnce:false,required:true,pending:[]});return sessions.get(key);};
  const reply=(response,status,value,type='application/json')=>{response.writeHead(status,{'content-type':type,'cache-control':'no-store'});response.end(type==='application/json'?JSON.stringify(value):value);};
  const server=createServer(async(request,response)=>{try{
    const url=new URL(request.url,'http://127.0.0.1'),session=url.searchParams.get('session')||'default',s=state(session);
    if(url.pathname==='/__fixture/status')return reply(response,200,{synthetic:true,calls:s.calls,inputs});
    if(url.pathname==='/__fixture/action'){
      let raw='';for await(const chunk of request)raw+=chunk;const call=JSON.parse(raw);s.calls.push(call);
      if(call.kind==='create'&&s.failOnce){s.failOnce=false;return reply(response,200,{ok:false,error:'Synthetic retryable connection failure.'});}
      if(call.kind==='create')return reply(response,200,{ok:true,data:s.required?payment:{...synthetic,id:id(11),customerName:call.input.customerName,status:'confirmed'}});
      if(call.kind==='payment-link')return reply(response,200,{ok:true,data:payment});
      if(call.kind==='manage')return reply(response,200,{ok:true,data:synthetic});
      return reply(response,200,{ok:true});
    }
    if(url.pathname==='/fixture.js')return reply(response,200,js,'application/javascript');
    if(url.pathname==='/fixture.css')return reply(response,200,css,'text/css');
    if(url.pathname!=='/')return reply(response,404,{message:'Synthetic fixture only'});
    const config={offline:url.searchParams.get('offline')==='1',required:url.searchParams.get('required')!=='0',existing:url.searchParams.get('existing')==='1',cancelOnly:url.searchParams.get('cancelOnly')==='1'};s.required=config.required;s.failOnce=url.searchParams.get('failOnce')==='1';
    return reply(response,200,`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>html,body,#root{height:100%;margin:0}body{font-family:system-ui}#fixture-note{height:76px;padding:12px;background:#163b3e;color:white;font-size:13px;box-sizing:border-box}#root{height:calc(100% - 76px)}</style></head><body><header id="fixture-note">SYNTHETIC SOURCE QA · LOCAL WRITES ONLY</header><div id="root"></div><script>window.__config=${JSON.stringify(config)};</script><script src="/fixture.js"></script></body></html>`,'text/html');
  }catch(error){reply(response,500,{message:error.message});}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return{origin:`http://127.0.0.1:${server.address().port}`,async close(){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
