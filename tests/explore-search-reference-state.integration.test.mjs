// Synthetic PGlite only: no environment credentials, network, or live records.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createUnifiedExploreFixture,fixtureId as id,seedSalon,seedPost,searchFixture as search} from './fixtures/explore-unified-search-bootstrap.mjs';

const migration=name=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
const policy=()=>migration('20261130010000_explore_search_reference_state.sql');
const fresh=async run=>{
 const f=await createUnifiedExploreFixture({seed:false});
 try{
  // Exercise the exact production pull implementation that this migration replaces.
  await f.db.exec(migration('20261017040000_explore_unified_query_performance.sql'));
  await run(f.db);
 }finally{await f.close();}
};
const rowProof=r=>({id:r.salon_id,state:r.state_code,scope:r.search_scope,primary:r.is_primary_match,
 group:r.result_group,match:r.match_type,tier:r.match_tier,source:r.match_source,
 reason:r.recommendation_reason,area:r.recommendation_area_label,distance:r.distance_miles,
 media:r.selected_media_path,mediaSource:r.image_provenance,content:r.selected_content_key});
async function collect(db,input){
 let page=await search(db,{...input,limit:2});const rows=[...page.rows];
 for(let n=0;page.hasMore;n++){
  assert(n<100,'continuation makes bounded progress');
  page=await search(db,{...input,limit:2,cursor:page.nextCursor});rows.push(...page.rows);
 }
 assert.equal(new Set(rows.map(x=>x.salon_id)).size,rows.length,'no repeated salon');
 return rows;
}
async function profile(db,n,fields){
 for(const [key,value] of Object.entries(fields)){
  assert(['postal_code','address_line1','description','phone','state_code','state','service_search_text'].includes(key));
  await db.query(`UPDATE explore_salon_documents SET ${key}=$1 WHERE salon_id=$2`,[value,id(n)]);
 }
}
async function seed(db){
 for(const [n,name,city,state,zip,category,price] of [
  [1,'Local Nails 53222','Wauwatosa','WI','53222','nails',35],
  [2,'King Nails Spa LLC','Milwaukee','WI','53218','nails',25],
  [3,'King Nail Salon','Jersey City','NJ','07305','nails',35],
  [4,'Other WI Studio','Madison','WI','53703','nails',35],
  [5,'Foreign Nails','Daly City','CA','94015','nails',35],
  [6,'Local Hair','Wauwatosa','WI','53222','hair',35],
  [7,'Accessible WI Studio','Milwaukee','WI','53204','nails',35],
  [8,'Hidden King Nails','Milwaukee','WI','53218','nails',35],
 ]){
  await seedSalon(db,n,{name,city,state,category,price,latitude:43.08+n/10000,longitude:-88.02});
  await profile(db,n,{postal_code:zip});
 }
 await profile(db,2,{address_line1:'8333 W Appleton Ave',phone:'(414) 555-0123',description:'Accessible copper sanctuary'});
 await db.query('UPDATE salon_settings SET public_discovery_enabled=false WHERE salon_id=$1',[id(8)]);
 for(const n of [2,3,4,5])await seedPost(db,100+n,n,{title:'Red chrome almond nails',caption:'Glossy red almond manicure',media:true});
}

