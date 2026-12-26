import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { functionSql } from "./helpers/tax-erasure-fixture.mjs";

const uuid = n => "70000000-0000-4000-8000-" + String(n).padStart(12, "0");
const actor = uuid(1), salon = uuid(2), thread = uuid(3), request = uuid(4);
const email = "recipient@example.invalid", at = "2026-12-01T12:00:00Z";
const reports = [5, 6].map(n => ({ id: uuid(n), updated_at: at }));
const sql = name => readFileSync("supabase/migrations/" + name + ".sql", "utf8");
const admin = sql("202608300004_platform_admin_current_schema");
const inbox = sql("202610070006_support_inbox");
const guest = sql("202610070017_user_support_cases");
const listing = sql("20261225233000_admin_listing_review");

// In-memory, reduced schema. Use actual shipped Inbox, guest sync and report
// RPCs, actual listing resolver, and a synthetic permission/version boundary.
async function setup(db) {
  await db.exec(`
    create role anon; create role authenticated;
    create table users(id uuid primary key);
    insert into users values ('${actor}');
    create table locations(id uuid primary key);
    insert into locations values ('${salon}'), ('${uuid(99)}');
    create table salon_settings(salon_id uuid primary key);
    create table admin_support_listing_links(thread_id uuid primary key, salon_id uuid, revision uuid);
    create table platform_reports(
      id uuid primary key, report_number text, status text, category text, subject_location_id uuid, source text, support_context jsonb,
      priority text default 'normal', summary text default 'Salon report', description text default 'Original report',
      resolution text, created_at timestamptz default '${at}', updated_at timestamptz default '${at}', resolved_by_user_id uuid, closed_by_user_id uuid,
      resolved_at timestamptz, closed_at timestamptz
    );
    ${guest.slice(guest.indexOf("create table public.support_case_messages ("), guest.indexOf("create function public.submit_user_support_case("))}
    ${guest.slice(guest.indexOf("create table public.support_case_attachments ("), guest.indexOf("insert into storage.buckets"))}
    insert into platform_reports(id,status,category,subject_location_id,source) values
      ('${uuid(5)}','new','salon_report','${salon}','guest_salon_report'),
      ('${uuid(6)}','action_required','salon_report','${salon}','user_support'),
      ('${uuid(7)}','new','salon_report','${uuid(99)}','user_support'),
      ('${uuid(8)}','new','other',null,'guest_support'),
      ('${uuid(9)}','new','other','${salon}','user_support'),
      ('${uuid(10)}','under_review','salon_report','${salon}','user_support');
    ${admin.slice(admin.indexOf("create table if not exists public.platform_admin_audit_logs"), admin.indexOf("create index if not exists platform_admin_audit_logs_actor_created_idx"))}
    ${inbox.slice(inbox.indexOf("create table public.support_inbox_threads"), inbox.indexOf("create table public.platform_support_email_settings"))}
    alter table support_inbox_threads add column platform_report_id uuid;
    insert into support_inbox_threads(id,customer_name,customer_email,message,network_hash,updated_at,platform_report_id)
      values('${thread}','Test customer','${email}','See https://reylumi.com/explore/salons/${salon}',repeat('x',64),'${at}','${uuid(8)}');
    create function platform_admin_has_permission(p text) returns boolean language sql as $$
      select current_setting('test.denied', true) is distinct from p $$;
    create function platform_admin_require_permission(p text) returns table(actor_user_id uuid,actor_role_slug text)
      language plpgsql as $$begin
        if not platform_admin_has_permission(p) then raise exception 'permission denied'; end if;
        return query select '${actor}'::uuid,'platform_owner'::text;
      end;$$;
    create function admin_listing_version(uuid) returns text language sql as $$select 'visible-v1'::text$$;
    ${functionSql(listing,"admin_listing_url")}
    ${functionSql(listing,"admin_listing_source")}
    ${functionSql(listing,"admin_listing_activity_at")}
    ${functionSql(listing,"admin_listing_item")}
    ${functionSql(guest,"send_guest_support_message")}
    ${functionSql(guest,"add_guest_support_attachment")}
    ${functionSql(admin,"platform_admin_normalize_reason")}
    ${functionSql(admin,"platform_report_transition_allowed")}
    ${functionSql(admin,"resolve_platform_admin_report")}
    ${sql("202610100001_admin_report_workflow")}
    ${functionSql(inbox,"update_platform_support_thread")}
    ${functionSql(inbox,"prepare_platform_support_reply")}
    ${functionSql(inbox,"finish_support_reply")}
    ${functionSql(inbox,"record_platform_support_note")}
    ${functionSql(guest,"sync_guest_support_case")}
    create trigger sync_guest_support_case after update on support_inbox_threads for each row execute function sync_guest_support_case();
    ${functionSql(guest,"sync_support_case_inbox")}
    create trigger sync_support_case_inbox after update on platform_reports for each row execute function sync_support_case_inbox();
  `);
  await db.exec(sql("20261225233100_admin_listing_resolution"));
}

