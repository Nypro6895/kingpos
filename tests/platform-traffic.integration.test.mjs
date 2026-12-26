import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { functionSql } from "./helpers/tax-erasure-fixture.mjs";

const migrations = "supabase/migrations/";
const admin = readFileSync(migrations + "202608300004_platform_admin_current_schema.sql", "utf8");
const traffic = readFileSync(migrations + "20261225230000_platform_traffic.sql", "utf8");
const online = readFileSync(migrations + "20261226000600_traffic_online_members.sql", "utf8");
const session = "a".repeat(64), second = "b".repeat(64), member = "f".repeat(64);
const profileId = n => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
const authId = n => "20000000-0000-4000-8000-" + String(n).padStart(12, "0");
const home = ["US", "IL", "Chicago"];
const db = new PGlite();
const query = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = async (period = "hour", offset = 0) =>
  (await query("select public.read_platform_traffic($1,$2) as report", [period, offset]))[0].report;
const record = (key = session, user = null, source = "chrome", place = home) =>
  query("select public.record_platform_traffic($1,$2,$3,$4,$5,$6)", [key, user, source, ...place]);
const recordOnline = (key = session, user = member, auth = authId(2), source = "chrome", place = home) =>
  query("select public.record_platform_traffic_online($1,$2,$3,$4,$5,$6,$7)", [key, user, source, ...place, auth]);
const readOnline = async (offset = 0) =>
  (await query("select public.read_platform_traffic_online($1) as report", [offset]))[0].report;
async function ageOnline(minutes) {
  await query("update reylumi_traffic.current_visits set seen_at=now()-$1 * interval '1 minute'", [minutes]);
  await db.exec("update reylumi_traffic.online_members m set seen_at=v.seen_at from reylumi_traffic.current_visits v where v.session_key=m.session_key");
}
const counts = ({ members, guests }) => [members, guests];

