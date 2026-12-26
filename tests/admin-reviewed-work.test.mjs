import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = name => readFileSync("supabase/migrations/" + name + ".sql", "utf8").replaceAll("\r", "");
const inbox = migration("202610070006_support_inbox");
const guarded = migration("20261225040000_admin_work_consistency");
const id = i => "10000000-0000-4000-8000-" + String(i).padStart(12, "0");

test("two reviewers cannot undo each other's work, and the open snapshot has no offset gap", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create table users(id uuid primary key,display_name text);
      insert into users values('${id(501)}','A'),('${id(502)}','B');
      create table actor(id uuid); insert into actor values('${id(501)}');
      create function platform_admin_require_permission(text) returns table(actor_user_id uuid, actor_membership_id uuid)
        language sql as $$select id, id from actor$$;
      create table platform_admin_audit_logs(actor_user_id uuid,action text,target_type text,target_id uuid,before_data jsonb,after_data jsonb);
      create table support_inbox_messages(thread_id uuid,kind text,delivery_status text);
      create table platform_reports(id uuid primary key, assigned_membership_id uuid, status text, updated_at timestamptz);
      create function assign_platform_admin_report(uuid,uuid,text) returns void language sql as
        $$update platform_reports set assigned_membership_id=$2,updated_at=now() where id=$1$$;
      ${inbox.slice(inbox.indexOf("create table public.support_inbox_threads"), inbox.indexOf("create table public.support_inbox_messages"))}
      ${inbox.slice(inbox.indexOf("create function public.update_platform_support_thread("),inbox.indexOf("create function public.record_platform_support_note("))}
      ${guarded}
      insert into support_inbox_threads(id,customer_name,customer_email,message,network_hash,created_at)
      select ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'Fixture','test@example.invalid','Test',repeat('x',64),
        '2026-01-01'::timestamp-i*interval '1 minute' from generate_series(1,101) i;
      insert into platform_reports values('${id(250)}',null,'new','2026-01-01');
    `);
    const snapshot = async () => (await db.query("select dashboard_open_support_inbox() as result")).rows[0].result;
    const update = (version, status) => db.query("select update_reviewed_support_thread($1,$2,$3,'me')", [id(1), version, status]);
    const take = async (kind, target, version, operation="me") =>
      (await db.query("select assign_reviewed_dashboard_item($1,$2,$3,$4,'Test review') as saved", [kind, target, version, operation])).rows[0].saved;
    const before = await snapshot();
    assert.equal(before.items.length, 101);
    assert.equal("customer_email" in before.items[0], false);
    const original = before.items[0].updated_at;
    await update(original, "in_progress");
    await db.exec(`update actor set id='${id(502)}'`);
    await assert.rejects(update(original, "new"), /conversation changed/);
    assert.equal(await take("inbox", id(1), original, "unassign"), false);
    const current = (await snapshot()).items[0];
    assert.equal(current.assigned_user_id, id(501));
    assert.equal(current.status, "in_progress");
    assert.equal(await take("inbox", id(1), current.updated_at), false);
    assert.equal((await db.query("select * from platform_admin_audit_logs")).rows.length, 1);
    await update(current.updated_at, "resolved");
    const open = await snapshot();
    assert.equal(open.items.length, 100);
    assert.equal(open.items.at(-1).id, id(101));
    assert.equal(open.counts.new, 100);
    assert.equal(await take("inbox", id(2), open.items[0].updated_at), true);
    assert.equal(await take("cases", id(250), "2026-01-01"), true);
    assert.equal(await take("cases", id(250), "2026-01-01", "unassign"), false);
    await db.exec("set role anon");
    await assert.rejects(snapshot(), /permission denied/);
  } finally { await db.close(); }
});