test("PostgreSQL enforces single-recipient delivery, atomic resolution, permissions and stale selections", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await setup(db);
  const run = async (phase, options = {}) => {
    const { version = "visible-v1", recipient = email, picked = reports, updated = at, resolution = "Public outcome" } = options;
    const call = await db.query("select admin_resolve_listing($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as result",
      [phase, salon, version, request, phase === "reports" ? null : thread, updated, recipient, "Personal reply", JSON.stringify(picked), resolution, "Internal reason"]);
    return call.rows[0].result;
  };
  const count = async () => (await db.query("select count(*)::int as n from support_inbox_messages")).rows[0].n;
  const states = async () => (await db.query("select status from platform_reports order by id")).rows.map(row => row.status);
  const deny = async p => db.query("select set_config('test.denied',$1,false)", [p]);
  for (const permission of ["admin.locations.read","admin.inbox.read","admin.inbox.reply","admin.inbox.manage","admin.reports.read","admin.reports.resolve","admin.reports.update"]) {
    await deny(permission);
    await assert.rejects(run("prepare"), /permission denied/);
  }
  await deny("");
  const pick = n => ({ id: uuid(n), updated_at: at });
  for (const picked of [[pick(5),pick(5)], [pick(7)], [pick(9)], [pick(5),pick(100)], [{ id: uuid(5), updated_at: null }]]) {
    await assert.rejects(run("prepare", { picked }), /report/i);
  }
  await assert.rejects(run("prepare", { recipient: "other@example.invalid" }), /recipient/);
  await assert.rejects(run("prepare", { version: "stale" }), /listing changed/);
  await assert.rejects(run("prepare", { updated: "2026-10-01" }), /conversation changed/);
  const guestMessage = () => db.query("select send_guest_support_message($1,'A correction to my request',false)",[thread]);
  const guestAttachment = () => db.query("select add_guest_support_attachment($1,$2,'correction.pdf')",[thread,uuid(8)+'/correction.pdf']);
  const reportAttachment = () => db.query("insert into support_case_attachments(report_id,object_path,file_name) values($1,$2,'report.pdf')",[uuid(5),uuid(5)+'/report.pdf']);
  for (const change of [guestMessage, guestAttachment, reportAttachment]) {
    await db.exec("begin");
    await change();
    await assert.rejects(run("prepare"),change===reportAttachment ? /report changed/ : /conversation changed/);
    await db.exec("rollback");
  }
  assert.equal((await run("finish")).status,"missing");
  assert.equal(await count(),0);
  await db.exec("insert into admin_support_listing_links select id, null, gen_random_uuid() from support_inbox_threads");
  await assert.rejects(run("prepare"), /conversation or recipient/);
  await db.query("update admin_support_listing_links set salon_id=$1",[salon]);
  const reservation = await run("prepare");
  assert.equal(reservation.should_send,true);
  assert.equal(reservation.to,email);
  assert.equal((await run("prepare")).should_send,false);
  assert.equal((await run("finish")).status,"sending");
  assert.equal(await count(),1);
  await assert.rejects(run("finish", { resolution:"Unexpected change" }),/reference/);
  for (const change of [guestMessage, guestAttachment, reportAttachment]) {
    await db.exec("begin");
    await change();
    await db.query("select finish_support_reply($1,$2,'sent','synthetic-receipt',null)",[request,actor]);
    await assert.rejects(run("finish"),change===reportAttachment ? /report changed/ : /conversation changed/);
    await db.exec("rollback");
  }
  await db.query("select finish_support_reply($1,$2,'sent','synthetic-receipt',null)",[request,actor]);
  for (const change of [guestMessage, guestAttachment]) {
    await db.exec("begin");
    await change();
    await assert.rejects(run("finish"),/conversation changed/);
    await db.exec("rollback");
  }
  await deny("admin.reports.resolve");
  await assert.rejects(run("finish"),/permission denied/);
  await deny("");
  await db.exec("begin");
  await db.query("update platform_reports set updated_at=now() where id=$1",[uuid(6)]);
  await assert.rejects(run("finish"),/report changed/);
  await db.exec("rollback");
  await db.exec("begin");
  await db.query("select record_platform_support_note($1,$2,'Changed')",[thread,uuid(30)]);
  await assert.rejects(run("finish"),/conversation changed/);
  await db.exec("rollback");
  assert.deepEqual(await states(),["new","action_required","new","under_review","new","under_review"]);
  assert.equal((await run("finish")).status,"resolved");
  assert.equal((await run("finish")).status,"resolved");
  assert.equal((await run("prepare")).should_send,false);
  assert.deepEqual(await states(),["resolved","resolved","new","resolved","new","under_review"]);
  assert.equal(await count(),1);
  assert.equal((await db.query("select count(*)::int as n from platform_reports where resolution='Public outcome' and description='Original report'")).rows[0].n,2);
  await deny("admin.inbox.reply");
  assert.equal((await run("reports", { picked:[pick(10)] })).status,"resolved");
  assert.equal((await states())[5],"resolved");
  assert.equal(await count(),1);
});

