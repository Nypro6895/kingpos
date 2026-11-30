import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

test('Membership salon search resolves profile names and IDs without disclosing protected phone data', async t => {
  const db = new PGlite();
  const id = 'abc12345-abcd-4000-8000-000000000010';
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create table locations(id uuid primary key,name text,phone text,city text,status text);
      create table salon_settings(salon_id uuid unique,business_name text);
      insert into locations values
        ('${id}','Registered Salon','6085551234','Madison','active'),
        ('abc12345-abcd-4000-8000-000000000011','Registered Salon','6085559999','Milwaukee','active'),
        ('abc12345-abcd-4000-8000-000000000012','Closed Salon','6085550000','Madison','closed'),
        ('abc12345-abcd-4000-8000-000000000013','100% Nails_under\\roof',null,'Madison','active');
      insert into salon_settings values ('${id}','Lumi Profile Nails'),
        ('abc12345-abcd-4000-8000-000000000012','Closed Profile');
      create function platform_admin_has_permission(p text) returns boolean language sql as $$
        select p=any(string_to_array(coalesce(current_setting('test.permissions',true),''),',')) $$;
      create function platform_admin_require_permission(p text) returns void language plpgsql as $$
        begin if not platform_admin_has_permission(p) then raise exception 'Permission denied';end if;end $$;
      select set_config('test.permissions','admin.membership.read',false);
    `);
    await db.exec(readFileSync('supabase/migrations/202611240001_membership_salon_search.sql', 'utf8'));
    const search = async q => (await db.query('select reylumi_membership_salons($1) as data', [q])).rows[0].data;
    await t.test('Trimmed, case-insensitive profile names and location names return stable identity', async () => {
      const rows = await search('  lumi profile  ');
      assert.equal(rows.length, 1);
      assert.equal(rows[0].id, id);
      assert.equal(rows[0].name, 'Registered Salon');
      assert.equal(rows[0].profile_name, 'Lumi Profile Nails');
      assert.equal(rows[0].phone, null);
      assert.equal((await search('Registered Salon')).length, 2);
      assert.deepEqual(await search('Closed'), []);
    });
    await t.test('Full IDs and useful prefixes work, malformed IDs never cast or match arbitrary salons', async () => {
      assert.equal((await search(id.toUpperCase()))[0].id, id);
      assert.equal((await search('abc12345-abcd-4000-8000-00000000001')).length, 3);
      assert.deepEqual(await search('abc1234'), []);
      assert.deepEqual(await search('not-an-id'), []);
    });
    await t.test('Literal wildcard characters cannot turn into an unrestricted salon listing', async () => {
      assert.equal((await search('100%'))[0].name, '100% Nails_under\\roof');
      assert.equal((await search('_under')).length, 1);
      assert.equal((await search('\\roof')).length, 1);
      assert.deepEqual(await search('%%'), []);
      assert.deepEqual(await search('__'), []);
      assert.deepEqual(await search(''), []);
      assert.deepEqual(await search('a'), []);
      await assert.rejects(search('a'.repeat(101)), /Invalid search/);
    });
    await t.test('Phone search and results require sensitive-read permission; anon and non-admin cannot search', async () => {
      assert.deepEqual(await search('6085551234'), []);
      await db.exec("select set_config('test.permissions','admin.membership.read,admin.users.read_sensitive',false)");
      assert.equal((await search('6085551234'))[0].phone, '6085551234');
      await db.exec('set role anon');
      await assert.rejects(search('Registered'), /permission denied/);
      await db.exec('reset role');
      await db.exec("select set_config('test.permissions','',false); set role authenticated");
      await assert.rejects(search('Registered'), /Permission denied/);
      await db.exec('reset role');
    });
    await t.test('Results are bounded and exact-name matches precede partial matches', async () => {
      await db.exec("select set_config('test.permissions','admin.membership.read',false)");
      await db.exec(`insert into locations select gen_random_uuid(),'A Lumi Profile Nails '||i,null,'Madison','active' from generate_series(1,25) i`);
      const rows = await search('Lumi Profile Nails');
      assert.equal(rows.length, 20);
      assert.equal(rows[0].id, id);
      assert.ok(rows.every(row => !Object.hasOwn(row, 'rank')));
    });
  } finally {
    await db.close();
  }
});
