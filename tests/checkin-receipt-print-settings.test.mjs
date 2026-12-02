import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const require = createRequire(import.meta.url);
const { receiptHtml } = require('../desktop/checkin-receipt.cjs');
const pureBundle = await build({ entryPoints:['lib/checkin-receipt-settings.ts'], bundle:true, write:false, format:'esm', platform:'node' });
const settings = await import('data:text/javascript;base64,'+Buffer.from(pureBundle.outputFiles[0].text).toString('base64'));
const defaults = settings.normalizeCheckinReceiptPrintSettings();
const receipt = { visitId:'11223344-5566-7788-9900-aabbccddeeff',queueNumber:7,businessDate:'2026-12-01',salonName:'Sample salon',customerName:'Sample customer',cells:[[1,1],[2,1]] };

test('receipt configuration defaults preserve the existing layout and strictly validate edits',()=>{
 assert.deepEqual(defaults,{enabled:true,paperWidth:80,footer:'Scan at the front desk to create your ticket.',showCustomerName:true});
 for(const input of [null,{}, {...defaults,paperWidth:'58'}, {...defaults,enabled:1}, {...defaults,footer:'x'.repeat(201)}, {...defaults,footer:'bad\u0000text'}, {...defaults,other:true}]) assert.throws(()=>settings.validateCheckinReceiptPrintSettings(input));
 assert.equal(settings.validateCheckinReceiptPrintSettings({...defaults,footer:'Thank you!\nSee you soon.'}).footer,'Thank you!\nSee you soon.');
 assert.match(settings.checkinReceiptPrintCss(58),/size:58mm/);
 assert.match(settings.checkinReceiptPrintCss(80),/size:80mm/);
 for (const width of [58,80]) {
  const css=settings.checkinReceiptPrintCss(width),content=Number(css.match(/svg\{[^}]*width:(\d+)mm/)[1]),padding=Number(css.match(/padding:(\d+)mm/)[1]);
  assert.ok(padding>=content/41*4,'quiet zone is at least four modules');
  assert.ok(content+2*padding<=width-10,'QR including quiet zone fits printable page width');
  assert.match(css,/body\{margin:0/);assert.match(css,/box-sizing:content-box/);
 }
});

test('desktop print honors width, plain-text footer and customer-name privacy while retaining queue and QR',()=>{
 const html=receiptHtml({...receipt,printSettings:{...defaults,paperWidth:58,footer:'<img src=x onerror=alert(1)>',showCustomerName:false}});
 assert.match(html,/size:58mm/); assert.match(html,/#7/); assert.match(html,/Check-in · 2026-12-01/);
 assert.match(html,/<svg/); assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);
 assert.doesNotMatch(html,/Sample customer|<img/);
 assert.match(receiptHtml(receipt),/size:80mm/,'legacy bridge payloads retain defaults');
 assert.throws(()=>receiptHtml({...receipt,printSettings:{...defaults,enabled:false}}),/turned off/);
});

const serverBundle=await build({stdin:{resolveDir:process.cwd(),contents:'export * from "./lib/checkin-receipt-settings-server";export * from "./lib/checkin-receipt-issue";',loader:'ts'},bundle:true,write:false,format:'cjs',platform:'node',plugins:[{name:'settings-fixture',setup(b){
 b.onResolve({filter:/^(server-only|@\/lib\/market-plugins)$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='server-only'?'':'export async function marketPluginContext(salonId){globalThis.state.authorized.push(salonId);if(salonId!=="owned-salon")throw Error("denied");return {client:globalThis.state.client,salonId}}'}));
}}]});
function fixture(){
 const state={authorized:[],calls:[],settings:{...defaults,enabled:false},readError:null,client:{
  from(table){const q={select(){return q},eq(key,value){state.calls.push({table,key,value});return q},async single(){return {data:{salon_id:'resolved-salon'}}},async maybeSingle(){return {data:{settings:state.settings},error:state.readError}}};return q},
  async rpc(name,args){state.calls.push({name,args});return {data:args.p_settings,error:null}},
 }};
 const module={exports:{}};vm.runInNewContext(serverBundle.outputFiles[0].text,{module,exports:module.exports,require,state});return {state,...module.exports};
}

