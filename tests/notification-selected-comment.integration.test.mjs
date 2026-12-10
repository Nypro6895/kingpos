import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function actual(file,name){
  const source=readFileSync('supabase/migrations/'+file,'utf8');
  const start=source.search(new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'));
  assert.ok(start>=0,name);const rest=source.slice(start),quote=/\bas\s+(\$[a-z0-9_]*\$)/i.exec(rest);
  assert.ok(quote,name);return rest.slice(0,rest.indexOf(quote[1],quote.index+quote[0].length)+quote[1].length)+';';
}
async function fixture(){
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create schema moderation_public;
      create table locations(id uuid primary key,status text);create table salon_settings(salon_id uuid,public_discovery_enabled boolean);
      create table beauty_profiles(id uuid primary key,visibility text);
      create table beauty_posts(id uuid primary key,profile_id uuid,deleted_at timestamptz,visibility text,moderation_status text,safety_hold boolean,author_user_id uuid);
      create table salon_profile_looks(id uuid primary key,salon_id uuid,status text,safety_hold boolean,author_user_id uuid);
      create table salon_profile_updates(like salon_profile_looks including all);
      create table user_blocks(blocker_user_id uuid,blocked_user_id uuid);
      create table admin_text_case_holds(kind text,content_id uuid,active boolean);
      create table salon_profile_review_replies(id uuid,review_id uuid);create table visit_experience_replies(id uuid,experience_id uuid);
      create table salon_profile_comments(id uuid primary key,salon_id uuid,look_id uuid,update_id uuid,beauty_post_id uuid,
        parent_comment_id uuid,root_comment_id uuid,reply_depth integer not null default 0,author_user_id uuid,author_display_name text,
        body text,status text not null default 'published',is_salon_reply boolean not null default false,
        created_at timestamptz not null default now(),updated_at timestamptz not null default now(),edited_at timestamptz);
      create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;`);
    for(const[file,name]of[
      ['202607240001_account_salon_baseline.sql','salon_profile_public_salon_exists'],
      ['202610140002_user_blocking.sql','social_users_blocked'],
      ['202610140002_user_blocking.sql','social_post_author'],
      ['20261118210000_moderation_operations.sql','beauty_public_post_exists'],
      ['20261118210000_moderation_operations.sql','post_comment_target_is_public'],
      ['20261118230000_admin_exact_text_moderation.sql','exact_text_public'],
    ])await db.exec(actual(file,name));
    await db.exec(`create view moderation_public.salon_profile_comments with(security_barrier=true) as select * from public.salon_profile_comments c where public.exact_text_public('comment',c.id);`);
    await db.exec(actual('202610140002_user_blocking.sql','get_public_post_comments').replaceAll('public.salon_profile_comments','moderation_public.salon_profile_comments'));
    await db.exec(`select set_config('test.actor','${id(1)}',false);
      insert into locations values('${id(10)}','active');insert into salon_settings values('${id(10)}',true);
      insert into beauty_profiles values('${id(20)}','public');insert into beauty_posts values('${id(30)}','${id(20)}',null,'public','visible',false,'${id(2)}'),('${id(31)}','${id(20)}',null,'public','visible',false,'${id(2)}');
      insert into salon_profile_looks values('${id(32)}','${id(10)}','published',false,'${id(2)}');insert into salon_profile_updates values('${id(33)}','${id(10)}','published',false,'${id(2)}');`);
    for(let n=0;n<30;n++)await db.query("insert into salon_profile_comments(id,beauty_post_id,author_user_id,author_display_name,body,created_at) values($1,$2,$3,'Author',$4,'2026-12-01'::timestamptz+($5||' minutes')::interval)",[id(100+n),id(30),id(2),'Root '+n,n]);
    await db.query("insert into salon_profile_comments(id,beauty_post_id,parent_comment_id,root_comment_id,reply_depth,author_user_id,author_display_name,body) values($1,$2,$3,$3,1,$4,'Parent','Visible parent'),($5,$2,$1,$3,2,$4,'Selected','Selected reply'),($6,$2,$3,$3,1,$4,'Sibling','Unrequested sibling')",[id(200),id(30),id(100),id(3),id(201),id(202)]);
    const before=await db.query('select * from salon_profile_comments order by id');
    await db.exec(readFileSync('supabase/migrations/20261210070000_notification_selected_comment.sql','utf8'));
    assert.deepEqual((await db.query('select * from salon_profile_comments order by id')).rows,before.rows,'DDL is read-only for canonical rows');
    return db;
  }catch(error){await db.close();throw error;}
}
const focus=(db,comment=201,type='beauty_post',target=30)=>db.query('select * from get_public_post_comment_thread($1,$2,$3)',[type,id(target),id(comment)]).then(x=>x.rows);

test('selected public comment SQL uses real visibility/block/moderation helpers and no writes',{timeout:60000},async t=>{
  const db=await fixture();try{
    await t.test('loads a root beyond the first ten and only the selected visible ancestor chain',async()=>{
      const first=(await db.query('select * from get_public_post_comments($1,$2,0,10)',['beauty_post',id(30)])).rows;
      assert.equal(first.length,10);assert.ok(!first.some(row=>row.id===id(100)));
      assert.deepEqual((await focus(db)).map(row=>row.id),[id(100),id(200),id(201)]);
      assert.equal((await focus(db,100)).length,1);
      const after=(await db.query('select * from get_public_post_comments($1,$2,0,10)',['beauty_post',id(30)])).rows;
      assert.deepEqual(after,first,'focused read does not change normal counts/order');
    });
    await t.test('wrong type, target, unknown node and malformed/foreign parent chain return no rows',async()=>{
      assert.deepEqual(await focus(db,201,'beauty_post',31),[]);assert.deepEqual(await focus(db,201,'unknown'),[]);assert.deepEqual(await focus(db,999),[]);
      await db.query('update salon_profile_comments set beauty_post_id=$1 where id=$2',[id(31),id(200)]);assert.deepEqual(await focus(db),[]);
      await db.query('update salon_profile_comments set beauty_post_id=$1 where id=$2',[id(30),id(200)]);
      await db.query('update salon_profile_comments set parent_comment_id=$1 where id=$2',[id(999),id(200)]);assert.deepEqual(await focus(db),[]);
      await db.query('update salon_profile_comments set parent_comment_id=$1 where id=$2',[id(100),id(200)]);
    });
    await t.test('blocked selected author, blocked ancestor and platform-held ancestor are denied',async()=>{
      await db.query('insert into user_blocks values($1,$2)',[id(1),id(3)]);assert.deepEqual(await focus(db),[]);await db.exec('delete from user_blocks');
      await db.query('insert into user_blocks values($1,$2)',[id(2),id(1)]);assert.deepEqual(await focus(db),[]);await db.exec('delete from user_blocks');
      await db.query("insert into admin_text_case_holds values('comment',$1,true)",[id(200)]);assert.deepEqual(await focus(db),[]);await db.exec('delete from admin_text_case_holds');
    });
    await t.test('hidden/deleted/reported own node or ancestor and private/held/deleted post remain unavailable',async()=>{
      for(const status of['hidden','deleted','reported']){
        await db.query('update salon_profile_comments set status=$1,author_user_id=$2 where id=$3',[status,id(1),id(201)]);assert.deepEqual(await focus(db),[]);
      }
      await db.query("update salon_profile_comments set status='published',author_user_id=$1 where id=$2",[id(3),id(201)]);
      await db.query("update salon_profile_comments set status='hidden' where id=$1",[id(200)]);assert.deepEqual(await focus(db),[]);await db.query("update salon_profile_comments set status='published' where id=$1",[id(200)]);
      for(const change of["visibility='private'","safety_hold=true","deleted_at=now()"]){
        await db.exec(`update beauty_posts set ${change} where id='${id(30)}'`);assert.deepEqual(await focus(db),[]);
        await db.exec(`update beauty_posts set visibility='public',safety_hold=false,deleted_at=null where id='${id(30)}'`);
      }
    });
    await t.test('look/update gates preserve salon visibility and both public personas without private grants',async()=>{
      for(const[type,col,target]of[['salon_profile_look','look_id',32],['salon_profile_update','update_id',33]]){
        await db.query(`insert into salon_profile_comments(id,salon_id,${col},author_user_id,author_display_name,body) values($1,$2,$3,$4,'Salon author','Public text')`,[id(300+target),id(10),id(target),id(2)]);
        assert.equal((await focus(db,300+target,type,target)).length,1);
        await db.exec('update salon_settings set public_discovery_enabled=false');assert.deepEqual(await focus(db,300+target,type,target),[]);await db.exec('update salon_settings set public_discovery_enabled=true');
      }
      await db.exec("select set_config('test.actor','',false);set role anon");assert.equal((await focus(db)).length,3);await db.exec('reset role');
      assert.equal((await db.query("select has_function_privilege('anon','public.get_public_post_comment_thread(text,uuid,uuid)','execute') ok")).rows[0].ok,true);
      assert.equal((await db.query("select has_schema_privilege('anon','moderation_public','usage') ok")).rows[0].ok,false);
    });
    await t.test('cycles, inconsistent root metadata and depth beyond eight cannot expand the read',async()=>{
      await db.query('update salon_profile_comments set parent_comment_id=$1 where id=$2',[id(201),id(200)]);assert.deepEqual(await focus(db),[]);
      await db.query('update salon_profile_comments set parent_comment_id=$1,root_comment_id=$2 where id=$3',[id(100),id(129),id(200)]);assert.deepEqual(await focus(db),[]);
      await db.query('update salon_profile_comments set root_comment_id=$1 where id=$2',[id(100),id(200)]);
      for(let n=1;n<=9;n++)await db.query("insert into salon_profile_comments(id,beauty_post_id,parent_comment_id,root_comment_id,reply_depth,author_user_id,body) values($1,$2,$3,$4,$5,$6,'Deep reply')",[id(400+n),id(30),n===1?id(100):id(400+n-1),id(100),n,id(3)]);
      assert.equal((await focus(db,408)).length,9);assert.deepEqual(await focus(db,409),[]);
    });
  }finally{await db.close();}
});
