import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {postgresAvailable, withIsolatedPostgres} from './helpers/isolated-postgres.mjs';

// Synthetic eligibility schedules exercise the actual SQL transition, not a JS
// implementation of the rule. C offers two of ten services. Those services
// can account for 48 of 60 requests, or just 12 with all or half open to C.
test('opportunity allocation distributes real chances, never catalogue percentages or daily totals',
  {skip: !postgresAvailable, timeout: 180000}, async () => {
    await withIsolatedPostgres(async ({sql, scalar}) => {
      const migration = readFileSync('supabase/migrations/20261226010000_booking_opportunity.sql','utf8');
      const core = migration.split('-- Read the existing online catalogue')[0];
      assert.match(core,/create function public.booking_opportunity_apply/);
      await sql(`
        create role anon; create role authenticated; create role service_role;
        create table public.booking_staff_cycle(salon_id uuid primary key, last_staff_id uuid, version bigint default 0);
        ${core}
        commit;
        create function test_distribution(chances integer, trial integer) returns integer[] language plpgsql as $$
        declare
          team uuid[] := array['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003']::uuid[];
          state jsonb := '{"last":null,"balances":{}}';
          n integer; eligible uuid[]; chosen uuid; winner integer; counts integer[] := array[0,0,0];
        begin
          for n in select x from generate_series(1,60) x
            order by case when trial=1 then x when trial=2 then -x
              else hashtextextended(x::text,trial) end
          loop
            eligible:=case when n<=chances then team else team[1:2] end;
            chosen:=booking_opportunity_choose(state,eligible);
            state:=booking_opportunity_step(state,eligible,chosen);
            winner:=array_position(team,chosen);
            counts[winner]:=counts[winner]+1;
          end loop;
          return counts;
        end $$;`);
      const trials = process.env.BOOKING_LONG_DISTRIBUTION === '1' ? 1000 : 20;
      for (const [chances, expected] of [[48,[22,22,16]],[12,[28,28,4]],[6,[29,29,2]],[60,[20,20,20]],[0,[30,30,0]]]) {
        const runs=chances===0 || chances===60 ? 1 : trials;
        const rows=await scalar(`select test_distribution(${chances},t) as split, count(*) as runs
          from generate_series(1,${runs}) t group by 1`);
        assert.deepEqual(rows,[{split:expected, runs}]);
      }
      const salon='00000000-0000-4000-8000-000000009999';
      const [a,b]=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
      const read=()=>sql(`select booking_opportunity_state('${salon}')`);
      await sql(`insert into booking_staff_cycle(salon_id,last_staff_id,version) values ('${salon}','${a}',17)`);
      const initial=await read();
      const apply=events=>sql(`select booking_opportunity_apply('${salon}','${JSON.stringify(events)}'::jsonb)`);
      await apply([{eligible:[a],chosen:a},{eligible:[b],chosen:b}]);
      assert.equal(await read(),initial,'solo assignments do not consume the next shared opportunity');
      assert.equal(await sql(`select booking_opportunity_choose(booking_opportunity_state('${salon}'),array['${a}','${b}']::uuid[])`),b);
      for (const eligible of [[],[a,a],[b]]) {
        await assert.rejects(apply([{eligible:[a,b],chosen:b},{eligible,chosen:a}]),/Invalid booking opportunity/);
        assert.equal(await read(),initial,'invalid groups cannot partly update the salon');
      }
      assert.equal(await sql(`select version from booking_staff_cycle where salon_id='${salon}'`),'19');
    },{label:'booking-distribution'});
  });