test('reference state: selected areas retain the exact old allowed subsequence, evidence and ranking',{timeout:120000},()=>fresh(async db=>{
 await seed(db);
 const cases=[
  {location:'53218',query:'king na',queryKind:'name',scopePolicy:'fixed'},
  {location:'53222',query:'king na',queryKind:'name',scopePolicy:'fixed'},
  {location:'53222',query:'king nails spa llc',queryKind:'name',scopePolicy:'expandable',latitude:43.08,longitude:-88.02},
  {location:'Milwaukee, WI',query:'king na',queryKind:'name',scopePolicy:'expandable'},
  {location:'WI',query:'king na',queryKind:'name',scopePolicy:'fixed'},
  {location:'WI',query:'gel manicure',queryKind:'service'},
  {location:'Milwaukee, WI',query:'red chrome',contentQuery:'red chrome',queryKind:'style'},
  {location:'Milwaukee, WI',query:'unknown design',queryKind:'style'},
  {location:'WI',query:'4145550123',queryKind:'name',category:''},
  {location:'Ghost Town, WI',query:'king na',queryKind:'name'},
  {location:'8333 W Appleton Ave Milwaukee WI 53218',query:'king na',queryKind:'name'},
  {location:'Milwaukee, WI',query:'red chrome almond',queryKind:'style',filters:{shape:'almond'}},
  {location:'WI',query:'king na',queryKind:'name',filters:{maxPrice:30}},
  {location:'WI',query:'',queryKind:'service',filters:{bookableOnly:true}},
  {location:'53222',query:'',queryKind:'service',category:'Hair'},
 ];
 const before=[];for(const input of cases)before.push(await collect(db,input));
 assert(before[1].some(r=>r.state_code==='NJ'&&r.is_primary_match===false),'fixture exposes prior foreign references');
 assert.equal(before[1][0].salon_id,id(1),'selected ZIP references precede broader name match');
 await db.exec(policy());
 for(let n=0;n<cases.length;n++){
  const after=await collect(db,cases[n]);
  const expected=before[n].filter(r=>r.is_primary_match||r.state_code==='WI');
  assert.deepEqual(after.map(rowProof),expected.map(rowProof),JSON.stringify(cases[n]));
  assert(!after.some(r=>r.salon_id===id(8)),'hidden salon stays hidden');
 }
 const zip=await collect(db,cases[1]);
 assert.equal(zip[0].salon_id,id(1),'do not move King above local ZIP references');
 const king=zip.find(r=>r.salon_id===id(2));
 assert.equal(king.search_scope,'B');assert.equal(king.is_primary_match,false);
 assert.equal(king.recommendation_reason,'matching_in_broader_area');
 const ownZip=await collect(db,cases[0]);assert.equal(ownZip[0].salon_id,id(2));assert.equal(ownZip[0].is_primary_match,true);
}));

test('reference state: old v3 cursors and delivered hydration drop foreign references without restarting',{timeout:120000},()=>fresh(async db=>{
 await seed(db);
 // More than one lazy batch proves that both stored candidates and future pulls obey the cap.
 for(let n=10;n<82;n++){
  await seedSalon(db,n,{name:'King Nails Remote '+n,city:'Jersey City',state:'NJ'});
  await profile(db,n,{postal_code:'07305'});
 }
 const input={location:'53222',query:'king na',queryKind:'name',limit:20,scopePolicy:'fixed'};
 const first=await search(db,input);assert(first.hasMore);
 const deliveredForeign=first.rows.find(r=>r.state_code!=='WI');assert(deliveredForeign);
 const deliveredLocal=first.rows.find(r=>r.salon_id===id(2));assert(deliveredLocal);
 const validator=(await db.query("SELECT 'public.explore_unified_candidate_live(explore_search_sessions,explore_search_session_candidates,explore_salon_documents)'::regprocedure::oid AS oid,pg_get_functiondef('public.explore_unified_candidate_live(explore_search_sessions,explore_search_session_candidates,explore_salon_documents)'::regprocedure) AS definition")).rows[0];
 await db.exec(policy());
 const guarded=(await db.query("SELECT 'public.explore_unified_candidate_live(explore_search_sessions,explore_search_session_candidates,explore_salon_documents)'::regprocedure::oid AS oid,pg_get_functiondef('public._explore_unified_candidate_live_before_reference_state(explore_search_sessions,explore_search_session_candidates,explore_salon_documents)'::regprocedure) AS definition")).rows[0];
 assert.equal(guarded.oid,validator.oid,'cached dependencies must retain the guarded validator OID');
 assert.equal(guarded.definition.replace('public._explore_unified_candidate_live_before_reference_state(','public.explore_unified_candidate_live(').replaceAll('\r\n','\n'),validator.definition.replaceAll('\r\n','\n'),'private validator body preserves prior evidence and privacy rules, independent of checkout line endings');
 const hydrated=await search(db,{...input,cursor:first.sessionCursor,hydrateIds:[deliveredForeign.salon_id,deliveredLocal.salon_id]});
 assert.deepEqual(hydrated.rows.map(r=>r.salon_id),[deliveredLocal.salon_id]);
 let page=await search(db,{...input,cursor:first.nextCursor});const rest=[...page.rows];
 for(let n=0;page.hasMore;n++){
  assert(n<100);page=await search(db,{...input,cursor:page.nextCursor});rest.push(...page.rows);
 }
 assert(rest.every(r=>r.is_primary_match||r.state_code==='WI'));
 const session=(await db.query('SELECT exhausted FROM explore_search_sessions WHERE id=$1',[first.sessionCursor.session])).rows[0];
 assert.equal(session.exhausted,true);
}));