test('owner settings bind explicit salon, reject other salons and invalid payloads before writes',async()=>{
 const f=fixture();
 await assert.rejects(f.loadCheckinReceiptPrintSettings('foreign-salon'),/denied/);
 await assert.rejects(f.saveCheckinReceiptPrintSettings('foreign-salon',defaults),/denied/);
 await assert.rejects(f.saveCheckinReceiptPrintSettings('owned-salon',{...defaults,paperWidth:99}));
 assert.equal(f.state.calls.length,0);
 await f.saveCheckinReceiptPrintSettings('owned-salon',{...defaults,paperWidth:58});
 assert.equal(f.state.calls[0].args.p_salon,'owned-salon');
 assert.equal(f.state.calls[0].name,'save_checkin_receipt_print_settings');
});

test('runtime calls configured issuance once, preserves Off, and falls back only while the wrapper is absent',async()=>{
 const f=fixture(),calls=[];let configured={data:{...receipt,printSettings:{...defaults,enabled:false}},error:null};
 const client={async rpc(name,args){calls.push({name,args});return name==='issue_checkin_receipt'?{data:receipt,error:null}:configured}};
 const issue=()=>f.issueCheckinReceiptWithSettings(client,'paired-display',receipt.visitId);
 const decorated=await issue();assert.equal(decorated.queueNumber,7);assert.equal(decorated.printSettings.enabled,false);
 assert.equal(calls.length,1);assert.equal(calls[0].name,'issue_configured_checkin_receipt');
 assert.deepEqual(JSON.parse(JSON.stringify(calls[0].args)),{p_token:'paired-display',p_visit:receipt.visitId});
 calls.length=0;configured={data:null,error:null};assert.equal(await issue(),null);assert.equal(calls.length,1);
 for(const error of [{code:'PGRST202'},{code:'42883',message:'function public.issue_configured_checkin_receipt(text, uuid) does not exist'}]){
  calls.length=0;configured={data:null,error};assert.equal((await issue()).printSettings.enabled,true);
  assert.deepEqual(calls.map(v=>v.name),['issue_configured_checkin_receipt','issue_checkin_receipt']);
 }
 for(const code of ['42501','500','PGRST205','42883']){
  calls.length=0;configured={data:null,error:{code}};await assert.rejects(issue(),/could not be prepared/);assert.equal(calls.length,1);
 }
 calls.length=0;configured={data:null,error:{code:'PGRST202'}};
 await assert.rejects(f.issueCheckinReceiptWithSettings(client,'paired-display',receipt.visitId,true),/could not be prepared/);
 assert.deepEqual(calls.map(v=>v.name),['read_configured_checkin_receipt'],'reprint never falls back to issuance');
});

