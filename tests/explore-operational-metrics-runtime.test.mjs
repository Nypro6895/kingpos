import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function load(path,deps={},globals={}){
 const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>deps[name],DOMException,...globals});return exports;
}
const parser=load('lib/explore-query-intent.ts');
const classification=load('lib/explore-search-rpc.ts');
const helpers=load('lib/explore-search-suggestions.ts',{'@/lib/explore-query-intent':parser});
const result={results:[{id:'private-id',isReferenceMatch:true,resultGroup:'reference',searchScope:'B'}],error:null,target:'salons',rankingBasis:'unified_indexed_scope',locationSource:'manual',location:'53222',scope:{policy:'fixed',stage:'A'}};
class NextResponse{
 constructor(body,init={}){this.body=body;this.status=init.status??200;this.headers=init.headers;}
 static json(body,init){return new NextResponse(body,init);}
}
function api({search=async()=>result,client,throwLogger=false,throwFactories=false}={}){
 const logs=[],timers=new Map();let timerId=0,time=0;
 const globals={URLSearchParams,AbortController,performance:{now:()=>++time},setTimeout:fn=>{timers.set(++timerId,fn);return timerId;},clearTimeout:id=>timers.delete(id),console:{info:text=>{if(throwLogger)throw Error('logger failed');logs.push(JSON.parse(text));}}};
 const metrics=load('lib/explore-search-metrics.ts',{},globals);
 if(throwFactories){metrics.exploreSearchMetric=()=>{throw Error('search metric failed')};metrics.exploreSuggestionMetric=()=>{throw Error('suggestion metric failed')};}
 const deps={'next/server':{NextResponse},'@/lib/explore-search':{searchExploreSalons:search},'@/lib/explore-search-metrics':metrics,'@/lib/explore-search-rpc':classification,'@/lib/explore-query-intent':parser,'@/lib/explore-search-suggestions':helpers,'@/lib/supabase/server':{createSupabaseServerClient:()=>client}};
 return {search:load('app/api/explore/search/route.ts',deps,globals),suggestions:load('app/api/explore/suggestions/route.ts',deps,globals),logs,timers};
}
function request(body={},signal=new AbortController().signal){return {text:async()=>JSON.stringify(body),signal};}
function suggestionRequest(q='French',signal=new AbortController().signal){return {nextUrl:new URL('https://fixture.test/suggestions?'+new URLSearchParams({q,location:'53222'})),signal};}
function noPrivateValues(logs){
 const text=JSON.stringify(logs);for(const value of ['private-id','private phrase','53222','43.12345','-88.54321','secret error'])assert(!text.includes(value),value);
}

test('search request emits one private-safe record with stage timings while preserving its response',async()=>{
 let received;const run=api({search:async(input,options)=>{received=input;options.onTiming('queryRouting',2);options.onTiming('searchRpc',4);options.onTiming('enrichment',3);return result;}});
 const response=await run.search.POST(request({query:'private phrase',latitude:43.12345,longitude:-88.54321,location:'53222'}));
 assert.equal(response.body,result);assert.equal(received.query,'private phrase');assert.equal(run.logs.length,1);
 const log=run.logs[0];assert.equal(log.resultRole,'reference_only');assert.equal(log.outcome,'matches');assert.equal(log.broaderCount,1);assert.equal(log.queryRoutingMs,2);assert.equal(log.searchRpcMs,4);assert.equal(log.enrichmentMs,3);noPrivateValues(run.logs);
 const failed=api({throwLogger:true});assert.equal((await failed.search.POST(request())).body,result);
});

test('search lifecycle records caller abort, invalid input and escaped service errors distinctly and once',async()=>{
 const controller=new AbortController();controller.abort();
 const early=api({search:async()=>{throw Error('must not run')}});assert.equal((await early.search.POST(request({},controller.signal))).status,499);assert.equal(early.logs[0].outcome,'cancelled');assert.equal(early.logs.length,1);
 const lateController=new AbortController();const late=api({search:async()=>{lateController.abort();return result;}});assert.equal((await late.search.POST(request({},lateController.signal))).status,499);assert.equal(late.logs[0].outcome,'cancelled');assert.equal(late.logs.length,1);
 const invalid=api();assert.equal((await invalid.search.POST({signal:new AbortController().signal,text:async()=>'{secret error'})).status,400);assert.equal(invalid.logs[0].outcome,'invalid');assert.equal(invalid.logs.length,1);
 const escaped=api({search:async()=>{throw TypeError('Failed to fetch secret error')}});assert.equal((await escaped.search.POST(request())).status,400);assert.equal(escaped.logs[0].outcome,'network');assert.equal(escaped.logs.length,1);
 for(const kind of ['query','cursor','network','timeout']){
  const returned=api({search:async()=>({...result,error:'secret error',errorKind:kind,results:[]})});await returned.search.POST(request());assert.equal(returned.logs[0].outcome,kind);assert.equal(returned.logs.length,1);noPrivateValues(returned.logs);
 }
 noPrivateValues([...early.logs,...late.logs,...invalid.logs,...escaped.logs]);
});

