import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const require=createRequire(import.meta.url), id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const state=globalThis.checkInApprovalEntryFixture={signedIn:true,calls:[],error:null,data:null};
async function compile(entry,stubs={}) {
 const result=await build({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'synthetic-auth-boundary',setup(b){b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'js'}));}}]});
 const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);return module.exports;
}
const helper=await compile('lib/reported-check-in-approval.ts');
const api=await compile('app/api/notifications/check-in/[attemptId]/route.ts',{'@/lib/supabase/server':`export const createAuthenticatedSupabaseServerClient=async()=>{const s=globalThis.checkInApprovalEntryFixture;return s.signedIn?{rpc:async(name,args)=>{s.calls.push({name,args});return{data:s.data,error:s.error}}}:null};`});
const page=await compile('app/(app)/notifications/check-in/[attemptId]/page.tsx',{
 'next/navigation':`export const notFound=()=>{throw Error('fixture-not-found')};export const redirect=path=>{throw Object.assign(Error('fixture-redirect'),{location:path})};`,
 '@/components/experience-page':`export const withExperiencePage=page=>page;`,
 '@/lib/users/current-user':`export const getCurrentKingUser=async()=>globalThis.checkInApprovalEntryFixture.signedIn?{id:'${id(2)}'}:null;`,
 '@/components/check-in/reported-check-in-approval-client':`export const ReportedCheckInApprovalClient=()=>null;`,
});
const attempt=()=>({id:id(1),status:'pending',expiresAt:new Date(Date.now()+180000).toISOString(),requestedAt:new Date().toISOString(),salonName:'Synthetic salon'});
const context={params:Promise.resolve({attemptId:id(1)})};
const request=body=>new Request('https://reylumi.com/api/notifications/check-in/'+id(1),{method:'POST',headers:{origin:'https://reylumi.com','content-type':'application/json'},body:typeof body==='string'?body:JSON.stringify(body)});

test('the actual approval API reads only the signed-in recipient attempt and strips unknown fields',async()=>{
 state.calls=[];state.signedIn=true;state.error=null;state.data={ok:true,attempt:{...attempt(),phone:'private',terminal:'private'}};
 const response=await api.GET(new Request('https://reylumi.com/'),context),body=await response.json();
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(body.attempt.phone,undefined);assert.deepEqual(state.calls,[{name:'get_my_reported_check_in_approval',args:{p_attempt:id(1)}}]);
 state.data={ok:true,attempt:{...attempt(),id:id(2)}};assert.equal((await api.GET(new Request('https://reylumi.com/'),context)).status,403);
 state.signedIn=false;state.calls=[];assert.equal((await api.GET(new Request('https://reylumi.com/'),context)).status,401);assert.deepEqual(state.calls,[]);
 state.signedIn=true;state.error={code:'42501',message:'sensitive SQL failure'};const denied=await api.GET(new Request('https://reylumi.com/'),context);assert.equal(denied.status,403);assert.doesNotMatch(JSON.stringify(await denied.json()),/SQL|sensitive/);state.error=null;
});
test('explicit Yes and Not me keep false, exact request identity and no caller-supplied authority',async()=>{
 state.calls=[];state.signedIn=true;state.error=null;state.data={ok:true,attempt:{...attempt(),status:'declined'}};
 assert.equal((await api.POST(request({accept:false,requestId:id(3)}),context)).status,200);
 assert.deepEqual(state.calls,[{name:'respond_reported_check_in_approval',args:{p_attempt:id(1),p_accept:false,p_request:id(3)}}]);
 state.data={ok:true,attempt:{...attempt(),status:'approved'}};await api.POST(request({accept:true,requestId:id(4)}),context);assert.equal(state.calls.at(-1).args.p_accept,true);
 const count=state.calls.length;
 for(const value of ['{','null','[]',JSON.stringify({accept:'yes',requestId:id(3)}),JSON.stringify({accept:true,requestId:id(3),recipientUserId:id(9)})])assert.equal((await api.POST(request(value),context)).status,400);
 assert.equal(state.calls.length,count);
 const foreign=new Request('https://reylumi.com/api/notifications/check-in/'+id(1),{method:'POST',headers:{origin:'https://untrusted.invalid','content-type':'application/json'},body:'{}'});assert.equal((await api.POST(foreign,context)).status,403);
 const oversize=request('{"padding":"'+'ạ'.repeat(600)+'"}');assert.equal((await api.POST(oversize,context)).status,413);assert.equal(state.calls.length,count);
});
test('approval display parser accepts only the current attempt and known states',()=>{
 for(const status of helper.REPORTED_CHECK_IN_APPROVAL_STATUSES)assert.equal(helper.readReportedCheckInApproval({ok:true,attempt:{...attempt(),status}},id(1)).status,status);
 for(const value of [{ok:false,attempt:attempt()},{ok:true,attempt:{...attempt(),status:'consuming'}},{ok:true,attempt:{...attempt(),expiresAt:'bad'}}])assert.equal(helper.readReportedCheckInApproval(value,id(1)),null);
});
test('actual HTTPS page requires sign-in and never answers an attempt during render',async()=>{
 state.signedIn=true;state.calls=[];
 await assert.rejects(page.default({params:Promise.resolve({attemptId:'bad'})}),/fixture-not-found/);
 const view=await page.default(context);assert.equal(view.props.attemptId,id(1));assert.equal(view.props.viewerId,id(2));assert.deepEqual(state.calls,[]);
 state.signedIn=false;await assert.rejects(page.default(context),error=>error.location==='/login?next='+encodeURIComponent('/notifications/check-in/'+id(1)));state.signedIn=true;
 const policy=await compile('lib/app-local-route-policy.ts'),route=policy.getAppLocalRoutePolicy('/notifications/check-in/'+id(1));
 assert.equal(route.renderStrategy,'online-only');assert.equal(route.rendererId,null);assert.equal(policy.canRetainAppLocalRead(route),false);
 assert.equal(policy.getAppLocalRoutePolicy('https://untrusted.invalid/notifications/check-in/'+id(1)),null);
});

