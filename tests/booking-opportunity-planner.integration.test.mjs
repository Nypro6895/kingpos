import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {postgresAvailable, withIsolatedPostgres} from './helpers/isolated-postgres.mjs';

const source = file => readFileSync('supabase/migrations/' + file, 'utf8').replaceAll('\r', '');
const id = number => '00000000-0000-4000-8000-' + String(number).padStart(12, '0');
const [salon, alice, bob, main, second, extra] = [1, 2, 3, 4, 5, 6].map(id);
const day = '2099-12-11', start = day + 'T09:00:00-06:00';
const json = value => "'" + JSON.stringify(value).replaceAll("'", "''") + "'::jsonb";
const before = (file, marker) => {
  const text = source(file);
  assert.ok(text.includes(marker), marker);
  return text.slice(0, text.indexOf(marker));
};
function fn(file, name) {
  const text = source(file);
  const at = text.search(new RegExp('create(?: or replace)? function public\\.' + name + '\\(', 'i'));
  assert.ok(at >= 0, name);
  const tail = text.slice(at), quote = /\bas\s+(\$[a-z0-9_]*\$)/i.exec(tail);
  return tail.slice(0, tail.indexOf(quote[1], quote.index + quote[0].length) + quote[1].length) + ';';
}

// Use the installed availability functions and both old planners as migration
// inputs. No app, service credentials, payment, or external database required.
async function setup(sql) {
  const common = '20261210001000_common_booking_availability.sql';
  const team = '202609240007_booking_service_staff.sql';
  await sql([
    readFileSync('tests/fixtures/common-booking-availability-bootstrap.sql', 'utf8'),
    `create role service_role;
     alter table staff add column online_booking_enabled boolean default true;
     alter table staff_service_assignments add column online_bookable boolean default true;
     alter table services add column booking_parent_service_id uuid,add column booking_add_on_group text,
       add column online_booking_enabled boolean default true;
     create table service_add_on_links(salon_id uuid,parent_service_id uuid,add_on_service_id uuid,is_active boolean default true);`,
    fn('202608210001_account_salon_lifecycle_foundation.sql', 'normalize_salon_lifecycle_status'),
    fn('202609240002_booking_scheduler_touch.sql', 'booking_staff_available'),
    before('202609240005_portable_booking_edit.sql', 'create or replace function public.plan_portable_booking('),
    fn(team, 'walk_portable_service_plan'), fn(team, 'plan_portable_booking_services'),
    before(common, '-- Installed single-service Portable'), fn(common, 'read_booking_availability'), 'commit;',
    before('20261210006000_owner_booking_tools.sql', '-- Canonical insert snapshots'), 'commit;',
    before('20261129010000_booking_staff_cycle.sql', '-- Carry existing Portable'), 'commit;',
    before('20261226010000_booking_opportunity.sql', '-- Read the existing online catalogue'), 'commit;',
    source('20261226011000_booking_opportunity_planner.sql'),
    `insert into locations values('${salon}','active');
     insert into salon_settings values('${salon}','America/Chicago');
     insert into booking_settings(salon_id,timezone_iana,default_cleanup_buffer_minutes) values('${salon}','America/Chicago',0);
     insert into staff(id,salon_id,display_name) values('${alice}','${salon}','Alice'),('${bob}','${salon}','Bob');
     insert into services(id,salon_id,name,duration_minutes,booking_add_on_group) values
       ('${main}','${salon}','Manicure',30,null),('${second}','${salon}','Pedicure',40,null),('${extra}','${salon}','Art',10,'many');
     insert into staff_service_assignments(salon_id,staff_id,service_id) select '${salon}',s.id,v.id from staff s cross join services v;
     insert into service_add_on_links values('${salon}','${main}','${extra}',true);
     insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local)
       select '${salon}',day,'09:00','18:00' from generate_series(0,6) day;
     insert into staff_availability_rules(salon_id,rule_type,day_of_week,starts_at_local,ends_at_local)
       select '${salon}','working',day,'09:00','18:00' from generate_series(0,6) day;`,
  ].join('\n'));
}

