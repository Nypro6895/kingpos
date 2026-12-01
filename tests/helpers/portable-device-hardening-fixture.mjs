import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {workstationFixture,fixtureId as id,credentialHash as hash} from './portable-workstation-fixture.mjs';
export async function deviceFixture(){
 const f=await workstationFixture();
 await f.db.exec(`
 alter table pos_portable_access_keys add column passcode_digest text default 'digest',add column capabilities text[] default array['portable.pos.use'];
 create function sign_in_pos_portable_access(text,text,text default null) returns jsonb language sql as $$select jsonb_build_object('key_id','${id(10)}','signature','legacy-static')$$;
 create function pos_portable_access_signature(uuid,text) returns text language sql as $$select 'legacy-static'$$;
 create function pos_portable_access_salon_id(uuid,text) returns uuid language sql as $$select '${id(1)}'::uuid$$;
 create function pos_portable_access_has_capability(uuid,text,text) returns boolean language sql as $$select true$$;
 create function user_has_salon_permission(uuid,text[]) returns boolean language sql as $$select coalesce(current_setting('fixture.owner',true),'false')='true'$$;
 `);
 await f.db.exec(fs.readFileSync('supabase/migrations/20261130190000_portable_device_connections.sql','utf8'));
 const enroll=async(device=id(100),secret='a'.repeat(64))=>(await f.db.query(`select enroll_pos_portable_device('counter','correct',$1,$2,'Front iPad',null) as r`,[device,secret])).rows[0].r;
 const registration=await enroll();
 const station=await f.command('create',f.staff(),{label:'Counter A',draftToken:'fixture-private-draft'});
 const actor=(extra={})=>f.staff({workstationId:station.id,...extra});
 const pair=async(label,extra={})=>{
  const secret=hash(randomUUID()),codeHash=hash(randomUUID());const request={requestId:randomUUID(),customerHash:hash(secret),codeHash,label};const pairActor=f.pair();
  await f.command('code',actor(),{codeHash,...extra});const result=await f.command('pair',pairActor,request);
  return{request,pairActor,result,actor:f.customer(station.id,secret)};
 };
 return{...f,pairActor:f.pair,actor,pair,enroll,registration,station,id,hash};
}
