import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {spawnSync} from 'node:child_process';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';
const source=fs.readFileSync('supabase/migrations/20261119200000_verified_account_sessions.sql','utf8');
const start=source.indexOf('do $$',source.indexOf('-- App object/bucket')),end=source.indexOf('end; $$;',start)+'end; $$;'.length;
assert(start>0&&end>start);const patched=source.slice(start,end),original=fs.readFileSync('tests/fixtures/verified-session-storage-loop-original.sql','utf8');
test('managed provider Storage internals remain untouched while a real nonsuperuser postgres installs all app/public session policies',{
 skip:process.env.RUN_ISOLATED_SUPABASE!=='1',timeout:900000,
},async()=>{
 let f;const evidence={passed:false,productionWrites:false,providerNetwork:false};
 try{
  f=await startIsolatedSupabase('session-storage-policy',{
   db:'public.ecr.aws/supabase/postgres:17.11.0.006',auth:'public.ecr.aws/supabase/gotrue:v2.197.0',storage:'public.ecr.aws/supabase/storage-api:v1.84.19',rest:'public.ecr.aws/supabase/postgrest:v16.5',
  },{allowConcurrentFixtureCleanup:true});
  const db=f.evidence.containers.db;
  const run=sql=>{const p=spawnSync('docker',['--context','desktop-linux','exec','-i',db,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres','-At'],{input:sql,encoding:'utf8',windowsHide:true,maxBuffer:8*1024**2,timeout:60000});return{status:p.status,stdout:p.stdout.trim(),stderr:f.redact(p.stderr)};};
  const ok=sql=>{const result=run(sql);assert.equal(result.status,0,result.stderr);return result.stdout;};
  // Model actual hosted authority: app/public ownership, classic Storage grants,
  // no Storage-admin membership, provider-owned RLS internals and NOSUPERUSER.
  f.sql(`alter role postgres nosuperuser inherit bypassrls;
   revoke supabase_storage_admin from postgres;
   grant usage on schema storage to postgres;
   do $fixture$declare r record;begin for r in select c.oid::regclass target from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relrowsecurity loop execute format('alter table %s owner to postgres',r.target);end loop;end;$fixture$;
   alter table storage.objects owner to supabase_storage_admin;alter table storage.buckets owner to supabase_storage_admin;
   grant all on storage.objects,storage.buckets to postgres with grant option;
   create table if not exists storage.buckets_vectors(id uuid primary key);
   alter table storage.buckets_vectors owner to supabase_storage_admin;alter table storage.buckets_vectors enable row level security;revoke all on storage.buckets_vectors from postgres;
  `);
  evidence.executionIdentity=JSON.parse(ok("select jsonb_build_object('current_user',current_user,'session_user',session_user,'superuser',(select rolsuper from pg_roles where rolname=current_user),'storage_admin_inherited',pg_has_role(current_user,'supabase_storage_admin','USAGE'))"));
  assert.deepEqual(evidence.executionIdentity,{current_user:'postgres',session_user:'postgres',superuser:false,storage_admin_inherited:false});
  const authority=()=>f.json("select jsonb_build_object('defaults',(select jsonb_agg(to_jsonb(d) order by d.defaclrole,d.defaclnamespace,d.defaclobjtype) from pg_default_acl d),'postgres',(select jsonb_build_object('super',rolsuper,'bypass',rolbypassrls,'inherit',rolinherit) from pg_roles where rolname='postgres'),'memberships',(select jsonb_agg(to_jsonb(m) order by roleid,member,grantor) from pg_auth_members m))");
  const provider=()=>f.json("select jsonb_agg(jsonb_build_object('name',c.relname,'owner',pg_get_userbyid(c.relowner),'acl',c.relacl::text,'rls',c.relrowsecurity,'policies',(select jsonb_agg(jsonb_build_object('name',p.polname,'definition',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid),'roles',p.polroles,'cmd',p.polcmd,'permissive',p.polpermissive) order by p.polname) from pg_policy p where p.polrelid=c.oid)) order by c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='storage' and c.relkind in('r','p') and c.relname not in('objects','buckets')");
  const beforeAuthority=authority(),beforeProvider=provider();
  const direct=run('create policy fixture_cannot_touch_vectors on storage.buckets_vectors using(true)');assert.notEqual(direct.status,0);assert.match(direct.stderr,/must be owner/);
  const baseline=run('begin;'+original+';commit;');assert.notEqual(baseline.status,0);assert.match(baseline.stderr,/must be owner/);evidence.originalBroadLoopReproducesOwnershipFailure=true;
  ok(patched);
  const missing=f.json("select coalesce(jsonb_agg(format('%I.%I',n.nspname,c.relname)),'[]'::jsonb) from pg_class c join pg_namespace n on n.oid=c.relnamespace where (n.nspname='public' or(n.nspname='storage' and c.relname in('objects','buckets'))) and c.relkind in('r','p') and c.relrowsecurity and not exists(select 1 from pg_policy p where p.polrelid=c.oid and p.polname='reylumi_active_account_session' and p.polpermissive=false and p.polcmd='*')");
  assert.deepEqual(missing,[]);assert.deepEqual(provider(),beforeProvider);assert.deepEqual(authority(),beforeAuthority);
  evidence.allPublicRlsAndBothCriticalStorageSurfacesGuarded=true;evidence.providerInternalsOwnerAclRlsAndPoliciesUnchanged=true;evidence.noRoleOrDefaultAclEscalation=true;
  // An inaccessible PUBLIC table must fail closed, never be silently skipped.
  f.sql('create table public.fixture_inaccessible_public(id integer);alter table public.fixture_inaccessible_public enable row level security;alter table public.fixture_inaccessible_public owner to supabase_storage_admin;');
  const inaccessible=run(patched);assert.notEqual(inaccessible.status,0);assert.match(inaccessible.stderr,/must be owner/);evidence.inaccessiblePublicTableStillFailsClosed=true;
  f.sql('alter table public.fixture_inaccessible_public owner to postgres;alter table storage.buckets disable row level security;');
  const critical=run(patched);assert.notEqual(critical.status,0);assert.match(critical.stderr,/App Storage objects and buckets RLS surfaces are required/);evidence.criticalStorageSurfaceNeverSilentlySkipped=true;
  f.sql('alter table storage.buckets enable row level security;');ok(patched);
  evidence.fixtureAdaptation='Only owned isolated fixture authority is adjusted to actual nonsuperuser postgres/public ownership and classic Storage grants. No production role/ownership changes; vector/provider internals stay Storage-admin-owned. A separate postgres connection, not SET ROLE from a superuser session, executes the real policy blocks.';
  evidence.passed=true;
 }catch(error){evidence.error=f?f.redact(error.stack):String(error);throw error;}
 finally{if(f){f.save('session-storage-policy-scope-acceptance.json',evidence);f.close();}}
});
