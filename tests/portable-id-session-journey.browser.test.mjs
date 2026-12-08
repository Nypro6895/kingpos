import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';
import {workstationBrowserServer} from './helpers/portable-workstation-browser.mjs';

const browserPath=process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
async function call(page,input,role,expected,expectedStaff){return page.evaluate(async({input,role,expected,expectedStaff})=>{try{return{status:200,data:await window.fixture.request(input,role,expected,expectedStaff)}}catch(error){return{status:error.status??500,error:error.message}}},{input,role,expected,expectedStaff});}
async function bind(f,original,admission){
 const writerSecret=original.writerSecret??original.secret;
 const actor={...original.actor,deviceId:admission.device_id,credentialHash:f.hash(writerSecret),enrollmentGeneration:admission.enrollment_generation};
 const station=await f.command('select',actor,{workstationId:original.station.id});assert.ok(!station.error,station.error);
 return{...original,admission,device:admission.device_id,writerSecret,actor,station};
}
async function acceptance(run,{customerJourney=false}={}){
 const f=await pairFlowFixture();let server,browser;
 try{
  const created=await f.manage('create',null,'journey-front','0012');const key=created.pairs.find(p=>p.accessId==='journey-front').id;
  const initial=await f.openPOS('journey-front','0012');assert.ok(initial.admission.key_id);
  server=await workstationBrowserServer(f,{modern:true,staffSession:initial,customerJourney});
  browser=await chromium.launch({executablePath:browserPath,headless:true});
  const staffContext=await browser.newContext(),customerContext=await browser.newContext(),errors=[];
  for(const context of [staffContext,customerContext]){await context.route('**/*',route=>new URL(route.request().url()).origin===server.origin?route.continue():route.abort('blockedbyclient'));context.on('page',page=>{page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));});}
  await staffContext.addCookies(server.staffCookies());const staff=await staffContext.newPage(),customer=await customerContext.newPage();await Promise.all([staff.goto(server.origin),customer.goto(server.origin)]);
  const pairing={action:'pairCredentials',clientProtocol:3,accessId:'journey-front',passcode:'0012',requestId:randomUUID(),secret:'b'.repeat(64)};
  const counts=async()=>({connections:(await f.db.query('select count(*) as n from portable_customer_connections')).rows[0].n,receipts:(await f.db.query('select count(*) as n from portable_pair_credential_receipts')).rows[0].n});
  const beforeUnsupported=await counts();
  for(const action of ['pairCredentials','pair']){
   const unsupported=await customer.evaluate(async input=>{const response=await fetch('/api/pos/workstation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});return{status:response.status,data:await response.json()};},{...pairing,action,code:'12345678',clientProtocol:2});
   assert.equal(unsupported.status,426);assert.match(unsupported.data.error,/No new session/);assert.deepEqual(await counts(),beforeUnsupported,'an incompatible cached client cannot occupy the Customer slot');
  }
  assert.equal((await customerContext.cookies()).some(c=>c.name==='reylumi-customer-workstation'),false);
  const paired=await call(customer,pairing);assert.equal(paired.status,200,paired.error);assert.equal(paired.data.role,'customer');
  const expected={workstationId:paired.data.current.id,generation:paired.data.current.generation};
  const privateToken=(await f.db.query('select token from pos_live_drafts where id=$1',[server.staffSession.station.draft_id])).rows[0].token;assert.ok(!JSON.stringify(paired.data).includes(privateToken),'paired response never exposes the private bearer');
  assert.ok((await customerContext.cookies()).some(c=>c.name==='reylumi-customer-workstation'&&c.httpOnly));
  await run({f,key,server,browser,staffContext,customerContext,staff,customer,expected,pairing,initial:server.staffSession});assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();if(server)await server.close();await f.close();}
}

test('modern real API/SQL journey keeps pairing and durable tips, enforces Owner-only session controls, and permits clean re-login',{timeout:60000},async()=>acceptance(async env=>{
 const{f,key,server,staffContext,staff,customer,expected,initial}=env;
 const initialStaff={keyId:initial.admission.key_id,generation:initial.admission.enrollment_generation};
 const read=await call(staff,undefined,'staff');assert.equal(read.status,200,read.error);assert.equal(read.data.current.id,initial.station.id);assert.deepEqual(read.data.idSession,initialStaff);
 const occupied=await f.enroll('journey-front','0012',f.id(901),'c'.repeat(64));assert.ok(occupied.error);assert.equal(occupied.key_id,undefined,'knowing the PIN cannot replace an occupied POS session');
 for(const action of ['logout','code','unpair','removeCustomer','handover'])assert.equal((await call(action==='unpair'?customer:staff,{action},undefined,expected)).status,403,action);
 assert.equal((await call(customer,{action:'customerAdmission'})).status,426,'cached customer posts must update to the session snapshot protocol');
 assert.equal((await call(staff,{action:'heartbeat',dirty:false,pending:false,cartId:'cached',revision:'cached'})).status,426,'cached staff posts must update to the session snapshot protocol');
 await staff.evaluate(()=>window.fixture.startStaff());await customer.evaluate(id=>window.fixture.startCustomer(id),initial.station.id);
 await customer.waitForFunction(()=>window.fixture.preview()?.payload.subtotal===30);
 assert.equal(await customer.evaluate(()=>window.fixture.tip(5)),true);
 await staff.waitForFunction(()=>JSON.parse(localStorage.getItem('fixture-durable-cart')).payload.total===35);
 const durable=await staff.evaluate(()=>JSON.parse(localStorage.getItem('fixture-durable-cart')));assert.equal(durable.payload.subtotal,30);assert.equal(durable.payload.tip,5);assert.equal(durable.payload.total,35);
 const originalDraft=(await f.db.query('select id,status from pos_live_drafts where id=$1',[initial.station.draft_id])).rows[0];
 const logoutRequest=randomUUID();const signedOut=await f.manage('signout',key,null,null,f.id(1),logoutRequest);assert.ok(!signedOut.error,signedOut.error);
 assert.equal((await call(staff,{action:'heartbeat',expectedStaff:initialStaff,dirty:false,pending:false,cartId:'old',revision:'old'})).status,401);
 assert.equal((await call(customer,undefined,'customer',expected)).status,401);
 await staff.evaluate(()=>window.fixture.close());await customer.evaluate(()=>window.fixture.close());
 const samePin=await f.enroll('journey-front','0012',initial.device,initial.secret);assert.ok(samePin.key_id);const resumed=await bind(f,initial,samePin);await staffContext.addCookies(server.staffCookies(resumed.device,resumed));assert.equal((await call(staff,undefined,'staff')).data.current.id,initial.station.id);
 assert.equal((await call(staff,undefined,'staff',undefined,initialStaff)).status,401,'old staff GET snapshot cannot adopt the fresh shared cookie');
 const framesBeforeStale=server.frames.length;
 const stalePreview=await call(staff,{action:'preview',expectedStaff:initialStaff,payload:{cartId:'old-view',revision:'old-view',payload:{customer:null,staffLines:[],subtotal:0,totalBeforeTip:0,tax:0,discount:0,tip:0,total:0}}});assert.equal(stalePreview.status,401,'old document snapshot cannot publish through the browser new cookie');assert.equal(server.frames.length,framesBeforeStale,'stale view emits no new receipt frames');
 const replay=await f.manage('signout',key,null,null,f.id(1),logoutRequest);assert.equal(replay.replayed,true);assert.ok((await call(staff,undefined,'staff')).data.current,'lost-response signout retry does not revoke the newer login');
 const pinRequest=randomUUID(),pinChange=await f.manage('passcode',key,null,'0042',f.id(1),pinRequest);assert.ok(!pinChange.error,pinChange.error);assert.equal((await call(staff,{action:'heartbeat',expectedStaff:initialStaff,dirty:false,pending:false,cartId:'old',revision:'old'})).status,401);
 assert.equal((await f.enroll('journey-front','0012',f.id(902),'d'.repeat(64))).status,401,'old known PIN is unusable after genuine PIN rotation');
 const admitted=await f.enroll('journey-front','0042',initial.device,initial.secret);assert.ok(admitted.key_id);const rotated=await bind(f,resumed,admitted);await staffContext.addCookies(server.staffCookies(rotated.device,rotated));assert.equal((await call(staff,undefined,'staff')).data.current.id,initial.station.id);
 assert.equal((await f.manage('passcode',key,null,'0042',f.id(1),pinRequest)).replayed,true);assert.ok((await call(staff,undefined,'staff')).data.current);
 assert.equal((await call(customer,undefined,'customer',expected)).status,401,'old Customer cookie cannot silently recover when only POS re-signs-in');
 await f.manage('delete',key);assert.equal((await call(staff,{action:'heartbeat',expectedStaff:initialStaff,dirty:false,pending:false,cartId:'old',revision:'old'})).status,401);
 const replacementCreated=await f.manage('create',null,'journey-replacement','0056');assert.ok(!replacementCreated.error);const replacement=await f.openPOS('journey-replacement','0056',initial.device,initial.secret);const rebound=await bind(f,replacement,replacement.admission);await staffContext.addCookies(server.staffCookies(rebound.device,rebound));assert.equal((await call(staff,undefined,'staff')).data.current.id,rebound.station.id,'the same browser accepts a different new ID without the deleted ID holding its slot');
 assert.deepEqual((await f.db.query('select id,status from pos_live_drafts where id=$1',[initial.station.draft_id])).rows[0],originalDraft,'synced draft/history identity is not deleted');
 assert.deepEqual(server.trace.filter(entry=>entry.type==='fixture-rpc-error'),[]);
}));

test('modern paired Customer phone/profile/services API keeps canonical check-in behavior without staff checkout',{timeout:60000},async()=>acceptance(async({f,server,customer,expected})=>{
 const catalog=await call(customer,undefined,'customer',expected);assert.equal(catalog.status,200,catalog.error);assert.equal(catalog.data.serviceCatalog.length,2);
 const admitted=await call(customer,{action:'customerAdmission'},undefined,expected);assert.equal(admitted.status,200,admitted.error);
 const missing=await call(customer,{action:'customerAction',command:'phone',input:{phone:'4145550102',localCheckout:false}},undefined,expected);assert.equal(missing.status,200,missing.error);assert.equal(missing.data.code,'profile_required');
 const profile=await call(customer,{action:'customerAction',command:'phone',input:{phone:'4145550102',name:'Jade Fixture',localCheckout:false}},undefined,expected);assert.equal(profile.status,200,profile.error);assert.equal(profile.data.ok,true);assert.equal(profile.data.data.mode,'check_in');const visit=profile.data.data.visit;assert.equal(visit.firstName,'Jade');
 const confirmed=await call(customer,{action:'customerAction',command:'services',input:{visitId:visit.id,serviceIds:[f.id(801)]}},undefined,expected);assert.equal(confirmed.status,200,confirmed.error);assert.equal(confirmed.data.ok,true);
 const rows=(await f.db.query('select first_name,requested_services from fixture_customer_checkins')).rows;assert.equal(rows.length,1);assert.equal(rows[0].first_name,'Jade');assert.equal(rows[0].requested_services[0].name,'Manicure');
 assert.ok(server.journey.calls.some(call=>call.name==='resolve_customer_display_check_in_identity'));assert.ok(server.journey.calls.some(call=>call.name==='update_customer_visit_requested_services'));assert.deepEqual(server.trace.filter(entry=>entry.type==='fixture-rpc-error'),[]);
},{customerJourney:true}));
