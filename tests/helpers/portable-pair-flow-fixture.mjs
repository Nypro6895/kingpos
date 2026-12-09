import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {workstationFixture,fixtureId as id,credentialHash as hash} from './portable-workstation-fixture.mjs';

export async function pairFlowFixture({nameReuseMigration=true}={}){
 const f=await workstationFixture({beforeMigration:async db=>{
  await db.exec(`
   alter table pos_portable_access_keys add column access_id text,add column label text,add column passcode_salt text default 'legacy-salt',
    add column passcode_digest text,add column capabilities text[] default array['portable.pos.use'],add column created_by uuid,
    add column last_login_at timestamptz,add column last_used_at timestamptz,add column last_logout_at timestamptz,add column last_user_agent text;
   alter table pos_portable_access_keys alter column id set default gen_random_uuid();
   create unique index pos_portable_access_keys_access_id_uidx on pos_portable_access_keys(lower(btrim(access_id)));
   create unique index fixture_workspace_draft_unique on pos_workspace_drafts(draft_id);
   update pos_portable_access_keys set access_id=case when id='${id(10)}' then 'legacy-counter' else 'other-counter' end;
   update pos_portable_access_keys set passcode_digest=encode(extensions.digest(lower(access_id)||':legacy-pass:'||passcode_salt,'sha256'),'hex');
   create table public.users(id uuid primary key,auth_user_id uuid unique not null);
   insert into public.users values('${id(999)}','${id(6999)}'),('${id(998)}','${id(6998)}');
   alter table pos_portable_access_keys add constraint pos_portable_access_keys_created_by_fkey foreign key(created_by) references public.users(id);
   create function auth.uid() returns uuid language sql stable as $$select '${id(6999)}'::uuid$$;
   create function public.current_public_user_id() returns uuid language sql stable security definer set search_path=public as $$select id from public.users where auth_user_id=auth.uid()$$;
   create function user_has_salon_permission(uuid,text[]) returns boolean language sql stable as $$select coalesce(current_setting('fixture.owner',true),'false')='true' and $1='${id(1)}'::uuid$$;
   create function pos_portable_access_signature(uuid,text) returns text language sql immutable as $$select encode(extensions.hmac($1::text,$2,'sha256'),'hex')$$;
   create function pos_portable_access_salon_id(uuid,text) returns uuid language sql stable as $$select salon_id from pos_portable_access_keys where id=$1 and is_active and pos_portable_access_signature(id,passcode_digest)=$2$$;
   create function pos_portable_access_has_capability(uuid,text,text) returns boolean language sql stable as $$select true$$;
   create function sign_in_pos_portable_access(text,text,text default null) returns jsonb language plpgsql security definer set search_path=public as $$declare k pos_portable_access_keys%rowtype;begin
    select * into k from pos_portable_access_keys where lower(btrim(access_id))=lower(btrim($1)) and is_active;
    if k.id is null or k.passcode_digest<>encode(extensions.digest(lower(btrim(k.access_id))||':'||btrim($2)||':'||k.passcode_salt,'sha256'),'hex') then return null;end if;
    return jsonb_build_object('key_id',k.id,'access_id',k.access_id,'salon_id',k.salon_id,'salon_name','Fixture salon','signature',pos_portable_access_signature(k.id,k.passcode_digest));end$$;
   alter table pos_portable_access_keys enable row level security;
   create policy fixture_owner_access on pos_portable_access_keys for all to authenticated using(user_has_salon_permission(salon_id,array['salon_settings.manage'])) with check(user_has_salon_permission(salon_id,array['salon_settings.manage']));
   grant select,insert,update,delete on pos_portable_access_keys to authenticated;
  `);
 }});
 await f.db.exec(fs.readFileSync('supabase/migrations/20261130190000_portable_device_connections.sql','utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261201180000_portable_pair_ids.sql','utf8'));
 await f.db.exec(`
  alter table locations add column account_id uuid;
  update locations set account_id=case when id='${id(1)}' then '${id(500)}'::uuid else '${id(501)}'::uuid end;
  create table roles(id uuid primary key,code text not null);
  create table account_memberships(account_id uuid,user_id uuid,role_id uuid,status text,primary key(account_id,user_id));
  insert into roles values('${id(900)}','OWNER'),('${id(901)}','MANAGER');
  insert into account_memberships values
   ('${id(500)}','${id(999)}','${id(900)}','active'),('${id(500)}','${id(998)}','${id(900)}','active'),
   ('${id(500)}','${id(997)}','${id(901)}','active'),('${id(500)}','${id(996)}','${id(900)}','inactive'),
   ('${id(501)}','${id(995)}','${id(900)}','active');
  create table app_notifications(id uuid primary key default gen_random_uuid(),account_id uuid,salon_id uuid,recipient_user_id uuid not null,recipient_kind text,notification_type text,title text,body text,href text,event_key text,read_at timestamptz,created_at timestamptz default now(),updated_at timestamptz default now());
  create unique index fixture_notification_event on app_notifications(recipient_user_id,event_key) where event_key is not null;
  alter table app_notifications enable row level security;
  grant select on app_notifications to authenticated;
  create policy fixture_notification_recipient on app_notifications for select to authenticated using(recipient_user_id=public.current_public_user_id());
 `);
 await f.db.exec(fs.readFileSync('supabase/migrations/20261201200000_pair_lock_escalation.sql','utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261201220000_browser_pair_management.sql','utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261201230000_portable_id_sessions.sql','utf8'));
 if(nameReuseMigration)await f.db.exec(fs.readFileSync('supabase/migrations/20261209053000_portable_id_name_reuse.sql','utf8'));
 await f.db.exec("select set_config('fixture.owner','true',false)");
 const sql=async(text,args=[],role='authenticated')=>f.db.transaction(async tx=>{await tx.exec(`set local role ${role};select set_config('request.jwt.claim.role','${role}',true)`);return(await tx.query(text,args)).rows;});
 const manage=async(action,key=null,accessId=null,pin=null,salon=id(1),request=randomUUID())=>(await sql('select manage_portable_id($1,$2,$3,$4,$5,$6) as r',[action,salon,key,accessId,pin,request]))[0].r;
 const enroll=async(accessId,pin,device=id(300),secret='a'.repeat(64),userAgent=null)=>(await sql("select enroll_pos_portable_device($1,$2,$3,$4,'POS',$5) as r",[accessId,pin,device,secret,userAgent],'anon'))[0].r;
 const customer=async(accessId,pin,request=randomUUID(),secret='b'.repeat(64),network=hash('fixture-network'))=>(await sql('select enroll_portable_pair_customer($1,$2,$3,$4,$5) as r',[accessId,pin,request,secret,network],'service_role'))[0].r;
 async function openPOS(accessId,pin,device=id(300),secret='a'.repeat(64)){
  const admission=await enroll(accessId,pin,device,secret);
  if(admission.error)return{admission};
  const token='pair-draft-'+randomUUID();
  await f.db.query('insert into pos_live_drafts(salon_id,token) values($1,$2)',[id(1),token]);
  const actor=f.staff({keyId:admission.key_id,deviceId:device,credentialHash:hash(secret+'writer'),enrollmentGeneration:admission.enrollment_generation});
  const station=await f.command('create',actor,{label:accessId,draftToken:token});actor.workstationId=station.id;
  return{admission,station,actor,device,secret};
 }
 return{...f,id,hash,sql,manage,enroll,customer,openPOS};
}
