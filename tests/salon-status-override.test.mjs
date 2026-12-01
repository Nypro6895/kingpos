import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';
async function module(file) { const r=await build({entryPoints:[file],bundle:true,write:false,platform:'node',format:'esm'}); return import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64')); }
const {resolveSalonOperatingStatus:resolve}=await module('lib/salon-operating-status-core.ts');
const {validateStatusOverride:validate}=await module('lib/salon-status-override.ts');
const weeklyHours=Array.from({length:7},(_,dayOfWeek)=>({dayOfWeek,opensAtLocal:'09:00',closesAtLocal:'17:00'}));
const base={lifecycleStatus:'active',timeZone:'America/Chicago',weeklyHours,specialHours:[],now:'2026-11-30T16:00:00Z'};
const closed={mode:'closed',startsOn:'2026-11-30',reopensOn:null};
test('emergency closure replaces current opening without changing weekly hours; manual open and reset work',()=>{
 assert.equal(resolve(base).isOpen,true);assert.equal(resolve({...base,override:closed}).isOpen,false);
 assert.equal(resolve({...base,override:closed}).nextOpensLabel,null);
 assert.equal(resolve({...base,now:'2027-11-30T16:00:00Z',override:closed}).isOpen,false);
 assert.equal(resolve({...base,now:'2026-12-01T03:00:00Z',override:{...closed,mode:'open'}}).isOpen,true);
 assert.equal(resolve({...base,override:null}).isOpen,true);
 assert.equal(weeklyHours.length,7);
});
test('future closure leaves today open, suppresses false next-opening labels, and resumes at salon-local midnight',()=>{
 const override={...closed,startsOn:'2026-12-01',reopensOn:'2026-12-03'};
 assert.equal(resolve({...base,override}).isOpen,true);
 assert.match(resolve({...base,override,now:'2026-12-01T01:00:00Z'}).nextOpensLabel,/Thursday/);
 assert.equal(resolve({...base,override,now:'2026-12-03T05:59:00Z'}).kind,'special_closure');
 assert.equal(resolve({...base,override,now:'2026-12-03T06:00:00Z'}).isOpen,false);
 assert.equal(resolve({...base,override,now:'2026-12-03T15:00:00Z'}).isOpen,true);
});
test('lifecycle closure cannot be reopened manually and holiday closures survive reset',()=>{
 assert.equal(resolve({...base,lifecycleStatus:'permanently_closed',override:{...closed,mode:'open'}}).isOpen,false);
 const specialHours=[{id:'holiday',localDate:'2026-11-30',status:'closed',opensAtLocal:null,closesAtLocal:null,reason:'Holiday'}];
 assert.equal(resolve({...base,specialHours,override:null}).isOpen,false);
});
test('validates real calendar dates, range order, untrusted mode, and past starts',()=>{
 assert.deepEqual(validate(closed,'2026-11-30'),closed);assert.equal(validate(null,'2026-11-30'),null);
 for(const value of [{...closed,startsOn:'2026-02-30'},{...closed,startsOn:'2026-11-29'},{...closed,reopensOn:'2026-11-30'},{...closed,reopensOn:'2026-12-32'},{...closed,mode:'x'}]) assert.throws(()=>validate(value,'2026-11-30'));
});
test('migration preserves public visibility gates and restricts edits to the selected salon permission',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table locations(id uuid primary key,status text,created_at timestamptz default '2020-01-01');
 create table salon_settings(salon_id uuid primary key,operating_timezone_iana text,public_discovery_enabled boolean,public_discovery_published_at timestamptz);
 create table salon_operating_hours(id uuid,salon_id uuid,day_of_week int,opens_at_local time,closes_at_local time,sort_order int,is_active boolean);
 create table salon_special_hours(id uuid,salon_id uuid,local_date date,status text,opens_at_local time,closes_at_local time,reason text,is_active boolean);
 create function normalize_salon_lifecycle_status(text) returns text language sql as $$select $1$$;
 create function user_has_salon_permission(uuid,text[]) returns boolean language sql as $$select $1::text=coalesce(current_setting('test.salon',true),'') and coalesce(current_setting('test.manage',true),'')='yes'$$;
 insert into locations(id,status) values('00000000-0000-4000-8000-000000000001','active'),('00000000-0000-4000-8000-000000000002','active');
 insert into salon_settings values('00000000-0000-4000-8000-000000000001','America/Chicago',true,null),('00000000-0000-4000-8000-000000000002','America/Chicago',false,null);`);
 await db.exec(readFileSync('supabase/migrations/20261130231100_salon_status_overrides.sql','utf8'));
 await db.exec(`set role authenticated;set test.salon='00000000-0000-4000-8000-000000000001';set test.manage='yes';
 insert into salon_status_overrides values('00000000-0000-4000-8000-000000000001','closed','2026-11-30',null);`);
 await assert.rejects(db.exec(`insert into salon_status_overrides values('00000000-0000-4000-8000-000000000002','closed','2026-11-30',null)`),/row-level security/);
 await db.exec('reset role;set role anon');
 await assert.rejects(db.query('select * from salon_status_overrides'),/permission denied/);
 const r=await db.query(`select * from get_public_salon_operating_status_inputs(array['00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-4000-8000-000000000002'::uuid])`);
 assert.equal(r.rows.length,1);assert.equal(r.rows[0].special_hours[0].type,'status_override');assert.equal(r.rows[0].special_hours[0].mode,'closed');
 await db.exec(`reset role;update salon_settings set public_discovery_published_at=now()+interval '1 day'`);
 assert.equal((await db.query(`select * from get_public_salon_operating_status_inputs(array['00000000-0000-4000-8000-000000000001'::uuid])`)).rows.length,0);
 } finally { await db.close(); }
});

test('public status adapter consumes override metadata without treating it as holiday hours',async()=>{
 const result=await build({entryPoints:['lib/salon-operating-status.ts'],bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'isolate-server',setup(b){
 b.onResolve({filter:/^server-only$|current-context$|permissions$|supabase\/server$|salon-settings$|public-explore-card-rpc/},a=>({path:a.path,namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`export const publicExploreCardRpc=async rpc=>rpc;export const SALON_SETTING_PERMISSIONS={};export const getCurrentBusinessContext=()=>{};export const isSalonManageContext=()=>true;export const requirePermission=()=>{};export const createAuthenticatedSupabaseServerClient=()=>{};export const createSupabaseServerClient=()=>{};`}));
 }}]});
 const {getPublicSalonOperatingStatusesBySalonId}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
 const id='00000000-0000-4000-8000-000000000001';
 const statuses=await getPublicSalonOperatingStatusesBySalonId([id],async()=>({error:null,data:[{salon_id:id,lifecycle_status:'active',timezone_iana:'America/Chicago',weekly_hours:[],special_hours:[{type:'status_override',mode:'open',startsOn:'2026-01-01',reopensOn:null}]}]}));
 assert.equal(statuses.get(id).isOpen,true);assert.equal(statuses.get(id).source,'special_hours');
});

test('a closure interrupts overnight hours and reopening does not resurrect a closed previous night',()=>{
 const overnight={...base,weeklyHours:weeklyHours.map(row=>({...row,opensAtLocal:'20:00',closesAtLocal:'02:00'}))};
 const override={...closed,startsOn:'2026-12-01',reopensOn:'2026-12-02'};
 assert.equal(resolve({...overnight,now:'2026-12-01T07:30:00Z'}).isOpen,true);
 assert.equal(resolve({...overnight,override,now:'2026-12-01T07:30:00Z'}).isOpen,false);
 assert.equal(resolve({...overnight,override,now:'2026-12-02T07:30:00Z'}).isOpen,false);
 assert.equal(resolve({...overnight,override,now:'2026-12-03T03:00:00Z'}).isOpen,true);
});

test('calendar month grids preserve weekday alignment, leap days and month boundaries',async()=>{
 const {statusCalendarDays:days,statusCalendarKey:key,shiftStatusMonth:shift}=await module('lib/salon-status-calendar.ts');
 const december=days('2026-12');assert.equal(december.length,35);assert.equal(december[0],'2026-11-30');assert.equal(december.at(-1),'2027-01-03');
 assert.equal(days('2027-02').length,28);assert.equal(days('2028-02').includes('2028-02-29'),true);
 assert.equal(new Set(days('2026-03')).size,days('2026-03').length,'DST must not duplicate local dates');
 assert.equal(shift('2026-12',1),'2027-01');assert.equal(shift('2027-01',-1),'2026-12');
 assert.equal(key('2027-01-31','PageDown'),'2027-02-28');assert.equal(key('2028-01-31','PageDown'),'2028-02-29');
 assert.equal(key('2026-12-07','ArrowLeft'),'2026-12-06');assert.equal(key('2026-12-07','ArrowUp'),'2026-11-30');
 assert.equal(key('2026-12-06','Home'),'2026-11-30');assert.equal(key('2026-12-06','End'),'2026-12-06');
});

test('a scheduled manual opening is advertised before it begins even without weekly hours',()=>{
 const override={mode:'open',startsOn:'2026-12-01',reopensOn:'2026-12-02'};
 const result=resolve({...base,weeklyHours:[],override});
 assert.equal(result.isOpen,false);assert.equal(result.nextOpensAtLocal,'00:00');
 assert.match(result.nextOpensLabel,/tomorrow at 12 AM/);
 assert.equal(resolve({...base,weeklyHours:[],override,now:'2026-12-01T06:00:00Z'}).isOpen,true);
 assert.equal(resolve({...base,weeklyHours:[],override,now:'2026-12-02T06:00:00Z'}).isOpen,false);
});

test('supported date bounds do not produce invalid keyboard targets',async()=>{
 const {statusCalendarDays:days,statusCalendarKey:key,shiftStatusMonth:shift}=await module('lib/salon-status-calendar.ts');
 assert.equal(shift('9999-12',1),'10000-01');assert.ok(days('9999-12').includes('9999-12-31'));
 assert.equal(key('9999-12-31','ArrowRight'),null);assert.equal(key('9999-12-15','PageDown'),null);
 assert.throws(()=>validate({...closed,startsOn:'10000-12-01'},'2026-11-30'));
});