// Use the actual dashboard permission functions, with only their identity
// provider and backing tables isolated. No external Auth, SMS, or network.
before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key, deleted_at timestamptz, banned_until timestamptz, is_anonymous boolean default false);
    create table public.users(id uuid primary key, status text, auth_user_id uuid unique, display_name text, first_name text, last_name text);
    create table public.platform_admin_roles(id int, slug text);
    create table public.platform_admin_memberships(id uuid default gen_random_uuid(), user_id uuid, role_id int, status text);
    create table public.platform_admin_permissions(id int, code text);
    create table public.platform_admin_role_permissions(role_id int, permission_id int);
    create function public.current_public_user_id() returns uuid language sql stable as $$
      select nullif(current_setting('test.actor', true),'')::uuid
    $$;
    insert into public.platform_admin_roles values (1,'platform_owner'), (2,'operations_admin');
    insert into public.platform_admin_permissions values (1,'admin.access'), (2,'admin.dashboard.read'), (3,'admin.users.read');
    insert into public.platform_admin_role_permissions values (1,1), (1,2), (1,3), (2,1), (2,2), (2,3);
    insert into auth.users(id) values ('20000000-0000-4000-8000-000000000001');
    insert into public.users(id,status,auth_user_id) values ('10000000-0000-4000-8000-000000000001','active','20000000-0000-4000-8000-000000000001');
    insert into public.platform_admin_memberships(user_id,role_id,status) select id,1,'active' from public.users;
    set test.actor = '10000000-0000-4000-8000-000000000001';
  `);
  for (const fn of ["platform_admin_has_permission", "platform_admin_current_actor", "platform_admin_require_permission"]) {
    await db.exec(functionSql(admin, fn));
  }
  await db.exec(traffic);
  await db.exec(online);
});
beforeEach(async () => {
  await db.exec(`reset role; set timezone = 'UTC';
    truncate reylumi_traffic.online_members, reylumi_traffic.current_visits, reylumi_traffic.hourly;
    delete from public.users where id <> public.current_public_user_id();
    delete from auth.users where id <> '20000000-0000-4000-8000-000000000001';
    insert into auth.users(id) values ('20000000-0000-4000-8000-000000000002'), ('20000000-0000-4000-8000-000000000003');
    insert into public.users values
      ('10000000-0000-4000-8000-000000000002','active','20000000-0000-4000-8000-000000000002','Member A',null,null),
      ('10000000-0000-4000-8000-000000000003','active','20000000-0000-4000-8000-000000000003','Member B',null,null);`);
});
after(async () => { await db.close(); });

test("only the service can collect and only a permitted active platform owner can read aggregates", async () => {
  for (const role of ["anon", "service_role", "authenticated"]) {
    await db.exec("set role " + role);
    if (role === "service_role") await record();
    else await assert.rejects(record(), { code: "42501" });
    if (role === "authenticated") assert.equal((await read()).live.guests, 1);
    else await assert.rejects(read(), { code: "42501" });
    await assert.rejects(query("select * from reylumi_traffic.current_visits"), { code: "42501" });
    await assert.rejects(query("select * from reylumi_traffic.hourly"), { code: "42501" });
    await assert.rejects(query("select reylumi_traffic.expire(100)"), { code: "42501" });
    await db.exec("reset role");
  }
  for (const change of [
    "update platform_admin_memberships set role_id=2",
    "update platform_admin_memberships set status='revoked'",
    "update users set status='suspended'",
    "update users set status='pending_deletion'",
    "delete from platform_admin_role_permissions where permission_id=1",
    "delete from platform_admin_role_permissions where permission_id=2",
    "set test.actor = ''",
  ]) {
    await db.exec("begin; " + change + "; set local role authenticated");
    try { await assert.rejects(read(), /permission|owner access/i); }
    finally { await db.exec("rollback"); }
  }
});

test("invalid credentials, arbitrary channels, IP and unsupported ranges cannot be stored or queried", async () => {
  for (const args of [
    [null], ["192.0.2.5"], [session, "account@example.invalid"], [session, null, "web"],
    [session, null, null], [session, null, "edge", ["USA", null, null]],
    [session, null, "ios", ["US", "long", null]], [session, null, "ios", ["US", "TX", "192.0.2.1"]],
    [session, null, "ios", [null, null, "2001:db8::1"]], [session, null, "ios", ["VN", null, "A".repeat(81)]],
  ]) await assert.rejects(record(...args), { code: "22023" });
  for (const args of [[null, 0], ["minute", 0], ["day", -1], ["hour", 401], ["day", null], ["month", 2]]) {
    await assert.rejects(read(...args), { code: "22023" });
  }
  const empty = await read();
  assert.equal(empty.coverageStart, null);
  assert.equal(empty.canGoBack, false);
  assert.deepEqual(empty.live, { members: 0, guests: 0, channels: [], locations: [] });
  assert.deepEqual(empty.history, empty.live);
  assert.equal(empty.buckets.length, 24);
  assert.ok(empty.buckets.every(b => b.members + b.guests === 0));
});

test("repeated tab signals, guest conversion, account switches, logout, and multi-device live deduplication", async () => {
  // PGlite queues overlapping calls on one connection. The database lock and
  // primary key cover independent connections on Postgres as well.
  await Promise.all(Array.from({ length: 12 }, () => record()));
  assert.deepEqual(counts((await read()).history), [0, 1]);
  await Promise.all(Array.from({ length: 5 }, () => record(session, member, "edge", ["VN", null, "Hà Nội"])));
  const joined = await read();
  assert.deepEqual(counts(joined.history), [1, 0]);
  assert.deepEqual(joined.history.channels, [{ label: "chrome", count: 1 }]);
  assert.deepEqual(joined.history.locations, [{ label: "Chicago, IL, US", count: 1 }]);
  assert.deepEqual(joined.live.locations, [{ label: "Hà Nội, VN", count: 1 }]);
  await db.exec("update reylumi_traffic.current_visits set seen_at=now()-interval '1 minute'");
  await record(second, member, "ios", [null, null, null]);
  const dual = await read();
  assert.deepEqual(counts(dual.live), [1, 0]);
  assert.deepEqual(counts(dual.history), [2, 0]);
  assert.deepEqual(dual.live.channels, [{ label: "ios", count: 1 }]);
  assert.deepEqual(dual.live.locations, [{ label: "Unknown", count: 1 }]);
  assert.ok(!JSON.stringify(dual).includes(session) && !JSON.stringify(dual).includes(member));
  await record(second, "e".repeat(64));
  assert.deepEqual(counts((await read()).live), [2, 0]);
  await record(second);
  const loggedOut = await read();
  assert.deepEqual(counts(loggedOut.live), [1, 1]);
  assert.deepEqual(counts(loggedOut.history), [3, 1]);
});

test("live expires at five minutes, a visit renews before 30 minutes, and stale keys leave only hourly counts", async () => {
  await record();
  const age = minutes => query("update reylumi_traffic.current_visits set seen_at=now()-$1 * interval '1 minute'", [minutes]);
  await age(4);
  assert.deepEqual(counts((await read()).live), [0, 1]);
  await age(5);
  assert.deepEqual(counts((await read()).live), [0, 0]);
  await age(29);
  await record();
  assert.deepEqual(counts((await read()).history), [0, 1]);
  await age(30);
  await record();
  assert.deepEqual(counts((await read()).history), [0, 2]);
  await age(31);
  await db.exec("select reylumi_traffic.expire(20000)");
  assert.deepEqual(await query("select * from reylumi_traffic.current_visits"), []);
  assert.deepEqual(counts((await read()).history), [0, 2]);
  await record();
  assert.deepEqual(counts((await read()).history), [0, 3]);
});

test("sign-in after an hour boundary reclassifies the original visit and new traffic prunes inactive keys", async () => {
  await record();
  await db.exec(`update reylumi_traffic.current_visits set start_hour = start_hour - interval '1 hour';
    update reylumi_traffic.hourly set start_hour = start_hour - interval '1 hour';`);
  await record(session, member, "ios");
  const report = await read();
  const measured = report.buckets.filter(b => b.members + b.guests > 0);
  assert.equal(measured.length, 1);
  assert.deepEqual(counts(measured[0]), [1, 0]);
  assert.equal(measured[0].start, report.coverageStart);
  assert.notEqual(measured[0].start, report.buckets.at(-1).start);
  assert.deepEqual(report.history.channels, [{ label: "chrome", count: 1 }]);
  assert.deepEqual(report.live.channels, [{ label: "ios", count: 1 }]);
  await db.exec("update reylumi_traffic.current_visits set seen_at=now()-interval '31 minutes'");
  await record(second);
  assert.deepEqual(await query("select session_key from reylumi_traffic.current_visits"), [{ session_key: second }]);
  assert.deepEqual(counts((await read()).history), [1, 1]);
});

test("session starts use half-open, contiguous Chicago pages with 13 calendar months of bounded history", async () => {
  await db.exec("set timezone = 'Asia/Tokyo'");
  for (const [period, size] of [["hour", 24], ["day", 30], ["week", 12], ["month", 12]]) {
    const { start, buckets } = await read(period);
    assert.equal(buckets.length, size);
    assert.equal(buckets[0].start, start);
    if (period !== "hour") assert.match(start, /T00:00:00-0[56]:00$/);
    if (period === "week") assert.equal(new Date(start).getUTCDay(), 1);
    await query(`insert into reylumi_traffic.hourly values
      ($1::timestamptz - interval '1 hour','safari','Unknown',3,2),
      ($1::timestamptz,'chrome','Unknown',1,2)`, [start]);
    const page = await read(period), older = await read(period, 1);
    assert.equal(page.start, older.end);
    assert.equal(page.canGoBack, true);
    assert.deepEqual(counts(page.buckets[0]), [1, 2]);
    assert.deepEqual(counts(page.history), [1, 2]);
    assert.deepEqual(counts(older.buckets.at(-1)), [3, 2]);
    assert.deepEqual(counts(older.history), [3, 2]);
    assert.equal(older.canGoBack, false);
    assert.equal(Date.parse(page.coverageStart), Date.parse(start) - 3_600_000);
    await db.exec("truncate reylumi_traffic.hourly");
  }
  const oldest = await read("month", 1);
  assert.equal(oldest.buckets.length, 1);
  await query(`insert into reylumi_traffic.hourly values
    ($1::timestamptz - interval '1 hour','safari','Unknown',8,8),
    ($1::timestamptz,'chrome','Unknown',1,2)`, [oldest.start]);
  const retained = await read("month", 1);
  assert.equal(retained.coverageStart, oldest.start);
  assert.deepEqual(counts(retained.history), [1, 2]);
  await db.exec("select reylumi_traffic.expire(20000)");
  assert.equal((await query("select * from reylumi_traffic.hourly")).length, 1);
});

test("both fall-back hours and the jump over spring 2 AM are counted once on 25- and 23-hour days", async () => {
  await db.exec("set timezone = 'America/Chicago'");
  const transitions = await query(`select ts, extract(hour from ts)::int as local_hour
    from generate_series(date_trunc('month', now()) - interval '12 months', now(), interval '1 hour') t(ts)
    where extract(timezone from ts) <> extract(timezone from ts - interval '1 hour')
    order by ts desc`);
  const hourEnd = Date.parse((await read()).end);
  for (const nextHour of [1, 3]) {
    const { ts } = transitions.find(t => t.local_hour === nextHour);
    await query(`insert into reylumi_traffic.hourly values
      ($1::timestamptz - interval '1 hour','safari','Unknown',1,0),
      ($1::timestamptz,'chrome','Unknown',0,2)`, [ts]);
    const pageAt = stamp => read("hour", Math.floor((hourEnd - stamp - 1) / 86_400_000));
    const afterMs = ts.getTime(), beforeMs = afterMs - 3_600_000;
    const first = (await pageAt(beforeMs)).buckets.find(b => Date.parse(b.start) === beforeMs);
    const next = (await pageAt(afterMs)).buckets.find(b => Date.parse(b.start) === afterMs);
    assert.equal(first.start.slice(11, 13), "01");
    assert.equal(Number(next.start.slice(11, 13)), nextHour);
    assert.notEqual(first.start.slice(-6), next.start.slice(-6));
    assert.deepEqual(counts(first), [1, 0]);
    assert.deepEqual(counts(next), [0, 2]);
    const [day] = await query(`select floor((current_date - $1::timestamptz::date)/30.0)::int as page`, [ts]);
    const daily = await read("day", day.page);
    const i = daily.buckets.findIndex(b => b.start.slice(0, 10) === first.start.slice(0, 10));
    assert.deepEqual(counts(daily.buckets[i]), [1, 2]);
    const dayEnd = Date.parse(daily.buckets[i + 1]?.start ?? daily.end);
    assert.equal((dayEnd - Date.parse(daily.buckets[i].start)) / 3_600_000, nextHour === 1 ? 25 : 23);
    await db.exec("truncate reylumi_traffic.hourly");
  }
});

test("location ranking is bounded, with the remainder reconciling to each displayed total", async () => {
  const channels = ["ios","android","windows","pwa","chrome","safari","firefox","edge","samsung","opera","other"];
  for (let i = 0; i < 16; i++) {
    await record(i.toString(16).repeat(64), null, channels[i % channels.length], ["US", "IL", "Place " + String.fromCharCode(65 + i)]);
  }
  const report = await read();
  for (const block of [report.live, report.history]) {
    assert.equal(block.channels.length, 11);
    assert.equal(block.locations.length, 11);
    assert.deepEqual(block.locations.at(-1), { label: "Other locations", count: 6 });
    for (const rows of [block.locations, block.channels]) {
      assert.equal(rows.reduce((sum, item) => sum + item.count, 0), block.guests + block.members);
    }
  }
});

test("named presence requires a current platform owner with all three permissions, and service-only writes", async () => {
  for (const role of ["anon", "service_role", "authenticated"]) {
    await db.exec("set role " + role);
    if (role === "service_role") await recordOnline();
    else await assert.rejects(recordOnline(), { code: "42501" });
    if (role === "authenticated") assert.equal((await readOnline()).total, 1);
    else await assert.rejects(readOnline(), { code: "42501" });
    await assert.rejects(query("select * from reylumi_traffic.online_members"), { code: "42501" });
    await assert.rejects(query("select reylumi_traffic.expire_online(8)"), { code: "42501" });
    await db.exec("reset role");
  }
  for (const change of [
    "update platform_admin_memberships set role_id=2",
    "update platform_admin_memberships set status='revoked'",
    "update users set status='pending_deletion' where id=current_public_user_id()",
    "update auth.users set banned_until=now()+interval '1 hour'",
    "delete from platform_admin_role_permissions where permission_id=1",
    "delete from platform_admin_role_permissions where permission_id=2",
    "delete from platform_admin_role_permissions where permission_id=3",
    "set test.actor = ''",
  ]) {
    await db.exec("begin; " + change + "; set local role authenticated");
    try {
      await assert.rejects(readOnline(), { code: "42501" });
    } finally { await db.exec("rollback"); }
  }
  for (const offset of [null, -50, 1, 49, 51, 1000050]) await assert.rejects(readOnline(offset), { code: "22023" });
  await assert.rejects(recordOnline(session, null, authId(2)), { code: "22023" });
  await assert.rejects(recordOnline(session, member, null), { code: "22023" });
  await assert.rejects(recordOnline("raw-session", member, authId(2)), { code: "22023" });
});

test("live member identity follows account changes, legacy pulses cannot preserve it, history never names anyone", async () => {
  await recordOnline(session, null, null);
  assert.equal((await readOnline()).total, 0);
  await recordOnline();
  await ageOnline(1);
  await recordOnline(second, member, authId(2), "ios", ["VN", null, "Hà Nội"]);
  const report = await readOnline();
  assert.equal(report.total, 1);
  assert.deepEqual(Object.keys(report).sort(), ["asOf", "items", "total"]);
  const [{ seenAt, ...item }] = report.items;
  assert.ok(Date.parse(report.asOf) >= Date.parse(seenAt));
  assert.deepEqual(item, { id: profileId(2), name: "Member A", channel: "ios", location: "Hà Nội, VN" });
  const summary = await read();
  assert.equal(summary.live.members, report.total);
  assert.equal(summary.live.channels[0].label, item.channel);
  assert.equal(summary.history.members, 2);
  for (const hidden of [member, session, authId(2), profileId(2), "Member A"]) {
    assert.ok(!JSON.stringify(summary).includes(hidden));
  }
  // A newer signal without an identity binding supersedes the earlier device.
  await record(second, member, "firefox");
  assert.equal((await readOnline()).total, 0);
  await recordOnline(second, "c".repeat(64), authId(3));
  assert.deepEqual((await readOnline()).items.map(i => i.id), [profileId(3), profileId(2)]);
  await recordOnline(second, null, null);
  assert.deepEqual((await readOnline()).items.map(i => i.id), [profileId(2)]);
  await record(session, null);
  assert.deepEqual(await query("select * from reylumi_traffic.online_members"), []);
  assert.equal((await readOnline()).total, 0);
  assert.deepEqual(counts((await read()).history), [3, 2]);
});

test("invalid or unavailable profiles cannot acquire a link, and profile updates and suspensions take effect immediately", async () => {
  await recordOnline(session, member, authId(999));
  assert.equal((await readOnline()).total, 0);
  assert.deepEqual(counts((await read()).live), [1, 0]);
  assert.deepEqual(await query("select * from reylumi_traffic.online_members"), []);
  await recordOnline();
  await query("update users set display_name='fixture@example.invalid', first_name='Minh', last_name='Lê' where id=$1", [profileId(2)]);
  assert.equal((await readOnline()).items[0].name, "Minh Lê");
  await query("update users set first_name='+1 555 111 2222', last_name=null where id=$1", [profileId(2)]);
  assert.equal((await readOnline()).items[0].name, "Unnamed member");
  for (const change of [
    "update public.users set status='suspended' where id<>current_public_user_id()",
    "update public.users set status='pending_deletion' where id<>current_public_user_id()",
    "update public.users set auth_user_id=null where id<>current_public_user_id()",
    "update auth.users set deleted_at=now() where id not in (select auth_user_id from users where id=current_public_user_id())",
    "update auth.users set is_anonymous=true where id not in (select auth_user_id from users where id=current_public_user_id())",
    "update auth.users set banned_until=now()+interval '1 hour' where id not in (select auth_user_id from users where id=current_public_user_id())",
  ]) {
    await db.exec("begin; " + change);
    try {
      assert.equal((await readOnline()).total, 0);
      await recordOnline();
      assert.deepEqual(await query("select * from reylumi_traffic.online_members"), []);
    } finally { await db.exec("rollback"); }
  }
  await query("update users set auth_user_id=null where id=$1", [profileId(2)]);
  await query("update users set auth_user_id=$1 where id=$2", [authId(2), profileId(3)]);
  assert.equal((await readOnline()).total, 0, "a reassigned Auth ID cannot resurrect an old binding");
});

test("visibility stops at five minutes even before maintenance, cron and write fallback remove only the expired links", async () => {
  await recordOnline();
  await ageOnline(5);
  assert.equal((await readOnline()).total, 0);
  assert.equal((await query("select * from reylumi_traffic.online_members")).length, 1);
  await db.exec("select reylumi_traffic.expire_online(20000)");
  assert.deepEqual(await query("select * from reylumi_traffic.online_members"), []);
  await recordOnline();
  assert.deepEqual(counts((await read()).history), [1, 0]);
  await ageOnline(5);
  await recordOnline(second, "c".repeat(64), authId(3));
  assert.deepEqual(await query("select session_key from reylumi_traffic.online_members"), [{ session_key: second }]);
  assert.equal((await query("select * from reylumi_traffic.current_visits")).length, 2);
  assert.deepEqual(counts((await read()).history), [2, 0]);
});

test("fifty-row offset pagination is deterministic across ties, with one profile for rotated member keys", async () => {
  await db.exec(`
    insert into auth.users(id) select md5('auth'||i)::uuid from generate_series(4,55) g(i);
    insert into public.users(id,status,auth_user_id,display_name)
      select md5('profile'||i)::uuid,'active',md5('auth'||i)::uuid,'Fixture '||i from generate_series(4,55) g(i);
    select public.record_platform_traffic_online(repeat(md5('session'||i),2),repeat(md5('member'||i),2),
      'windows',null,null,null,md5('auth'||i)::uuid) from generate_series(4,55) g(i);
  `);
  await recordOnline();
  await ageOnline(2);
  await recordOnline(second, "c".repeat(64), authId(2), "pwa");
  const first = await readOnline(0), last = await readOnline(50), empty = await readOnline(1000000);
  for (const page of [first, last, empty]) assert.equal(page.total, 53);
  assert.equal(first.items.length, 50);
  assert.equal(last.items.length, 3);
  assert.deepEqual(empty.items, []);
  assert.equal(first.items[0].id, profileId(2));
  assert.equal(first.items[0].channel, "pwa");
  const ids = [...first.items.slice(1), ...last.items].map(i => i.id);
  assert.equal(new Set(ids).size, 52);
  assert.deepEqual(ids, [...ids].sort());
});