test('reference state: live and frozen state both constrain references while primary proof stays unchanged',{timeout:120000},()=>fresh(async db=>{
 await seed(db);
 const input={location:'53222',query:'king na',queryKind:'name',limit:20};
 const old=await search(db,input);assert(old.rows.some(r=>r.salon_id===id(3)));
 await db.exec(policy());
 // A formerly foreign frozen candidate cannot enter this old session by moving into WI.
 await profile(db,3,{state_code:'WI',state:'WI'});
 const movedIn=await search(db,{...input,cursor:old.sessionCursor,hydrateIds:[id(3)]});assert.deepEqual(movedIn.rows,[]);
 const current=await search(db,input);assert(current.rows.some(r=>r.salon_id===id(2)));
 await profile(db,2,{state_code:'NJ',state:'NJ'});
 const movedOut=await search(db,{...input,cursor:current.sessionCursor,hydrateIds:[id(2)]});assert.deepEqual(movedOut.rows,[]);
 // Leave primary eligibility to the existing region authority, even for inconsistent stored ZIP/state data.
 const primaryInput={location:'53218',query:'king na',queryKind:'name',limit:20};
 const primary=await search(db,primaryInput);assert(primary.rows.find(r=>r.salon_id===id(2))?.is_primary_match);
}));

test('reference state: Anywhere, unresolved ZIP and GPS without resolved state preserve all old results',{timeout:120000},()=>fresh(async db=>{
 await seed(db);
 const cases=[
  {query:'king na',queryKind:'name',location:'',scopePolicy:'fixed'},
  {query:'king na',queryKind:'name',location:'',scopePolicy:'expandable'},
  {query:'king na',queryKind:'name',location:'99999',scopePolicy:'fixed'},
  {query:'king na',queryKind:'name',location:'',latitude:43.08,longitude:-88.02,scopePolicy:'expandable'},
 ];
 const before=[];for(const input of cases)before.push(await collect(db,input));
 await db.exec(policy());
 for(let n=0;n<cases.length;n++)assert.deepEqual((await collect(db,cases[n])).map(rowProof),before[n].map(rowProof),JSON.stringify(cases[n]));
 const grants=(await db.query("SELECT has_function_privilege('anon','explore_unified_candidate_live(explore_search_sessions,explore_search_session_candidates,explore_salon_documents)','execute') AS exposed")).rows[0];
 assert.equal(grants.exposed,false,'internal helper stays private');
}));

test('reference state: pre-address v3 continuation retains its signature and validates old references',{timeout:120000},async()=>{
 const f=await createUnifiedExploreFixture({seed:false,addressPriority:false});
 try{
  const db=f.db;await seed(db);
  for(let n=10;n<42;n++)await seedSalon(db,n,{name:'King Nails Remote '+n,city:'Jersey City',state:'NJ'});
  const input={location:'53222',query:'king na',queryKind:'name',scopePolicy:'fixed',locationPriority:true,limit:20};
  const first=await search(db,input);assert(first.hasMore);
  const foreign=first.rows.find(r=>r.state_code==='NJ');assert(foreign);
  await db.exec(migration('20261017020000_explore_address_priority.sql'));
  await db.exec(migration('20261017030000_explore_anywhere_search.sql'));
  await db.exec(migration('20261017040000_explore_unified_query_performance.sql'));
  await db.exec(policy());
  const hydrated=await search(db,{...input,cursor:first.sessionCursor,hydrateIds:[foreign.salon_id]});
  assert.deepEqual(hydrated.rows,[]);
  let page=await search(db,{...input,cursor:first.nextCursor});
  for(let n=0;;n++){
   assert(n<100);assert(page.rows.every(r=>r.is_primary_match||r.state_code==='WI'));
   if(!page.hasMore)break;page=await search(db,{...input,cursor:page.nextCursor});
  }
 }finally{await f.close();}
});
