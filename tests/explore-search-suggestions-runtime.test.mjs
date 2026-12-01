import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function load(file,deps={},globals={}){const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,URLSearchParams,AbortController,setTimeout,clearTimeout,performance,console:{info(){}},require:name=>deps[name],...globals});return exports;}
const parser=load('lib/explore-query-intent.ts');
const helpers=load('lib/explore-search-suggestions.ts',{'@/lib/explore-query-intent':parser});
const metrics=load('lib/explore-search-metrics.ts');
const classification=load('lib/explore-search-rpc.ts');
test('suggestions retain meaningful styles, obey explicit category, cap metadata and do not invent business rows',()=>{
 const french=helpers.mergeExploreSearchSuggestions([],helpers.normalizeExploreSuggestionRequest({query:'Fre',category:'Nails'}));
 assert.equal(french[0].kind,'idea');assert.equal(french[0].query,'French nail design');assert.equal(french[0].target,'salons');
 assert.equal(helpers.mergeExploreSearchSuggestions([], {query:'French',category:'Hair'}).length,0);
 assert.equal(helpers.mergeExploreSearchSuggestions([], {query:'anything absent',category:''}).length,0);
 const many=Array.from({length:99},(_,i)=>({id:'salon-'+i,kind:'salon',label:'Nail Salon '+i,detail:'Milwaukee, WI',secret:'ignored'}));
 const rows=helpers.mergeExploreSearchSuggestions(many,{query:'nail',category:'Nails'});
 assert.ok(rows.length<=8);assert.ok(rows.every(row=>!('secret'in row)));
 const normalized=helpers.normalizeExploreSuggestionRequest({query:'a'.repeat(200),location:'Milwaukee, WI',category:'All'});
  assert.equal(normalized.query.length,80);assert.equal(normalized.location,'Milwaukee, WI');assert.equal(normalized.city,'Milwaukee');assert.equal(normalized.state,'WI');assert.equal(normalized.category,'');
});

function api(client){const calls=[];const module=load('app/api/explore/suggestions/route.ts',{'next/server':{NextResponse:class extends Response {static json(body,init){return {body,...init};}}},'@/lib/explore-search-metrics':metrics,'@/lib/explore-search-rpc':classification,'@/lib/explore-search-suggestions':helpers,'@/lib/supabase/server':{createSupabaseServerClient:()=>client?.(calls)}});return{...module,calls};}
function request(q,signal=new AbortController().signal){return {nextUrl:new URL('https://reylumi.com/api/explore/suggestions?'+new URLSearchParams(q)),signal};}
test('typing reads at most one metadata RPC, never a search/feed session or public profile',async()=>{
 const run=api(calls=>({rpc(name,args){calls.push({name,args});return{abortSignal:async()=>({data:[{kind:'salon',id:'salon-a',label:'King Nails',detail:'Milwaukee, WI'}],error:null})};}}));
 const one=await run.GET(request({q:'K'}));assert.equal(one.body.suggestions.length,0);assert.equal(run.calls.length,0);
 const response=await run.GET(request({q:'King',location:'Milwaukee, WI',category:'Nails'}));
  assert.equal(run.calls.length,1);assert.equal(run.calls[0].name,'get_public_explore_search_suggestions_v2');assert.equal(run.calls[0].args.p_limit,8);assert.equal(run.calls[0].args.p_location,'Milwaukee, WI');
 assert.equal(response.body.suggestions[0].query,'King Nails');assert.equal(response.headers['Cache-Control'],'private, no-store');
});
test('postal and unknown regions remain scoped, B metadata is retained and v2 failure never retries an unsafe legacy RPC',async()=>{
 for(const location of ['53218','53222','99999','Unknown place']) {
  const normalized=helpers.normalizeExploreSuggestionRequest({query:'king na',location});
  assert.equal(normalized.location,location);
  const run=api(calls=>({rpc(name,args){calls.push({name,args});return{abortSignal:async()=>({data:null,error:{code:'PGRST202'}})};}}));
  const result=await run.GET(request({q:'king na',location}));
  assert.equal(run.calls.length,1);assert.equal(run.calls[0].name,'get_public_explore_search_suggestions_v2');
  assert.equal(run.calls[0].args.p_location,location);assert.equal(result.body.suggestions.length,0);
 }
 const row=helpers.mergeExploreSearchSuggestions([{kind:'salon',id:'king',label:'King Nails Spa LLC',detail:'Milwaukee, WI',scope:'B',scopeLabel:'Elsewhere in WI',secret:'ignored'}],{query:'king',category:''})[0];
 assert.equal(row.scope,'B');assert.equal(row.scopeLabel,'Elsewhere in WI');assert.equal(row.query,'King Nails Spa LLC');assert.equal(row.location,undefined);assert.equal('secret' in row,false);
 const invalid=helpers.mergeExploreSearchSuggestions([{kind:'salon',id:'king',label:'King',scope:'C',scopeLabel:'Across regions'}],{query:'king',category:''})[0];
 assert.equal(invalid.scope,undefined);assert.equal(invalid.scopeLabel,undefined);
});
test('recognized address prefixes reuse the submitted-search street normalization while unknown text is preserved',async()=>{
 const address='8333 W Appleton Ave Milwaukee WI 53218';
 for(const prefix of ['address ','at address ']) {
  const normalized=helpers.normalizeExploreSuggestionRequest({query:'king',location:prefix+address});
  assert.equal(normalized.location,address);
  const run=api(calls=>({rpc(name,args){calls.push({name,args});return{abortSignal:async()=>({data:[],error:null})};}}));
  await run.GET(request({q:'king',location:prefix+address}));assert.equal(run.calls[0].args.p_location,address);
 }
 assert.equal(helpers.normalizeExploreSuggestionRequest({query:'king',location:'Unknown region text'}).location,'Unknown region text');
});
test('suggestion failure preserves useful static styles and aborted requests return no false suggestions',async()=>{
 const failed=api(()=>({rpc(){return{abortSignal:async()=>({data:null,error:{code:'57014'}})};}}));
 assert.equal((await failed.GET(request({q:'French'}))).body.suggestions[0].kind,'idea');
 const controller=new AbortController();controller.abort();
 const response=await failed.GET(request({q:'French'},controller.signal));assert.equal(response.status,499);
});
