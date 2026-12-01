// Review regressions, synthetic PostgreSQL only: no credentials or live data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { createUnifiedExploreFixture, seedSalon, fixtureId as id } from './fixtures/explore-unified-search-bootstrap.mjs';

const migration = name => readFileSync('supabase/migrations/' + name, 'utf8');
const metadataMigration = () => migration('20261130011000_explore_suggestion_regions.sql');
async function fixture(run) {
  const f = await createUnifiedExploreFixture({ seed: false });
  try {
    await f.db.exec(migration('20261017040000_explore_unified_query_performance.sql'));
    await f.db.exec(migration('20261130010000_explore_search_reference_state.sql'));
    await f.db.exec(metadataMigration());
    await run(f.db);
  } finally { await f.close(); }
}
async function salon(db, n, { zip = '53703', street = '100 Main St', hidden = false, ...fields } = {}) {
  await seedSalon(db, n, fields);
  await db.query('UPDATE explore_salon_documents SET postal_code=$1,address_line1=$2 WHERE salon_id=$3', [zip, street, id(n)]);
  if (hidden) await db.query('UPDATE salon_settings SET public_discovery_enabled=false WHERE salon_id=$1', [id(n)]);
}
const suggest = async (db, location, query = 'king', category = null) =>
  (await db.query('SELECT get_public_explore_search_suggestions_v2($1,$2,$3,8) AS data', [query, category, location])).rows[0].data;
const legacy = async (db, city, state = null) =>
  (await db.query("SELECT get_public_explore_search_suggestions('king',NULL,$1,$2,8) AS data", [city, state])).rows[0].data;
const salons = rows => rows.filter(row => row.kind === 'salon');

test('legacy explicit city names retain city semantics while free-text state names remain states', { timeout: 120000 }, () => fixture(async db => {
  await salon(db, 1, { name: 'King Washington City', city: 'Washington', state: 'PA', zip: '15301' });
  await salon(db, 2, { name: 'King Seattle', city: 'Seattle', state: 'WA', zip: '98101' });
  assert.deepEqual(salons(await legacy(db, 'Washington')).map(row => row.id), [id(1)]);
  assert.deepEqual(salons(await suggest(db, 'Washington')).map(row => row.id), [id(2)]);
  assert.deepEqual(salons(await legacy(db, 'Washington', 'PA')).map(row => row.id), [id(1)]);
  assert.deepEqual(salons(await legacy(db, null, 'WA')).map(row => row.id), [id(2)]);
}));

test('validated selected street addresses keep exact A ahead of five lexically earlier same-state B salons', { timeout: 120000 }, () => fixture(async db => {
  await salon(db, 10, { name: 'King Z Appleton', city: 'Milwaukee', state: 'WI', zip: '53218', street: '8333 W Appleton Ave' });
  for (let n = 11; n < 16; n++) await salon(db, n, { name: 'King A Madison ' + n, city: 'Madison', state: 'WI' });
  await salon(db, 16, { name: 'King A Foreign', city: 'Chicago', state: 'IL', zip: '60601' });
  for (const location of ['8333 W Appleton Ave Milwaukee WI 53218', '8333 W Appleton Ave Milwaukee WI']) {
    const rows = salons(await suggest(db, location));
    assert.equal(rows.length, 5, location);
    assert.equal(rows[0].id, id(10), location);
    assert.equal(rows[0].scope, 'A');
    assert.ok(rows.slice(1).every(row => row.scope === 'B' && row.detail.endsWith(', WI')));
    assert.ok(rows.every(row => row.id !== id(16)));
  }
}));

test('ambiguous, unmatched and over-budget selected addresses fail closed without a same-state fill', { timeout: 120000 }, () => fixture(async db => {
  await salon(db, 20, { name: 'King Public WI', city: 'Milwaukee', state: 'WI', zip: '53218', street: '8333 W Appleton Ave' });
  await salon(db, 21, { name: 'King Public IL', city: 'Chicago', state: 'IL', zip: '60601', street: '8333 W Appleton Ave' });
  assert.deepEqual(await suggest(db, '8333 W Appleton Ave'), []);
  assert.deepEqual(await suggest(db, '9999 Missing Rd Milwaukee WI'), []);
  // A truncated proof must not certify uniqueness even when the first candidates agree.
  for (let n = 22; n < 54; n++) await salon(db, n, { name: 'King Duplicate ' + n, city: 'Milwaukee', state: 'WI', zip: '53218', street: '8333 W Appleton Ave' });
  assert.deepEqual(await suggest(db, '8333 W Appleton Ave Milwaukee WI 53218'), []);
}));

