import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const salon='00000000-0000-4000-8000-000000000001',scope='v3:'+'a'.repeat(64);
const bundled=await build({entryPoints:['app/api/staff/customer-contact-policy/route.ts'],bundle:true,platform:'node',format:'esm',write:false,alias:{'@':process.cwd()},plugins:[{name:'identity-db-boundary',setup(b){
 b.onResolve({filter:/staff-portal-identity$/},()=>({path:'identity',namespace:'fixture'}));b.onResolve({filter:/experience-context$/},()=>({path:'scope',namespace:'fixture'}));b.onResolve({filter:/supabase\/server$/},()=>({path:'db',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='identity'?'export const getStaffPortalIdentity=async()=>globalThis.policyFixture.identity;':path==='scope'?'export const getExperienceContext=context=>context;':'export const createAuthenticatedSupabaseServerClient=async()=>globalThis.policyFixture.unavailable?null:{rpc:async(name,args)=>{globalThis.policyFixture.calls.push({name,args});return globalThis.policyFixture.result;}};'}));
}}]});
const {GET}=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const reset=()=>globalThis.policyFixture={identity:{context:{user:{id:'user'},currentSalon:{id:salon},scope},staff:{id:'staff'}},result:{data:{visible:true,revision:1},error:null},calls:[]};
const request=(extra={})=>new Request('https://reylumi.com/api/staff/customer-contact-policy?'+new URLSearchParams({salonId:salon,expectedScope:scope,...extra}));
test('actual policy route requires exact current Staff identity/salon/scope and fails closed without contact data',async()=>{
 const f=reset();let response=await GET(request());assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);assert.deepEqual(await response.json(),{salonId:salon,scope,visible:true,revision:1});assert.deepEqual(f.calls,[{name:'salon_staff_customer_contacts',args:{p_salon:salon}}]);
 f.result.data={visible:false,revision:2};assert.deepEqual(await (await GET(request())).json(),{salonId:salon,scope,visible:false,revision:2});
 const count=f.calls.length;assert.equal((await GET(request({salonId:'foreign'}))).status,403);assert.equal((await GET(request({expectedScope:'wrong'}))).status,403);assert.equal(f.calls.length,count);
 f.identity.staff=null;assert.equal((await GET(request())).status,403);f.identity.context.user=null;assert.equal((await GET(request())).status,401);
});
test('policy failures, old backend responses, and repeated query keys never grant a disclosure lease',async()=>{
 const f=reset();f.result={error:{message:'offline'},data:null};assert.equal((await GET(request())).status,503);
 f.result={error:null,data:{visible:true}};assert.equal((await GET(request())).status,503);
 f.unavailable=true;assert.equal((await GET(request())).status,503);
 assert.equal((await GET(new Request(request().url+'&expectedScope='+scope))).status,400);
});
test('native named HTTP read preserves expectedScope as an argument separate from the reserved transport scope',async()=>{
 const built=await build({entryPoints:['lib/app-local-role-http-client.ts'],bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'native-host',setup(b){b.onResolve({filter:/app-local-host$/},()=>({path:'host',namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export const getAppLocalHost=()=>{throw Error("Use injected host")};'}));}}]});
 const {createAppLocalRoleHttpFetch,ROLE_READS}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
 const calls=[];const fetch=createAppLocalRoleHttpFetch({scope:()=>scope,host:()=>({isNative:true,read:async(name,args,options)=>{calls.push({name,args,options});return{scope,data:{status:200,headers:{'content-type':'application/json'},body:JSON.stringify({visible:false,revision:2,scope,salonId:salon})}};}})});
 assert.equal((await (await fetch(request().url)).json()).visible,false);assert.deepEqual(calls,[{name:'http.staff.customer-contact-policy',args:{salonId:salon,expectedScope:scope},options:{scope,signal:undefined}}]);assert.equal(ROLE_READS['http.staff.customer-contact-policy'].cacheable,false);assert.ok(!ROLE_READS['http.staff.customer-contact-policy'].argumentKeys.includes('scope'));
});
