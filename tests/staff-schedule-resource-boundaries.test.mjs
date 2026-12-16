import test from'node:test';import assert from'node:assert/strict';import{build}from'esbuild';import{readFileSync}from'node:fs';import{createRequire}from'node:module';
const require=createRequire(import.meta.url),state=globalThis.staffReadBoundary={identity:null,result:null,calls:[],hold:false,finish:null,signal:null},scope='actor:staff:salon',staffId='staff-fixture';
const mocks={
 'server-only':'','next/server':`export const connection=async()=>{};`,'next/headers':`export const headers=async()=>new Headers();`,
 '@/lib/experience-context':`export const getExperienceContext=context=>({scope:context.scope});`,
 '@/lib/staff-portal-identity':`export const getStaffPortalIdentity=async()=>{globalThis.staffReadBoundary.calls.push('identity');return globalThis.staffReadBoundary.identity;};`,
 '@/lib/staff-appointments':`import{getReadAbortSignal,getReadContextToken}from'@/lib/read-context-scope';export const getCurrentStaffAppointments=async()=>{const f=globalThis.staffReadBoundary;f.calls.push({kind:'appointments',token:getReadContextToken()});f.signal=getReadAbortSignal();if(f.hold)await new Promise(resolve=>{f.finish=resolve;});return f.result;};`,
 '@/lib/staff-workdays':`export const getTodaysStaffWorkday=async()=>{throw Error('not used');};export const getCurrentSalonStaffActivitySummaries=async()=>{throw Error('not used');};`,
 '@/lib/bounded-get':`export const runReadWithDeadline=read=>read;`,
 '@/lib/experience-live-resource-server':`export const createLiveResourceSnapshot=value=>value;export const liveResourceResponse=(_,value)=>Response.json(value,{headers:{'Cache-Control':'private, no-store'}});`,
};
const bundle=await build({stdin:{contents:readFileSync('app/api/experience/staff/route.ts','utf8'),resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'staff-resource-boundaries',setup(api){api.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:process.cwd()}));}}]});
const module={exports:{}};new Function('module','exports','require',bundle.outputFiles[0].text)(module,module.exports,require);
function reset(){Object.assign(state,{identity:{context:{scope,user:{id:'actor'},currentSalon:{id:'salon'}},staff:{id:staffId}},result:{context:{scope},staff:{id:staffId},appointments:[{id:'private-schedule-row'}]},calls:[],hold:false,finish:null,signal:null});}
const request=(query=`scope=${scope}&staffId=${staffId}`,signal)=>new Request(`https://fixture.invalid/api/experience/staff?${query}`,{signal});
test('Staff schedule resource retains fresh actor, assignment and exact scope fences',async()=>{
 reset();assert.equal((await module.exports.GET(request())).status,200);
 reset();state.identity.context.user=null;assert.equal((await module.exports.GET(request())).status,401);assert.equal(state.calls.length,1);
 reset();state.identity.staff=null;assert.equal((await module.exports.GET(request())).status,403);
 reset();assert.equal((await module.exports.GET(request(`scope=other&staffId=${staffId}`))).status,409);assert.equal(state.calls.length,1);
 reset();state.result.context.scope='other';const stale=await module.exports.GET(request());assert.equal(stale.status,409);assert.equal((await stale.text()).includes('private-schedule-row'),false);
 reset();state.result.staff.id='other-staff';assert.equal((await module.exports.GET(request())).status,409);
});
test('Staff schedule closes abandoned safe reads without releasing a late private payload; new read has an independent envelope',async()=>{
 reset();const pre=new AbortController();pre.abort();assert.equal((await module.exports.GET(request(undefined,pre.signal))).status,499);assert.equal(state.calls.length,0);
 reset();state.hold=true;const controller=new AbortController(),pending=module.exports.GET(request(undefined,controller.signal));while(!state.finish)await new Promise(resolve=>setImmediate(resolve));
 const token=state.calls.find(call=>call.kind==='appointments').token;assert.ok(token);assert.equal(state.signal.aborted,false);controller.abort();assert.equal(state.signal.aborted,true);state.finish();const response=await pending;assert.equal(response.status,499);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal((await response.text()).includes('private-schedule-row'),false);
 reset();assert.equal((await module.exports.GET(request())).status,200);assert.notEqual(state.calls.find(call=>call.kind==='appointments').token,token);
});
