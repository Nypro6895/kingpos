import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { functionSql } from './helpers/tax-erasure-fixture.mjs';

const migration = name => readFileSync(`supabase/migrations/${name}.sql`, 'utf8');
const id = n => `ac000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const admin = id(1), directory = id(2), claimed = id(3), unpublished = id(4);
const thread = id(10), secondThread = id(11), ambiguous = id(12), guest = id(13);
const report = id(20), other = id(21);
const url = salon => `https://reylumi.com/explore/salons/${salon}`;
const one = async (db, sql, args = []) => (await db.query(sql, args)).rows[0];
const review = async (db, kind, key, page = 1) =>
  (await one(db, 'select get_admin_listing_review($1,$2,$3) as review', [kind, key, page])).review;
const link = (db, key, salon, version, reason = 'Checked address and listing') =>
  one(db, 'select set_admin_listing_link($1,$2,$3,$4)', [key, salon, version, reason]);
const decide = (db, key, version, action, reason = 'Verified business records', kind = 'location', source = key) =>
  one(db, 'select set_admin_listing_visibility($1,$2,$3,$4,$5,$6)', [kind, source, key, version, action, reason]);

// No network or credentials. Use the shipped public visibility predicate,
// suppression triggers, admin guard and settings timestamp trigger.
async function fixture(db) {
  const adminSql = migration('202608300004_platform_admin_current_schema');
  const base = migration('202607240001_account_salon_baseline');
  const bounds = migration('20261009096031_explore_canonical_public_bounds');
  const inbox = migration('202610070006_support_inbox');
  const guests = migration('202610070017_user_support_cases');
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table users(id uuid primary key, display_name text);
    create table locations(id uuid primary key, name text, status text default 'active', phone text,
      address_line1 text, address_line2 text, city text, state text, postal_code text,
      created_at timestamptz default now(), updated_at timestamptz default now());
    create table salon_directory_listings(listing_id text primary key, salon_id uuid unique references locations(id),
      claim_state text default 'unclaimed');
    create table business_claim_requests(salon_id uuid, status text);
    create table platform_reports(id uuid primary key default gen_random_uuid(), report_number text default 'RPT-TEST',
      summary text, description text, category text, source text, resolved_at timestamptz, closed_at timestamptz,
      status text default 'new', subject_location_id uuid, support_context jsonb default '{}',
      created_at timestamptz default now(), updated_at timestamptz default now());
    ${functionSql(base, 'set_updated_at')}
    ${base.slice(base.indexOf('create table public.salon_settings ('), base.indexOf('create table public.booking_settings ('))}
    ${inbox.slice(inbox.indexOf('create table public.support_inbox_threads ('), inbox.indexOf('create table public.platform_support_email_settings ('))}
    alter table support_inbox_threads add column platform_report_id uuid references platform_reports(id);
    ${guests.slice(guests.indexOf('create table public.support_case_messages ('), guests.indexOf('create function public.submit_user_support_case('))}
    ${guests.slice(guests.indexOf('create table public.support_case_attachments ('), guests.indexOf('insert into storage.buckets'))}
    ${adminSql.slice(adminSql.indexOf('create table if not exists public.platform_admin_audit_logs ('), adminSql.indexOf('create index if not exists platform_admin_audit_logs_actor_created_idx'))}
    create function public.platform_admin_has_permission(p text) returns boolean language sql stable as $$
      select not (p=any(string_to_array(coalesce(current_setting('test.denied',true),''),',')))
    $$;
    create function public.platform_admin_current_actor()
      returns table(actor_user_id uuid,actor_membership_id uuid,actor_role_slug text) language sql stable as $$
      select '${admin}'::uuid,gen_random_uuid(),'platform_owner'::text
    $$;
    ${functionSql(adminSql, 'platform_admin_require_permission')}
    ${functionSql(adminSql, 'platform_admin_normalize_reason')}
    ${functionSql(adminSql, 'platform_admin_json_contains_forbidden_key')}
    ${functionSql(adminSql, 'validate_platform_admin_audit_log')}
    create trigger validate_platform_admin_audit_log before insert or update or delete on platform_admin_audit_logs
      for each row execute function public.validate_platform_admin_audit_log();
    create function public.salon_has_active_owner(uuid) returns boolean language sql stable as $$select $1='${claimed}'::uuid$$;
    create function public.normalize_search_text(text) returns text language sql immutable as $$select lower($1)$$;
    ${bounds.slice(bounds.indexOf('CREATE OR REPLACE FUNCTION public.salon_profile_public_salon_exists'), bounds.indexOf('CREATE FUNCTION public.explore_canonical_salon_ids'))}
    insert into users values ('${admin}','Fixture Reviewer');
    insert into locations(id,name,address_line1,city,state) values
      ('${directory}','Directory salon','10 Test Avenue','Fixture City','WA'),
      ('${claimed}','Managed salon','11 Test Avenue','Fixture City','WA'),
      ('${unpublished}','Private salon','12 Test Avenue','Fixture City','WA');
    insert into salon_settings(salon_id,business_name,public_discovery_enabled)
      select id,name,id<>'${unpublished}' from locations;
    insert into salon_directory_listings(listing_id,salon_id) values ('demo-directory','${directory}');
    insert into platform_reports(id,report_number,summary,category,source,subject_location_id,support_context) values
      ('${report}','RPT-01','Salon report: Directory salon','salon_report','guest_salon_report','${directory}','{"reason":"closed"}'),
      ('${other}','RPT-02','Other report','billing','manual','${directory}','{}'),
      ('${guest}','RPT-03','Guest support','other','guest_support',null,'{"inbox_thread_id":"${thread}"}');
    insert into support_inbox_threads(id,customer_name,customer_email,message,network_hash,platform_report_id) values
      ('${thread}','Fixture customer','fixture@example.invalid','Listing: ${url(directory)}. Please check.',repeat('a',64),'${guest}'),
      ('${secondThread}','Fixture customer','fixture@example.invalid','I share a name and email.',repeat('a',64),null),
      ('${ambiguous}','Fixture B','second@example.invalid','${url(directory)} and ${url(claimed)}',repeat('b',64),null);
    insert into support_inbox_messages(id,thread_id,actor_user_id,kind,body,delivery_status)
      values(gen_random_uuid(),'${thread}','${admin}','email_reply','Synthetic delivery record','unknown');
    ${functionSql(inbox, 'submit_support_contact')}
    ${functionSql(guests, 'link_guest_support_case')}
    ${functionSql(guests, 'send_guest_support_message')}
    ${functionSql(guests, 'add_guest_support_attachment')}
    create trigger link_guest_support_case before insert on support_inbox_threads
      for each row execute function public.link_guest_support_case();
  `);
  await db.exec(migration('20261008223002_directory_import_suppression'));
  await db.exec(migration('20261225233000_admin_listing_review'));
}

test('isolated Admin listing review and moderation', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);

  // Roll each scenario back so a failed case cannot affect later assertions.
  async function scenario(name, run) {
    await t.test(name, async () => {
      await db.exec('begin');
      try { await run(); } finally { await db.exec('rollback'); }
    });
  }
  async function denied(work, pattern) {
    await db.exec('savepoint expected_failure');
    try { await assert.rejects(work(), pattern); }
    finally { await db.exec('rollback to savepoint expected_failure; release savepoint expected_failure'); }
  }

  await scenario('only exact Reylumi salon URLs can link a message automatically', async () => {
    const path = url(directory);
    for (const message of [path, `(${path}/)`, `Link: ${path}?ref=share#top`, path.replace('://', '://www.'), `${path}. Please check.`]) {
      assert.equal((await one(db, 'select admin_listing_url($1) as value', [message])).value, directory, message);
    }
    for (const message of [directory, path.replace('https:', 'http:'), path.replace('.com/', '.com.evil.invalid/'),
      path.replace('reylumi.com', 'reylumi.com@evil.invalid'), path.replace('://', '://evil.invalid/'),
      `https://external.invalid/?url=${path}`, `https://external.invalid/(${path})`, `${path}).invalid`,
      `${path}/edit`, `${path}x`, `${path} ${path}`, `${path} ${url(claimed)}`]) {
      assert.equal((await one(db, 'select admin_listing_url($1) as value', [message])).value, null, message);
    }
    assert.equal((await review(db, 'thread', ambiguous)).link_kind, 'ambiguous');
    assert.equal((await review(db, 'thread', secondThread)).link_kind, 'none');
    await db.query('update support_inbox_threads set message=$1 where id=$2', [url(id(99)), secondThread]);
    assert.equal((await review(db, 'thread', secondThread)).link_kind, 'missing');
  });

  await scenario('all subject reports and matching email threads are grouped once, with source and delivery state', async () => {
    await db.exec('set local role authenticated');
    for (const [kind, key] of [['location',directory],['report',report],['report',other],['thread',thread],['report',guest]]) {
      const result = await review(db,kind,key);
      assert.equal(result.salon.id,directory);
      assert.equal(result.salon.ownership,'unclaimed');
      assert.equal(result.total,3);
      assert.equal(result.source_item?.id,kind === 'location' ? undefined : key);
      assert.deepEqual(result.items.map(row=>row.id).sort(),[thread,report,other].sort());
      assert.equal(result.items.find(row=>row.id===report).reason,'closed');
      assert.equal(result.items.find(row=>row.id===thread).needs_delivery_review,true);
      assert.equal(result.items.find(row=>row.id===thread).customer_email,'fixture@example.invalid');
    }
    await denied(() => review(db, 'report', report, 0), /Invalid listing review page/);
    await denied(() => review(db, 'guest', guest), /Invalid listing review source/);
  });

  await scenario('the existing contact form still creates one guest case with a safe listing reference', async () => {
    const submitted = id(123);
    await db.exec('set local role service_role');
    await db.query("select submit_support_contact($1,'Guest','guest@example.invalid',$2,repeat('c',64))",
      [submitted, url(directory)]);
    await db.exec('reset role');
    const mirror = await one(db,'select platform_report_id as id from support_inbox_threads where id=$1',[submitted]);
    const result = await review(db,'report',mirror.id);
    assert.equal(result.salon.id,directory);
    assert.equal(result.items.filter(item => item.id===submitted || item.id===mirror.id).length,1);
    const original = await review(db,'thread',submitted);
    await db.exec("set local timezone='America/Chicago'");
    const next = await review(db,'thread',submitted);
    assert.equal(next.salon.version,original.salon.version);
    assert.equal(next.link_version,original.link_version);
    await db.query("update platform_reports set support_context='{}' where id=$1",[mirror.id]);
    assert.equal((await review(db,'report',mirror.id)).salon,null);
  });

  await scenario('explicit link, correction and unlink override automatic URL and reject stale edits', async () => {
    const initial = await review(db,'thread',thread);
    await denied(() => link(db,thread,id(999),initial.link_version), /Business not found/);
    await denied(() => link(db,thread,claimed,initial.link_version,'  '), /reason/);
    await link(db,thread,claimed,initial.link_version);
    const updated = await review(db,'thread',thread);
    assert.equal(updated.link_kind,'explicit');
    assert.equal(updated.salon.id,claimed);
    assert.equal((await review(db,'report',guest)).salon.id,claimed);
    assert.equal((await review(db,'location',directory)).total,2);
    await denied(() => link(db,thread,null,initial.link_version), /conversation changed/);
    await denied(() => decide(db,directory,initial.salon.version,'hide',undefined,'thread',thread), /no longer linked/);
    await link(db,thread,null,updated.link_version);
    const removed = await review(db,'thread',thread);
    assert.equal(removed.link_kind,'unlinked');
    assert.equal(removed.salon,null);
    assert.equal(removed.source_item.id,thread);
    assert.deepEqual(removed.history.map(row=>row.action).sort(),['link','unlink']);
    await link(db,thread,directory,removed.link_version);
    assert.equal((await review(db,'location',directory)).total,3);
    await link(db,ambiguous,claimed,(await review(db,'thread',ambiguous)).link_version);
    assert.equal((await review(db,'thread',ambiguous)).salon.id,claimed);
  });

  await scenario('listing items track case messages and attachments independently of the mirrored Inbox timestamp', async () => {
    // Start with a previously opened conversation. The guest RPC does not
    // touch thread.updated_at when the mirrored status is already in progress.
    await db.query("update support_inbox_threads set updated_at=now()-interval '2 days',status='in_progress' where id=$1",[thread]);
    await db.query("update platform_reports set updated_at=now()-interval '1 day',status='under_review' where id=$1",[guest]);
    const before = await review(db,'thread',thread);
    await db.query("select send_guest_support_message($1,'An additional detail',false)",[thread]);
    const after = await review(db,'thread',thread);
    assert.ok(Date.parse(after.source_item.updated_at) > Date.parse(before.source_item.updated_at));
    assert.equal(after.items.find(item=>item.id===thread).updated_at,after.source_item.updated_at);
    await db.query("select add_guest_support_attachment($1,$2,'file.pdf')",[thread,guest+'/file.pdf']);
    await db.query("update support_case_attachments set created_at=now()+interval '1 minute' where report_id=$1",[guest]);
    const next = await review(db,'thread',thread);
    assert.ok(Date.parse(next.source_item.updated_at) > Date.parse(after.source_item.updated_at));
    const firstReport = await review(db,'report',report);
    await db.query("insert into support_case_attachments(report_id,object_path,file_name,created_at) values($1,$2,'extra.pdf',now()+interval '2 minutes')",[report,report+'/extra.pdf']);
    const latestReport = await review(db,'report',report);
    assert.ok(Date.parse(latestReport.source_item.updated_at) > Date.parse(firstReport.source_item.updated_at));
  });

  await scenario('hide and restore change visibility, preserve operations and drive the real suppression trigger', async () => {
    const before = await review(db,'thread',thread);
    assert.equal(before.salon.can_hide,true);
    await denied(() => decide(db,directory,before.salon.version,'hide','\n\t  '),/reason/);
    await decide(db,directory,before.salon.version,'hide',undefined,'report',guest);
    const hidden = await review(db,'report',report);
    assert.equal(hidden.salon.admin_hidden,true);
    assert.equal(hidden.salon.can_restore,true);
    assert.equal(hidden.salon.is_public,false);
    assert.equal(hidden.salon.status,'active');
    assert.equal(hidden.source_item.status,'new');
    assert.equal(hidden.history[0].actor_name,'Fixture Reviewer');
    assert.equal(hidden.history[0].action,'hide');
    assert.equal((await one(db,'select reason from salon_directory_suppressions')).reason,'hidden');
    await denied(() => decide(db,directory,before.salon.version,'restore'),/listing changed/);
    await denied(() => db.query('update salon_settings set public_discovery_enabled=true where salon_id=$1',[directory]),/hidden by Reylumi/);
    await db.query('update salon_settings set website=$1 where salon_id=$2',['https://example.invalid',directory]);
    // Force a distinct timestamp in this single transaction (the real trigger uses now()).
    await db.query('update locations set updated_at=clock_timestamp() where id=$1',[directory]);
    await denied(() => decide(db,directory,hidden.salon.version,'restore'),/listing changed/);
    const fresh = await review(db,'location',directory);
    await decide(db,directory,fresh.salon.version,'restore',undefined,'thread',thread);
    const restored = await review(db,'thread',thread);
    assert.equal(restored.salon.is_public,true);
    assert.equal(restored.salon.admin_hidden,false);
    assert.equal(restored.salon.can_restore,false);
    assert.equal((await one(db,'select count(*)::int as n from salon_directory_suppressions')).n,0);
    assert.deepEqual(restored.history.map(row=>row.action).sort(),['hide','restore']);
    assert.equal((await one(db,'select count(*)::int as n from support_inbox_messages')).n,1);
  });

  await scenario('claimed profiles use the same reversible hold; private, replaced, inactive and future profiles stay private', async () => {
    const own = await review(db,'location',claimed);
    assert.equal(own.salon.ownership,'claimed');
    await decide(db,claimed,own.salon.version,'hide');
    const hidden = await review(db,'location',claimed);
    assert.equal(hidden.salon.can_restore,true);
    await db.query("update locations set status='inactive' where id=$1",[claimed]);
    let state = await review(db,'location',claimed);
    assert.equal(state.salon.can_restore,false);
    await denied(() => decide(db,claimed,state.salon.version,'restore'),/previously hidden/);
    await db.query("update locations set status='active' where id=$1",[claimed]);
    await db.query("update salon_settings set public_discovery_published_at=now()+interval '1 day' where salon_id=$1",[claimed]);
    assert.equal((await review(db,'location',claimed)).salon.can_restore,false);
    await db.query('update salon_settings set public_discovery_published_at=null,id=gen_random_uuid() where salon_id=$1',[claimed]);
    assert.equal((await review(db,'location',claimed)).salon.can_restore,false);
    state=await review(db,'location',unpublished);
    assert.equal(state.salon.can_restore,false);
    await denied(() => decide(db,unpublished,state.salon.version,'restore'),/previously hidden/);
    await denied(() => decide(db,unpublished,state.salon.version,'hide'),/not publicly available/);
    await db.query("insert into business_claim_requests values ($1,'waiting')",[directory]);
    assert.equal((await review(db,'location',directory)).salon.ownership,'pending');
  });

  await scenario('each permission boundary is enforced independently, including helper, audit and guest access', async () => {
    const permissions = (...list) => db.query("select set_config('test.denied',$1,true)",[list.join(',')]);
    const before = await review(db,'thread',thread);
    await decide(db,directory,before.salon.version,'hide');
    await db.exec('set local role authenticated');
    await denied(() => db.query('select * from admin_listing_holds'),/permission denied/);
    await denied(() => db.query('select * from admin_support_listing_links'),/permission denied/);
    await denied(() => db.query("select * from admin_listing_source('thread',$1)",[thread]),/permission denied/);
    await permissions('admin.inbox.read');
    await denied(() => review(db,'thread',thread), /permission denied/);
    const restricted = await review(db,'location',directory);
    assert.equal(restricted.total,2);
    assert.ok(!JSON.stringify(restricted).includes('fixture@example.invalid'));
    assert.equal((await review(db,'report',guest)).salon,null);
    await permissions('admin.reports.read');
    assert.equal((await review(db,'thread',thread)).total,1);
    await denied(() => review(db,'report',report),/permission denied/);
    await permissions('admin.inbox.manage','admin.locations.update_status','admin.audit.read');
    const readonly = await review(db,'thread',thread);
    assert.equal(readonly.can_link,false);
    assert.equal(readonly.salon.can_restore,false);
    assert.deepEqual(readonly.history,[]);
    await denied(() => link(db,thread,null,readonly.link_version),/permission denied/);
    await denied(() => decide(db,directory,readonly.salon.version,'restore'),/permission denied/);
    await permissions('admin.locations.read');
    await denied(() => review(db,'location',directory),/permission denied/);
    await db.exec('reset role; set local role anon');
    await denied(() => review(db,'thread',thread),/permission denied/);
  });

  await scenario('pagination remains deterministic, with the selected item available off page', async () => {
    await db.query(`insert into platform_reports(id,report_number,category,summary,source,subject_location_id,created_at)
      select gen_random_uuid(),'RPT-'||i,'salon_report','Fixture '||i,'user_support',$1,now()+interval '1 hour'
        from generate_series(1,33) i`,[directory]);
    const first=await review(db,'thread',thread);
    const second=await review(db,'thread',thread,2);
    assert.equal(first.total,36);
    assert.equal(first.items.length,20);
    assert.equal(first.source_item.id,thread);
    assert.ok(!first.items.some(row=>row.id===thread));
    assert.equal(second.items.length,16);
    assert.equal(new Set([...first.items,...second.items].map(row=>row.id)).size,36);
    assert.deepEqual(first.items,(await review(db,'thread',thread)).items);
  });
});