test('real settings migration enforces owner authority, validates JSON and preserves independent salon settings',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table accounts(id uuid primary key,status text);
   create table locations(id uuid primary key,status text,account_id uuid references accounts(id),name text);create table users(id uuid primary key,status text);
   create table customers(id uuid primary key,location_id uuid,name text);
   create table pos_live_drafts(token text,status text,salon_id uuid);
   create table customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,status text,origin_metadata jsonb);
   create table checkin_receipts(visit_id uuid primary key,salon_id uuid references locations(id),business_date date,queue_number int);
   create table receipt_issuance_calls(id int);
   create function issue_checkin_receipt(token text,visit uuid) returns jsonb language plpgsql as $$begin
    if token='denied' then raise exception 'Invalid customer display';end if;
    insert into receipt_issuance_calls values(1);
    if token='inactive' then return null;end if;
    return jsonb_build_object('visitId',visit,'queueNumber',7);end$$;
   create function current_public_user_id() returns uuid language sql stable as $$select current_setting('test.user',true)::uuid$$;
   create function lifecycle_user_is_salon_owner(salon uuid,actor uuid,unused boolean) returns boolean language sql stable as $$select actor='00000000-0000-0000-0000-000000000001'::uuid and salon='00000000-0000-0000-0000-000000000011'::uuid$$;
   insert into accounts values('00000000-0000-0000-0000-000000000021','active');
   insert into locations values('00000000-0000-0000-0000-000000000011','active','00000000-0000-0000-0000-000000000021','Sample salon'),('00000000-0000-0000-0000-000000000012','active','00000000-0000-0000-0000-000000000021','Other salon');
   insert into checkin_receipts values('11223344-5566-7788-9900-aabbccddeeff','00000000-0000-0000-0000-000000000011','2026-12-01',7);
   insert into customers values('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000011','Sample customer');
   insert into pos_live_drafts values('valid','draft','00000000-0000-0000-0000-000000000011');
   insert into customer_visits values('11223344-5566-7788-9900-aabbccddeeff','00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000031','in_service','{"token":"valid"}');
   insert into users values('00000000-0000-0000-0000-000000000001','active'),('00000000-0000-0000-0000-000000000002','active');
   grant select on accounts,locations,users to authenticated;
   select set_config('test.user','00000000-0000-0000-0000-000000000001',false);`);
  await db.exec(await readFile('supabase/migrations/20261201000001_checkin_receipt_print_settings.sql','utf8'));
  const save=(salon,value)=>db.query('select save_checkin_receipt_print_settings($1,$2::jsonb) as settings',[salon,JSON.stringify(value)]);
  const salon='00000000-0000-0000-0000-000000000011';
  await db.exec('set role authenticated');
  await assert.rejects(db.query('insert into checkin_receipt_print_settings values($1,$2::jsonb,now())',[salon,JSON.stringify(defaults)]),/permission denied/);
  await assert.rejects(save('00000000-0000-0000-0000-000000000012',defaults),/owner access/);
  for(const value of [null,{}, {...defaults,paperWidth:'58'}, {...defaults,footer:'x'.repeat(201)}, {...defaults,enabled:'true'}])await assert.rejects(save(salon,value));
  await save(salon,{...defaults,enabled:false,paperWidth:58});
  const saved=await db.query('select settings from checkin_receipt_print_settings');assert.equal(saved.rows.length,1);assert.equal(saved.rows[0].settings.enabled,false);
  await db.exec("select set_config('test.user','00000000-0000-0000-0000-000000000002',false)");
  assert.equal((await db.query('select * from checkin_receipt_print_settings')).rows.length,0);
  await assert.rejects(save(salon,defaults),/owner access/);
  await db.exec('reset role;set role anon');await assert.rejects(save(salon,defaults),/permission denied/);
  const configured=(token)=>db.query('select issue_configured_checkin_receipt($1,$2) as receipt',[token,receipt.visitId]);
  await assert.rejects(configured('denied'),/Invalid customer display/);
  assert.equal((await configured('inactive')).rows[0].receipt,null);
  const issued=(await configured('valid')).rows[0].receipt;
  assert.equal(issued.queueNumber,7);assert.equal(issued.printSettings.enabled,false);assert.equal(issued.printSettings.paperWidth,58);
  const readExisting=(token='valid',visit=receipt.visitId)=>db.query('select read_configured_checkin_receipt($1,$2) as receipt',[token,visit]);
  const existing=(await readExisting()).rows[0].receipt;
  assert.equal(existing.queueNumber,7);assert.equal(existing.visitId,receipt.visitId);assert.equal(existing.customerName,'Sample customer');assert.equal(existing.printSettings.enabled,false);
  await assert.rejects(readExisting('wrong-bearer'),/does not belong/);
  await assert.rejects(readExisting('valid','00000000-0000-0000-0000-000000000099'),/does not belong/);
  await db.exec('reset role');assert.equal((await db.query('select count(*)::int as n from receipt_issuance_calls')).rows[0].n,2,'one original call for each successful wrapper, no duplicate issuance');
  await db.exec("update customer_visits set origin_metadata='{}';set role anon");await assert.rejects(readExisting(),/does not belong/);
  await db.exec("reset role;update customer_visits set origin_metadata='{\"token\":\"valid\"}';update pos_live_drafts set status='closed';set role anon");await assert.rejects(readExisting(),/does not belong/);
  await db.exec('reset role');
  await db.exec("select set_config('test.user','00000000-0000-0000-0000-000000000001',false);update accounts set status='closed';set role authenticated");
  assert.equal((await db.query('select * from checkin_receipt_print_settings')).rows.length,0,'inactive account cannot read settings');
  await assert.rejects(save(salon,defaults),/owner access/);
 }finally{await db.close();}
});