test('location punctuation accepted by the shared parser survives the metadata helper and SQL boundary', { timeout: 120000 }, () => fixture(async db => {
  const load = (file, deps = {}) => {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
      { exports, require: name => deps[name] ?? {} });
    return exports;
  };
  const parser = load('lib/explore-query-intent.ts');
  const helper = load('lib/explore-search-suggestions.ts', { '@/lib/explore-query-intent': parser });
  await salon(db, 60, { name: 'King Milwaukee', city: 'Milwaukee', state: 'WI', zip: '53218' });
  await salon(db, 61, { name: 'King Foreign', city: 'Chicago', state: 'IL', zip: '60601' });
  for (const location of ['WI.', 'Milwaukee, WI.']) {
    const normalized = helper.normalizeExploreSuggestionRequest({ query: 'king', location });
    const rows = salons(await suggest(db, normalized.location, normalized.query));
    assert.equal(rows[0]?.id, id(60), location);
    assert.ok(rows.every(row => row.detail.endsWith(', WI')));
  }
}));

test('hidden-only ZIP evidence cannot enable B and hidden conflicting state cannot suppress visible A', { timeout: 120000 }, () => fixture(async db => {
  await salon(db, 70, { name: 'Hidden authority', city: 'Private City', state: 'WI', zip: '56789', hidden: true });
  await salon(db, 71, { name: 'King Public WI', city: 'Madison', state: 'WI' });
  assert.deepEqual(await suggest(db, '56789'), [], 'an invisible ZIP witness cannot enable another-region suggestion');
  await salon(db, 72, { name: 'Hidden corrupt earlier witness', city: 'Private City', state: 'CA', zip: '53218', hidden: true });
  await salon(db, 73, { name: 'King Visible Milwaukee', city: 'Milwaukee', state: 'WI', zip: '53218' });
  const visible = salons(await suggest(db, '53218'));
  assert.equal(visible[0]?.id, id(73));
  assert.equal(visible[0]?.scope, 'A');
  assert.ok(visible.every(row => row.detail.endsWith(', WI')));
}));

test('bounded public region proof and A/B candidates retain private helper ACLs and create no sessions', { timeout: 120000 }, () => fixture(async db => {
  await db.exec(`CREATE SEQUENCE review_visibility_checks MINVALUE 0 START 0;
    CREATE OR REPLACE FUNCTION salon_profile_public_salon_exists(target_salon_id uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
    BEGIN
      PERFORM nextval('review_visibility_checks');
      RETURN EXISTS(SELECT 1 FROM explore_salon_documents d JOIN locations l ON l.id=d.salon_id JOIN salon_settings s USING(salon_id)
        WHERE d.salon_id=target_salon_id AND d.has_public_profile AND l.status='active' AND s.public_discovery_enabled);
    END $$;`);
  // A public non-prefix witness proves WI, while both prefix branches exhaust their hidden-row budgets.
  await salon(db, 99, { name: 'Unrelated ZIP Witness', city: 'Milwaukee', state: 'WI', zip: '53218' });
  for (let n = 100; n < 140; n++) await salon(db, n, { name: 'King A Hidden ' + n, city: 'Milwaukee', state: 'WI', zip: '53218', hidden: true });
  for (let n = 140; n < 180; n++) await salon(db, n, { name: 'King B Hidden ' + n, city: 'Madison', state: 'WI', hidden: true });
  await salon(db, 180, { name: 'King Z Public', city: 'Milwaukee', state: 'WI', zip: '53218' });
  await db.exec('ALTER SEQUENCE review_visibility_checks RESTART WITH 0');
  await suggest(db, '53218');
  const checks = (await db.query('SELECT last_value,is_called FROM review_visibility_checks')).rows[0];
  assert.equal(checks.is_called && Number(checks.last_value) + 1, 96, '32 public-proof + 32 A + 32 B checks is the total budget');
  const privateNames = [...metadataMigration().matchAll(/CREATE(?: OR REPLACE)? FUNCTION public\.([a-z_0-9]+)/g)].map(match => match[1]).filter(name => !name.startsWith('get_public_'));
  assert.ok(privateNames.length >= 1, 'region proof and structured engine remain internal');
  const acl = (await db.query(`SELECT p.proname,has_function_privilege('anon',p.oid,'execute') AS anon,
    has_function_privilege('authenticated',p.oid,'execute') AS authenticated
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY($1::text[])`, [privateNames])).rows;
  assert.equal(acl.length, privateNames.length);
  assert.ok(acl.every(row => !row.anon && !row.authenticated));
  await db.exec('SET ROLE anon');
  await suggest(db, 'WI');
  await legacy(db, 'Milwaukee', 'WI');
  await db.exec('RESET ROLE');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM explore_search_sessions')).rows[0].n, 0);
}));
