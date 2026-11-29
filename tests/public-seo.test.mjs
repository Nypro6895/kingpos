import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { build } from 'esbuild';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('public sitemap and post reads exclude private, held, inactive, deleted and future content immediately',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
   create table locations(id uuid primary key,name text,status text,created_at timestamptz default now(),updated_at timestamptz default now());
   create table salon_settings(salon_id uuid primary key,public_discovery_enabled boolean,public_discovery_published_at timestamptz,updated_at timestamptz default now(),public_profile_cover_path text);
   create table users(id uuid primary key,status text);
   create table beauty_profiles(id uuid primary key,user_id uuid,visibility text,updated_at timestamptz default now(),cover_media_path text);
   create table beauty_posts(id uuid primary key,profile_id uuid,visibility text,moderation_status text,safety_hold boolean default false,deleted_at timestamptz,created_at timestamptz default now(),updated_at timestamptz default now());
   create table beauty_post_media(id uuid primary key,post_id uuid,object_path text,display_order int);
   create table salon_profile_looks(id uuid primary key,salon_id uuid,title text,caption text,media_path text,status text,safety_hold boolean default false,published_at timestamptz default now(),created_at timestamptz default now(),updated_at timestamptz default now());
   create table salon_profile_updates(like salon_profile_looks including all);
   create function current_public_user_id() returns uuid language sql as $$select null::uuid$$;
   create function social_post_author(text,uuid) returns uuid language sql as $$select null::uuid$$;
   create function social_users_blocked(uuid,uuid) returns boolean language sql as $$select false$$;
  `);
  await db.exec(readFileSync('supabase/migrations/20261129062000_public_seo.sql','utf8'));
  for(let n=1;n<=4;n++) {
   await db.query('insert into locations(id,name,status) values($1,$2,$3)',[id(n),'Salon',n===4?'inactive':'active']);
   await db.query(`insert into salon_settings(salon_id,public_discovery_enabled,public_discovery_published_at) values($1,$2,case when $3 then now()+interval '1 day' else now() end)`,[id(n),n!==2,n===3]);
   await db.query('insert into users values($1,$2)',[id(100+n),n===4?'inactive':'active']);
   await db.query('insert into beauty_profiles(id,user_id,visibility) values($1,$2,$3)',[id(200+n),id(100+n),n===2?'private':'public']);
   await db.query(`insert into beauty_posts(id,profile_id,visibility,moderation_status) values($1,$2,'public','visible')`,[id(300+n),id(200+n)]);
   for(const table of ['salon_profile_looks','salon_profile_updates']) await db.query(`insert into ${table}(id,salon_id,title,caption,status) values($1,$2,'Title','Full caption','published')`,[id(400+n),id(n)]);
  }
  const rows=async kind=>(await db.query('select * from get_public_seo_documents($1,0)',[kind])).rows;
  assert.equal((await rows('salons')).length,1);
  assert.equal((await rows('profiles')).length,2);
  assert.equal((await rows('beauty')).length,2);
  assert.equal((await rows('looks')).length,1);
  assert.equal((await rows('updates')).length,1);
  for(const patch of ["visibility='self'","moderation_status='hidden'","safety_hold=true","deleted_at=now()","created_at=now()+interval '1 day'"]) {
   await db.exec('begin');
   await db.exec(`update beauty_posts set ${patch} where id='${id(301)}'`);
   assert.equal((await rows('beauty')).length,1,patch);
   await db.exec('rollback');
  }
  for(const patch of ["status='draft'","status='archived'","safety_hold=true","published_at=now()+interval '1 day'"]) {
   await db.exec('begin');
   await db.exec(`update salon_profile_updates set ${patch} where id='${id(401)}'`);
   assert.equal((await rows('updates')).length,0,patch);
   assert.equal((await db.query('select get_public_seo_salon_post($1,$2) post',['updates',id(401)])).rows[0].post,null);
   await db.exec('rollback');
  }
  assert.equal((await db.query('select get_public_seo_salon_post($1,$2) post',['updates',id(401)])).rows[0].post.caption,'Full caption');
  await db.exec(`create or replace function social_users_blocked(uuid,uuid) returns boolean language sql as $$select coalesce(current_setting('test.block',true)='yes',false)$$; set test.block='yes';`);
  assert.equal((await db.query('select get_public_seo_salon_post($1,$2) post',['updates',id(401)])).rows[0].post,null,'signed-in block relationships still prevent reading the new post page');
  await db.exec("set test.block='no'");
  await db.exec('set role anon');
  assert.equal((await rows('updates')).length,1,'anonymous can read only the public function');
  await assert.rejects(db.query('select * from _public_seo_documents'),/permission denied/);
  await db.exec('reset role');
  assert.equal((await db.query("select * from get_public_seo_documents('salons',-1)")).rows.length,0);
  assert.equal((await db.query("select * from get_public_seo_documents('unknown',0)")).rows.length,0);
  await db.exec(`update salon_settings set public_discovery_enabled=false where salon_id='${id(1)}'`);
  assert.equal((await rows('salons')).length,0);
  assert.equal((await rows('updates')).length,0,'unpublishing salon withdraws all its posts');
  await db.exec(`insert into locations(id,name,status) select ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Public salon','active' from generate_series(1,5001) n;
   insert into salon_settings(salon_id,public_discovery_enabled) select id,true from locations where id::text like '10000000-%';`);
  const first=await rows('salons');
  const second=(await db.query("select * from get_public_seo_documents('salons',1)")).rows;
  assert.equal(first.length,5000); assert.equal(second.length,1);
  assert.equal(new Set([...first,...second].map(row=>row.path)).size,5001,'pagination enumerates every public URL exactly once');
 } finally { await db.close(); }
});
test('SEO escapes XML, uses canonical URLs and preserves public image discovery',async()=>{
 const result=await build({entryPoints:['lib/public-seo.ts'],bundle:true,write:false,platform:'node',format:'esm'});
 const seo=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
 const xml=seo.sitemapXml([{path:'/explore?x=1&y=2',images:['https://example.com/a?x=1&y=2'],last_modified:'2026-11-29T00:00:00Z'}]);
 assert.match(xml,/x=1&amp;y=2/); assert.match(xml,/<image:image>/); assert.match(xml,/<lastmod>2026-11-29/);
 const metadata=seo.publicMetadata({title:'Title',description:'Caption\nwith text',path:'/explore',images:['https://example.com/photo.jpg']});
 assert.equal(metadata.alternates.canonical,'https://reylumi.com/explore');
 assert.equal(metadata.description,'Caption with text');
 assert.equal(metadata.robots.googleBot['max-image-preview'],'large');
 assert.equal(metadata.twitter.card,'summary_large_image');
 assert.equal(seo.SEO_PAGE_SIZE,5000);
});
