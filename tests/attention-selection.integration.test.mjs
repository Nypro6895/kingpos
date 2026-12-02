import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',stranger='00000000-0000-4000-8000-000000000003';
const salon='00000000-0000-4000-8000-000000000011',salon2='00000000-0000-4000-8000-000000000012',visit='00000000-0000-4000-8000-000000000021';
const uid=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;

test('Owner bulk acknowledgment snapshots every page, excludes Waiting and protects later revisions; Undo/history stay metadata-only',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create table public.users(id uuid primary key);create table public.locations(id uuid primary key);
   insert into users values('${owner}'),('${other}'),('${stranger}');insert into locations values('${salon}'),('${salon2}');
   create table public.fixture_owners(salon_id uuid,user_id uuid);insert into fixture_owners values('${salon}','${owner}'),('${salon}','${other}');
   create function public.current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('fixture.actor',true),'')::uuid$$;
   create function public.lifecycle_user_is_salon_owner(s uuid,u uuid,b boolean) returns boolean language sql stable as $$select exists(select 1 from fixture_owners where salon_id=s and user_id=u)$$;
   create function public.get_salon_business_date(uuid) returns date language sql stable as $$select date '2026-12-01'$$;
   create function public.get_salon_business_timezone(uuid) returns text language sql stable as $$select 'America/Chicago'::text$$;
   create table public.customer_visits(id uuid primary key,salon_id uuid,status text,checked_in_at timestamptz,ticket_id uuid,updated_at timestamptz not null default now());
   insert into customer_visits(id,salon_id,status,checked_in_at,ticket_id) values('${visit}','${salon}','waiting','2026-12-01T17:00:00Z',null);
   create table public.financial_input_events(id uuid primary key,salon_id uuid,actor_name text,note text,event_action text);
   create function public.owner_attention_event_context(uuid) returns jsonb language sql stable as $$select '{}'::jsonb$$;
   create table public.owner_attention_ignored(salon_id uuid,user_id uuid,item_key text,primary key(salon_id,user_id,item_key));
   create table public.fixture_attention(salon_id uuid,item_key text,kind text,business_date date,occurred_at timestamptz,label text,detail text,target_href text,facts jsonb);
   create function public.owner_attention_candidates(s uuid) returns table(item_key text,kind text,business_date date,occurred_at timestamptz,label text,detail text,target_href text,facts jsonb) language sql stable as $$select item_key,kind,business_date,occurred_at,label,detail,target_href,facts from fixture_attention where salon_id=s$$;
   insert into fixture_attention select '${salon}','event:'||n,'ticket_change','2026-12-01','2026-12-01T17:00:00Z'::timestamptz + n*interval '1 minute','Ticket '||n,'$30 to $40','/pos-tickets/fixture',jsonb_build_object('amount',40) from generate_series(1,53) n;
   insert into fixture_attention values('${salon}','visit:waiting','checkin','2026-12-01',now(),'Waiting','Queue reminder','/staff/today','{}');`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261202020000_attention_selection.sql',import.meta.url),'utf8'));
  const actor=async id=>{await db.query("select set_config('fixture.actor',$1,false)",[id]);};
  const rpc=async(name,args=[])=>{const parameters=args.map((_,i)=>`$${i+1}`).join(',');return (await db.query(`select public.${name}(${parameters}) as value`,args)).rows[0].value;};
  await actor(owner);
  const page=await rpc('owner_financial_attention_v2',[salon,null,0,false]);assert.equal(page.total,53);assert.equal(page.items.length,50);assert.ok(page.items.every(x=>x.kind!=='checkin'&&x.revision));
  const beforeVisit=(await db.query('select * from customer_visits')).rows;
  const snapshot=await rpc('owner_attention_create_selection',[salon,uid(1)]);assert.equal(snapshot.count,53);
  assert.deepEqual(await rpc('owner_attention_create_selection',[salon,uid(1)]),snapshot,'snapshot retry must not recapture later items');
  await db.exec(`insert into fixture_attention values('${salon}','event:later','ticket_change','2026-12-01',now(),'Later','$50','/pos-tickets/later','{"amount":50}');update fixture_attention set facts='{"amount":45}' where item_key='event:1';`);
  const excluded=page.items.find(x=>x.item_key==='event:53');
  const result=await rpc('owner_attention_ignore_selection',[salon,snapshot.snapshotId,uid(2),true,JSON.stringify([{key:excluded.item_key,revision:excluded.revision}])]);
  assert.equal(result.ignoredCount,51,'all pages except changed revision and deselected item');
  assert.deepEqual(await rpc('owner_attention_ignore_selection',[salon,snapshot.snapshotId,uid(2),true,JSON.stringify([{key:excluded.item_key,revision:excluded.revision}])]),{...result,undone:false},'retry idempotent');
  const active=await rpc('owner_financial_attention_v2',[salon,null,0,false]);assert.equal(active.total,3);assert.deepEqual(new Set(active.items.map(x=>x.item_key)),new Set(['event:1','event:53','event:later']));
  const history=await rpc('owner_financial_attention_v2',[salon,null,0,true]);assert.equal(history.total,51);assert.ok(history.items.every(x=>x.ignored&&x.operation_id===result.operationId));
  await actor(other);assert.equal((await rpc('owner_financial_attention_v2',[salon,null,0,false])).total,54,'another owner has independent acknowledgments');
  await assert.rejects(()=>rpc('owner_attention_undo',[salon,result.operationId]),/Operation not found/);
  await assert.rejects(()=>rpc('owner_attention_ignore_selection',[salon,snapshot.snapshotId,uid(3),true,'[]']),/Selection expired/);
  await actor(stranger);await assert.rejects(()=>rpc('owner_financial_attention_v2',[salon,null,0,false]),/Owner access/);
  await actor(owner);await assert.rejects(()=>rpc('owner_attention_create_selection',[salon2,uid(4)]),/Owner access/);
  assert.equal((await rpc('owner_attention_undo',[salon,result.operationId])).restoredCount,51);
  assert.equal((await rpc('owner_financial_attention_v2',[salon,null,0,false])).total,54);
  assert.equal((await rpc('owner_attention_undo',[salon,result.operationId])).restoredCount,0,'Undo retry is idempotent');
  assert.ok((await rpc('owner_financial_attention_v2',[salon,null,0,true])).items.every(x=>x.restored_at));
  const waiting=await rpc('owner_waiting_reminders',[salon]);
  const waitOp=await rpc('owner_waiting_ignore_reminder',[salon,visit,waiting.revisions[visit],uid(5)]);
  assert.deepEqual((await rpc('owner_waiting_reminders',[salon])).ignored,[visit]);
  assert.deepEqual((await db.query('select * from customer_visits')).rows,beforeVisit,'Ignoring Waiting never changes actual queue or payments');
  assert.equal((await rpc('owner_attention_undo',[salon,waitOp.operationId])).restoredCount,1);
  assert.deepEqual((await rpc('owner_waiting_reminders',[salon])).ignored,[]);
  await db.exec(`update customer_visits set updated_at=updated_at+interval '1 second' where id='${visit}'`);
  await assert.rejects(()=>rpc('owner_waiting_ignore_reminder',[salon,visit,waiting.revisions[visit],uid(6)]),/Visit changed/);
  await db.exec('set role authenticated');
  await assert.rejects(()=>db.query('select * from owner_attention_selection_snapshots'),/permission denied/);
  await db.exec('reset role');
 }finally{await db.close();}
});

test('Waiting RPCs reference only authoritative customer_visits columns, including empty-queue planning',async()=>{
 const source=await readFile(new URL('../supabase/migrations/202608150004_customer_visits_waiting_list.sql',import.meta.url),'utf8');
 const ddl=source.match(/create table if not exists public\.customer_visits\s*\(([\s\S]*?)\n\);/i)?.[1];assert.ok(ddl,'canonical visit schema required');
 const columns=new Set([...ddl.matchAll(/^\s*([a-z_]+)\s+(?:uuid|text|timestamptz|jsonb)\b/gm)].map(x=>x[1]));assert.ok(columns.has('updated_at'));assert.equal(columns.has('assigned_staff_id'),false);
 const sql=(await readFile(new URL('../supabase/migrations/20261202020000_attention_selection.sql',import.meta.url),'utf8')).split('create function public.owner_waiting_reminders')[1];
 for(const [,column]of sql.matchAll(/\bv\.([a-z_]+)/g))assert.ok(columns.has(column),'Waiting query invented a visit column: '+column);
});
