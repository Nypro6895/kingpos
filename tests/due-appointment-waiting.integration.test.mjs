import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';

const root=process.cwd();
const bin=process.env.POSTGRES_BIN_DIR??'C:/Reylumi/kingpos/work/explore-load-runtime/pgsql/bin';
const executable=name=>path.join(bin,name+(process.platform==='win32'?'.exe':''));
const available=fs.existsSync(executable('postgres'));
function run(command,args,input='') {
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{windowsHide:true,stdio:['pipe','pipe','pipe']});let output='',error='';
  child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>error+=chunk);child.on('error',reject);
  const starting=path.basename(command).startsWith('pg_ctl')&&args.includes('start');
  child.on(starting?'exit':'close',code=>{
   if(starting){child.stdout.destroy();child.stderr.destroy();}
   if (code===0) resolve(output.trim());
   else reject(new Error(`${path.basename(command)} exited ${code}: ${error.slice(-3500)}`));
  });
  child.stdin.end(input);
 });
}
function sourceFunction(file,name) {
 const text=fs.readFileSync(path.join(root,'supabase/migrations',file),'utf8');
 const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const match=new RegExp(`create(?: or replace)? function public\\.${escaped}\\(`,'i').exec(text);
 assert.ok(match,`Missing actual source function ${name}`);
 const start=match.index, tail=text.slice(start),tag=/\bas\s+(\$[a-zA-Z_0-9]*\$)/i.exec(tail);
 assert.ok(tag,`Missing source body ${name}`);
 const end=tail.indexOf(tag[1],tag.index+tag[0].length);
 assert.ok(end>0,`Missing source end ${name}`);
 return tail.slice(0,end+tag[1].length)+';';
}

