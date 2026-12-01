// Synthetic local database only; no credentials, network, or live records.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createUnifiedExploreFixture,seedSalon,searchFixture as search} from './fixtures/explore-unified-search-bootstrap.mjs';

const migration=name=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
const signature='public.explore_unified_candidate_live(explore_search_sessions,explore_search_session_candidates,explore_salon_documents)';

test('reference state: cached SQL dependency keeps its guarded OID and anonymous RPC can use private validators',{timeout:120000},async()=>{
 const f=await createUnifiedExploreFixture({seed:false});
 try{
  const db=f.db;
  await db.exec(migration('20261017040000_explore_unified_query_performance.sql'));
  await seedSalon(db,1,{name:'Ordinary Nails',city:'Milwaukee',state:'WI'});
  await seedSalon(db,2,{name:'King Nails',city:'Jersey City',state:'NJ'});
  const input={location:'Milwaukee, WI',query:'king nails',queryKind:'name',limit:20};
  const first=await search(db,input);assert.equal(first.rows.length,2);
  const prior=(await db.query('SELECT $1::regprocedure::oid AS oid,pg_get_functiondef($1::regprocedure) AS definition',[signature])).rows[0];
  // A stored SQL dependency binds the existing function OID, not its future name.
  await db.exec(`CREATE VIEW fixture_cached_state_validator AS
   SELECT s.id AS session_id,c.salon_id FROM explore_search_sessions s
   JOIN explore_search_session_candidates c ON c.session_id=s.id
   JOIN explore_salon_documents d ON d.salon_id=c.salon_id
   WHERE explore_unified_candidate_live(s,c,d)`);
  const viewRows=async()=>(await db.query('SELECT salon_id FROM fixture_cached_state_validator WHERE session_id=$1',[first.sessionCursor.session])).rows;
  assert.equal((await viewRows()).length,2);
  await db.exec(migration('20261130010000_explore_search_reference_state.sql'));
  const guarded=(await db.query('SELECT $1::regprocedure::oid AS oid',[signature])).rows[0];
  assert.equal(guarded.oid,prior.oid);
  const cloned=(await db.query("SELECT pg_get_functiondef('public._explore_unified_candidate_live_before_reference_state(explore_search_sessions,explore_search_session_candidates,explore_salon_documents)'::regprocedure) AS definition")).rows[0].definition;
  assert.equal(cloned.replace('public._explore_unified_candidate_live_before_reference_state(','public.explore_unified_candidate_live(').replaceAll('\r\n','\n'),prior.definition.replaceAll('\r\n','\n'));
  assert.deepEqual((await viewRows()).map(r=>r.salon_id),[first.rows.find(r=>r.state_code==='WI').salon_id]);
  await db.exec('SET ROLE anon');
  try{
   const response=await search(db,input);
   assert.equal(response.rows.length,1);assert.equal(response.rows[0].state_code,'WI');
   const grants=(await db.query("SELECT has_function_privilege('anon',$1,'execute') AS guard,has_function_privilege('anon','public._explore_unified_candidate_live_before_reference_state(explore_search_sessions,explore_search_session_candidates,explore_salon_documents)','execute') AS private_clone",[signature])).rows[0];
   assert.equal(grants.guard,false);assert.equal(grants.private_clone,false);
  }finally{await db.exec('RESET ROLE');}
 }finally{await f.close();}
});
