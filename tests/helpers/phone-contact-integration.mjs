import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';

// Run only inside the caller's isolated Supabase fixture. All triggers remain
// enabled. No provider, system credential or existing account is used.
export function runContactIntegration(f) {
  const actor = f.person('contact-review');
  const worker = { token: f.serviceToken };
  const phone = '+14145550175';
  const account = randomUUID(), salon = randomUUID(), other = randomUUID();
  const customer = randomUUID(), second = randomUUID(), booking = randomUUID(), past = randomUUID();
  const staff = randomUUID(), invitation = randomUUID(), message = randomUUID(), pending = randomUUID();
  const token = () => f.rememberToken(randomBytes(32).toString('hex'));
  const original = token(), otherToken = token();
  f.sql(`
    insert into accounts(id,name) values('${account}','Contact fixture');
    insert into locations(id,account_id,name) values
      ('${salon}','${account}','Contact fixture one'), ('${other}','${account}','Contact fixture two');
    insert into customers(id,location_id,name,phone,email) values
      ('${customer}','${salon}','Contact One','(414) 555-0175','${actor.email}'),
      ('${second}','${other}','Contact Two','${phone}',null);
    insert into bookings(id,salon_id,customer_id,start_at,end_at,status,confirmation_status,source,
       customer_cancellation_token_hash,payment_status,deposit_paid_cents) values
      ('${booking}','${salon}','${customer}',now()+interval '3 days',now()+interval '3 days 30 minutes',
       'confirmed','confirmed','public_profile','${original}','paid',500),
      ('${past}','${other}','${second}',now()+interval '4 days',now()+interval '4 days 30 minutes',
       'confirmed','confirmed','owner_manual','${otherToken}','not_required',0);
    insert into staff(id,salon_id,display_name,phone) values('${staff}','${salon}','Contact fixture staff','${phone}');
    insert into staff_salon_connection_requests(id,salon_id,staff_id,direction,initiated_by_user_id,
       target_phone_e164,status,token_hash,expires_at) values
      ('${invitation}','${salon}','${staff}','salon_invite','${actor.profileId}','${phone}','pending','${token()}',now()+interval '1 day');
    insert into booking_message_outbox(id,salon_id,booking_id,channel,event_key,recipient,message,state)
      select '${message}',salon_id,id,'sms','reminder:'||extract(epoch from start_at)::text,
        '${phone}','Synthetic reminder','sending' from bookings where id='${booking}';
    insert into booking_message_outbox(id,salon_id,booking_id,channel,event_key,recipient,message,state)
      values('${pending}','${other}','${past}','sms','contact:pending','${phone}','Synthetic pending','pending');
  `);
  const getPath = () => f.rpc(worker,'booking_message_manage_path',{p_message_id:message});
  const snapshot = () => f.sql(`select md5((to_jsonb(b)-'customer_cancellation_token_hash')::text)
    from public.bookings b where b.id='${booking}'`);
  const before = snapshot();
  assert.equal(getPath(), '/booking/manage/' + original);
  assert.equal(f.rpc(null,'get_public_booking_by_manage_token',{raw_token:original}).booking.id,booking);
  assert.ok(f.http(3000,'/rpc/quarantine_account_phone_contacts','POST',{p_phone:phone,p_user_id:actor.profileId},actor.token).status >= 400);
  f.sql(`begin;
    insert into reylumi_security.phone_requests(target,owner_id,state) values('${phone}','${actor.authId}','lost');
    select public.quarantine_account_phone_contacts('${phone}','${actor.profileId}');
    commit;`);
  assert.equal(snapshot(),before,'only the bearer token changes, including on a paid deposit');
  assert.equal(getPath(),null);
  assert.equal(f.sql(`select state from booking_message_outbox where id='${pending}'`),'skipped');
  assert.equal(f.sql(`select status='revoked' and token_hash is null from staff_salon_connection_requests where id='${invitation}'`),'t');
  for (const raw_token of [original,otherToken]) {
    assert.equal(f.rpc(null,'get_public_booking_by_manage_token',{raw_token})?.booking,undefined);
    assert.equal(f.rpc(actor,'claim_guest_booking_by_manage_token',{raw_token}).code,'invalid_token');
    assert.equal(f.rpc(null,'cancel_public_booking_by_manage_token',{raw_token,p_reason:null}).code,'invalid_token');
    assert.equal(f.rpc(null,'reschedule_public_booking_by_manage_token',{raw_token,p_start_at:'2099-01-01T10:00:00Z'}).code,'invalid_token');
  }
  const request = randomUUID();
  assert.deepEqual(f.rpc(worker,'request_booking_manage_links',{p_channel:'email',p_contact:actor.email,p_request:request}),{ok:true});
  const recovered = f.rpc(worker,'claim_booking_link_recovery_messages',{p_limit:20,p_email_ready:true,p_sms_ready:false})
    .find(row => row.booking_id === booking && row.event_key === 'recovery:' + request);
  assert.equal(recovered?.recipient,actor.email);
  const path = f.rpc(worker,'booking_message_manage_path',{p_message_id:recovered.id});
  assert.match(path,/^\/booking\/manage\/[a-f0-9]{64}$/);
  const latest = f.rememberToken(path.split('/').at(-1));
  assert.notEqual(latest,original);
  assert.equal(f.rpc(null,'get_public_booking_by_manage_token',{raw_token:latest}).booking.id,booking);
  assert.equal(snapshot(),before);
}
