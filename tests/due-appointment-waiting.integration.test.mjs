import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import cp from 'node:child_process';
import fs from 'node:fs';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';

const uuid=()=>crypto.randomUUID();
const q=value=>"'"+String(value).replaceAll("'","''")+"'";
const migration='20261216120000_appointment_checkin_assignment.sql';
const images=JSON.parse(process.env.TEST_SUPABASE_IMAGES||'{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');

// Independent psql processes overlap at the real installed transaction locks.
// They connect only inside this fixture's network-isolated temporary container.
function concurrentSql(f,sql){
 const docker=process.env.TEST_DOCKER_PATH||'C:/Program Files/Docker/Docker/resources/bin/docker.exe';
 const context=process.env.TEST_DOCKER_CONTEXT||'desktop-linux';
 return new Promise((resolve,reject)=>{
  const child=cp.spawn(docker,['--context',context,'exec','-i',f.evidence.containers.db,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d','postgres'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  let output='',error='';child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>error+=x);child.on('error',reject);
  child.on('close',code=>code===0?resolve(output.trim()):reject(new Error(f.redact(error))));child.stdin.end(sql);
 });
}

test('actual appointment check-in, staff assignment and priority on the full installed Auth/PostgREST schema',{timeout:900000},async t=>{
 const f=await startIsolatedSupabase('appointment-checkin-assignment',images,{allowConcurrentFixtureCleanup:true});
 t.after(()=>f.close());
 assert.ok(f.evidence.migrationHashes.some(row=>row.file===migration),'new migration must execute, never skip');
 const owner=f.person('arrival-owner'),alice=f.person('arrival-alice'),bob=f.person('arrival-bob'),outsider=f.person('arrival-outsider'),client=f.person('arrival-client');
 const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic appointment arrival'})[0].account_id;
 const count=(table,where='true')=>Number(f.sql(`select count(*) from public.${table} where ${where}`));
 const row=(table,id)=>f.json(`select to_jsonb(r) from public.${table} r where id=${q(id)}`);
 let checks=0;

 function setup(){
  const salon=f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uuid(),p_name:'Synthetic appointment arrival '+uuid().slice(0,8),p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
  const a=uuid(),b=uuid(),main=uuid(),second=uuid(),token='synthetic-display-'+uuid();
  f.sql(`update locations set status='active' where id=${q(salon)};
   update salon_settings set operating_timezone_iana='UTC' where salon_id=${q(salon)};
   insert into booking_settings(salon_id,timezone_iana,booking_enabled) values(${q(salon)},'UTC',true) on conflict(salon_id) do update set timezone_iana='UTC',booking_enabled=true;
   insert into salon_market_plugins(salon_id,plugin_id) values(${q(salon)},'service-relay');
   update pos_settings set staff_check_in_enabled=true where salon_id=${q(salon)};
   insert into staff(id,salon_id,display_name,is_active,pos_enabled,account_user_id) values(${q(a)},${q(salon)},'Synthetic Alice',true,true,${q(alice.profileId)}),(${q(b)},${q(salon)},'Synthetic Bob',true,true,${q(bob.profileId)});
   insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active,online_booking_enabled) values(${q(main)},${q(salon)},'Synthetic manicure','Nails',40,30,true,true),(${q(second)},${q(salon)},'Synthetic pedicure','Nails',45,30,true,true);
   insert into staff_service_assignments(salon_id,staff_id,service_id,is_active) values(${q(salon)},${q(a)},${q(main)},true),(${q(salon)},${q(a)},${q(second)},true),(${q(salon)},${q(b)},${q(main)},true),(${q(salon)},${q(b)},${q(second)},true);
   insert into staff_workdays(salon_id,staff_id,work_date,status,check_in_at,check_in_sequence,queue_turn_count) values(${q(salon)},${q(a)},get_salon_business_date(${q(salon)}),'working',now()-interval '1 hour',2,10),(${q(salon)},${q(b)},get_salon_business_date(${q(salon)}),'working',now()-interval '2 hours',1,0);
   insert into pos_live_drafts(salon_id,token) values(${q(salon)},${q(token)});`);
  const entry=f.rpc(null,'service_relay_entry',{p_token:token});assert.ok(entry);
  let customerNumber=0;
  function customer(name='Synthetic client',user=null){
   const id=uuid(),phone='312555'+String(1000+customerNumber++).padStart(4,'0');
   f.sql(`insert into customers(id,location_id,name,phone,status,customer_user_id) values(${q(id)},${q(salon)},${q(name)},${q(phone)},'active',${user?q(user):'null'})`);
   return {id,name,phone,user};
  }
  function booking(c,{staff=a,lines=[{service:main,staff}],status='confirmed',when="statement_timestamp()-interval '1 minute'"}={}){
   const id=uuid(),saved=lines.map(line=>({...line,id:uuid()}));
   // These are already-existing appointments (including past due times), not
   // new booking creation. Seed that historical state without the new-booking
   // future-time/availability gates; every check-in/action below keeps all real
   // production triggers, functions, RLS and authentication enabled.
   f.sql(`begin;set local session_replication_role='replica';insert into bookings(id,salon_id,customer_id,customer_user_id,staff_id,start_at,end_at,status,confirmation_status,confirmation_mode,source,salon_timezone_snapshot)
    values(${q(id)},${q(salon)},${q(c.id)},${c.user?q(c.user):'null'},${staff?q(staff):'null'},${when},(${when})+interval '30 minutes',${q(status)},${q(status==='pending'?'requested':'confirmed')},'instant_booking','owner_manual','UTC');
    ${saved.map((line,index)=>`insert into booking_lines(id,salon_id,booking_id,service_id,service_name_snapshot,assigned_staff_id,display_order,line_status,unit_price,line_total,scheduled_start_at,scheduled_end_at,line_type,parent_booking_line_id) values(${q(line.id)},${q(salon)},${q(id)},${q(line.service)},'Synthetic service',${line.staff?q(line.staff):'null'},${index},'scheduled',40,40,${when},(${when})+interval '30 minutes',${q(line.type??'service')},${line.parent!==undefined?q(saved[line.parent].id):'null'});`).join('\n')}commit;`);
   return {id,lines:saved};
  }
  const visitFor=c=>f.sql(`select id from customer_visits where salon_id=${q(salon)} and customer_id=${q(c.id)} and status in('waiting','in_service','checkout')`);
  function kiosk(c,request=uuid()){
   const result=f.rpc(null,'resolve_customer_display_check_in_identity',{p_token:token,p_phone:c.phone,p_customer_name:c.name,p_request_id:request,p_identity_choice:null,p_new_customer:false});
   assert.equal(result.ok,true,JSON.stringify(result));workspace(owner);return result.visit.id;
  }
  function phone(c,services=[main],request=uuid()){
   const result=f.rpc(null,'service_relay_phone_checkin',{p_entry:entry,p_phone:c.phone,p_name:c.name,p_services:services,p_request:request});
   assert.equal(result.ok,true,JSON.stringify(result));return {id:visitFor(c),pass:result.pass};
  }
  const workspace=person=>f.rpc(person,'service_relay_workspace',{p_salon:salon,p_desk:person===owner});
  const offers=visit=>f.json(`select coalesce(jsonb_agg(to_jsonb(o) order by o.created_at,o.id),'[]'::jsonb) from service_relay_offers o where visit_id=${q(visit)}`);
  const current=visit=>offers(visit).find(o=>['offered','working'].includes(o.status));
  const assignment=visit=>f.rpc(owner,'get_appointment_visit_assignment',{p_salon:salon,p_visit:visit});
  function reassign(visit,staff,person=owner,extra={}){
   return f.rpc(person,'reassign_appointment_visit_staff',{p_salon:salon,p_visit:visit,p_staff:staff,p_expected:assignment(visit).revision,p_booking_line:null,...extra});
  }
  function done(visit,person,service=main){
   const offer=current(visit);assert.ok(offer);
   if(offer.status==='offered')f.rpc(person,'service_relay_respond',{p_salon:salon,p_offer:offer.id,p_accept:true});
   const revision=Number(f.sql(`select revision from service_relay_tickets where visit_id=${q(visit)}`));
   f.rpc(person,'service_relay_save',{p_salon:salon,p_offer:offer.id,p_lines:[{id:uuid(),serviceId:service,amount:'40'}],p_done:true,p_expected:revision});
  }
  return {salon,a,b,main,second,token,entry,customer,booking,kiosk,phone,visitFor,workspace,offers,current,assignment,reassign,done};
 }

 await t.test('actual migration compatibility block preserves historical accepted staff and prices; ambiguity stops atomically',()=>{
  const source=fs.readFileSync(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'),block=source.match(/do \$existing_work\$[\s\S]*?end \$existing_work\$;/)?.[0];assert.ok(block);
  const s=setup(),c=s.customer(),booking=s.booking(c),visit=s.phone(c).id,offer=s.current(visit),line=uuid();
  // Reproduce already-existing work from before this migration. Only synthetic
  // fixture seeding suppresses triggers; the actual migration block runs intact.
  f.sql(`begin;set local session_replication_role='replica';update service_relay_offers set staff_id=${q(s.b)},status='working',booking_line_id=null where id=${q(offer.id)};insert into service_relay_lines(id,offer_id,service_id,amount) values(${q(line)},${q(offer.id)},${q(s.main)},55);update customer_visits set status='in_service' where id=${q(visit)};update service_relay_tickets set status='in_service' where visit_id=${q(visit)};commit;`);
  f.sql(block);assert.equal(s.assignment(visit).appointmentAssignments[0].staffId,s.b);assert.equal(s.current(visit).staff_id,s.b);assert.equal(Number(row('service_relay_lines',line).amount),55);assert.equal(row('service_relay_lines',line).booking_line_id,booking.lines[0].id);
  assert.equal(f.sql(`select source from appointment_visit_staff_overrides where visit_id=${q(visit)}`),'existing_work');
  const other=setup(),otherCustomer=other.customer();other.booking(otherCustomer,{lines:[{service:other.main,staff:other.a},{service:other.main,staff:other.b}]});const otherVisit=other.phone(otherCustomer).id,old=other.current(otherVisit);
  f.sql(`begin;set local session_replication_role='replica';update service_relay_offers set status='working',booking_line_id=null where id=${q(old.id)};insert into service_relay_lines(id,offer_id,service_id,amount) values(${q(uuid())},${q(old.id)},${q(other.main)},45);commit;`);
  const before=count('appointment_visit_staff_overrides');assert.throws(()=>f.sql(block),/ambiguous existing appointment work/i);assert.equal(count('appointment_visit_staff_overrides'),before);assert.equal(Number(row('service_relay_lines',line).amount),55);checks++;
 });

 await t.test('clock time and repeated Owner/Portable/Staff reads create no Waiting, arrival, QR, notification or payment',()=>{
  const s=setup(),c=s.customer('Synthetic due client',client.profileId),booked=s.booking(c),pending=s.booking(s.customer('Synthetic pending client'),{status:'pending'});
  const before=Object.fromEntries(['customer_visits','service_relay_tickets','service_relay_offers','checkin_receipts','app_notifications','pos_tickets'].map(table=>[table,count(table)]));
  for(let i=0;i<4;i++){
   assert.deepEqual(f.rpc(owner,'get_customer_visit_queue',{p_salon_id:s.salon,p_limit:100}),[]);
   assert.deepEqual(s.workspace(alice).tickets,[]);assert.deepEqual(s.workspace(bob).tickets,[]);s.workspace(owner);
  }
  assert.equal(row('bookings',booked.id).status,'confirmed');assert.equal(row('bookings',pending.id).status,'pending');
  for(const[table,n]of Object.entries(before))assert.equal(count(table),n,table+' unchanged by clock/read');
  const history=f.rpc(client,'get_booking_history_evidence',{p_bookings:[booked.id]});assert.equal(history[0].visitId,null);assert.equal(history[0].checkedInAt,null);
  const access='arrival-'+uuid().slice(0,16),created=f.rpc(owner,'manage_portable_id',{p_action:'create',p_salon:s.salon,p_key:null,p_access_id:access,p_passcode:'0123',p_request:uuid()});
  const key=created.pairs.find(p=>p.accessId===access).id,secret=f.rememberToken(crypto.randomBytes(32).toString('hex'));
  const session=f.rpc(null,'enroll_pos_portable_device',{p_access_id:access,p_passcode:'0123',p_device:uuid(),p_secret:secret,p_label:'Synthetic arrival register',p_user_agent:'Synthetic fixture'});f.rememberToken(session.signature);
  assert.deepEqual(f.rpc(null,'get_pos_portable_waiting_queue_v2',{p_key_id:key,p_session_signature:session.signature}),[],'Portable must not project due bookings as Waiting');checks++;
 });

 await t.test('actual phone arrival keeps booked Alice despite Bob turn; repeat kiosk/phone preserves identity',()=>{
  const s=setup(),c=s.customer(),booking=s.booking(c),request=uuid(),arrival=s.phone(c,[s.main],request);
  assert.ok(arrival.id);assert.equal(row('customer_visits',arrival.id).appointment_id,booking.id);assert.equal(row('bookings',booking.id).status,'checked_in');
  const offer=s.current(arrival.id);assert.ok(offer);assert.equal(offer.staff_id,s.a);assert.equal(offer.booking_line_id,booking.lines[0].id);
  const receipts=count('checkin_receipts',`visit_id=${q(arrival.id)}`);assert.ok(receipts<=1);assert.ok(arrival.pass?.passToken);
  assert.ok(s.workspace(alice).tickets.some(x=>x.visitId===arrival.id));assert.ok(!s.workspace(bob).tickets.some(x=>x.visitId===arrival.id));
  assert.equal(s.kiosk(c),arrival.id);assert.equal(s.phone(c,[s.main],request).id,arrival.id);assert.equal(s.phone(c).id,arrival.id);
  assert.equal(count('customer_visits',`appointment_id=${q(booking.id)}`),1);assert.equal(count('service_relay_tickets',`visit_id=${q(arrival.id)}`),1);assert.equal(count('checkin_receipts',`visit_id=${q(arrival.id)}`),receipts,'optional receipt subscription never duplicates a receipt');
  assert.equal(s.current(arrival.id).id,offer.id);checks++;
 });

 await t.test('personal QR early check-in links its appointment and cannot duplicate it through another entry path',()=>{
  const s=setup(),c=s.customer('Synthetic account client',client.profileId),booking=s.booking(c,{when:"statement_timestamp()+interval '30 minutes'"}),request=uuid();
  const visit=f.rpc(client,'personal_qr_checkin',{p_entry:s.entry,p_services:[s.main],p_request:request});
  assert.equal(row('customer_visits',visit).appointment_id,booking.id);assert.equal(row('bookings',booking.id).status,'checked_in');
  assert.equal(f.rpc(client,'personal_qr_checkin',{p_entry:s.entry,p_services:[s.main],p_request:request}),visit);assert.equal(s.kiosk(c),visit);assert.equal(s.phone(c).id,visit);
  s.workspace(owner);assert.equal(s.current(visit).staff_id,s.a);assert.equal(count('customer_visits',`appointment_id=${q(booking.id)}`),1);checks++;
 });

 await t.test('concurrent first phone check-ins and queue reads create one linked appointment visit',async()=>{
  const s=setup(),c=s.customer(),booking=s.booking(c),request=uuid();
  const statements=[...Array.from({length:5},()=>`set role anon;select service_relay_phone_checkin(${q(s.entry)},${q(c.phone)},${q(c.name)},array[${q(s.main)}]::uuid[],${q(request)});`),...Array.from({length:3},()=>`select count(*) from customer_visit_queue_rows(${q(s.salon)},100);`)];
  assert.equal((await Promise.all(statements.map(sql=>concurrentSql(f,sql)))).length,8);
  const visit=s.visitFor(c);assert.ok(visit);assert.equal(count('customer_visits',`appointment_id=${q(booking.id)}`),1);assert.equal(count('service_relay_tickets',`visit_id=${q(visit)}`),1);assert.equal(count('service_relay_offers',`visit_id=${q(visit)} and status='offered'`),1);assert.equal(s.current(visit).staff_id,s.a);checks++;
 });

 await t.test('pending booking stays pending and ordinary check-in remains Walk-in',()=>{
  const s=setup(),c=s.customer(),booking=s.booking(c,{status:'pending'}),visit=s.kiosk(c);
  assert.equal(row('bookings',booking.id).status,'pending');assert.equal(row('customer_visits',visit).appointment_id,null);assert.equal(row('customer_visits',visit).source,'walk_in');checks++;
 });

 await t.test('appointment sorts before older Walk-in before LIMIT and receives the next free staff slot',()=>{
  const s=setup();f.sql(`update staff_workdays set status='unavailable' where salon_id=${q(s.salon)}`);
  const walk=s.customer('Synthetic older Walk-in'),walkVisit=s.kiosk(walk);
  f.rpc(null,'update_customer_visit_requested_services',{p_token:s.token,p_visit_id:walkVisit,p_service_ids:[s.main]});
  // Historical automatic relay entries remain dispatchable. This is fixture
  // state, not a substitute implementation of the priority selection.
  f.sql(`update customer_visits set checked_in_at=now()-interval '20 minutes' where id=${q(walkVisit)};update service_relay_tickets set scan_mode=false where visit_id=${q(walkVisit)}`);
  const c=s.customer('Synthetic appointment priority'),booking=s.booking(c),visit=s.kiosk(c);
  const queue=f.rpc(owner,'get_customer_visit_queue',{p_salon_id:s.salon,p_limit:1});assert.equal(queue.length,1);assert.equal(queue[0].id??queue[0].visit_id,visit);
  f.sql(`update staff_workdays set status='working' where salon_id=${q(s.salon)} and staff_id=${q(s.a)}`);s.workspace(owner);
  assert.equal(s.current(visit).staff_id,s.a);assert.equal(s.current(walkVisit),undefined);assert.equal(row('customer_visits',visit).appointment_id,booking.id);checks++;
 });

 await t.test('appointment never preempts work in service or leaks to another free staff member',()=>{
  const s=setup();f.sql(`update staff_workdays set status='unavailable' where salon_id=${q(s.salon)} and staff_id=${q(s.b)}`);
  const walk=s.customer('Synthetic working Walk-in'),walkVisit=s.phone(walk).id;
  f.rpc(alice,'staff_scan_connect',{p_salon:s.salon,p_visit:walkVisit});assert.equal(s.current(walkVisit).staff_id,s.a);
  f.sql(`update staff_workdays set status='working' where salon_id=${q(s.salon)} and staff_id=${q(s.b)}`);
  const c=s.customer('Synthetic booked client while Alice busy');s.booking(c);const visit=s.phone(c).id;s.workspace(owner);
  assert.equal(s.current(walkVisit).status,'working');assert.equal(s.current(visit),undefined);assert.ok(!s.workspace(bob).tickets.some(x=>x.visitId===visit));
  const work=s.current(walkVisit),revision=Number(f.sql(`select revision from service_relay_tickets where visit_id=${q(walkVisit)}`));
  f.rpc(alice,'staff_scan_save',{p_salon:s.salon,p_offer:work.id,p_lines:[{id:uuid(),serviceId:s.main,amount:'40'}],p_done:true,p_expected:revision});
  s.workspace(owner);assert.equal(s.current(visit).staff_id,s.a);checks++;
 });

 await t.test('named and Any professional arrivals reclaim only an unaccepted automatic Walk-in offer and later release that slot back',()=>{
  for(const any of[false,true]){
   const s=setup();f.sql(`update staff_workdays set status='unavailable' where salon_id=${q(s.salon)} and staff_id=${q(s.b)}`);
   const walk=s.customer('Synthetic unaccepted Walk-in'),walkVisit=s.phone(walk).id;
   f.sql(`update service_relay_tickets set scan_mode=false where visit_id=${q(walkVisit)}`);s.workspace(owner);const old=s.current(walkVisit);assert.equal(old.staff_id,s.a);assert.equal(old.status,'offered');
   const c=s.customer('Synthetic appointment reclaim');s.booking(c,any?{staff:null,lines:[{service:s.main,staff:null}]}:{});const visit=s.phone(c).id;
   assert.equal(s.current(visit).staff_id,s.a);assert.equal(s.current(walkVisit),undefined);assert.equal(row('service_relay_offers',old.id).status,'expired');assert.equal(row('service_relay_offers',old.id).priority_released,true);
   s.done(visit,alice);assert.equal(s.current(walkVisit).staff_id,s.a,'priority release is not a staff rejection');
  }checks++;
 });

 await t.test('wrong staff cannot claim, Scan-connect, accept or manually reassign booked work',()=>{
  const s=setup(),c=s.customer();s.booking(c);const arrival=s.phone(c),offer=s.current(arrival.id),revision=s.assignment(arrival.id).revision;
  assert.throws(()=>f.rpc(bob,'service_relay_respond',{p_salon:s.salon,p_offer:offer.id,p_accept:true}),/authorized|assigned|booked|professional|staff/i);
  assert.throws(()=>f.rpc(bob,'staff_scan_connect',{p_salon:s.salon,p_visit:arrival.id}),/assigned|booked|professional|staff/i);
  assert.throws(()=>f.rpc(bob,'service_relay_claim',{p_salon:s.salon,p_code:String(arrival.pass?.passToken??arrival.pass?.queueNumber)}),/assigned|booked|professional|staff/i);
  for(const actor of[bob,outsider,null])assert.throws(()=>f.rpc(actor,'reassign_appointment_visit_staff',{p_salon:s.salon,p_visit:arrival.id,p_staff:s.b,p_expected:revision,p_booking_line:null}),/authorized|access|permission|staff|denied/i);
  assert.equal(s.current(arrival.id).id,offer.id);assert.equal(s.current(arrival.id).staff_id,s.a);checks++;
 });

 await t.test('Decline and expiration never transfer Alice booking to Bob; explicit authorized manual change does',()=>{
  for(const expired of[false,true]){
   const s=setup(),c=s.customer();s.booking(c);const visit=s.phone(c).id,offer=s.current(visit);
   if(expired)f.sql(`update service_relay_offers set expires_at=now()-interval '1 second' where id=${q(offer.id)}`);
   else f.rpc(alice,'service_relay_respond',{p_salon:s.salon,p_offer:offer.id,p_accept:false});
   for(let i=0;i<3;i++){s.workspace(alice);s.workspace(bob);s.workspace(owner);}
   assert.equal(s.current(visit),undefined);assert.ok(s.offers(visit).every(x=>x.staff_id===s.a));
   // Exercise assignment enforcement with no active offer: the old generic
   // "already assigned" guard alone must not be able to make this test pass.
   const pass=f.sql(`select pass_token from service_relay_tickets where visit_id=${q(visit)}`);
   assert.throws(()=>f.rpc(bob,'service_relay_claim',{p_salon:s.salon,p_code:pass}),/assigned|booked|professional|staff/i);
   assert.throws(()=>f.rpc(bob,'staff_scan_connect',{p_salon:s.salon,p_visit:visit}),/assigned|booked|professional|staff/i);
   assert.equal(s.current(visit),undefined);
   const previousRevision=s.assignment(visit).revision,result=s.reassign(visit,s.b);assert.equal(result.appointmentAssignments[0].staffId,s.b);
   assert.equal(s.current(visit).staff_id,s.b);assert.ok(s.workspace(bob).tickets.some(x=>x.visitId===visit));assert.ok(!s.workspace(alice).tickets.some(x=>x.visitId===visit));
   assert.throws(()=>f.rpc(owner,'reassign_appointment_visit_staff',{p_salon:s.salon,p_visit:visit,p_staff:s.a,p_expected:previousRevision,p_booking_line:null}),/changed|refresh|revision/i);
   assert.throws(()=>f.rpc(alice,'service_relay_respond',{p_salon:s.salon,p_offer:offer.id,p_accept:true}),/changed|refresh|assigned|booked|professional|staff/i);
  }checks++;
 });

 await t.test('each booked service keeps its staff, including two lines of the same service',()=>{
  for(const duplicate of[false,true]){
   const s=setup(),c=s.customer(),lines=[{service:s.main,staff:s.a},{service:duplicate?s.main:s.second,staff:s.b}],booking=s.booking(c,{lines});
   const visit=s.phone(c,[...new Set(lines.map(x=>x.service))]).id;
   assert.equal(s.current(visit).staff_id,s.a);assert.equal(s.current(visit).booking_line_id,booking.lines[0].id);
   assert.deepEqual(s.assignment(visit).appointmentAssignments.map(x=>x.staffId),[s.a,s.b]);
   s.done(visit,alice,s.main);const next=s.current(visit);assert.ok(next);assert.equal(next.staff_id,s.b);assert.equal(next.booking_line_id,booking.lines[1].id);
   s.done(visit,bob,lines[1].service);assert.equal(s.current(visit),undefined);assert.equal(f.sql(`select status from service_relay_tickets where visit_id=${q(visit)}`),'checkout');
   assert.equal(count('service_relay_lines',`offer_id in(select id from service_relay_offers where visit_id=${q(visit)})`),2);
  }checks++;
 });

 await t.test('manual per-service change preserves other booked staff and cannot rewrite working service',()=>{
  const s=setup(),c=s.customer(),booking=s.booking(c,{lines:[{service:s.main,staff:s.a},{service:s.second,staff:s.b}]}),visit=s.phone(c,[s.main,s.second]).id;
  const changed=s.reassign(visit,s.a,owner,{p_booking_line:booking.lines[1].id});assert.deepEqual(changed.appointmentAssignments.map(x=>x.staffId),[s.a,s.a]);
  assert.equal(s.current(visit).staff_id,s.a);const offer=s.current(visit);
  f.rpc(alice,'service_relay_respond',{p_salon:s.salon,p_offer:offer.id,p_accept:true});
  const before=s.assignment(visit);assert.throws(()=>s.reassign(visit,s.b,owner,{p_booking_line:booking.lines[0].id}),/working|started|service|progress|finish/i);
  assert.deepEqual(s.assignment(visit).appointmentAssignments,before.appointmentAssignments);assert.equal(s.current(visit).id,offer.id);checks++;
 });

 await t.test('unchanged legacy desk-save payload preserves duplicate booked service rows for Alice and Bob without bookingLineId',()=>{
  const s=setup(),c=s.customer(),booking=s.booking(c,{lines:[{service:s.main,staff:s.a},{service:s.main,staff:s.b}]}),visit=s.phone(c).id;
  const lines=[{id:uuid(),serviceId:s.main,staffId:s.a,amount:'40'},{id:uuid(),serviceId:s.main,staffId:s.b,amount:'45'}];
  const revision=s.workspace(owner).tickets.find(ticket=>ticket.visitId===visit).revision;
  f.rpc(owner,'staff_scan_desk_save',{p_salon:s.salon,p_visit:visit,p_expected:revision,p_lines:lines});
  assert.deepEqual(s.assignment(visit).appointmentAssignments.map(x=>x.staffId),[s.a,s.b]);
  const saved=f.json(`select jsonb_agg(jsonb_build_object('staff',o.staff_id,'line',l.booking_line_id,'amount',l.amount) order by o.staff_id) from service_relay_lines l join service_relay_offers o on o.id=l.offer_id where o.visit_id=${q(visit)}`);
  assert.equal(saved.length,2);for(let i=0;i<2;i++){const actual=saved.find(x=>x.staff===[s.a,s.b][i]);assert.ok(actual);assert.equal(actual.line,booking.lines[i].id);assert.equal(Number(actual.amount),[40,45][i]);}checks++;
 });

 await t.test('one real staff save completes booked main service and its add-on without an extra handoff',()=>{
  const s=setup(),c=s.customer();f.sql(`update services set booking_add_on_group='many' where id=${q(s.second)};insert into service_add_on_links(salon_id,parent_service_id,add_on_service_id,is_active) values(${q(s.salon)},${q(s.main)},${q(s.second)},true)`);
  const booking=s.booking(c,{lines:[{service:s.main,staff:s.a},{service:s.second,staff:s.a,type:'add_on',parent:0}]}),visit=s.phone(c,[s.main,s.second]).id,offer=s.current(visit);
  f.rpc(alice,'service_relay_respond',{p_salon:s.salon,p_offer:offer.id,p_accept:true});const revision=Number(f.sql(`select revision from service_relay_tickets where visit_id=${q(visit)}`));
  f.rpc(alice,'service_relay_save',{p_salon:s.salon,p_offer:offer.id,p_lines:[{id:uuid(),serviceId:s.main,amount:'40'},{id:uuid(),serviceId:s.second,amount:'10'}],p_done:true,p_expected:revision});
  assert.equal(s.current(visit),undefined);assert.equal(f.sql(`select status from service_relay_tickets where visit_id=${q(visit)}`),'checkout');
  const mapped=f.json(`select jsonb_agg(booking_line_id order by booking_line_id) from service_relay_lines where offer_id=${q(offer.id)}`);assert.deepEqual(mapped,[...booking.lines.map(x=>x.id)].sort());checks++;
 });

 await t.test('Any professional uses the existing turn queue once, then keeps that chosen staff until a manual change',()=>{
  const s=setup(),c=s.customer();s.booking(c,{staff:null,lines:[{service:s.main,staff:null}]});const visit=s.phone(c).id;
  const offer=s.current(visit);assert.equal(offer.staff_id,s.b,'Bob has the earlier turn');assert.equal(s.assignment(visit).appointmentAssignments[0].staffId,s.b);
  f.sql(`update service_relay_offers set expires_at=now()-interval '1 second' where id=${q(offer.id)}`);s.workspace(owner);
  assert.equal(s.current(visit),undefined);assert.ok(s.offers(visit).every(x=>x.staff_id===s.b));
  s.reassign(visit,s.a);assert.equal(s.current(visit).staff_id,s.a);checks++;
 });

 await t.test('salons without relay entitlement keep real appointment Waiting and authorized manual staff assignment without relay side effects',()=>{
  const s=setup();f.sql(`delete from salon_market_plugins where salon_id=${q(s.salon)} and plugin_id='service-relay'`);
  const c=s.customer(),booking=s.booking(c),visit=s.kiosk(c);assert.equal(row('customer_visits',visit).appointment_id,booking.id);
  assert.equal(count('service_relay_tickets',`visit_id=${q(visit)}`),0);const before=s.assignment(visit);assert.equal(before.ticket,null);assert.equal(before.revision,0);
  const changed=s.reassign(visit,s.b);assert.equal(changed.appointmentAssignments[0].staffId,s.b);assert.equal(changed.ticket,null);assert.equal(count('service_relay_tickets',`visit_id=${q(visit)}`),0);
  assert.equal(f.rpc(owner,'get_customer_visit_queue',{p_salon_id:s.salon,p_limit:100})[0].appointment_id,booking.id);checks++;
 });

 await t.test('new assignment RPCs enforce signed Portable session, salon scope and fresh revision for anonymous devices',()=>{
  const s=setup(),c=s.customer();s.booking(c);const visit=s.phone(c).id,access='arrival-'+uuid().slice(0,16);
  const created=f.rpc(owner,'manage_portable_id',{p_action:'create',p_salon:s.salon,p_key:null,p_access_id:access,p_passcode:'0123',p_request:uuid()}),key=created.pairs.find(p=>p.accessId===access).id,secret=f.rememberToken(crypto.randomBytes(32).toString('hex'));
  const session=f.rpc(null,'enroll_pos_portable_device',{p_access_id:access,p_passcode:'0123',p_device:uuid(),p_secret:secret,p_label:'Synthetic assignment register',p_user_agent:'Synthetic fixture'});f.rememberToken(session.signature);
  const args={p_salon:s.salon,p_visit:visit,p_key:key,p_signature:session.signature},before=f.rpc(null,'get_appointment_visit_assignment',args);
  assert.equal(before.appointmentAssignments[0].staffId,s.a);
  for(const signature of[null,'invalid-synthetic-signature']){
   assert.throws(()=>f.rpc(null,'get_appointment_visit_assignment',{...args,p_signature:signature}),/access|authorized|permission|signature/i);
   assert.throws(()=>f.rpc(null,'reassign_appointment_visit_staff',{...args,p_signature:signature,p_staff:s.b,p_expected:before.revision,p_booking_line:null}),/access|authorized|permission|signature/i);
  }
  const other=setup(),otherCustomer=other.customer();other.booking(otherCustomer);const otherVisit=other.phone(otherCustomer).id;
  assert.throws(()=>f.rpc(null,'get_appointment_visit_assignment',{...args,p_salon:other.salon,p_visit:otherVisit}),/access|authorized|permission/i);
  const changed=f.rpc(null,'reassign_appointment_visit_staff',{...args,p_staff:s.b,p_expected:before.revision,p_booking_line:null});assert.equal(changed.appointmentAssignments[0].staffId,s.b);
  assert.throws(()=>f.rpc(null,'reassign_appointment_visit_staff',{...args,p_staff:s.a,p_expected:before.revision,p_booking_line:null}),/changed|refresh|revision/i);assert.equal(s.current(visit).staff_id,s.b);checks++;
 });

 await t.test('legacy timed admission stays invisible until actual check-in reuses its identity',()=>{
  const s=setup(),c=s.customer(),booking=s.booking(c),visit=uuid();
  f.sql(`insert into customer_visits(id,salon_id,customer_id,appointment_id,source,status,origin_metadata) values(${q(visit)},${q(s.salon)},${q(c.id)},${q(booking.id)},'appointment','waiting','{"autoQueuedAppointment":true}'::jsonb)`);
  assert.deepEqual(f.rpc(owner,'get_customer_visit_queue',{p_salon_id:s.salon,p_limit:100}),[]);assert.deepEqual(s.workspace(alice).tickets,[]);assert.deepEqual(s.workspace(bob).tickets,[]);
  assert.deepEqual(f.rpc(alice,'staff_scan_workspace',{p_salon:s.salon}).waiting,[]);
  assert.equal(count('service_relay_offers',`visit_id=${q(visit)}`),0);
  assert.throws(()=>f.rpc(alice,'staff_scan_connect',{p_salon:s.salon,p_visit:visit}),/arriv|check.in|available|waiting/i);
  assert.throws(()=>f.rpc(owner,'prepare_owner_waiting_visit',{p_salon:s.salon,p_visit:visit}),/arriv|check.in|available|waiting/i);
  assert.equal(s.kiosk(c),visit);assert.equal(row('bookings',booking.id).status,'checked_in');assert.equal(s.current(visit).staff_id,s.a);assert.equal(count('customer_visits',`appointment_id=${q(booking.id)}`),1);checks++;
 });

 await t.test('private helpers remain private and no acceptance/assignment operation collects payment',()=>{
  for(const role of['anon','authenticated'])for(const signature of['sync_due_appointment_visits(uuid)','confirm_customer_visit_arrival(uuid,jsonb)','create_or_reuse_customer_visit(uuid,uuid,text,uuid,jsonb)','customer_visit_queue_rows(uuid,integer)'])assert.equal(f.sql(`select has_function_privilege(${q(role)},${q('public.'+signature)},'execute')`),'f');
  assert.equal(count('pos_tickets'),0);checks++;
 });
 assert.equal(checks,20,'all behavioral cases must pass before success evidence is written');
 f.save('appointment-checkin-assignment-results.json',{passed:true,checks,syntheticOnly:true,productionWrites:false,realAuthAndPostgrest:true,migration,migrationSha256:f.evidence.migrationHashes.find(row=>row.file===migration).sha256,testSha256:crypto.createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex'),installedMigrationCount:f.evidence.migrationHashes.length});
});
