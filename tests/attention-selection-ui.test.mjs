import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

test('Actual Attention checkbox, snapshot selection, exact ticket navigation and separate Waiting reminder on phone/desktop',{timeout:90000},async()=>{
 const result=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
  import React from 'react';import{createRoot}from'react-dom/client';
  import{OwnerAttentionPanel}from'./app/staff/today/owner-attention-panel';
  import{OwnerWaitingReminders,OwnerWaitingReminder}from'./app/staff/today/owner-waiting-reminders';
  const salon='00000000-0000-4000-8000-000000000011',viewer='00000000-0000-4000-8000-000000000001',visit='00000000-0000-4000-8000-000000000021';
  const ticket='00000000-0000-4000-8000-000000000031',event='00000000-0000-4000-8000-000000000041';
  const snap=(amount)=>({service_total:amount,discount_amount:0,tax_rate:0,tip_amount:0,recorded_payment_total:amount,ticket_number:'1042',lines:[{service_name:'Manicure',staff_name:'Kim',service_total:amount}]});
  const rows=[{item_key:'event:'+event,kind:'ticket_change',business_date:'2026-12-01',occurred_at:'2026-12-01T16:42:00Z',label:'Ticket 1042 changed',detail:'Recorded values changed',target_href:'/pos-tickets/'+ticket,ignored:false,revision:'a'.repeat(32),facts:{eventId:event,ticketId:ticket,before:snap(30),after:snap(40),actor:'Anna',note:'Nhập sai giá',eventAction:'updated'}},{item_key:'discount:fixture',kind:'discount',business_date:'2026-12-01',occurred_at:'2026-12-01T17:00:00Z',label:'Ticket 1048 discount',detail:'Discount $0 → $10',target_href:'/pos-tickets/00000000-0000-4000-8000-000000000032',ignored:false,revision:'b'.repeat(32),facts:{ticketId:'00000000-0000-4000-8000-000000000032',before:{...snap(70),discount_amount:0,ticket_number:'1048'},after:{...snap(70),discount_amount:10,ticket_number:'1048'},actor:'Anna',note:'Customer request',eventAction:'updated'}}];
  window.targets=[];window.calls=[];let total=62,current=rows,ignored=false,restored=false,waitingIgnored=false;
  const summary=(history=false)=>({salonId:salon,viewerId:viewer,today:'2026-12-01',timezone:'America/Chicago',mode:history?'history':'active',total:history?(ignored||restored?61:0):total,items:history?(ignored||restored?rows.map(r=>({...r,ignored:!restored,acknowledged_at:'2026-12-01T18:00:00Z',restored_at:restored?'2026-12-01T18:01:00Z':null,operation_id:'00000000-0000-4000-8000-000000000061'})):[]):current});
  window.fetch=async(url,options)=>{const u=new URL(String(url),location.origin);const body=options?.body?JSON.parse(options.body):null;window.calls.push({url:u.pathname+u.search,body});
   if(!body){if(u.searchParams.get('mode')==='waiting')return Response.json({revisions:{[visit]:'c'.repeat(32)},ignored:waitingIgnored?[visit]:[],operations:waitingIgnored?{[visit]:'00000000-0000-4000-8000-000000000062'}:{}});return Response.json(summary(u.searchParams.get('mode')==='history'));}
   if(body.op==='selection')return Response.json({snapshotId:'00000000-0000-4000-8000-000000000051',count:total,cutoff:'2026-12-01T18:00:00Z'});
   if(body.op==='ignore-selection'&&window.reply)return Response.json(window.reply);
   if(body.op==='ignore-selection'){const amount=body.all?62-body.items.length:body.items.length;total=62-amount;current=body.all?rows.filter(r=>body.items.some(x=>x.key===r.item_key)):rows.filter(r=>!body.items.some(x=>x.key===r.item_key));ignored=true;restored=false;return Response.json({operationId:'00000000-0000-4000-8000-000000000061',ignoredCount:amount});}
   if(body.op==='ignore-waiting'){waitingIgnored=true;return Response.json({operationId:'00000000-0000-4000-8000-000000000062'});}
   if(body.op==='undo'){if(body.operationId.endsWith('62'))waitingIgnored=false;else{total=62;current=rows;ignored=false;restored=true;}return Response.json({restoredCount:1});}
   throw Error('Unexpected fixture API command');
  };
  createRoot(document.getElementById('root')).render(<main style={{maxWidth:740,margin:'auto',padding:16}}><div style={{display:'flex',justifyContent:'space-between',padding:'8px 0 18px'}}><strong>REYLUMI · Today</strong><span>King Nails · Owner</span></div><OwnerAttentionPanel salonId={salon} initialData={summary()}/><OwnerWaitingReminders salonId={salon}><section data-waiting-section style={{marginTop:24,padding:16,background:'white'}}><h2 style={{fontSize:17}}>Waiting · <span data-actual-queue-count>1</span></h2><OwnerWaitingReminder visitId={'visit:'+visit}><div style={{padding:'12px 0'}}><strong>Emily · Manicure</strong><div>Waiting 25 minutes · 10:45 AM</div></div></OwnerWaitingReminder></section></OwnerWaitingReminders><p style={{fontSize:12,color:'#71717a'}}>Local component QA · Synthetic data · No live actions</p></main>);
 `},bundle:true,write:false,outdir:'fixture-output',jsx:'automatic',plugins:[{name:'fixture-stubs',setup(b){b.onResolve({filter:/^next\/link$/},()=>({path:'link',namespace:'fixture'}));b.onResolve({filter:/^@\/components\/workspace-language$/},()=>({path:'language',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='link'?`import React from'react';export default function Link({href,children,...props}){return <a {...props} href={href} onClick={e=>{e.preventDefault();window.targets.push(href);}}>{children}</a>}`:`export function WorkspaceText({text}){return text??null}`,loader:'tsx',resolveDir:process.cwd()}));}}]});
 const js=result.outputFiles.find(x=>x.path.endsWith('.js')).text,css=result.outputFiles.find(x=>x.path.endsWith('.css')).text;
 const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','application/javascript');res.end(js);}else if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(css);}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#f7f8fb;font:14px/1.5 Arial,sans-serif}*{box-sizing:border-box}button,input,a{font:inherit}button{cursor:pointer}h2,p{margin:0}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const output='artifacts/notification-account-center';await mkdir(output,{recursive:true});const evidence=[];
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const url='http://127.0.0.1:'+server.address().port;
  await page.goto(url);await page.getByRole('checkbox').first().waitFor();await page.waitForFunction(()=>window.calls.some(c=>c.url.includes('mode=waiting')));
  const attention=page.locator('section').filter({has:page.getByRole('heading',{name:'Needs Attention 62',exact:true})}).first();
  assert.match(await page.locator('[data-owner-attention-item]').first().innerText(),/\$30.*\$40.*\+\$10/);
  assert.match(await page.locator('[data-owner-attention-item]').first().innerText(),/Anna.*Nhập sai giá/);
  await page.screenshot({path:output+'/attention-phone.png',fullPage:true});
  await attention.getByRole('checkbox').first().check();await attention.getByRole('button',{name:'Mark ignored (1)',exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.targets),[],'checkbox must never open ticket');
  await page.locator('[data-owner-attention-item]').first().getByRole('button').click();assert.equal(await page.getByRole('checkbox').first().isChecked(),false,'row toggles selection while selecting');
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.locator('[data-owner-attention-item]').first().getByRole('link').click();assert.equal((await page.evaluate(()=>window.targets))[0],'/pos-tickets/00000000-0000-4000-8000-000000000031?inputEvent=00000000-0000-4000-8000-000000000041');
  await page.getByRole('button',{name:'Select',exact:true}).click();await page.getByRole('button',{name:'Select all (62)',exact:true}).click();await page.getByRole('button',{name:'Mark ignored (62)',exact:true}).waitFor();
  await page.getByRole('checkbox').nth(1).uncheck();await page.getByRole('button',{name:'Mark ignored (61)',exact:true}).waitFor();
  await page.screenshot({path:output+'/attention-selected-phone.png',fullPage:true});
  await page.getByRole('button',{name:'Mark ignored (61)',exact:true}).click();await page.getByRole('heading',{name:'Needs Attention 1',exact:true}).waitFor();
  assert.equal(await page.locator('[data-actual-queue-count]').innerText(),'1');
  assert.ok((await page.evaluate(()=>window.calls)).some(c=>c.body?.op==='ignore-selection'&&c.body.all&&c.body.items.length===1),'Select all uses server snapshot plus explicit exclusions');
  await page.getByRole('button',{name:'History',exact:true}).click();await page.getByRole('heading',{name:'Attention history 61',exact:true}).waitFor();assert.equal(await page.getByRole('checkbox').count(),0,'history has no selection controls');
  assert.equal((await page.evaluate(()=>window.calls.filter(c=>c.url.includes('mode=history')))).length,1);
  await page.getByRole('button',{name:'Undo',exact:true}).click();await page.getByText('Restored · 1',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Back to active items',exact:true}).click();await page.getByRole('heading',{name:'Needs Attention 62',exact:true}).waitFor();
  for(const [ignoredCount,undone,expected,undo] of [[0,false,'No items ignored · 0/2',0],[1,false,'Some items ignored · 1/2',1],[2,true,'Already restored',0]]){
    await page.evaluate(({ignoredCount,undone})=>{window.reply={operationId:'00000000-0000-4000-8000-000000000061',ignoredCount,undone};},{ignoredCount,undone});
    await page.getByRole('checkbox').first().check();await page.getByRole('checkbox').last().check();
    await page.getByRole('button',{name:'Mark ignored (2)',exact:true}).click();
    await page.getByText(expected,{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Undo',exact:true}).count(),undo);
  }
  const waiting=page.locator('[data-waiting-section]');await waiting.getByRole('button',{name:'Ignore',exact:true}).click();await waiting.getByText('Reminder hidden').waitFor();assert.equal(await page.locator('[data-actual-queue-count]').innerText(),'1');
  await page.screenshot({path:output+'/waiting-ignored-phone.png',fullPage:true});
  await waiting.getByRole('button',{name:'Undo',exact:true}).click();await waiting.getByText('Emily · Manicure').waitFor();
  for(const width of [320,390,1024]){await page.setViewportSize({width,height:844});await page.goto(url);await page.getByRole('checkbox').first().waitFor();const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);assert.equal(overflow,false,'no overflow at '+width);if(width===1024)await page.screenshot({path:output+'/attention-desktop.png',fullPage:true});evidence.push({width,noOverflow:true});}
  assert.deepEqual(errors,[]);await writeFile(output+'/attention-browser-results.json',JSON.stringify({passed:true,checks:['checkbox does not open','row selects in selection mode','exact ticket/event route','all pages snapshot and exclusions','history','undo','Waiting independent and queue unchanged'],viewports:evidence,errors},null,2));
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
