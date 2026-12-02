import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';
const root=process.cwd(),base='440635938cb8eea3d2227bd110f140e05251e724';
const files=['20261124190000_market_publisher_profiles_compat.sql','20261124190100_market_publisher_profile_editor_compat.sql'];
const source=files.map(f=>fs.readFileSync(path.join(root,'supabase/migrations',f),'utf8').replaceAll('\r\n','\n'));
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const run=process.env.RUN_MARKET_PUBLISHER_COMPAT_DB==='1';
test('reviewed publisher migrations preserve exact current Market function preimages',()=>{
 for(const[file,name,expected]of [['20261104230200_market_owner_connections.sql','public.market_platform_owner_workspace','1a1b12c851fdc941a3310b4075627671'],['20261104230900_market_publisher_continuity_limits.sql','public.market_platform_profile_save','029571f374194de413d2337f944e666c']]){
  const text=fs.readFileSync(path.join(root,'supabase/migrations',file),'utf8').replaceAll('\r\n','\n'),start=text.indexOf('create function '+name+'('),a=text.indexOf('$$',start),b=text.indexOf('$$',a+2);
  assert.ok(start>=0&&a>start&&b>a);assert.equal(crypto.createHash('md5').update(text.slice(a+2,b)).digest('hex'),expected);
 }
});
test('late publisher projection/editor migration on real449 baseline, real session roles and unchanged authority',{skip:!run,timeout:420000},async t=>{
 const out=process.env.MARKET_PUBLISHER_TEST_OUTPUT_DIR??path.join(root,'artifacts/all-pending-release-20261201/release-finalization/market-publisher-sql-'+Date.now());
 fs.mkdirSync(path.join(out,'baseline/supabase/migrations'),{recursive:true});
 const baselineFiles=execFileSync('git',['ls-tree','-r','--name-only',base,'--','supabase/migrations'],{cwd:root,maxBuffer:8e6}).toString().trim().split('\n');
 assert.equal(baselineFiles.length,449,'Exact captured deployed baseline');
 for(const f of baselineFiles)fs.writeFileSync(path.join(out,'baseline',f),execFileSync('git',['show',base+':'+f],{cwd:root,maxBuffer:20e6}));
 const previousCwd=process.cwd(),previousOutput=process.env.BOOKING_TEST_OUTPUT_DIR;
 const report={startedAt:new Date().toISOString(),baseline:base,baselineMigrations:449,sourceHashes:files.map((f,i)=>({file:f,sha256:hash(source[i])})),network:'none',providerWrites:false,appPermissionGuardsStubbed:false,checks:[],passed:false};
 let fixture;
 const check=async(name,work)=>{await t.test(name,async()=>{await work();report.checks.push({name,passed:true});});};
 try{
  process.env.BOOKING_TEST_OUTPUT_DIR=out;process.chdir(path.join(out,'baseline'));
  fixture=await startIsolatedSupabase('market-publisher-late',{db:'public.ecr.aws/supabase/postgres:17.11.0.006',auth:'public.ecr.aws/supabase/gotrue:v2.197.0',storage:'public.ecr.aws/supabase/storage-api:v1.84.19',rest:'public.ecr.aws/supabase/postgrest:v16.5'},{allowConcurrentFixtureCleanup:true});
  process.chdir(root);
  const metadata=()=>fixture.json("select jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure::text,'owner',r.rolname,'acl',p.proacl,'prosecdef',p.prosecdef,'config',p.proconfig,'volatile',p.provolatile,'bodyMd5',md5(replace(p.prosrc,E'\\r\\n',E'\\n'))) order by p.oid::regprocedure::text) from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid in ('public.market_platform_owner_workspace(uuid)'::regprocedure,'public.market_platform_profile_save(text,text,text,text)'::regprocedure)");
  const beforeMetadata=metadata();assert.equal(beforeMetadata.find(x=>x.signature.includes('owner_workspace')).bodyMd5,'1a1b12c851fdc941a3310b4075627671');assert.equal(beforeMetadata.find(x=>x.signature.includes('profile_save')).bodyMd5,'029571f374194de413d2337f944e666c');
  const developer=fixture.person('publisher-developer'),reviewer=fixture.person('publisher-reviewer'),buyer=fixture.person('publisher-owner'),other=fixture.person('publisher-other'),reserved=fixture.person('publisher-legacy-name');
  fixture.sql("update market_platform.settings set enabled=true;insert into market_private.reviewers(user_id) values('"+reviewer.profileId+"');");
  const salon=crypto.randomUUID(),account=crypto.randomUUID(),role=crypto.randomUUID();
  fixture.sql("insert into public.accounts(id,name)values('"+account+"','Synthetic publisher account');insert into public.locations(id,account_id,name)values('"+salon+"','"+account+"','Synthetic publisher salon');insert into public.roles(id,account_id,name,code)values('"+role+"','"+account+"','Owner','OWNER');insert into public.account_memberships(account_id,user_id,role_id,status)values('"+account+"','"+buyer.profileId+"','"+role+"','active');");
  const org=fixture.rpc(developer,'market_platform_register',{p_name:'Independent publisher fixture'}),otherOrg=fixture.rpc(other,'market_platform_register',{p_name:'Unpublished fixture'}),legacyOrg=fixture.rpc(reserved,'market_platform_register',{p_name:'Reylumi'});
  const profile={p_name:'Independent publisher fixture',p_email:'support@example.invalid',p_website:'https://publisher.reylumi.com',p_description:'Public independent fixture profile'};
  assert.equal(fixture.rpc(developer,'market_platform_profile_save',profile),true);
  const manifest=version=>({schemaVersion:1,type:'hosted-app',version,name:'Synthetic plugin '+version,description:'Synthetic read-only plugin '+version+', never deployed.',launchUrl:'https://publisher.reylumi.com/app',privacyUrl:'https://publisher.reylumi.com/privacy',supportUrl:'https://publisher.reylumi.com/support',scopes:['salon:identity:read'],price:{currency:'usd',amountCents:0,billing:'one-time-version'}});
  const first=fixture.rpc(developer,'market_platform_submit',{p_app:null,p_request:crypto.randomUUID(),p_manifest:manifest('1.0.0')});
  const approve=v=>fixture.rpc(reviewer,'market_platform_review_exact',{p_version:v.id,p_sha256:v.sha256,p_publisher_name:profile.p_name,p_decision:'approved',p_reason:'Synthetic isolated publisher compatibility review only.'});
  approve(first);
  const next=fixture.rpc(developer,'market_platform_submit',{p_app:first.app_id,p_request:crypto.randomUUID(),p_manifest:manifest('1.2.0')});approve(next);
  fixture.rpc(developer,'market_platform_submit',{p_app:first.app_id,p_request:crypto.randomUUID(),p_manifest:manifest('2.0.0')});
  const originalWorkspace=fixture.rpc(buyer,'market_platform_owner_workspace',{p_salon:salon});
  const stateTables=fixture.json("select coalesce(jsonb_agg(n.nspname||'.'||c.relname order by n.nspname,c.relname),'[]'::jsonb) from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and ((n.nspname='market_platform' and (c.relname ~ '(order|refund|payment|payout|commission|entitle|install|token|refresh)' or c.relname='settings')) or (n.nspname='public' and c.relname in ('pos_tickets','pos_ticket_staff','staff_turns','payroll_live_entries')))");
  const domainSnapshot=()=>Object.fromEntries(stateTables.map(table=>[table,fixture.json("select jsonb_build_object('rows',count(*),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\\n' order by to_jsonb(t)::text),''))) from "+table+" t")]));
  const financialBefore=domainSnapshot();
  await check('different owner authority rejects before DDL and rolls transaction back',()=>{
   assert.throws(()=>fixture.sql('begin;alter function public.market_platform_owner_workspace(uuid) stable;\n'+source[0]),/authority differs/);
   assert.deepEqual(metadata(),beforeMetadata);assert.equal(fixture.sql("select to_regprocedure('public.market_platform_publisher(uuid)') is null"),'t');
  });
  await check('publisher projection applies late with exact retained owner and ACL',()=>{
   fixture.sql(source[0]);const after=metadata();for(const old of beforeMetadata){const current=after.find(x=>x.signature===old.signature);assert.equal(current.owner,old.owner);assert.deepEqual(current.acl,old.acl);assert.equal(current.prosecdef,old.prosecdef);assert.deepEqual(current.config,old.config)}
   const workspace=fixture.rpc(buyer,'market_platform_owner_workspace',{p_salon:salon});assert.ok(workspace.catalog.length>=2);assert.ok(workspace.catalog.every(x=>x.publisherId===org));
   const strip=x=>({...x,observedAt:undefined,catalog:x.catalog.map(row=>{const copy={...row};delete copy.publisherId;return copy;})});assert.deepEqual(strip(workspace),strip(originalWorkspace));
  });
  await check('profile wrapper drift and missing immediate owner uniqueness fail closed',()=>{
   assert.throws(()=>fixture.sql('begin;alter function public.market_platform_profile_save(text,text,text,text) stable;\n'+source[1]),/authority differs/);
   assert.equal(fixture.sql("select to_regprocedure('public.market_platform_profile_update(uuid,text,text,text,text)') is null"),'t');
   const constraint=fixture.sql("select conname from pg_constraint where conrelid='market_platform.organizations'::regclass and contype='u' and conkey=array[(select attnum::smallint from pg_attribute where attrelid='market_platform.organizations'::regclass and attname='owner_id')]");
   assert.match(constraint,/^[a-z_]+$/);assert.throws(()=>fixture.sql('begin;alter table market_platform.organizations drop constraint '+constraint+';\n'+source[1]),/uniqueness authority/);
   assert.equal(fixture.sql("select to_regprocedure('public.market_platform_profile_update(uuid,text,text,text,text)') is null"),'t');
   assert.equal(metadata().find(x=>x.signature.includes('profile_save')).bodyMd5,'029571f374194de413d2337f944e666c');
  });
  await check('bound editor applies, old authorities and direct private access remain unchanged',()=>{
   fixture.sql(source[1]);for(const sig of ['public.market_platform_publisher(uuid)','public.market_platform_profile_update(uuid,text,text,text,text)'])for(const role of ['anon','service_role'])assert.equal(fixture.sql("select has_function_privilege('"+role+"','"+sig+"','EXECUTE')"),'f');
   assert.equal(fixture.sql("select has_function_privilege('authenticated','public.market_platform_publisher(uuid)','EXECUTE')"),'t');
   assert.equal(fixture.sql("select has_table_privilege('authenticated','market_platform.publisher_profiles','SELECT')"),'f');
   for(const old of beforeMetadata){const current=metadata().find(x=>x.signature===old.signature);assert.equal(current.owner,old.owner);assert.deepEqual(current.acl,old.acl)}
  });
  await check('approved active projection chooses latest approved version, excludes drafts and sensitive fields',()=>{
   const view=fixture.rpc(buyer,'market_platform_publisher',{p_organization:org});assert.deepEqual(Object.keys(view).sort(),['description','id','name','plugins','website']);assert.equal(view.id,org);assert.equal(view.description,profile.p_description);assert.equal(view.website,profile.p_website);assert.equal(view.plugins.length,1);assert.equal(view.plugins[0].id,first.app_id);assert.equal(view.plugins[0].name,'Synthetic plugin 1.2.0');assert.equal(view.plugins[0].description,'Synthetic read-only plugin 1.2.0, never deployed.');assert.equal(view.plugins[0].amountCents,0);assert.equal(JSON.stringify(view).includes(profile.p_email),false);
   assert.deepEqual(Object.keys(view.plugins[0]).sort(),['amountCents','description','id','name']);assert.equal(fixture.rpc(buyer,'market_platform_publisher',{p_organization:otherOrg}),null);
   const own=fixture.rpc(other,'market_platform_publisher',{p_organization:otherOrg});assert.equal(own.id,otherOrg);assert.deepEqual(own.plugins,[]);assert.equal(own.website,null);
  });
  await check('new editor binds exact actor organization and preserves approved-name and profile validation',()=>{
   const save=values=>fixture.rpc(developer,'market_platform_profile_update',{p_organization:org,...profile,...values});
   assert.equal(save({p_description:'Updated synthetic contact profile'}),true);
   assert.throws(()=>save({p_name:'Other publisher name'}),/publisher name is locked/);
   assert.throws(()=>save({p_email:'malformed'}),/valid publisher/);
   assert.throws(()=>fixture.rpc(developer,'market_platform_profile_update',{p_organization:otherOrg,...profile}),/organization changed/);
   assert.throws(()=>fixture.rpc(buyer,'market_platform_profile_update',{p_organization:org,...profile}),/organization changed/);
   assert.equal(fixture.rpc(buyer,'market_platform_publisher',{p_organization:org}).name,profile.p_name);
  });
  await check('reserved publisher names reject new claims and preserve existing names without rewriting',()=>{
   assert.equal(fixture.sql("select name from market_platform.organizations where id='"+legacyOrg+"'"),'Reylumi');
   fixture.sql("update market_platform.organizations set name=name where id='"+legacyOrg+"'");
   assert.throws(()=>fixture.rpc(other,'market_platform_profile_update',{p_organization:otherOrg,p_name:'Created by Reylumi',p_email:'public@example.invalid',p_website:'https://publisher.reylumi.com',p_description:''}),/reserved for Reylumi/);
   assert.equal(fixture.sql("select name from market_platform.organizations where id='"+otherOrg+"'"),'Unpublished fixture');
  });
  await check('inactive apps and missing/disabled platform fail closed; reads do not mutate financial or install state',()=>{
   fixture.sql("update market_platform.apps set active=false where id='"+first.app_id+"'");assert.equal(fixture.rpc(buyer,'market_platform_publisher',{p_organization:org}),null);assert.deepEqual(fixture.rpc(developer,'market_platform_publisher',{p_organization:org}).plugins,[]);
   fixture.sql("update market_platform.apps set active=true where id='"+first.app_id+"';update market_platform.settings set enabled=false");assert.throws(()=>fixture.rpc(buyer,'market_platform_publisher',{p_organization:org}),/unavailable/);fixture.sql('update market_platform.settings set enabled=true');
   assert.throws(()=>fixture.rpc(other,'market_platform_owner_workspace',{p_salon:salon}),/Owner access required/);
   assert.deepEqual(domainSnapshot(),financialBefore);report.financialAndInstallTablesUnchanged=stateTables;
  });
  await check('migration reruns reject collisions without overwriting authority',()=>{assert.throws(()=>fixture.sql(source[0]),/authority differs|already exists/);assert.throws(()=>fixture.sql(source[1]),/already exists/);assert.equal(fixture.sql("select to_regprocedure('public.market_platform_publisher(uuid)') is not null and to_regprocedure('public.market_platform_profile_update(uuid,text,text,text,text)') is not null"),'t');});
  report.passed=report.checks.length===9;assert.equal(report.passed,true);
 }catch(error){report.error=fixture?fixture.redact(error.message):error.message;throw error;}
 finally{process.chdir(previousCwd);if(fixture)fixture.close();if(previousOutput===undefined)delete process.env.BOOKING_TEST_OUTPUT_DIR;else process.env.BOOKING_TEST_OUTPUT_DIR=previousOutput;report.finishedAt=new Date().toISOString();fs.writeFileSync(path.join(out,'publisher-compat-result.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({publisherCompatEvidence:path.join(out,'publisher-compat-result.json'),passed:report.passed,checks:report.checks.length}));}
});
