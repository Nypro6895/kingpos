import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {pg_trgm} from '@electric-sql/pglite/contrib/pg_trgm';
import {cube} from '@electric-sql/pglite/contrib/cube';
import {earthdistance} from '@electric-sql/pglite/contrib/earthdistance';

test('region-aware metadata retains ZIP A/B identity, state ceiling, bounded visibility, prefix and legacy compatibility',{timeout:120000},async t=>{
 const db=new PGlite({extensions:{pg_trgm,cube,earthdistance}});
 const execFile=async path=>db.exec(readFileSync(path,'utf8'));
 const rpc=async(query,location,category=null,limit=8)=>(await db.query('SELECT get_public_explore_search_suggestions_v2($1,$2,$3,$4) AS rows',[query,category,location,limit])).rows[0].rows;
 const insert=async(id,name,city,state,zip,category='nails',created='now()')=>db.exec(`INSERT INTO explore_salon_documents(salon_id,salon_name,salon_name_search,city,city_search,state_code,postal_code,service_category_search_text,created_at,has_public_profile)
  VALUES(md5('${id}')::uuid,'${name}',normalize_search_text('${name}'),'${city}',normalize_search_text('${city}'),'${state}','${zip}','${category}',${created},true)`);
 try {
  await execFile('tests/fixtures/explore-search-session-bootstrap.sql');
  await execFile('supabase/migrations/20261009052031_explore_search_sessions.sql');
  await db.exec(`CREATE TABLE hidden_salons(id uuid PRIMARY KEY);CREATE SEQUENCE visibility_checks MINVALUE 0 START 0;
   CREATE FUNCTION public.salon_profile_public_salon_exists(id uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
   BEGIN PERFORM nextval('visibility_checks');RETURN NOT EXISTS(SELECT 1 FROM hidden_salons h WHERE h.id=$1);END $$;`);
  await execFile('supabase/migrations/20261009128031_explore_search_suggestions.sql');
  await execFile('supabase/migrations/20261130011000_explore_suggestion_regions.sql');

  await t.test('ZIP stays exact A, neighbouring ZIP fills B and other states never leak',async()=>{
   await insert('local','King Z Local','Wauwatosa','WI','53222');
   await insert('king','King Nails Spa LLC','Milwaukee','WI','53218');
   await insert('foreign','King A Foreign','Daly City','CA','94015');
   const local=await rpc('King','53222');
   assert.deepEqual(local.map(row=>row.label),['King Z Local','King Nails Spa LLC']);
   assert.deepEqual(local.map(row=>row.scope),['A','B']);assert.equal(local[1].scopeLabel,'Elsewhere in WI');
   const king=await rpc('King na','53218');assert.equal(king[0].label,'King Nails Spa LLC');assert.equal(king[0].scope,'A');
   const neighbour=await rpc('King na','53222');assert.equal(neighbour[0].label,'King Nails Spa LLC');assert.equal(neighbour[0].scope,'B');
   const state=await rpc('King','Wisconsin');assert.equal(state.length,2);assert.ok(state.every(row=>row.scope==='A'));
   assert.equal((await rpc('King','99999')).length,0);assert.equal((await rpc('King','Unknown place')).length,0);
   const anywhere=await rpc('King','');assert.equal(anywhere[0].label,'King A Foreign');assert.equal(anywhere.length,3);
   assert.equal((await rpc('ing','')).length,0);assert.equal((await rpc('K','')).length,0);
   const legacy=(await db.query(`SELECT get_public_explore_search_suggestions('King',NULL,'Milwaukee','WI',8) AS rows`)).rows[0].rows;
   assert.equal(legacy[0].label,'King Nails Spa LLC');assert.equal(legacy[0].scope,'A');assert.ok(legacy.every(row=>row.detail.endsWith('WI')));
   assert.equal((await db.query(`SELECT get_public_explore_search_suggestions('King',NULL,'Milwaukee','ZZ',8) AS rows`)).rows[0].rows.length,0);
   assert.equal((await rpc('King','Milwaukee, ZZ')).length,0);
  });

  await t.test('city/category eligibility precedes candidate cap and future rows do not exhaust it',async()=>{
   await db.exec('TRUNCATE explore_salon_documents,hidden_salons');
   for(let i=0;i<40;i++) await insert(`city-${i}`,`King A ${i}`,'Madison','WI','53703');
   await insert('city-target','King Z Eligible','Milwaukee','WI','53218');
   assert.equal((await rpc('King','Milwaukee, WI','Nails'))[0].label,'King Z Eligible');
   await db.exec(`UPDATE explore_salon_documents SET city='Milwaukee',city_search='milwaukee',service_category_search_text='hair' WHERE salon_name_search LIKE 'king a %'`);
   assert.equal((await rpc('King','Milwaukee, WI','Nails'))[0].label,'King Z Eligible');
   await db.exec(`UPDATE explore_salon_documents SET service_category_search_text='nails',created_at=now()+interval '1 day' WHERE salon_name_search LIKE 'king a %'`);
   assert.equal((await rpc('King','Milwaukee, WI','Nails'))[0].label,'King Z Eligible');
  });

  await t.test('live hidden rows are never shown and visibility checks remain capped',async()=>{
   await db.exec('TRUNCATE explore_salon_documents,hidden_salons');
   for(let i=0;i<40;i++) await insert(`hidden-${i}`,`King A ${String(i).padStart(2,'0')}`,'Milwaukee','WI','53218');
   await insert('public-after-cap','King Z Public','Milwaukee','WI','53218');
   await db.exec(`INSERT INTO hidden_salons SELECT salon_id FROM explore_salon_documents WHERE salon_name_search LIKE 'king a %';ALTER SEQUENCE visibility_checks RESTART WITH 0;`);
   assert.equal((await rpc('King','WI')).length,0,'hidden candidate budget may legitimately produce fewer optional hints');
   const checked=await db.query('SELECT last_value,is_called FROM visibility_checks');
   assert.equal(Number(checked.rows[0].last_value)+1,32);
   assert.equal((await rpc('King Z','WI'))[0].label,'King Z Public');
   for(let i=0;i<40;i++) await insert(`hidden-b-${i}`,`King A Other ${String(i).padStart(2,'0')}`,'Madison','WI','53703');
   await db.exec(`INSERT INTO hidden_salons SELECT salon_id FROM explore_salon_documents WHERE salon_name_search LIKE 'king a other %';
    INSERT INTO explore_salon_documents(salon_id,salon_name,salon_name_search,city,city_search,state_code,postal_code,created_at,has_public_profile)
    VALUES('00000000-0000-0000-0000-000000000001','Area Anchor','area anchor','Milwaukee','milwaukee','WI','53218',now(),true);
    ALTER SEQUENCE visibility_checks RESTART WITH 0;`);
   assert.equal((await rpc('King','53218')).length,0);
   const both=await db.query('SELECT last_value FROM visibility_checks');assert.equal(Number(both.rows[0].last_value)+1,96,'region proof, A and B each evaluate at most32 live identities');
  });

  await t.test('metadata caps, future publication, local areas and anon privileges are retained',async()=>{
   await db.exec('TRUNCATE explore_salon_documents,hidden_salons');
   for(let i=0;i<12;i++) await insert(`public-${i}`,`King Public ${i}`,'Milwaukee','WI','53218');
   await insert('other-area','King Foreign','Milpitas','CA','95035');
   assert.equal((await rpc('King','WI',null,999)).length,5);assert.equal((await rpc('King','WI',null,1)).length,1);
   await db.exec(`UPDATE explore_salon_documents SET public_discovery_published_at=now()+interval '1 day' WHERE salon_name_search LIKE 'king public %'`);
   assert.equal((await rpc('King','WI')).length,0);
   assert.equal((await rpc('Mil','53218')).length,0,'future-only ZIP evidence cannot enable area-vocabulary widening');
   await insert('area-public','Area Anchor','Milwaukee','WI','53218');
   const areas=await rpc('Mil','53218');assert.ok(areas.length>0);assert.ok(areas.every(row=>row.label.endsWith(', WI')));
   assert.equal((await rpc('Mil','99999')).length,0);
   assert.equal((await db.query('SELECT count(*)::int AS count FROM explore_search_sessions')).rows[0].count,0);
   await db.exec('SET ROLE anon');assert.ok((await rpc('Mil','53218')).length>0);
   await assert.rejects(db.query('SELECT * FROM explore_search_area_names'));
  });
 } finally {await db.close();}
});