test('Opportunity plans cover full sequential visits and keep scoring private', {
  skip: !postgresAvailable, timeout: 120000,
}, async t => withIsolatedPostgres(async ({sql, scalar}) => {
  await setup(sql);
  const get = async expr => (await scalar('select ' + expr + ' as value'))[0].value;
  const owner = lines => get(`opportunity_plan_owner_booking_services('${salon}','${start}',${json(lines)},null)`);
  const portable = (services, staff = null, ignore = null) => get(
    `opportunity_plan_portable_booking_services('${salon}',array['${services.join("','")}']::uuid[],
     null,'${start}',${ignore ? "'" + ignore + "'" : 'null'},${json(staff)})`);
  const online = () => get(`booking_opportunity_schedule('${salon}',array['${main}','${extra}']::uuid[],
    array[null,null]::uuid[],'${start}',array[null,1]::integer[],true)`);
  const m = {serviceId: main}, s = {serviceId: second}, x = {serviceId: extra, parentServiceId: main};
  const team = [alice, bob], event = chosen => ({eligible: team, chosen});
  await t.test('shared state, virtual steps, non-adjacent add-ons, mixed assignments and edits', async () => {
    const plan = await owner([m, x, s]);
    assert.deepEqual(plan.opportunities, [event(alice), event(bob)]);
    assert.deepEqual(plan.lines.map(line => line.staffId), [alice, alice, bob]);
    assert.deepEqual((await owner([m, s, x])).lines.map(line => line.staffId), [alice, bob, alice]);
    assert.deepEqual((await portable([main, second])).opportunities, plan.opportunities);
    assert.deepEqual((await portable([main, second], [bob, null])).opportunities, [event(alice)]);
    assert.deepEqual((await portable([main, second], [alice, bob])).opportunities, []);
    assert.deepEqual((await portable([main, second], null, id(222))).opportunities, []);
    assert.equal(await sql('select count(*) from booking_staff_cycle'), '0');
    await sql(`select booking_opportunity_apply('${salon}',${json([event(alice)])})`);
    assert.deepEqual((await owner([m, x])).opportunities, [event(bob)]);
    assert.deepEqual((await online()).opportunities, [event(bob)]);
    assert.deepEqual((await portable([main])).opportunities, [event(bob)]);
    const nextDay = await get(`plan_portable_booking_services('${salon}',array['${main}']::uuid[],null,
      '${start}'::timestamptz+interval '1 day')`);
    assert.equal(nextDay.staffId, bob);
    assert.equal('opportunities' in nextDay, false);
    assert.equal(await sql('select version from booking_staff_cycle'), '1');
    await sql('truncate booking_staff_cycle');
  });
  await t.test('each online filter applies to the full group, internal eligibility remains independent', async () => {
    for (const [table, field, filter] of [
      ['staff', 'online_booking_enabled', `id='${alice}'`],
      ['staff_service_assignments', 'online_bookable', `staff_id='${alice}' and service_id='${extra}'`],
    ]) {
      await sql(`update ${table} set ${field}=false where ${filter}`);
      assert.deepEqual((await online()).opportunities, [{eligible: [bob], chosen: bob}]);
      assert.deepEqual((await owner([m, x])).opportunities, [event(alice)]);
      await sql(`update ${table} set ${field}=true where ${filter}`);
    }
    await sql(`update services set online_booking_enabled=false where id='${extra}'`);
    assert.equal(await online(), null);
    assert.deepEqual((await owner([m, x])).opportunities, [event(alice)]);
    await sql('update services set online_booking_enabled=true');
  });
  await t.test('only people who can finish the extra and leave time for the next line are eligible', async () => {
    await sql(`insert into staff_time_blocks(salon_id,staff_id,starts_at,ends_at)
      values('${salon}','${alice}','${day}T09:30-06:00','${day}T09:40-06:00')`);
    assert.deepEqual((await owner([m, x])).opportunities, [{eligible: [bob], chosen: bob}]);
    assert.equal(await owner([{...m, staffId: alice}, x]), null);
    await sql(`truncate staff_time_blocks;
      update staff_service_assignments set custom_duration_minutes=45 where staff_id='${alice}' and service_id='${main}';
      insert into staff_time_blocks(salon_id,staff_id,starts_at,ends_at)
        values('${salon}','${bob}','${day}T10:10-06:00','${day}T10:30-06:00')`);
    assert.deepEqual((await portable([main, second], [null, bob])).opportunities, [{eligible: [bob], chosen: bob}]);
    await sql('truncate staff_time_blocks; update staff_service_assignments set custom_duration_minutes=null');
  });
  await t.test('twenty successive automatic lines share equal start states across the entire day grid', async () => {
    await sql('update staff_service_assignments set custom_duration_minutes=5');
    const grid = await get(`read_booking_availability('${salon}','${day}',${json(Array(20).fill(m))})`);
    assert.equal(grid.slots.length, 30);
    for (const slot of grid.slots) {
      assert.equal('opportunities' in slot, false);
      assert.deepEqual(slot.lines.map(line => line.staffId), Array.from({length: 20}, (_, i) => team[i % 2]));
    }
    assert.equal(await sql('select count(*) from booking_staff_cycle'), '0');
  });
  await t.test('private helpers and eligible people remain outside the read API', async () => {
    const requested = await get(`read_booking_availability('${salon}','${day}',${json([m, x])},null,'${start}')->'requested'`);
    assert.equal('opportunities' in requested, false);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(await sql(`select count(*) from pg_proc where pronamespace='public'::regnamespace
        and proname in ('booking_opportunity_options','booking_opportunity_schedule','opportunity_plan_owner_booking_services','opportunity_plan_portable_booking_services')
        and has_function_privilege('${role}',oid,'execute')`), '0');
    }
    await sql('update booking_settings set auto_assign_enabled=false');
    await assert.rejects(() => portable([main]), /Choose a professional/);
    assert.equal((await portable([main], [alice])).staffId, alice);
  });
  await t.test('ten eligible staff with different durations stay inside the search budget for twenty lines', async () => {
    await sql(`update booking_settings set auto_assign_enabled=true;
      update staff_service_assignments set custom_duration_minutes=10 where staff_id='${bob}';
      insert into staff(id,salon_id,display_name)
        select gen_random_uuid(),'${salon}','Synthetic '||i from generate_series(1,8) i;
      insert into staff_service_assignments(salon_id,staff_id,service_id,custom_duration_minutes)
        select '${salon}',id,'${main}',5 from staff where display_name like 'Synthetic %'`);
    const plan = await portable(Array(20).fill(main));
    assert.equal(plan.opportunities.length, 20);
    assert.ok(plan.opportunities.every(event => event.eligible.length === 10));
    assert.equal(new Set(plan.opportunities.slice(0, 10).map(event => event.chosen)).size, 10);
    assert.equal(await sql('select count(*) from booking_staff_cycle'), '0');
  });
}, {label: 'opportunity-planner'}));
