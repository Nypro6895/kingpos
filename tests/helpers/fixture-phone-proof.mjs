import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const checked=new WeakSet();
const q=value=>value==null?'null':"'"+String(value).replaceAll("'","''")+"'";
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
function requireIsolated(f,person) {
 assert.equal(f?.evidence?.network,'none','Phone proofs may only be seeded in an isolated fixture');
 assert.equal(f.evidence.hostPortsPublished,false);assert.equal(f.evidence.persistentCredentials,false);
 assert.ok(uuid(f.evidence.label));assert.ok(uuid(person?.authId));assert.ok(/@example\.invalid$/.test(person?.email??''));
 if(!checked.has(f)) {
  const docker=process.env.TEST_DOCKER_PATH||(process.platform==='win32'?'C:/Program Files/Docker/Docker/resources/bin/docker.exe':'docker');
  const meta=JSON.parse(execFileSync(docker,['--context',process.env.TEST_DOCKER_CONTEXT||(process.platform==='win32'?'desktop-linux':'default'),'inspect',f.evidence.containers.db,'--format','{"label":{{json (index .Config.Labels "com.codex.task")}},"network":{{json .HostConfig.NetworkMode}},"ports":{{json .HostConfig.PortBindings}},"mounts":{{json .Mounts}}}'],{encoding:'utf8',windowsHide:true}));
  assert.equal(meta.label,f.evidence.label);assert.equal(meta.network,'none');assert.equal(Object.keys(meta.ports??{}).length,0);assert.ok(meta.mounts.every(m=>m.Type==='tmpfs'));
  checked.add(f);
 }
 const payload=JSON.parse(Buffer.from(person.token.split('.')[1],'base64url').toString());
 assert.equal(payload.sub,person.authId);assert.ok(uuid(payload.session_id));
 assert.equal(f.sql(`select reylumi_security.live_phone_session(${q(person.authId)},${q(payload.session_id)})`),'t','Synthetic proof requires the real current fixture session');
 return payload.session_id;
}

/** Seed synthetic evidence for unrelated full-schema business tests. This is
 * deliberately not an OTP/provider acceptance test. All production triggers,
 * live-session checks and resulting contact guards still execute unchanged. */
export function setFixturePhone(f,person,phone,{confirmed=true}={}) {
 assert.ok(typeof phone==='string'&&/^\+?\d{10,15}$/.test(phone),'Use an explicit synthetic fixture phone');
 const sid=requireIsolated(f,person),proof=randomUUID();
 const target=confirmed?`public.normalize_customer_claim_phone(${q(phone)})`:'null';
 f.sql(`begin;
  insert into reylumi_security.phone_proofs(id,actor,sid,purpose,target,previous,email_hash,verified_at,armed_until)
   select ${q(proof)},a.id,${q(sid)},'change',${target},
    case when a.phone_confirmed_at is not null then public.normalize_customer_claim_phone(a.phone) end,
    sha256(convert_to(lower(a.email),'UTF8')),now()-interval '1 second',now()+interval '45 seconds'
   from auth.users a where a.id=${q(person.authId)} and lower(a.email)=${q(person.email.toLowerCase())};
  update auth.users set phone_change=${confirmed?q(phone):"''"},phone_change_sent_at=now() where id=${q(person.authId)};
  update auth.users set phone=${q(phone)},phone_confirmed_at=${confirmed?'now()':'null'} where id=${q(person.authId)};
 commit;`);
}