test("refreshing after a guest reply and attachment allows one confirmed send and an idempotent finish", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await setup(db);
  await db.query("select send_guest_support_message($1,'Please use my corrected address',false)",[thread]);
  await db.query("select add_guest_support_attachment($1,$2,'address.pdf')",[thread,uuid(8)+'/address.pdf']);
  const row = (await db.query("select admin_listing_item('thread',$1) as item",[thread])).rows[0].item;
  const run = async phase => (await db.query(
    "select admin_resolve_listing($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as result",
    [phase,salon,"visible-v1",request,thread,row.updated_at,email,"Updated after review","[]",null,"Reviewed the new address"]
  )).rows[0].result;
  assert.equal((await run("prepare")).should_send,true);
  await db.query("select finish_support_reply($1,$2,'sent','synthetic-receipt',null)",[request,actor]);
  assert.equal((await run("finish")).status,"resolved");
  assert.equal((await run("finish")).status,"resolved");
  assert.equal((await db.query("select count(*)::int as n from support_inbox_messages")).rows[0].n,1);
});

function load(file, dependencies = {}) {
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const result = {};
  new Function("exports", "require", source)(result, key => dependencies[key] ?? {});
  return result;
}
const types = load("types/platform-admin.ts");
const P = types.PLATFORM_ADMIN_PERMISSIONS;
const selection = {
  requestId: request, locationId: salon, version: "v1", thread: { id: thread, updated_at: at, customer_email: email },
  reports, body: "Personal reply", resolution: "Neutral outcome", reason: "Private log", confirm: true,
};
function service(options = {}) {
  const calls = [];
  const { resolveListingAction } = load("app/(app)/admin/listing-review/resolve-actions.ts", {
    "next/cache": { revalidatePath() {} },
    "@/lib/platform-admin/permissions": types,
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async () => ({ userId: actor, permissions: options.permissions ?? Object.values(P) }) },
    "@/lib/platform-admin/validation": load("lib/platform-admin/validation.ts", { "@/types/platform-admin": types }),
    "@/lib/support-rules": load("lib/support-rules.ts"),
    "@/lib/support-email-access": { supportEmailAccessUrl: () => "https://example.invalid/secure" },
    "@/lib/support-email": {
      getSupportEmailConfig: async () => { calls.push("config"); return {}; },
      supportEmailReady: () => !options.offline,
      sendSupportEmail: async (_, reply) => {
        calls.push("email");
        assert.equal(reply.to,email);
        assert(!reply.body.includes(selection.reason) && !reply.body.includes(selection.resolution));
        return {status:options.outcome || "sent"};
      },
    },
    "@/lib/support-server": { supportServiceClient: () => ({ rpc: async (name, args) => {
      assert.equal(name, "finish_support_reply");
      assert.equal(args.p_actor_id,actor);
      calls.push("receipt");
      return {error:options.receiptError};
    } }) },
    "@/lib/platform-admin/rpc": { callPlatformAdminRpc: async (name, args) => {
      assert.equal(name,"admin_resolve_listing");
      calls.push(args.p_phase);
      if (args.p_phase === "prepare") return options.alreadySent ? {should_send:false,status:"sent"} :
        {should_send:true, status:"sending", body:args.p_body, to:args.p_recipient, id:request};
      if (options.failure) throw new Error("This report changed.");
      return {status:"resolved", should_send:false};
    } },
  });
  return { action: overrides => resolveListingAction({...selection,...overrides}), calls };
}
test("Server Action checks confirmation and permissions, and isolates email from other reporters", async () => {
  for (const input of [{confirm:false},{reports:[reports[0],reports[0]]},{reason:" "},{thread:null,reports:[]},{thread:{...selection.thread,customer_email:"bad@recipient.invalid,other"}}]) {
    const s = service();
    assert.equal((await s.action(input)).ok,false);
    assert.deepEqual(s.calls,[]);
  }
  const denied = service({ permissions:[P.locationsRead,P.inboxRead] });
  assert.equal((await denied.action()).ok,false);
  assert.deepEqual(denied.calls,[]);
  const offline = service({ offline:true });
  assert.equal((await offline.action()).ok,false);
  assert.deepEqual(offline.calls,["config"]);
  const only = service();
  assert.equal((await only.action({thread:null})).ok,true);
  assert.deepEqual(only.calls,["reports"]);
  const mail = service();
  assert.equal((await mail.action({reports:[]})).ok,true);
  assert.deepEqual(mail.calls,["config","prepare","email","receipt","finish"]);
});
test("Failed or unconfirmed delivery cannot resolve records, and confirmation recovery never sends twice", async () => {
  for (const config of [{ outcome:"failed" },{ outcome:"unknown" },{ receiptError:true }]) {
    const s = service(config);
    assert.equal((await s.action()).ok,false);
    assert.deepEqual(s.calls,["config","prepare","email","receipt"]);
  }
  const partial = service({failure:true});
  assert.equal((await partial.action()).recovery,"finish");
  const retry = service();
  assert.equal((await retry.action({resume:true})).ok,true);
  assert.deepEqual(retry.calls,["finish"]);
  const dedup = service({alreadySent:true});
  assert.equal((await dedup.action()).ok,true);
  assert.deepEqual(dedup.calls,["config","prepare","finish"]);
});