test('throwing metric factories cannot override successful, cancelled or fallback responses or cause extra requests',async()=>{
 let searchCalls=0,rpcCalls=0;
 const success=api({throwFactories:true,search:async()=>{searchCalls++;return result;}});
 assert.equal((await success.search.POST(request())).body,result);assert.equal(searchCalls,1);assert.equal(success.logs.length,0);
 const controller=new AbortController();controller.abort();
 assert.equal((await success.search.POST(request({},controller.signal))).status,499);assert.equal(searchCalls,1);
 const fallback=api({throwFactories:true});assert.equal((await fallback.suggestions.GET(suggestionRequest())).body.suggestions[0].kind,'idea');assert.equal(fallback.logs.length,0);
 const metadata=api({throwFactories:true,client:{rpc(){rpcCalls++;return{abortSignal:async()=>({data:[],error:null})};}}});
 assert.equal((await metadata.suggestions.GET(suggestionRequest())).body.suggestions[0].kind,'idea');assert.equal(rpcCalls,1);
 assert.equal((await metadata.suggestions.GET(suggestionRequest('French',controller.signal))).status,499);assert.equal(rpcCalls,1);assert.equal(metadata.logs.length,0);
});

test('suggestion metrics distinguish successful empty, static fallback, missing migration and database timeout',async()=>{
 for(const [reply,outcome,fallback] of [[{data:[],error:null},'complete',false],[{data:null,error:{code:'PGRST202',message:'secret error'}},'unavailable',true],[{data:null,error:{code:'57014',message:'secret error'}},'timeout',true]]){
  const run=api({client:{rpc:()=>({abortSignal:async()=>reply})}});const response=await run.suggestions.GET(suggestionRequest());assert.equal(response.body.suggestions[0].kind,'idea');assert.equal(run.logs.length,1);assert.equal(run.logs[0].outcome,outcome);assert.equal(run.logs[0].staticFallback,fallback);assert.equal(run.timers.size,0);noPrivateValues(run.logs);
 }
 const unavailable=api();await unavailable.suggestions.GET(suggestionRequest());assert.equal(unavailable.logs[0].outcome,'unavailable');assert.equal(unavailable.logs[0].staticFallback,true);
 const empty=api({client:{rpc:()=>({abortSignal:async()=>({data:[],error:null})})}});await empty.suggestions.GET(suggestionRequest('private phrase'));assert.equal(empty.logs[0].outcome,'complete');assert.equal(empty.logs[0].suggestionCount,0);
 const short=api();await short.suggestions.GET(suggestionRequest('k'));assert.equal(short.logs[0].outcome,'short_query');assert.equal(short.logs.length,1);
 const loggingFailure=api({throwLogger:true});assert.equal((await loggingFailure.suggestions.GET(suggestionRequest())).body.suggestions[0].kind,'idea');
});

test('suggestion caller cancellation and its deadline produce different metrics and release all resources',async()=>{
 const pendingClient={rpc:()=>({abortSignal:signal=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('secret error','AbortError')),{once:true}))})};
 const deadline=api({client:pendingClient});const waiting=deadline.suggestions.GET(suggestionRequest());assert.equal(deadline.timers.size,1);[...deadline.timers.values()][0]();const fallback=await waiting;
 assert.equal(fallback.body.suggestions[0].kind,'idea');assert.equal(deadline.logs[0].outcome,'timeout');assert.equal(deadline.logs[0].staticFallback,true);assert.equal(deadline.logs.length,1);assert.equal(deadline.timers.size,0);
 const caller=api({client:pendingClient}),controller=new AbortController();const cancelled=caller.suggestions.GET(suggestionRequest('French',controller.signal));controller.abort();assert.equal((await cancelled).status,499);assert.equal(caller.logs[0].outcome,'cancelled');assert.equal(caller.logs.length,1);assert.equal(caller.timers.size,0);
 noPrivateValues([...deadline.logs,...caller.logs]);
});

