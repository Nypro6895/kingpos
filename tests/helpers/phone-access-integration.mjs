import {runContactIntegration} from './phone-contact-integration.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function runPhoneIntegration(f) {
  const a = f.person('old'), b = f.person('new'), legacy = f.person('pending');
  const number = '+12025550123', other = '+12025550124', unused = '+12025550125';
  const sid = user => JSON.parse(Buffer.from(user.token.split('.')[1], 'base64url')).session_id;
  const service = { token: f.serviceToken };
  const digest = 'b'.repeat(64);
  const step = (u, op, target, purpose='change', proof=null, request=null, hash=digest) =>
    f.rpc(service, 'phone_access_step', {
      p_actor: u.authId, p_sid: sid(u), p_op: op, p_phone: target, p_purpose: purpose, p_id: proof,
      p_request: request, p_digest: proof ? hash : null,
    });
  const assertOK = result => assert.equal(result.ok, true, JSON.stringify(result));
  const prove = (u, phone, purpose='change', request=null) => {
    const proof = randomUUID();
    assertOK(step(u, 'issue', phone, purpose, proof, request));
    assert.equal(step(u, 'verify', phone, purpose, proof, request, 'a'.repeat(64)).error, 'code');
    assertOK(step(u, 'verify', phone, purpose, proof, request));
    assert.ok(['expired','review'].includes(step(u, 'verify', phone, purpose, proof, request).error));
  };
  const prepare = (u, phone) => {
    prove(u, phone);
    assertOK(step(u, 'throttle', phone));
    assertOK(f.rpc(u,'begin_customer_phone_otp_challenge',{p_phone:phone}));
    const sent = f.request(9999, '/user', 'PUT', { phone }, u.token);
    assert.equal(sent.new_phone?.replace(/^\+/, ''), phone.slice(1));
    assertOK(step(u, 'arm', phone));
  };
  const bind = (u, phone, code) => {
    prepare(u, phone);
    const response = f.request(9999, '/verify', 'POST', { phone, token:code, type:'phone_change' }, u.token);
    assert.equal(response.user?.id, u.authId);
    if (response.access_token) {
      const temporary = f.rememberToken(response.access_token);
      if (sid({token:temporary}) !== sid(u)) {
        f.request(9999, '/logout?scope=local', 'POST', {}, temporary);
      }
    }
    assert.equal(f.request(9999, '/user', 'GET', undefined, u.token).id, u.authId);
    assert.equal(step(u,'list',null).phone,phone);
    assert.equal(f.sql("select phone from public.users where id='"+u.profileId+"'"),phone);
    assert.equal(f.sql("select user_id from public.customer_verified_phones where normalized_phone='"+phone+"'"),u.profileId);
  };
  f.sql("update auth.users set raw_user_meta_data=raw_user_meta_data||jsonb_build_object('signup_phone','2025550123') where id='"+legacy.authId+"';"+
    "insert into public.account_signup_phones(normalized_phone,auth_user_id) values('"+number+"','"+legacy.authId+"');");
  assert.equal(f.rpc(service,'signup_phone_available',{p_phone:'(202) 555-0123'}),true);
  assert.equal(f.http(3000, '/rpc/phone_access_step','POST',{p_actor:a.authId,p_sid:sid(a),p_op:'list',p_purpose:'change'},a.token).status,403);
  assert.equal(step(a,'arm',number).error,'expired');
  assert.equal(f.http(3000,'/users?id=eq.'+a.profileId,'PATCH',{phone:number},a.token).status,403);
  bind(a,number,'123456');
  assert.equal(f.rpc(service,'signup_phone_available',{p_phone:'2025550123'}),false);
  assert.equal(f.sql("select raw_user_meta_data->>'signup_phone' from auth.users where id='"+legacy.authId+"'"),'2025550123');
  assert.equal(f.rpc(service,'account_phone_contact_safe',{p_phone:number,p_user_id:b.profileId}),false);
  assert.equal(f.rpc(service,'account_phone_contact_safe',{p_phone:number,p_user_id:a.profileId}),true);
  bind(b,other,'654321');
  // Simulate the end of the resend cooldown, leaving ownership unchanged.
  const age = u => f.sql("update reylumi_security.phone_proofs set created_at=created_at-interval '2 minutes' where actor='"+u.authId+"';");
  age(b);
  prove(b,number);
  prove(b,number,'request');
  const list = step(a,'list',null).requests;
  assert.equal(list.length,1);
  const req = list[0];
  assert.equal(req.incoming,true);
  assert.deepEqual(Object.keys(req).sort(),['id','incoming','state','suffix']);
  assert.equal(f.rpc(service,'account_phone_contact_safe',{p_phone:number,p_user_id:a.profileId}),false);
  assert.equal(f.sql("select phone from public.users where id='"+b.profileId+"'"),other);
  assert.equal(step(b,'issue',null,'release',randomUUID(),req.id).error,'expired');
  prove(a,null,'release',req.id);
  const owner = f.request(9999,'/user','GET',undefined,a.token);
  const phoneIdentity = owner.identities.find(i=>i.provider==='phone');
  assert.ok(phoneIdentity?.identity_id);
  f.request(9999,'/user/identities/'+phoneIdentity.identity_id,'DELETE',undefined,a.token);
  assert.equal(step(b,'list',null).requests[0].state,'released');
  assert.equal(f.rpc(service,'signup_phone_available',{p_phone:number}),false);
  assert.equal(f.rpc(b,'check_my_account_phone_available',{p_phone:number}),true);
  assert.equal(f.sql("select phone is null from public.users where id='"+a.profileId+"'"),'t');
  assert.equal(f.sql("select phone from public.users where id='"+b.profileId+"'"),other);
  age(b);
  bind(b,number,'123456');
  assert.equal(step(a,'list',null).requests.length,0);
  assert.equal(f.rpc(service,'account_phone_contact_safe',{p_phone:other,p_user_id:b.profileId}),false);
  assert.equal(f.rpc(service,'account_phone_contact_safe',{p_phone:number,p_user_id:b.profileId}),true);
  assert.equal(f.rpc(service,'account_phone_contact_safe',{p_phone:number,p_user_id:a.profileId}),false);
  assert.equal(f.sql("select count(*) from public.customer_verified_phones where user_id='"+b.profileId+"'"),'1');
  assert.equal(step(b,'list',null).canReportLost,true);
  assert.equal(step(b,'issue',other,'lost',randomUUID()).error,'expired');
  prove(b,number,'lost');
  assert.equal(step(b,'list',null).canReportLost,false);
  assert.equal(f.rpc(service,'account_phone_contact_safe',{p_phone:number,p_user_id:b.profileId}),false);
  assert.equal(f.rpc(b,'check_my_account_phone_available',{p_phone:number}),false);
  assert.equal(f.rpc(service,'phone_auth_sms_allowed',{p_auth:b.authId,p_phone:number}),false);
  assert.equal(f.rpc(service,'phone_auth_sms_allowed',{p_auth:a.authId,p_phone:number}),false);
  const notices=f.rpc(service,'take_phone_security_notices');
  assert.ok(notices.length>0 && notices.every(n=>n.email.endsWith('@example.invalid')&&!n.subject.includes('202555')));
  f.rpc(service, 'take_phone_security_notices', { p_sent: notices[0].id });
  assert.equal(f.sql("select sent_at is not null from reylumi_security.phone_notices where id='"+notices[0].id+"'"),'t');
  assert.equal(f.sql("select count(*) from public.customers where customer_user_id in ('"+a.profileId+"','"+b.profileId+"')"),'0');
  const proof = randomUUID();
  assertOK(step(legacy,'issue',unused,'change',proof));
  for(let attempt=0;attempt<5;attempt++)assert.equal(step(legacy,'verify',unused,'change',proof,null,'a'.repeat(64)).error,'code');
  assert.equal(step(legacy,'verify',unused,'change',proof).error,'expired');
  assert.equal(step(legacy,'verify',number,'change',proof).error,'expired');
  age(a);
  bind(a,unused,'345678');
  age(legacy);
  prove(legacy,unused);
  prove(legacy,unused,'request');
  const disputed = step(a,'list',null).requests.find(r=>r.state==='review');
  assert.ok(disputed);
  prove(a,null,'dispute',disputed.id);
  assert.equal(step(legacy,'list',null).requests[0].state,'disputed');
  assert.equal(step(a,'issue',null,'release',randomUUID(),disputed.id).error,'expired');
  assert.equal(f.rpc(service,'phone_auth_sms_allowed',{p_auth:a.authId,p_phone:unused}),false);
  assert.equal(f.sql("select phone from public.users where id='"+a.profileId+"'"),unused);
  assert.equal(f.sql("select count(*) from reylumi_security.phone_proofs where verified_at is not null and digest is not null"),'0');
  assert.throws(()=>f.sql("update auth.users set phone=null where id='"+a.authId+"'"),/Phone verification required/);
  assert.equal(f.sql("select phone from public.users where id='"+a.profileId+"'"),unused);
  assert.equal(f.rpc(service,'account_phone_contact_safe',{p_phone:other,p_user_id:null}),false);
  const foreignSession = {...b,token:a.token};
  assert.equal(step(foreignSession,'list',null).error,'expired');
  // An older hold must never hide protection for a replacement, even for
  // two different phone numbers that share the same displayed suffix.
  const replacement = '+12125550123';
  f.sql("update reylumi_security.phone_proofs set created_at=created_at-interval '20 minutes' where actor='"+b.authId+"';");
  bind(b,replacement,'456789');
  const status = step(b,'list',null);
  assert.equal(status.requests[0].state,'lost');
  assert.equal(status.requests[0].suffix,replacement.slice(-4));
  assert.equal(status.canReportLost,true);
  assert.equal(step(b,'issue',number,'lost',randomUUID()).error,'expired');
  prove(b,replacement,'lost');
  assert.equal(step(b,'list',null).canReportLost,false);
  assert.equal(step(b,'list',null).requests.filter(r=>r.state==='lost').length,2);
  await runContactIntegration(f);
}
