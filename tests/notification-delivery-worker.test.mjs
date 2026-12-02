import assert from'node:assert/strict';import test from'node:test';import{build}from'esbuild';
test('in-app Daily maintenance works with Apple disabled; local QA disables all dispatch and database jobs',async()=>{
 const out=await build({entryPoints:['lib/notification-delivery.ts'],bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'isolated-provider',setup(build){
 build.onResolve({filter:/^(server-only|@supabase\/supabase-js|.*apns-provider)$/},a=>({path:a.path,namespace:'fixture'}));
 build.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'js',contents:path==='server-only'?'':path.includes('supabase')?`export function createClient(){return{rpc:async(name,args)=>{globalThis.notificationWorkerCalls.push({name,args});return{data:0,error:null}}}}`:`export const apnsConfiguration=()=>null;export const sendApns=()=>{throw Error('A real provider must never be used')};`}));
 }}]});
 const{dispatchNotificationDeliveries}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
 const prior={url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY,disabled:process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH};globalThis.notificationWorkerCalls=[];
 try{process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='fixture-not-a-secret';delete process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH;
 assert.deepEqual(await dispatchNotificationDeliveries(),{configured:false,processed:0,accepted:0});assert.deepEqual(globalThis.notificationWorkerCalls,[{name:'notification_enqueue_daily_changes',args:{p_limit:100}}]);
 process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH='1';globalThis.notificationWorkerCalls=[];assert.equal((await dispatchNotificationDeliveries()).disabled,true);assert.deepEqual(globalThis.notificationWorkerCalls,[]);
 }finally{for(const[k,v]of Object.entries({NEXT_PUBLIC_SUPABASE_URL:prior.url,SUPABASE_SERVICE_ROLE_KEY:prior.key,KINGPOS_DISABLE_BACKGROUND_DISPATCH:prior.disabled})){if(v===undefined)delete process.env[k];else process.env[k]=v;}delete globalThis.notificationWorkerCalls;}
});