function sourceFunction(file,name){const text=readFileSync('supabase/migrations/'+file,'utf8'),start=text.search(new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'));assert.ok(start>=0,name);const rest=text.slice(start),token=/\bas\s+(\$[a-z0-9_]*\$)/i.exec(rest),end=rest.indexOf(token[1],token.index+token[0].length);return rest.slice(0,end+token[1].length)+';';}
test('exact notification policies retain preferences and cap push to the pending current approval',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table app_notifications(id uuid primary key default gen_random_uuid(),recipient_user_id uuid,salon_id uuid,recipient_kind text,notification_type text,title text,body text,booking_id uuid,event_key text,created_at timestamptz default now(),read_at timestamptz,href text);
 create table reported_check_in_approvals(id uuid primary key,status text,expires_at timestamptz,recipient_user_id uuid,salon_id uuid);
 create table notification_delivery_settings(user_id uuid,device_enabled boolean,in_app_enabled boolean);
 create table notification_type_preferences(user_id uuid,notification_type text,channel text,salon_id uuid,enabled boolean);
 create table notification_preferences(user_id uuid,category text,enabled boolean);
 create table account_security_preferences(user_id uuid,login_alerts_enabled boolean);
 create table notification_type_catalog(notification_type text primary key,source_type text,device_default boolean);
 create table notification_devices(id uuid,recipient_user_id uuid,generation int);
 create table notification_delivery_outbox(id uuid default gen_random_uuid(),recipient_user_id uuid,device_id uuid,device_generation int,notification_id uuid,state text,quiet_window_end timestamptz,expires_at timestamptz);
 create table bookings(id uuid,start_at timestamptz,status text,confirmation_status text);
 create table service_relay_offers(id uuid,staff_id uuid,status text,expires_at timestamptz);create table staff(id uuid,is_active boolean,account_user_id uuid,user_id uuid);
 create function reported_check_in_approval_matches(a reported_check_in_approvals) returns boolean language sql stable as $$select coalesce(current_setting('test.stale',true),'')<>'1'$$;
 create function notification_effective_preference_type(n app_notifications) returns text language sql stable as $$select n.notification_type$$;
 create function forum_notification_blocked(n app_notifications) returns boolean language sql stable as $$select false$$;
 create function notification_recipient_can_access(n app_notifications) returns boolean language sql stable as $$select not public.forum_notification_blocked(n) and coalesce(current_setting('test.denied',true),'')<>'1'$$;
 create function notification_device_session_active(d notification_devices) returns boolean language sql stable as $$select true$$;
 create function notification_quiet_until(uuid,timestamptz) returns timestamptz language sql stable as $$select null::timestamptz$$;
 create function notification_wake_worker() returns void language sql as $$select$$;`);
 await db.exec(sourceFunction('202610020003_notification_center.sql','notification_category'));
 await db.exec(sourceFunction('20261202010000_notification_preferences.sql','notification_channel_enabled'));
 await db.exec(sourceFunction('20261210000600_reported_check_in_approval.sql','reported_check_in_approval_is_current'));
 await db.exec(sourceFunction('20261202050000_notification_delivery.sql','notification_delivery_relevant'));
 await db.exec(sourceFunction('20261202050000_notification_delivery.sql','queue_notification_device_delivery'));
 await db.exec(readFileSync('supabase/migrations/20261210000700_reported_check_in_notification_policy.sql','utf8'));
 await db.exec(`create trigger notification_device_delivery after insert on app_notifications for each row execute function queue_notification_device_delivery();
 insert into reported_check_in_approvals values('${id(1)}','pending',now()+interval '3 minutes','${id(2)}','${id(3)}');insert into notification_devices values('${id(4)}','${id(2)}',1);`);
 const scalar=async sql=>(await db.query(sql)).rows[0].v;
 const insert=async n=>db.exec(`insert into app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,event_key,href)values('${id(n)}','${id(2)}','${id(3)}','customer','check_in_identity_confirmation','check-in-identity:${id(1)}','/notifications/check-in/${id(1)}')`);
 await insert(10);
 assert.equal(await scalar(`select notification_category('check_in_identity_confirmation') as v`),'check_in');
 assert.equal(await scalar(`select notification_delivery_relevant(n) as v from app_notifications n where id='${id(10)}'`),true);
 assert.equal(await scalar(`select expires_at=(select expires_at from reported_check_in_approvals) as v from notification_delivery_outbox where notification_id='${id(10)}'`),true);
 await db.exec(`update reported_check_in_approvals set status='approved'`);assert.equal(await scalar(`select notification_delivery_relevant(n) as v from app_notifications n limit 1`),false);
 assert.equal(await scalar(`select notification_recipient_can_access(n) as v from app_notifications n limit 1`),true,'recipient can reopen the read-only outcome');
 for(const status of ['declined','cancelled','completed','expired']){await db.exec(`update reported_check_in_approvals set status='${status}'`);await insert(11+['declined','cancelled','completed','expired'].indexOf(status));assert.equal(await scalar(`select notification_delivery_relevant(n) as v from app_notifications n limit 1`),false);}
 assert.equal(await scalar('select count(*)::int as v from notification_delivery_outbox'),1);
 await db.exec(`update reported_check_in_approvals set status='pending';set test.stale='1'`);assert.equal(await scalar(`select notification_delivery_relevant(n) as v from app_notifications n limit 1`),false);await db.exec(`set test.stale=''`);
 await db.exec(`insert into notification_preferences values('${id(2)}','check_in',false)`);await insert(20);assert.equal(await scalar('select count(*)::int as v from notification_delivery_outbox'),1,'legacy opt-out retained');
 await db.exec(`insert into notification_type_preferences values('${id(2)}','check_in_identity_confirmation','device',null,true)`);await insert(21);assert.equal(await scalar('select count(*)::int as v from notification_delivery_outbox'),2,'specific choice remains supported');
 await db.exec(`insert into notification_delivery_settings values('${id(2)}',false,true)`);await insert(22);assert.equal(await scalar('select count(*)::int as v from notification_delivery_outbox'),2,'global device off wins');
 await db.exec(`update app_notifications set href='/notifications/check-in/${id(99)}' where id='${id(10)}'`);assert.equal(await scalar(`select notification_recipient_can_access(n) as v from app_notifications n where id='${id(10)}'`),false);
 assert.equal(await scalar(`select has_function_privilege('anon','notification_check_in_approval_visible(app_notifications)','execute') as v`),false);
 assert.equal(await scalar(`select has_function_privilege('authenticated','notification_check_in_approval_source(app_notifications)','execute') as v`),false);
});
