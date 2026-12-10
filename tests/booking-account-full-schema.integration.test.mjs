import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import {spawn} from 'node:child_process';
import { startIsolatedSupabase } from './helpers/isolated-supabase-fixture.mjs';

// Independent real PostgREST transactions for winner/lock-order probes. Fixture
// credentials travel over stdin only; no provider or host network is involved.
function concurrentRpc(f,person,name,args){
  const docker=process.env.TEST_DOCKER_PATH||(process.platform==='win32'?'C:/Program Files/Docker/Docker/resources/bin/docker.exe':'docker');
  const context=process.env.TEST_DOCKER_CONTEXT||(process.platform==='win32'?'desktop-linux':'default');
  return new Promise((resolve,reject)=>{
    const child=spawn(docker,['--context',context,'exec','-i',f.evidence.containers.db,'curl','--config','-'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let output='',error='';const timer=setTimeout(()=>child.kill(),25000);
    child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>error+=chunk);
    child.on('error',reject);child.on('close',code=>{clearTimeout(timer);if(code!==0)return reject(Error(f.redact(error||'Concurrent fixture RPC failed')));
      const separator=output.includes('\r\n\r\n')?'\r\n\r\n':'\n\n',index=output.indexOf(separator);
      try{resolve({status:Number(output.slice(0,index).match(/^HTTP\/\S+ (\d+)/)?.[1]),data:JSON.parse(output.slice(index+separator.length))});}catch{reject(Error('Concurrent fixture RPC returned an invalid body'));}});
    const config=[`url = ${JSON.stringify('http://127.0.0.1:3000/rpc/'+name)}`,'request = "POST"','silent','show-error','include','max-time = 20','header = "Content-Type: application/json"',person?`header = ${JSON.stringify('Authorization: Bearer '+person.token)}`:'',`data = ${JSON.stringify(JSON.stringify(args))}`].filter(Boolean).join('\n');
    child.stdin.end(config);
  });
}

test('all installed migrations preserve booking account continuity, identity reports and bound Gift approval over real Auth/PostgREST', {
  skip: process.env.RUN_ISOLATED_SUPABASE !== '1', timeout: 900000,
}, async t => {
  const images = { db: 'public.ecr.aws/supabase/postgres:17.11.0.006', auth: 'public.ecr.aws/supabase/gotrue:v2.197.0', storage: 'public.ecr.aws/supabase/storage-api:v1.84.19', rest: 'public.ecr.aws/supabase/postgrest:v16.5' };
  const f = await startIsolatedSupabase('booking-continuity', images, { allowConcurrentFixtureCleanup: true });
  const checks = [];
  const check = async (name, run) => {
    let failed;
    await t.test(name, async () => { console.log('Full-schema continuity: ' + name); try { await run(); checks.push(name); } catch (error) { failed = error; throw error; } });
    if (failed) throw failed;
  };
  try {
    const owner = f.person('salon-owner'), guest = f.person('booking-guest'), outsider = f.person('outsider');
    // Synthetic proof/fixture settings only. No SMS/email verification provider
    // or dispatcher is configured; all containers share --network none.
    f.sql(`update abuse_system_settings set require_signed_context=false where id;update auth.users set phone_confirmed_at=now() where id='${owner.authId}';`);
    const account = f.rpc(owner, 'ensure_personal_account_for_current_user', { p_account_name: 'Booking continuity fixture' })[0].account_id;
    const salon = f.rpc(owner, 'create_account_salon_with_owner_staff', { p_account_id: account, p_create_request_key: randomUUID(), p_name: 'Booking continuity fixture', p_owner_is_staff: false, p_phone: null, p_address_line1: null, p_address_line2: null, p_city: null, p_state: null, p_postal_code: null, p_country: 'US' }).salon_id;
    assert.ok(salon);
    const customer = randomUUID(), booking = randomUUID(), messageBooking = randomUUID(), card = randomUUID(), session = randomUUID();
    const phone = '+14145550123', manage = f.rememberToken(randomBytes(32).toString('hex')), messageManage = f.rememberToken(randomBytes(32).toString('hex'));
    const draft = f.rememberToken(randomBytes(32).toString('hex')), mobile = f.rememberToken(randomBytes(32).toString('hex'));
    f.sql(`update booking_settings set confirmation_email_enabled=true,confirmation_sms_enabled=false,reminder_enabled=false where salon_id='${salon}';
      insert into customers(id,location_id,name,phone,email) values('${customer}','${salon}','Fixture Guest','${phone}','${guest.email}');
      insert into bookings(id,salon_id,customer_id,start_at,end_at,status,confirmation_status,source,customer_cancellation_token_hash)
      values('${booking}','${salon}','${customer}',now()+interval '10 days',now()+interval '10 days 30 minutes','confirmed','confirmed','public_profile','${manage}'),
      ('${messageBooking}','${salon}','${customer}',now()+interval '11 days',now()+interval '11 days 30 minutes','confirmed','confirmed','owner_manual','${messageManage}');`);

    await check('anonymous secure token reads saved contact; authenticated exact-token claim is idempotent and cannot be stolen', async () => {
      const preview = f.rpc(null, 'get_public_booking_by_manage_token', { raw_token: manage });
      assert.equal(preview.customer.email, guest.email); assert.equal(preview.customer.phone, phone); assert.equal(preview.customer.name, 'Fixture Guest');
      assert.ok(f.http(3000, '/rpc/claim_guest_booking_by_manage_token', 'POST', { raw_token: manage }).status >= 400);
      assert.equal(f.rpc(guest, 'claim_guest_booking_by_manage_token', { raw_token: manage }).ok, true);
      assert.equal(f.rpc(guest, 'claim_guest_booking_by_manage_token', { raw_token: manage }).idempotent, true);
      const rejected = f.rpc(outsider, 'claim_guest_booking_by_manage_token', { raw_token: manage }); assert.equal(rejected.ok, false); assert.equal(rejected.code, 'booking_not_available');
      const owned = f.rpc(guest, 'get_customer_booking_rows', { p_booking_id: booking, p_limit: 1 }); assert.equal(owned.length, 1); assert.equal(owned[0].id, booking); assert.equal('customer_cancellation_token_hash' in owned[0], false);
      assert.deepEqual(f.rpc(outsider, 'get_customer_booking_rows', { p_booking_id: booking, p_limit: 1 }), []);
    });

    await check('message worker alone resolves stable link and stale recipient is rejected', async () => {
      const message = f.sql(`select id from booking_message_outbox where booking_id='${messageBooking}' and channel='email' order by created_at desc limit 1`); assert.match(message, /^[0-9a-f-]{36}$/);
      f.sql(`update booking_message_outbox set state='sending' where id='${message}';`);
      assert.ok(f.http(3000, '/rpc/booking_message_manage_path', 'POST', { p_message_id: message }, guest.token).status >= 400);
      assert.equal(f.rpc({ token: f.serviceToken }, 'booking_message_manage_path', { p_message_id: message }), `/booking/manage/${messageManage}`);
      f.sql(`update customers set email='changed.fixture@example.invalid' where id='${customer}';`);
      assert.equal(f.rpc({ token: f.serviceToken }, 'booking_message_manage_path', { p_message_id: message }), null);
      f.sql(`update customers set email='${guest.email}' where id='${customer}';`);
    });

    await check('real recovery queue is private, contact-bound and does not resend uncertain delivery', async () => {
      const request = randomUUID();
      const args = { p_channel: 'email', p_contact: guest.email.toUpperCase(), p_request: request };
      assert.ok(f.http(3000, '/rpc/request_booking_manage_links', 'POST', args).status >= 400);
      assert.ok(f.http(3000, '/rpc/request_booking_manage_links', 'POST', args, guest.token).status >= 400);
      assert.deepEqual(f.rpc({ token: f.serviceToken }, 'request_booking_manage_links', args), { ok: true });
      assert.deepEqual(f.rpc({ token: f.serviceToken }, 'request_booking_manage_links', args), { ok: true });
      assert.equal(f.sql(`select count(*) from booking_link_recovery_targets where request_id='${request}'`), '2');
      const claimed = f.rpc({ token: f.serviceToken }, 'claim_booking_link_recovery_messages', { p_limit: 20, p_email_ready: true, p_sms_ready: false });
      assert.equal(claimed.length, 2);
      const recoveryMessage = claimed.find(row => row.booking_id === messageBooking);
      assert.equal(recoveryMessage.recipient, guest.email);
      assert.equal(f.rpc({ token: f.serviceToken }, 'booking_message_manage_path', { p_message_id: recoveryMessage.id }), `/booking/manage/${messageManage}`);
      f.sql(`update booking_message_outbox set state='unknown' where id='${recoveryMessage.id}';`);
      assert.deepEqual(f.rpc({ token: f.serviceToken }, 'claim_booking_link_recovery_messages', {}), []);
      assert.equal(f.sql(`select state from booking_message_outbox where id='${recoveryMessage.id}'`), 'unknown');
      const unknownContact = f.rpc({ token: f.serviceToken }, 'request_booking_manage_links', { p_channel: 'email', p_contact: 'nobody.fixture@example.invalid', p_request: randomUUID() });
      assert.deepEqual(unknownContact, { ok: true });
      assert.ok(f.http(3000, '/rpc/request_salon_booking_manage_link', 'POST', { p_booking: messageBooking, p_channel: 'email', p_request: randomUUID() }, outsider.token).status >= 400);
      assert.deepEqual(f.rpc(owner, 'request_salon_booking_manage_link', { p_booking: messageBooking, p_channel: 'email', p_request: randomUUID() }), { ok: false, code: 'cooldown' });
    });

    await check('owned report is idempotent, stays private from salon review and cannot be read/reported by another account', async () => {
      f.sql(`update users set phone='${phone}',display_name='Fixture Guest' where id='${guest.profileId}';
        insert into customer_verified_phones(user_id,normalized_phone,verification_method) values('${guest.profileId}','${phone}','auth_phone') on conflict(normalized_phone) do nothing;`);
      const request = randomUUID(); const report = f.rpc(guest, 'report_my_visit_identity', { p_kind: 'booking', p_record: booking, p_request: request }); assert.equal(report.report.status, 'pending_name_check');
      assert.equal(f.rpc(guest, 'report_my_visit_identity', { p_kind: 'booking', p_record: booking, p_request: request }).idempotent, true);
      assert.equal(f.rpc(guest, 'report_my_visit_identity', { p_kind: 'booking', p_record: booking, p_request: randomUUID() }).coalesced, true);
      assert.ok(f.http(3000, '/rpc/report_my_visit_identity', 'POST', { p_kind: 'booking', p_record: booking, p_request: randomUUID() }, outsider.token).status >= 400);
      assert.ok(f.http(3000, '/rpc/get_my_visit_identity_report', 'POST', { p_kind: 'booking', p_record: booking }, outsider.token).status >= 400);
      assert.equal(f.rpc(guest, 'get_my_visit_identity_report', { p_kind: 'booking', p_record: booking }).report.status, 'pending_name_check');
      assert.ok(f.http(3000, '/rpc/get_salon_visit_identity_reports', 'POST', { p_salon: salon, p_customer: customer }, owner.token).status >= 400);
      assert.ok(f.http(3000, '/rpc/get_salon_visit_identity_reports', 'POST', { p_salon: salon, p_customer: customer }, outsider.token).status >= 400);
      assert.equal(f.sql(`select count(*) from app_notifications where recipient_user_id='${owner.profileId}' and event_key='visit-identity-report:${request}'`), '0');
      assert.equal(f.sql(`select count(*) from customer_identity_name_challenges where salon_id='${salon}' and normalized_phone='${phone}' and status='pending_name_check'`), '1');
    });

    await check('real terminal wrapper requires name only for the reported salon phone and hides expected identity', async () => {
      f.sql(`insert into pos_live_drafts(salon_id,token) values('${salon}','${draft}');`);
      const args = { p_token: draft, p_phone: phone, p_customer_name: null, p_request_id: randomUUID() };
      const missing = f.rpc(null, 'resolve_customer_display_check_in_identity', args); assert.equal(missing.ok, false); assert.equal(missing.code, 'profile_required');
      const wrong = f.rpc(null, 'resolve_customer_display_check_in_identity', { ...args, p_customer_name: 'Unrelated Synthetic', p_request_id: randomUUID() }); assert.equal(wrong.ok, false); assert.equal(wrong.code, 'identity_name_mismatch'); assert.doesNotMatch(JSON.stringify(wrong), /Fixture Guest|customerId|candidates/);
      const suggestions = f.rpc(null, 'search_pos_live_draft_customers_by_phone', { p_token: draft, p_phone: '5550123' }); assert.deepEqual(suggestions, []);
      assert.ok(f.http(3000, '/rpc/check_reported_pos_phone_name', 'POST', { p_salon: salon, p_phone: phone, p_name: 'Fixture' }, outsider.token).status >= 400);
      const checked = f.rpc(null, 'resolve_customer_display_check_in_identity', { ...args, p_customer_name: 'Fixture Guest', p_request_id: randomUUID() });
      assert.equal(checked.ok, true, f.redact('Correct-name terminal wrapper failed: ' + JSON.stringify(checked)));
      assert.equal(f.rpc(guest, 'get_my_visit_identity_report', { p_kind: 'booking', p_record: booking }).report.status, 'name_verified');
      assert.equal(f.sql(`select status from customer_identity_name_challenges where salon_id='${salon}' and normalized_phone='${phone}'`), 'name_verified');
      const visits = f.json(`select coalesce(json_agg(json_build_object('id',v.id,'customerId',v.customer_id,'status',v.status)),'[]') from customer_visits v join customers c on c.id=v.customer_id where v.salon_id='${salon}' and normalize_customer_claim_phone(c.phone)='${phone}'`);
      assert.equal(visits.length, 1); assert.equal(visits[0].status, 'waiting');
      const phoneOnly = f.rpc(null, 'resolve_customer_display_check_in_identity', { ...args, p_customer_name: null, p_request_id: randomUUID() });
      assert.equal(phoneOnly.ok, true, f.redact('Phone-only return failed after name check: ' + JSON.stringify(phoneOnly)));
      assert.equal(f.sql(`select count(*) from customer_visits where salon_id='${salon}'`), '1');
    });

    await check('original authenticated app check-in still resolves its own report without salon handling', async () => {
      const service = randomUUID();
      f.sql(`insert into services(id,salon_id,name,base_price,duration_minutes) values('${service}','${salon}','Resolution fixture service',25,30);`);
      const entry = f.rpc(null, 'personal_checkin_entry', { p_token: draft }); assert.ok(entry);
      const oldRequest = randomUUID(), firstVisit = f.rpc(guest, 'personal_qr_checkin', { p_entry: entry, p_services: [service], p_request: oldRequest }); assert.ok(firstVisit);
      const reportArgs = () => ({ p_kind: 'booking', p_record: booking, p_request: randomUUID() });
      const pending = f.rpc(guest, 'report_my_visit_identity', reportArgs()).report;
      f.rpc(guest, 'personal_qr_issue');
      f.rpc(guest, 'personal_qr_checkin', { p_entry: entry, p_services: [service], p_request: oldRequest });
      assert.equal(f.rpc(guest, 'get_my_visit_identity_report', { p_kind: 'booking', p_record: booking }).report.status, 'pending_name_check');
      const reviewArgs = { p_salon: salon, p_report: pending.id, p_outcome: 'reviewed', p_note: 'A disabled legacy salon review.', p_request: randomUUID() };
      for(const person of [owner,outsider])assert.ok(f.http(3000, '/rpc/resolve_salon_visit_identity_report', 'POST', reviewArgs, person.token).status >= 400);
      const context = f.rpc(guest, 'get_visit_identity_report_support_context', { p_report: pending.id }); assert.equal(context.visit_identity_report_id, pending.id); assert.doesNotMatch(JSON.stringify(context), /14145550123/);
      assert.ok(f.http(3000, '/rpc/get_visit_identity_report_support_context', 'POST', { p_report: pending.id }, outsider.token).status >= 400);
      const support = f.rpc(guest, 'submit_user_support_case', { p_request_id: randomUUID(), p_category: 'account', p_summary: 'Fixture report context', p_message: 'Please review this synthetic identity report.', p_context: { visit_identity_report_id: pending.id, visit_identity_status: 'forged' } });
      assert.equal(f.sql(`select support_context->>'visit_identity_status' from platform_reports where id='${support}'`), 'pending_name_check');
      f.rpc(guest, 'personal_qr_checkin', { p_entry: entry, p_services: [service], p_request: randomUUID() });
      assert.equal(f.rpc(guest, 'get_my_visit_identity_report', { p_kind: 'booking', p_record: booking }).report.status, 'app_verified');
      f.rpc(guest, 'report_my_visit_identity', reportArgs());
      f.sql(`update users set display_name='' where id='${guest.profileId}';`);
      assert.equal(f.rpc(guest, 'get_my_visit_identity_report', { p_kind: 'booking', p_record: booking }).report.status, 'pending_name_check');
      const blank = f.rpc(null, 'resolve_customer_display_check_in_identity', { p_token: draft, p_phone: phone, p_customer_name: null, p_request_id: randomUUID() });
      assert.equal(blank.ok, false); assert.equal(blank.appConfirmationOnly,true);
      f.rpc(guest, 'personal_qr_checkin', { p_entry: entry, p_services: [service], p_request: randomUUID() });
      assert.equal(f.rpc(guest, 'get_my_visit_identity_report', { p_kind: 'booking', p_record: booking }).report.status, 'app_verified');
      f.sql(`update users set display_name='A' where id='${guest.profileId}';`);
      f.rpc(guest, 'report_my_visit_identity', reportArgs());
      assert.equal(f.rpc(null, 'resolve_customer_display_check_in_identity', { p_token: draft, p_phone: phone, p_customer_name: 'A', p_request_id: randomUUID() }).ok, true);
      assert.equal(f.rpc(guest, 'get_my_visit_identity_report', { p_kind: 'booking', p_record: booking }).report.status, 'name_verified');
      f.sql(`update users set display_name='Fixture Guest' where id='${guest.profileId}';`);
    });

    await check('queued account approval is terminal-bound and finishes only the real canonical owned check-in',async()=>{
      const saveReport=()=>f.rpc(guest,'report_my_visit_identity',{p_kind:'booking',p_record:booking,p_request:randomUUID()});
      saveReport();const originalVisits=f.sql(`select count(*) from customer_visits where salon_id='${salon}'`);
      const startArgs={p_token:draft,p_phone:phone,p_request:randomUUID()};
      const started=f.rpc(null,'begin_reported_check_in_approval',startArgs),attempt=started.attempt.id;assert.equal(started.attempt.status,'pending');
      assert.equal(f.rpc(null,'begin_reported_check_in_approval',startArgs).attempt.id,attempt);
      assert.equal(f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).attempt.id,attempt);
      assert.equal(f.sql(`select count(*) from app_notifications where event_key='check-in-identity:${attempt}'`),'1');
      assert.equal(f.rpc({token:f.serviceToken},'reported_check_in_approval_is_current',{p_attempt:attempt,p_recipient:guest.profileId}),true);
      assert.ok(f.http(3000,'/rpc/get_my_reported_check_in_approval','POST',{p_attempt:attempt},outsider.token).status>=400);
      assert.equal(f.rpc(null,'read_reported_check_in_approval',{p_token:mobile,p_attempt:attempt}).ok,false);
      assert.equal(f.rpc(null,'complete_reported_check_in_approval',{p_token:draft,p_attempt:attempt,p_phone:phone}).code,'approval_pending');
      assert.equal(f.sql(`select count(*) from customer_visits where salon_id='${salon}'`),originalVisits);
      const response={p_attempt:attempt,p_accept:true,p_request:randomUUID()};
      f.rpc(guest,'respond_reported_check_in_approval',response);f.rpc(guest,'respond_reported_check_in_approval',response);
      assert.equal(f.rpc(guest,'get_my_visit_identity_report',{p_kind:'booking',p_record:booking}).report.status,'pending_name_check');
      const completeArgs={p_token:draft,p_attempt:attempt,p_phone:phone};const result=f.rpc(null,'complete_reported_check_in_approval',completeArgs);
      assert.equal(result.ok,true,f.redact(JSON.stringify(result)));assert.equal(result.mode,'check_in');assert.ok(result.visit.id);
      assert.deepEqual(f.rpc(null,'complete_reported_check_in_approval',completeArgs),result);
      assert.equal(f.sql(`select count(*) from customer_identity_checkin_requests where request_id='reported-app:${attempt}'`),'1');
      assert.equal(f.sql(`select count(*) from customer_visits where salon_id='${salon}'`),originalVisits);
      assert.equal(f.rpc(guest,'get_my_visit_identity_report',{p_kind:'booking',p_record:booking}).report.status,'app_verified');
      assert.equal(f.rpc({token:f.serviceToken},'reported_check_in_approval_is_current',{p_attempt:attempt,p_recipient:guest.profileId}),false);
      // A newer meaningful identity action fences even successful-result replay.
      f.rpc(null,'resolve_customer_display_check_in_identity',{p_token:draft,p_phone:'+14145550999',p_customer_name:'Other synthetic',p_request_id:randomUUID()});
      assert.equal(f.rpc(null,'complete_reported_check_in_approval',completeArgs).code,'approval_unavailable');
      saveReport();let a=f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).attempt.id;
      f.rpc(guest,'respond_reported_check_in_approval',{p_attempt:a,p_accept:false,p_request:randomUUID()});
      assert.equal(f.rpc(null,'complete_reported_check_in_name',{p_token:draft,p_attempt:a,p_phone:phone,p_name:'Fixture Guest'}).code,'approval_declined');
      a=f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).attempt.id;
      f.sql(`update reported_check_in_approvals set expires_at=now()-interval '1 second' where id='${a}';`);
      assert.equal(f.rpc(null,'complete_reported_check_in_approval',{p_token:draft,p_attempt:a,p_phone:phone}).code,'approval_expired');
      assert.equal(f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).code,'approval_rate_limited');
      f.sql(`update reported_check_in_approvals set requested_at=now()-interval '4 minutes' where salon_id='${salon}';`);
      a=f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).attempt.id;
      f.rpc(guest,'respond_reported_check_in_approval',{p_attempt:a,p_accept:true,p_request:randomUUID()});
      f.sql(`update pos_live_drafts set receipt_version=receipt_version+1,subtotal=25,total=25 where token='${draft}';`);
      assert.equal(f.rpc(null,'complete_reported_check_in_approval',{p_token:draft,p_attempt:a,p_phone:phone}).code,'approval_cancelled');
      f.sql(`update pos_live_drafts set receipt_version=receipt_version+1,subtotal=0,total=0 where token='${draft}';update users set display_name='' where id='${guest.profileId}';`);
      a=f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).attempt.id;
      f.rpc(guest,'respond_reported_check_in_approval',{p_attempt:a,p_accept:true,p_request:randomUUID()});
      assert.equal(f.rpc(null,'complete_reported_check_in_approval',{p_token:draft,p_attempt:a,p_phone:phone}).ok,true);
      f.sql(`update users set display_name='Fixture Guest' where id='${guest.profileId}';`);

      // The name and app completion are two real concurrent transactions; both
      // may observe the single stored winner, but only one canonical request runs.
      saveReport();f.sql(`update reported_check_in_approvals set requested_at=now()-interval '4 minutes' where salon_id='${salon}';`);
      a=f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).attempt.id;
      f.rpc(guest,'respond_reported_check_in_approval',{p_attempt:a,p_accept:true,p_request:randomUUID()});
      const winners=await Promise.all([
        concurrentRpc(f,null,'complete_reported_check_in_approval',{p_token:draft,p_attempt:a,p_phone:phone}),
        concurrentRpc(f,null,'complete_reported_check_in_name',{p_token:draft,p_attempt:a,p_phone:phone,p_name:'Fixture Guest'}),
      ]);
      for(const winner of winners){assert.equal(winner.status,200,f.redact(JSON.stringify(winner)));assert.equal(winner.data.ok,true,f.redact(JSON.stringify(winner)));}
      assert.deepEqual(winners[0].data,winners[1].data);
      assert.equal(f.sql(`select count(*) from customer_identity_checkin_requests where request_id='reported-app:${a}'`),'1');
      saveReport();a=f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).attempt.id;
      const declineRace=await Promise.all([
        concurrentRpc(f,guest,'respond_reported_check_in_approval',{p_attempt:a,p_accept:false,p_request:randomUUID()}),
        concurrentRpc(f,null,'complete_reported_check_in_name',{p_token:draft,p_attempt:a,p_phone:phone,p_name:'Fixture Guest'}),
      ]);
      for(const response of declineRace)assert.equal(response.status,200,f.redact(JSON.stringify(response)));
      const final=f.rpc(null,'read_reported_check_in_approval',{p_token:draft,p_attempt:a}).attempt.status;
      assert.ok(['completed','declined'].includes(final));
      assert.equal(f.sql(`select count(*) from customer_identity_checkin_requests where request_id='reported-app:${a}'`),final==='completed'?'1':'0');
      if(final==='declined')assert.equal(declineRace[1].data.code,'approval_declined');

      // Two reported phones switch on separate terminals in opposite order.
      // Neither transaction may lock the old phone while waiting on the new.
      const otherPhone='+14145550999',otherCustomer=f.sql(`select id from customers where location_id='${salon}' and normalize_customer_claim_phone(phone)='${otherPhone}' limit 1`),otherBooking=randomUUID(),otherDraft=f.rememberToken(randomBytes(32).toString('hex'));
      f.sql(`update users set phone='${otherPhone}' where id='${outsider.profileId}';insert into customer_verified_phones(user_id,normalized_phone,verification_method) values('${outsider.profileId}','${otherPhone}','auth_phone');
        update customers set customer_user_id='${outsider.profileId}' where id='${otherCustomer}';
        insert into bookings(id,salon_id,customer_id,customer_user_id,start_at,end_at,status,confirmation_status,source) values('${otherBooking}','${salon}','${otherCustomer}','${outsider.profileId}',now()+interval '20 days',now()+interval '20 days 30 minutes','confirmed','confirmed','owner_manual');
        insert into pos_live_drafts(salon_id,token) values('${salon}','${otherDraft}');update reported_check_in_approvals set requested_at=now()-interval '4 minutes' where salon_id='${salon}';`);
      f.rpc(outsider,'report_my_visit_identity',{p_kind:'booking',p_record:otherBooking,p_request:randomUUID()});saveReport();
      const first=f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).attempt.id;
      const second=f.rpc(null,'begin_reported_check_in_approval',{p_token:otherDraft,p_phone:otherPhone,p_request:randomUUID()}).attempt.id;
      const switches=await Promise.all([
        concurrentRpc(f,null,'resolve_customer_display_check_in_identity',{p_token:draft,p_phone:otherPhone,p_request_id:randomUUID()}),
        concurrentRpc(f,null,'resolve_customer_display_check_in_identity',{p_token:otherDraft,p_phone:phone,p_request_id:randomUUID()}),
      ]);
      for(const switched of switches){assert.equal(switched.status,200,f.redact(JSON.stringify(switched)));assert.equal(switched.data.code,'profile_required');}
      assert.equal(f.rpc(null,'read_reported_check_in_approval',{p_token:draft,p_attempt:first}).attempt.status,'cancelled');
      assert.equal(f.rpc(null,'read_reported_check_in_approval',{p_token:otherDraft,p_attempt:second}).attempt.status,'cancelled');

      // Conflicting established CRM owners must remain ambiguous. An app Yes
      // cannot select/merge another account or leak canonical candidate hints.
      const conflictingCustomer=randomUUID();
      f.sql(`insert into customers(id,location_id,name,phone,customer_user_id) values('${conflictingCustomer}','${salon}','Separate established synthetic account','${phone}','${outsider.profileId}');`);
      const beforeAmbiguous=f.sql(`select count(*) from customer_visits where salon_id='${salon}'`);
      a=f.rpc(null,'begin_reported_check_in_approval',{...startArgs,p_request:randomUUID()}).attempt.id;
      f.rpc(guest,'respond_reported_check_in_approval',{p_attempt:a,p_accept:true,p_request:randomUUID()});
      const ambiguous=f.rpc(null,'complete_reported_check_in_approval',{p_token:draft,p_attempt:a,p_phone:phone});
      assert.equal(ambiguous.ok,false);assert.equal(ambiguous.code,'approval_unavailable');assert.doesNotMatch(JSON.stringify(ambiguous),/candidates|Separate established|Fixture Guest/);
      assert.equal(f.sql(`select count(*) from customer_visits where salon_id='${salon}'`),beforeAmbiguous);
      assert.equal(f.sql(`select count(*) from customers where id in('${customer}','${conflictingCustomer}')`),'2');
      assert.equal(f.rpc(guest,'get_my_visit_identity_report',{p_kind:'booking',p_record:booking}).report.status,'pending_name_check');
    });

    await check('real owned Gift approval binds displayed session, revision and total; old/wrong-owner calls cannot approve', async () => {
      f.sql(`insert into gift_cards(id,salon_id,owner_id,balance,issued,request_id,design) values('${card}','${salon}','${guest.profileId}',10000,10000,'${randomUUID()}','{}');
        insert into gift_card_sessions(id,salon_id,draft_token,customer_id,total,mobile,receipt,receipt_key) values('${session}','${salon}','${draft}','${customer}',5000,'${mobile}','{"total":50}',gift_card_hash('{"total":50}'::jsonb::text));`);
      const args = { mobile, cardId: card, expectedSessionId: session, expectedRevision: 0, expectedTotal: 5000 };
      assert.ok(f.http(3000, '/rpc/gift_card_wallet', 'POST', { p_op: 'approve', p_args: { mobile, cardId: card } }, guest.token).status >= 400);
      assert.ok(f.http(3000, '/rpc/gift_card_wallet', 'POST', { p_op: 'approve', p_args: args }, outsider.token).status >= 400);
      const first = f.rpc(guest, 'gift_card_wallet', { p_op: 'approve', p_args: args }); assert.equal(first.session.approved, true); assert.equal(first.session.amount, 5000);
      const expiry = f.sql(`select approval_expires::text from gift_card_sessions where id='${session}'`);
      const retry = f.rpc(guest, 'gift_card_wallet', { p_op: 'approve', p_args: args }); assert.equal(retry.session.revision, first.session.revision); assert.equal(f.sql(`select approval_expires::text from gift_card_sessions where id='${session}'`), expiry);
      f.sql(`update gift_card_sessions set total=6000,revision=revision+1,approved=false where id='${session}';`);
      assert.ok(f.http(3000, '/rpc/gift_card_wallet', 'POST', { p_op: 'approve', p_args: args }, guest.token).status >= 400);
      assert.equal(f.sql(`select approved from gift_card_sessions where id='${session}'`), 'f');
      assert.ok(f.http(3000, '/rpc/gift_card_wallet_before_checkout_binding', 'POST', { p_op: 'approve', p_args: args }, guest.token).status >= 400);
      assert.equal(f.sql(`select balance from gift_cards where id='${card}'`), '10000');
    });

    f.save('acceptance.json', { passed: true, migrations: f.evidence.migrationHashes.length, checks, images, counts: {
      reports: Number(f.sql('select count(*) from customer_visit_identity_reports')),
      reportEvents: Number(f.sql('select count(*) from customer_visit_identity_report_events')),
      giftDebits: Number(f.sql("select count(*) from gift_card_ledger where kind='redeem'")),
      accountClaims: Number(f.sql(`select count(*) from booking_customer_account_claims where booking_id='${booking}'`)),
    }, limits: ['All services isolated with no egress/published ports and no production data.', 'Real Auth/PostgREST and all installed migrations; seed appointments/customer/verified-phone receipt/Gift balances are synthetic SQL setup.', 'No application HTTP signup renderer or real email/SMS/Stripe provider exercised; separate mocked API/UI tests cover signup adapter.', 'Real anonymous terminal missing/wrong/correct name check-in wrapper and subsequent phone-only active-visit reuse exercised; no financial settlement.', 'Historical byte-identical duplicate DDL handled only by existing fixture transport overlay; no historical product SQL edited.'] });
  } catch (error) {
    f.save('acceptance.json', { passed: false, migrations: f.evidence.migrationHashes.length, completedChecks: checks, error: f.redact(error.stack), productionDataTouched: false });
    throw Error(f.redact(error.stack));
  } finally { f.close(); }
});
