import test from'node:test';import assert from'node:assert/strict';import{build}from'esbuild';import{execFileSync}from'node:child_process';import{readFileSync}from'node:fs';import{createRequire}from'node:module';
const require=createRequire(import.meta.url),id='00000000-0000-4000-8000-000000000001',f=globalThis.publicBookingReadBoundary={calls:[],hold:false,finish:null,signal:null};
const mocks={
 'server-only':'',
 '@/lib/public-booking':`import{getReadAbortSignal,getReadContextToken}from'@/lib/read-context-scope';async function read(input){const f=globalThis.publicBookingReadBoundary;f.calls.push({input,token:getReadContextToken()});f.signal=getReadAbortSignal();if(f.hold)await new Promise(resolve=>{f.finish=resolve;});return[{startAt:'2080-12-16T15:00:00Z'}];}export const loadPublicBookingSlots=read;export const loadPublicBookingAvailabilityHints=read;export const getPublicBookingPageData=async(...args)=>{globalThis.publicBookingReadBoundary.calls.push(args);return{state:'ready'};};`,
 '@/components/experience-page':`export const withExperiencePage=page=>page;`,
 '@/app/book/[salonId]/booking-app-choice':`export const BookingAppChoice=()=>null;`,
 '@/app/book/[salonId]/public-booking-client':`export const PublicBookingClient=()=>null;`,
};
async function load(path,baseline=false){const source=baseline&&process.env.BOOKING_ENTRY_BASELINE_REF?execFileSync('git',['show',process.env.BOOKING_ENTRY_BASELINE_REF+':'+path],{encoding:'utf8'}):readFileSync(path,'utf8');const bundle=await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'public-read-boundaries',setup(api){api.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:process.cwd()}));}}]});const module={exports:{}};new Function('module','exports','require',bundle.outputFiles[0].text)(module,module.exports,require);return module.exports;}
const route=await load('app/api/public-booking/availability/route.ts'),page=await load('app/(app)/book/[salonId]/page.tsx',true);
test('actual public SSR entry opts into metadata-first but preserves exact-slot deep links',async()=>{
 for(const[params,expected]of[[{},{deferAvailability:true,resolveKnownAvailability:false}],[{serviceId:id,staffId:id},{deferAvailability:true,resolveKnownAvailability:true}],[{serviceId:id,staffId:id,startAt:'2080-12-16T15:00:00Z'},{deferAvailability:false,resolveKnownAvailability:true}]]){
  f.calls=[];await page.default({params:Promise.resolve({salonId:id}),searchParams:Promise.resolve(params)});assert.deepEqual(f.calls[0][2],expected);
 }
});
const request=signal=>new Request('https://fixture.invalid/api/public-booking/availability',{method:'POST',signal,body:JSON.stringify({kind:'slots',salonId:id,selection:{serviceId:id,date:'2080-12-16'}})});
test('availability has a read-only request-local envelope; closing rejects late replies and aborts its safe-read signal',async()=>{
 Object.assign(f,{calls:[],hold:false,finish:null,signal:null});const pre=new AbortController();pre.abort();assert.equal((await route.POST(request(pre.signal))).status,499);assert.equal(f.calls.length,0);
 const controller=new AbortController();f.hold=true;const pending=route.POST(request(controller.signal));while(!f.finish)await new Promise(resolve=>setImmediate(resolve));
 assert.ok(f.calls[0].token);assert.equal(f.signal.aborted,false);controller.abort();assert.equal(f.signal.aborted,true);f.finish();const response=await pending;assert.equal(response.status,499);assert.equal((await response.text()).includes('2080'),false);
 f.hold=false;const first=f.calls[0].token;assert.equal((await route.POST(request())).status,200);assert.notEqual(f.calls.at(-1).token,first);
});
