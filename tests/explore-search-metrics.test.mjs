import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
const exports={};vm.runInNewContext(ts.transpileModule(readFileSync('lib/explore-search-metrics.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports});
const metric=exports.exploreSearchMetric;
test('operational search metrics distinguish real empty, content delegation, location and failure without private values',()=>{
 const input={query:'private phrase',latitude:43.123456,longitude:-87.654321,sort:'trusted',cursor:{id:'private-id'}};
 const base={results:[],target:'salons',hasMore:false,location:'My home',locationSource:'gps',scope:{policy:'fixed',stage:'A'},error:null};
 assert.equal(metric(input,base,234.4).outcome,'empty');
 assert.equal(metric(input,{...base,error:'timeout',errorKind:'timeout'},1).outcome,'timeout');
 assert.equal(metric(input,{...base,target:'posts'},1).outcome,'content_search');
 assert.equal(metric(input,{...base,requiresGps:true},1).outcome,'needs_location');
 const value=metric(input,{...base,results:[{id:'private-id'}],appliedSort:'relevance'},234.4);
 assert.equal(value.outcome,'matches');assert.equal(value.durationMs,234);assert.equal(value.continuation,true);assert.equal(value.requestedSort,'trusted');
 const text=JSON.stringify(value);for(const secret of ['private phrase','private-id','My home','43.123456','87.654321'])assert.ok(!text.includes(secret));
 assert.equal(metric({sort:'raw malicious sort'},{...base,locationSource:'raw-location'},Infinity).durationMs,0);
});

test('metrics retain matches outcome while exposing truthful row roles, scope counts and the unified ranking basis',()=>{
 const input={sort:'newest',hydrateIds:['private-id']};
 const base={results:[{isPrimaryMatch:true,searchScope:'A'},{isReferenceMatch:true,resultGroup:'reference',searchScope:'B'},{isReferenceMatch:true,searchScope:'C'},{isPrimaryMatch:true,searchScope:'exact'}],rankingBasis:'unified_indexed_scope',locationSource:'workspace',appliedSort:'newest'};
 const value=metric(input,base,12,{timings:{queryRouting:NaN,searchRpc:11.8,enrichment:Infinity}});
 assert.equal(value.outcome,'matches');assert.equal(value.resultRole,'mixed');assert.equal(value.operation,'hydrate');
 assert.equal(value.rankingBasis,'unified_indexed_scope');assert.equal(value.requestedSort,'newest');assert.equal(value.appliedSort,'newest');assert.equal(value.locationSource,'workspace');
 for(const field of ['areaCount','broaderCount','otherAreaCount','exactScopeCount'])assert.equal(value[field],1);
 assert.equal(value.primaryCount,2);assert.equal(value.referenceCount,2);assert.equal(value.queryRoutingMs,0);assert.equal(value.searchRpcMs,12);assert.equal(value.enrichmentMs,0);
 assert.equal(metric({}, {...base,results:[{isReferenceMatch:true,resultGroup:'reference'}]},1).resultRole,'reference_only');
 assert.equal(metric({}, {...base,results:[{isPrimaryMatch:true}]},1).resultRole,'primary');
 assert.equal(metric({},null,1,{outcome:'cancelled'}).outcome,'cancelled');
});

test('every operational dimension is allowlisted or bounded, including malformed error values and suggestion failures',()=>{
 const privateValue='private/raw query 4145550123 53222 -88.12345';
 const value=metric({query:privateValue,sort:privateValue},{results:Array.from({length:120},()=>({id:privateValue,isReferenceMatch:true,searchScope:'B'})),errorKind:privateValue,locationSource:privateValue,rankingBasis:privateValue,scope:{stage:privateValue}},9e20,{timings:{searchRpc:9e20}});
 assert.equal(value.outcome,'query');assert.equal(value.rankingBasis,'unknown');assert.equal(value.resultCount,100);assert.equal(value.broaderCount,100);assert.equal(value.durationMs,3600000);assert(!JSON.stringify(value).includes(privateValue));
 const suggestion=exports.exploreSuggestionMetric({query:privateValue,location:privateValue,category:privateValue},Infinity,{outcome:privateValue,staticFallback:true,suggestions:Array.from({length:40},()=>({kind:'salon',scope:'B',label:privateValue}))});
 assert.equal(suggestion.outcome,'query');assert.equal(suggestion.durationMs,0);assert.equal(suggestion.suggestionCount,8);assert.equal(suggestion.salonCount,5);assert.equal(suggestion.broaderCount,5);assert(!JSON.stringify(suggestion).includes(privateValue));
 const failedLogger={};vm.runInNewContext(ts.transpileModule(readFileSync('lib/explore-search-metrics.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:failedLogger,console:{info(){throw Error('log unavailable')}}});
 assert.doesNotThrow(()=>failedLogger.emitExploreMetric(value));
});