test('due appointment Waiting uses real PostgreSQL transactions and installed check-in branches',{skip:!available,timeout:120000},async t=>{
 const runtime=fs.mkdtempSync(path.join(os.tmpdir(),'reylumi-waiting-pg-'));
 const data=path.join(runtime,'data');let started=false;
 const listener=net.createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
 const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 const sql=statement=>run(executable('psql'),['-X','-qAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',String(port),'-U','waiting_qa','-d','postgres'],statement);
 const scalar=async statement=>JSON.parse(await sql(`select json_agg(result) from (${statement}) result;`));
 const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
 const salon=id(1),customer=id(2),other=id(3),service=id(4),actor=id(5);
 const reset=async()=>{
  await sql(`truncate customer_identity_checkin_requests,app_notifications,issued_receipts,service_relay_tickets,customer_visit_services,booking_status_events,customer_visits,booking_lines,bookings,pos_tickets,pos_live_drafts,customers,services,locations cascade;
   insert into locations(id,name,account_id) values('${salon}','Local QA salon','${id(99)}');
   insert into customers(id,location_id,name,phone,customer_user_id) values('${customer}','${salon}','Maya','3125550101','${actor}'),('${other}','${salon}','Ava','3125550101',null);
   insert into services(id,salon_id,name) values('${service}','${salon}','Manicure');
   insert into pos_live_drafts(token,salon_id) values('display-qa','${salon}');`);
 };
 const booking=async(n,when="statement_timestamp()-interval '1 minute'",status='confirmed',who=customer)=>{
  await sql(`insert into bookings(id,salon_id,customer_id,status,start_at,end_at) values('${id(n)}','${salon}','${who}','${status}',${when},(${when})+interval '30 minutes');
   insert into booking_lines(booking_id,salon_id,service_id,service_name_snapshot) values('${id(n)}','${salon}','${service}','Manicure');`);return id(n);
 };
 try {
  await run(executable('initdb'),['-D',data,'-U','waiting_qa','-A','trust','-E','UTF8','--locale=C']);
  await run(executable('pg_ctl'),['-D',data,'-l',path.join(runtime,'server.log'),'-o',`-h 127.0.0.1 -p ${port} -c fsync=off`,'-w','start']);started=true;
  await sql(fs.readFileSync(path.join(root,'tests/fixtures/due-appointment-waiting-bootstrap.sql'),'utf8'));
  for(const [file,name] of [
   ['202608150004_customer_visits_waiting_list.sql','sync_customer_visit_booking_checked_in'],
   ['202608150004_customer_visits_waiting_list.sql','find_customer_visit_arrival_appointment'],
   ['202608150008_customer_visit_requested_services.sql','customer_visit_public_payload'],
   ['202608150008_customer_visit_requested_services.sql','create_or_reuse_customer_visit'],
   ['202608150008_customer_visit_requested_services.sql','customer_visit_queue_rows'],
   ['202608150008_customer_visit_requested_services.sql','get_customer_visit_queue'],
   ['202608150008_customer_visit_requested_services.sql','resolve_customer_display_submission'],
   ['202608150008_customer_visit_requested_services.sql','update_customer_visit_requested_services'],
   ['202608150007_canonical_waiting_queue_identity.sql','complete_customer_visit_for_ticket_core'],
   ['202610020005_notification_following_and_arrivals.sql','notify_salon_check_in'],
   ['20261111200000_checkin_shared_lifecycle.sql','phone_checkin_ensure_visit_ticket'],
   ['20261111200000_checkin_shared_lifecycle.sql','phone_checkin_operations'],
   ['202610010002_customer_history_links.sql','get_customer_activity'],
   ['202610010002_customer_history_links.sql','get_booking_history_evidence'],
   ['20261025190000_personal_qr.sql','personal_qr_visit'],
  ]) await sql(sourceFunction(file,name));
  await sql('alter function public.get_customer_activity(integer) rename to get_customer_activity_before_journey;');
  await sql(sourceFunction('20261030011000_customer_journey_read_metadata.sql','get_customer_activity'));
  const checkIn=sourceFunction('202608150008_customer_visit_requested_services.sql','resolve_customer_display_submission')
   .replaceAll('public.resolve_customer_display_submission(','public.resolve_customer_display_check_in(')
   .replace("is_checkout_handoff := draft_row.status = 'draft'\n    and draft_row.customer_handoff_started_at is not null;",'is_checkout_handoff := false;');
  await sql(checkIn);
  await sql(fs.readFileSync(path.join(root,'supabase/migrations/20261023081000_customer_identity_checkin.sql'),'utf8'));
  await sql('create trigger notification_salon_check_in after insert on customer_visits for each row execute function notify_salon_check_in(); create trigger phone_checkin_shared_ticket after insert or update of status,ticket_id on customer_visits for each row execute function phone_checkin_ensure_visit_ticket();');
  await sql(fs.readFileSync(path.join(root,'supabase/migrations/20261210002000_due_appointment_waiting.sql'),'utf8'));

  await t.test('due confirmed only; no false arrival, notification, QR, payment or history',async()=>{
   await reset();await sql(`update locations set scan_enabled=true;`);
   await booking(10);await booking(11,"statement_timestamp()+interval '30 minutes'");await booking(12,undefined,'pending',other);
   const rows=await scalar(`select * from get_customer_visit_queue('${salon}',100)`);assert.equal(rows.length,1);assert.equal(rows[0].appointment_id,id(10));
   assert.deepEqual((await scalar(`select status from bookings where id='${id(10)}'`))[0],{status:'confirmed'});
   assert.equal((await scalar('select count(*)::int n from app_notifications'))[0].n,0);
   assert.equal((await scalar('select count(*)::int n from issued_receipts'))[0].n,0);
   assert.equal((await scalar('select count(*)::int n from service_relay_tickets'))[0].n,0);
   assert.equal((await scalar('select count(*)::int n from pos_tickets'))[0].n,0);
   const activity=JSON.parse(await sql(`set test.actor='${actor}';select get_customer_activity(40);`));assert.equal(activity.visits.length,0);
   const evidence=JSON.parse(await sql(`set test.actor='${actor}';select get_booking_history_evidence(array['${id(10)}']::uuid[]);`));assert.equal(evidence[0].checkedInAt,null);assert.equal(evidence[0].visitId,null);
   const counts=JSON.parse(await sql(`select phone_checkin_operations('${salon}')`));assert.equal(counts.counts.checkedIn,0);
  });
  await t.test('concurrent reads and real check-in preserve one visit and request identity',async()=>{
   await reset();await sql('update locations set scan_enabled=true;');await booking(20);
   await Promise.all(Array.from({length:8},()=>sql(`select count(*) from get_customer_visit_queue('${salon}',100);`)));
   const before=(await scalar('select id from customer_visits'))[0].id;
   const requests=await Promise.all(Array.from({length:6},()=>sql(`select resolve_customer_display_check_in_identity('display-qa','3125550101','Maya','request-same',null,false);`)));
   assert.equal(new Set(requests.map(x=>JSON.parse(x).visit.id)).size,1);assert.equal(JSON.parse(requests[0]).visit.id,before);
   assert.equal((await scalar('select count(*)::int n from customer_visits'))[0].n,1);
   assert.equal((await scalar('select count(*)::int n from service_relay_tickets'))[0].n,1);
   assert.equal((await scalar('select count(*)::int n from issued_receipts'))[0].n,1);
   assert.equal((await scalar('select count(*)::int n from app_notifications'))[0].n,1);
   assert.equal((await scalar('select status from bookings'))[0].status,'checked_in');
   const evidence=JSON.parse(await sql(`set test.actor='${actor}';select get_booking_history_evidence(array['${id(20)}']::uuid[]);`));assert.equal(evidence[0].visitId,before);assert.ok(evidence[0].checkedInAt);
   await sql(`select resolve_customer_display_check_in_identity('display-qa','3125550101','Maya','request-again',null,false);`);
   assert.equal((await scalar('select count(*)::int n from app_notifications'))[0].n,1);
  });
  await t.test('early arrival reused; shared phone is a different customer',async()=>{
   await reset();await booking(30,"statement_timestamp()+interval '30 minutes'");
   const early=JSON.parse(await sql("select resolve_customer_display_check_in_identity('display-qa','3125550101','Maya','early',null,false);"));
   assert.equal(early.visit.appointmentId,id(30));await sql(`update bookings set start_at=statement_timestamp()-interval '1 minute' where id='${id(30)}';`);
   await sql(`select * from get_customer_visit_queue('${salon}',100);`);
   await sql(`select create_or_reuse_customer_visit('${salon}','${other}','customer_screen',null,'{}');`);
   assert.equal((await scalar('select count(*)::int n from customer_visits'))[0].n,2);
  });
  await t.test('simultaneous due admission and first physical check-in create one appointment visit',async()=>{
   await reset();await booking(35);
   await Promise.all([
    ...Array.from({length:4},()=>sql(`select count(*) from get_customer_visit_queue('${salon}',100);`)),
    ...Array.from({length:4},(_,i)=>sql(`select resolve_customer_display_check_in_identity('display-qa','3125550101','Maya','mixed-${i}',null,false);`)),
   ]);
   const rows=await scalar('select appointment_id,status from customer_visits');assert.equal(rows.length,1);assert.equal(rows[0].appointment_id,id(35));
   assert.equal((await scalar('select status from bookings'))[0].status,'checked_in');
  });
  await t.test('repeat phone/QR check-in keeps booked services and shows appointment metadata',async()=>{
   await reset();await sql('update locations set scan_enabled=true;');await booking(36);await sql(`select * from get_customer_visit_queue('${salon}',100);`);
   const arrival=JSON.parse(await sql("select resolve_customer_display_check_in_identity('display-qa','3125550101','Maya','with-services',null,false);"));
   await sql(`select update_customer_visit_requested_services('display-qa','${arrival.visit.id}','{}'::uuid[]);`);
   assert.equal((await scalar('select count(*)::int n from customer_visit_services'))[0].n,1);
   const personal=JSON.parse(await sql(`set test.actor='${actor}';select personal_qr_visit('${arrival.visit.id}');`));assert.equal(personal.appointmentId,id(36));
   const held=JSON.parse(await sql(`select service_relay_payload('${arrival.visit.id}');`));assert.equal(held.appointmentId,id(36));
  });
  await t.test('ordinary check-in is Walk-in and pending requests are not auto-confirmed',async()=>{
   await reset();await booking(40,undefined,'pending');
   const arrival=JSON.parse(await sql("select resolve_customer_display_check_in_identity('display-qa','3125550101','Maya','walk-in',null,false);"));
   assert.equal(arrival.visit.source,'walk_in');assert.equal(arrival.visit.appointmentId,null);
   assert.equal((await scalar('select status from bookings'))[0].status,'pending');
  });
  await t.test('reschedule reuses identity; cancellation/no-show releases only nonarrived admission',async()=>{
   await reset();await booking(50);await sql(`select * from get_customer_visit_queue('${salon}',100);`);
   const first=(await scalar('select id from customer_visits'))[0].id;
   await sql(`update bookings set start_at=statement_timestamp()+interval '30 minutes' where id='${id(50)}';select * from get_customer_visit_queue('${salon}',100);`);
   assert.equal((await scalar('select status from customer_visits'))[0].status,'cancelled');
   await sql(`update bookings set start_at=statement_timestamp()-interval '1 minute' where id='${id(50)}';select * from get_customer_visit_queue('${salon}',100);`);
   assert.equal((await scalar('select id from customer_visits'))[0].id,first);
   await sql(`update bookings set status='no_show' where id='${id(50)}';select * from get_customer_visit_queue('${salon}',100);`);
   assert.equal((await scalar('select status from customer_visits'))[0].status,'cancelled');
   await sql(`update bookings set status='confirmed' where id='${id(50)}';select * from get_customer_visit_queue('${salon}',100);select confirm_customer_visit_arrival('${first}');update bookings set status='cancelled';select * from get_customer_visit_queue('${salon}',100);`);
   assert.equal((await scalar('select status from customer_visits'))[0].status,'waiting');
  });
  await t.test('manually removed admission does not reappear; active service is preserved',async()=>{
   await reset();await booking(60);await sql(`select * from get_customer_visit_queue('${salon}',100);update customer_visits set status='cancelled',cancelled_reason='Removed by owner';select * from get_customer_visit_queue('${salon}',100);`);
   assert.equal((await scalar('select status from customer_visits'))[0].status,'cancelled');
   await reset();await booking(61);await sql(`select * from get_customer_visit_queue('${salon}',100);update customer_visits set status='in_service';update bookings set status='cancelled';select * from get_customer_visit_queue('${salon}',100);`);
   assert.equal((await scalar('select status from customer_visits'))[0].status,'in_service');
  });
  await t.test('Owner selection is authorized and receipt retry cannot complete a later visit',async()=>{
   await reset();await booking(70);await sql(`select * from get_customer_visit_queue('${salon}',100);`);
   const visit=(await scalar('select id from customer_visits'))[0].id;
   await assert.rejects(sql(`set test.authorized='false';select prepare_owner_waiting_visit('${salon}','${visit}');`),/POS access required/);
   const selection=JSON.parse(await sql(`select prepare_owner_waiting_visit('${salon}','${visit}');`));assert.equal(selection.visitId,visit);assert.equal(selection.sharedTicket,null);
   const receipt=JSON.stringify({requestId:id(71),customerId:customer,customerVisitId:visit});
   await sql(`select submit_owner_workspace_receipt_core('${salon}',null,'${receipt}'::jsonb,current_date);`);
   assert.equal((await scalar('select status from customer_visits'))[0].status,'completed');
   await sql(`select create_or_reuse_customer_visit('${salon}','${customer}','walk_in',null,'{}');select submit_owner_workspace_receipt_core('${salon}',null,'${receipt}'::jsonb,current_date);`);
   assert.equal((await scalar("select count(*)::int n from customer_visits where status='waiting'"))[0].n,1);
   assert.equal((await scalar('select count(*)::int n from pos_tickets'))[0].n,1);
  });
  await t.test('private admission/arrival helpers stay unavailable to anonymous and authenticated callers',async()=>{
   for(const role of ['anon','authenticated'])for(const signature of ['sync_due_appointment_visits(uuid)','confirm_customer_visit_arrival(uuid,jsonb)','create_or_reuse_customer_visit(uuid,uuid,text,uuid,jsonb)','customer_visit_queue_rows(uuid,integer)']){
    assert.equal(await sql(`select has_function_privilege('${role}','public.${signature}','EXECUTE');`),'f');
   }
  });
 }finally {
  if(started)await run(executable('pg_ctl'),['-D',data,'-m','fast','-w','stop']);
 }
});