function service({rpcError,routeError,onEnrichError=false}={}){
 const calls=[],timings=[],warnings=[];let clock=0;
 const raw={data:{searchVersion:3,rows:[],hasMore:false,rankingBasis:'unified_indexed_scope'},error:rpcError??null};
 const client={rpc(name,args){calls.push([name,args]);const promise=Promise.resolve(raw);promise.abortSignal=()=>promise;return promise;}};
 const router={resolveExploreQueryRouting:async input=>{calls.push(['routing']);if(routeError)throw routeError;return {query:input.query??'',contentQuery:input.query??'',displayQuery:input.query??'',queryKind:'name',category:'Nails',location:'WI',locationOrigin:'manual',locationSource:'manual',locationPriority:true,scopePolicy:'fixed',latitude:null,longitude:null};}};
 const deps={'server-only':{},'@/lib/explore-search-rpc':load('lib/explore-search-rpc.ts',{}, {console:{warn:(...args)=>warnings.push(args)}}),'@/lib/explore-query-routing':router,'@/lib/explore-query-intent':parser,
  '@/lib/explore-search-media':{resolveExploreSearchMedia:()=>({})},'@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>{calls.push(['auth']);return null;},createSupabaseServerClient:()=>client,getSupabaseConfig:()=>null},
  '@/lib/explore-decision-signals':{EMPTY_EXPLORE_DECISION_SIGNALS:{},getExploreDecisionSignalsBySalonId:async()=>{calls.push(['signals']);if(onEnrichError)throw Error('secret error');return new Map();}},
  '@/lib/explore-salon-logos':{loadPublicSalonLogoPaths:async()=>{calls.push(['logos']);return new Map();}},'@/lib/salon-operating-status':{getPublicSalonOperatingStatusesBySalonId:async()=>{calls.push(['operating']);return new Map();},operatingStatusFromMap:()=>({})},'@/lib/salon-profile':{getSalonProfileMediaUrl:()=>null},'@/lib/current-context':{}};
 const module=load('lib/explore-search.ts',deps,{performance:{now:()=>++clock},console:{warn:(...args)=>warnings.push(args)}});
 return {search:module.searchExploreSalons,calls,timings,warnings,observe:(phase,value)=>timings.push([phase,value])};
}

test('optional service instrumentation preserves identical results, RPC arguments and await order, including throwing observers',async()=>{
 const baseline=service(),observed=service(),failedObserver=service();const input={query:'private phrase'};
 const before=await baseline.search(input);const after=await observed.search(input,{onTiming:observed.observe});const ignored=await failedObserver.search(input,{onTiming(){throw Error('recorder failed')}});
 assert.equal(JSON.stringify(after),JSON.stringify(before));assert.equal(JSON.stringify(ignored),JSON.stringify(before));assert.equal(JSON.stringify(observed.calls),JSON.stringify(baseline.calls));assert.equal(JSON.stringify(failedObserver.calls),JSON.stringify(baseline.calls));
 assert.deepEqual(observed.timings.map(x=>x[0]),['queryRouting','searchRpc','enrichment']);assert(observed.timings.every(x=>Number.isFinite(x[1])&&x[1]>=0));
 const continuation=service();await continuation.search({...input,cursor:{version:3,session:'private-id',after:2}},{onTiming:continuation.observe});assert.deepEqual(continuation.timings.map(x=>x[0]),['searchRpc','enrichment']);
});

test('service phase timings survive routing/RPC/enrichment failures without logging error payloads',async()=>{
 for(const [options,expected] of [[{routeError:Error('secret error')},['queryRouting']],[{rpcError:{code:'XX000',message:'secret error',details:'private phrase'}},['queryRouting','searchRpc']],[{onEnrichError:true},['queryRouting','searchRpc','enrichment']]]){
  const run=service(options),response=await run.search({query:'private phrase'},{onTiming:run.observe});assert(response.error);assert.deepEqual(run.timings.map(x=>x[0]),expected);noPrivateValues(run.warnings);
 }
});
