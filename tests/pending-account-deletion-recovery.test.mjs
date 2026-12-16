import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
function load(file,deps={}){
 const exports={};const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(js,{exports,Buffer,URL,URLSearchParams,Request,Response,Headers,AbortSignal,AbortController,FormData,TextDecoder,TextEncoder,Uint8Array,setTimeout,clearTimeout,process:{env:{NODE_ENV:'production'}},require:name=>{if(name.startsWith('node:'))return require(name);assert.ok(Object.hasOwn(deps,name),'Unexpected boundary '+name);return deps[name];}});return exports;
}
class Rejected extends Error{}
class Unavailable extends Error{constructor(){super('Authentication temporarily unavailable');this.status=503;}}
const oldToken='10000000-0000-4000-8000-000000000001',ownToken='10000000-0000-4000-8000-000000000002';
const recovery={status:'pending_deletion',scheduledFor:'2099-12-12T10:00:00.000Z',receiptToken:ownToken};
function contextFixture(options={}){
 const calls=[];let n=0;
 const client={auth:{getUser:async token=>{calls.push(['provider',token]);return options.identity??{data:{user:{id:'provider-verified-own-user'}},error:null};}},rpc:async(name,args)=>{calls.push(['rpc',name,args]);n++;return options.responses?.[n-1]??{data:recovery,error:null};}};
 const api=load('lib/pending-account-deletion-recovery.ts',{'server-only':{},'@/lib/supabase/server':{getAccessTokenFromRequest:async()=>options.token===undefined?'current-cookie-jwt':options.token,createUserScopedSupabaseServerClient:token=>{calls.push(['user-scoped-client',token]);return client;},validateSupabaseAppSession:async token=>{calls.push(['general-gate',token]);if(options.generalError)throw options.generalError;return options.generalAllowed??false;}},'@/lib/supabase/auth-rest':{AuthAvailabilityError:Unavailable,assertAuthAvailable:(error)=>{if(error)throw new Unavailable();}},'@/lib/supabase/auth-rejection':{AuthRejectionError:Rejected}});
 return{api,calls};
}
test('own recovery verifies explicit provider token then independent RPC authority; unknowns never become a permitted identity',async()=>{
 const own=contextFixture();assert.equal((await own.api.readPendingAccountDeletionRecovery('explicit-jwt')).recovery.receiptToken,ownToken);assert.equal(own.calls[0][1],'explicit-jwt');assert.equal(own.calls[1][0],'provider');assert.equal(own.calls[2][1],'get_pending_account_deletion_recovery');
 const absent=contextFixture({token:null});assert.equal(await absent.api.readPendingAccountDeletionRecovery(),null);assert.equal(absent.calls.length,0);
 const rejected=contextFixture({identity:{data:{user:null},error:{status:401}}});assert.equal(await rejected.api.readPendingAccountDeletionRecovery(),null);assert.equal(rejected.calls.some(row=>row[0]==='rpc'),false);
 const unavailable=contextFixture({identity:{data:{user:null},error:{status:503}}});await assert.rejects(()=>unavailable.api.readPendingAccountDeletionRecovery(),Unavailable);
 const denied=contextFixture({responses:[{data:null,error:{code:'42501'}}]});assert.equal(await denied.api.readPendingAccountDeletionRecovery(),null);
 const malformed=contextFixture({responses:[{data:{...recovery,receiptToken:'not-a-capability'},error:null}]});await assert.rejects(()=>malformed.api.readPendingAccountDeletionRecovery(),Unavailable);
});
test('cancellation rechecks authority at write, accepts no target user, and cannot mask a due/worker race',async()=>{
 const valid=contextFixture({responses:[{data:recovery,error:null},{data:{ok:true,status:'active'},error:null}]});assert.equal(await valid.api.cancelPendingAccountDeletionRecovery(),true);const writes=valid.calls.filter(row=>row[0]==='rpc');assert.deepEqual(writes.map(row=>row[1]),['get_pending_account_deletion_recovery','cancel_account_deletion']);assert.equal(writes.every(row=>row[2]===undefined),true);
 const race=contextFixture({responses:[{data:recovery,error:null},{data:null,error:{code:'42501'}}]});assert.equal(await race.api.cancelPendingAccountDeletionRecovery(),false);
 const unknown=contextFixture({responses:[{data:recovery,error:null},{data:null,error:{code:'08006'}}]});await assert.rejects(()=>unknown.api.cancelPendingAccountDeletionRecovery(),Unavailable);
});
test('saved receipt capability is hidden from a different active actor and is never an auth grant',async()=>{
 const active=contextFixture({generalAllowed:true});assert.equal(await active.api.mayShowSignedOutDeletionReceipt(),false);
 const signedOut=contextFixture({token:null});assert.equal(await signedOut.api.mayShowSignedOutDeletionReceipt(),true);assert.equal(signedOut.calls.length,0);
 const oldRevoked=contextFixture({generalError:new Rejected()});assert.equal(await oldRevoked.api.mayShowSignedOutDeletionReceipt(),true);
 const unknown=contextFixture({generalError:new Unavailable()});await assert.rejects(()=>unknown.api.mayShowSignedOutDeletionReceipt(),Unavailable);
 assert.equal(oldRevoked.calls.some(row=>row[0]==='rpc'),false);
});
function pageFixture({context=null,allowSaved=false,pendingMfa=false,fail=false}={}){
 let savedChecks=0;const api=load('app/(legal)/account-deletion/recovery/page.tsx',{'react/jsx-runtime':{jsx:(type,props)=>({type,props})},'next/server':{connection:async()=>{}},'next/headers':{cookies:async()=>({get:name=>name==='receipt'?{value:oldToken}:undefined,has:name=>name==='mfa'&&pendingMfa})},'@/app/account-deletion/recovery/recovery-panel':{AccountDeletionRecoveryPanel:'actual-view-boundary'},'@/lib/supabase/server':{PENDING_MFA_ACCESS_TOKEN_COOKIE:'mfa'},'@/lib/pending-account-deletion-recovery':{ACCOUNT_DELETION_RECEIPT_COOKIE:'receipt',isDeletionReceiptToken:value=>value===oldToken,readPendingAccountDeletionRecovery:async()=>context,mayShowSignedOutDeletionReceipt:async()=>{savedChecks++;if(fail)throw new Unavailable();return allowSaved;}}});return{run:api.default,checks:()=>savedChecks};
}
test('actor-switch page never labels a saved old receipt as the new account; own pending data wins',async()=>{
 const activeOther=pageFixture();const activeView=await activeOther.run();assert.equal(activeView.props.recovery,null);assert.equal(activeView.props.savedReceiptToken,null);
 const pendingOther=pageFixture({context:{recovery},allowSaved:true});const ownView=await pendingOther.run();assert.equal(ownView.props.recovery.receiptToken,ownToken);assert.equal(ownView.props.savedReceiptToken,null);assert.equal(pendingOther.checks(),0);
 const signedOut=pageFixture({allowSaved:true});assert.equal((await signedOut.run()).props.savedReceiptToken,oldToken);
 const pendingMfa=pageFixture({allowSaved:true,pendingMfa:true});assert.equal((await pendingMfa.run()).props.savedReceiptToken,null);assert.equal(pendingMfa.checks(),0);
 const unknown=pageFixture({allowSaved:true,fail:true});const unavailableView=await unknown.run();assert.equal(unavailableView.props.savedReceiptToken,null);assert.equal(unavailableView.props.unavailable,true);
});
test('hosted cancellation rejects cross-origin, extra targets, malformed bodies and denials before any success cookie',async()=>{
 const origin=load('lib/request-origin.ts'),body=load('lib/request-body.ts');let cancels=0,clears=0,allowed=true;
 const api=load('app/api/account-deletion/recovery/route.ts',{'@/lib/request-origin':origin,'@/lib/request-body':body,'next/headers':{cookies:async()=>({set:(name,value,options)=>{clears++;assert.equal(name,'receipt');assert.equal(value,'');assert.equal(options.path,'/account-deletion/recovery');assert.equal(options.httpOnly,true);assert.equal(options.maxAge,0);}})},'@/lib/pending-account-deletion-recovery':{ACCOUNT_DELETION_RECEIPT_COOKIE:'receipt',ACCOUNT_DELETION_RECOVERY_PATH:'/account-deletion/recovery',cancelPendingAccountDeletionRecovery:async()=>{cancels++;return allowed;}}});
 const request=(value,source='https://fixture.invalid')=>new Request('https://fixture.invalid/api/account-deletion/recovery',{method:'POST',headers:{origin:source,'content-type':'application/json'},body:JSON.stringify(value)});
 for(const [value,source]of [[{action:'cancel'},'https://other.invalid'],[{action:'cancel',userId:'foreign'},'https://fixture.invalid'],[{action:'other'},'https://fixture.invalid']]){const response=await api.POST(request(value,source));assert.ok([400,403].includes(response.status));assert.match(response.headers.get('cache-control'),/no-store/);}assert.equal(cancels,0);assert.equal(clears,0);
 allowed=false;assert.equal((await api.POST(request({action:'cancel'}))).status,403);assert.equal(clears,0);
 allowed=true;const success=await api.POST(request({action:'cancel'}));assert.equal(success.status,200);assert.equal((await success.json()).cancelled,true);assert.equal(clears,1);assert.equal(success.headers.get('referrer-policy'),'no-referrer');
});
test('post-auth fallback returns only the hosted recovery destination after its own authority succeeds',async()=>{
 const failure=new Rejected();let eligible=false,lookups=0;
 const api=load('lib/post-auth-routing.ts',{'server-only':{},'next/headers':{cookies:async()=>({get:()=>undefined})},'@/lib/current-context':{SELECTED_WORKSPACE_COOKIE:'workspace',getCurrentBusinessContext:async()=>{throw failure;}},'@/lib/auth-routing':{PERSONAL_HOME_PATH:'/explore',resolvePostAuthRoute:()=>{throw Error('No general workspace may be resolved');},sanitizeAuthReturnPath:value=>value},'@/lib/pending-account-deletion-recovery':{ACCOUNT_DELETION_RECOVERY_PATH:'/account-deletion/recovery',readPendingAccountDeletionRecovery:async token=>{assert.equal(token,'provider-token');lookups++;return eligible?{recovery}:null;}}});
 await assert.rejects(()=>api.getPostAuthWorkspaceNavigation({accessToken:'provider-token'}),error=>error===failure);eligible=true;const result=await api.getPostAuthWorkspaceNavigation({accessToken:'provider-token',requestedPath:'/foreign-salon'});assert.equal(result.redirectTo,'/account-deletion/recovery');assert.equal(result.workspace,null);assert.equal(lookups,2);
});

test('the installed app keeps pending account recovery on the original HTTPS identity boundary',()=>{
 const review=JSON.parse(fs.readFileSync('lib/app-local-online-routes.json','utf8'));
 const groups=review.groups.filter(group=>group.routes.includes('/account-deletion/recovery'));
 assert.equal(groups.length,1);
 assert(groups[0].routes.includes('/account-recovery'));
 assert(groups[0].routes.includes('/login'));
});
