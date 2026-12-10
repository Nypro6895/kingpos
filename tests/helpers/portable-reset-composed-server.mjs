import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {randomUUID,createHash} from 'node:crypto';
import {build} from 'esbuild';
import ts from 'typescript';
import {workstationBrowserServer} from './portable-workstation-browser.mjs';
const require=createRequire(import.meta.url);

const selectedNames=['cookieOptions','normalizePortableCapabilities','normalizePortableSession','normalizePortableString','readString','readPortableReturnTo','readPortablePosCookieSession','getRememberedPortablePosAccessId','signInPortablePosAction','forgetPortablePosAccessIdAction','getCurrentPortablePosSession','admittedPortableSession'];
function selectedAuth(){
 const file='app/pos/portable/actions.ts',source=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
 const declarations=source.statements.filter(node=>ts.isFunctionDeclaration(node)&&selectedNames.includes(node.name?.text));
 if(declarations.length!==selectedNames.length)throw Error('Actual Portable auth source changed; review selected bindings.');
 const constants=source.statements.filter(node=>ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>/^PORTABLE_POS_.*COOKIE$/.test(d.name.getText(source))));
 return `import {randomUUID} from 'node:crypto';import {PORTABLE_SESSION_UPGRADE_MESSAGE,supportsPortableSessionProtocol} from '@/lib/portable-session-protocol';import {cookies,headers} from 'next/headers';import {redirect} from 'next/navigation';import {createSupabaseServerClient} from '@/lib/supabase/server';import {PORTABLE_POS_CAPABILITIES,DEFAULT_PORTABLE_POS_CAPABILITIES} from '@/lib/pos-portable-capabilities';const getPortableSalonLogoUrlFromPayload=()=>null;${constants.map(n=>n.getText(source)).join('\n')}\n${declarations.map(n=>n.getText(source)).join('\n')}`;
}
const browserActions=`export async function signInPortablePosAction(previous,form){const result=await fetch('/__composed/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(form.entries()))}).then(r=>r.json());if(result.redirect){window.location.assign(result.redirect);return{error:null}}return result;}
 export async function forgetPortablePosAccessIdAction(){const result=await fetch('/__composed/forget',{method:'POST'}).then(r=>r.json());window.location.assign(result.redirect??'/pos/portable');}
 export async function getCurrentPortablePosSession(){return fetch('/__composed/state',{cache:'no-store'}).then(r=>r.json())}
 export async function authorizePortableOperationRecovery(){return {error:'Recovery approval is outside this reset/login acceptance.'}}`;

/** Composed browser/SQL QA, not a real Next/RSC, native or physical Safari server. */
export async function composedPortableServer(f,{baselineUI=null}={}){
 // The composed auth adapter executes today's actual role admission RPCs.
 await f.db.exec(fs.readFileSync('supabase/migrations/20261209060000_portable_role_transfer.sql','utf8'));
 const seedCreated=await f.manage('create',null,'composed-server-seed','9876');if(seedCreated.error)throw Error(seedCreated.error);
 const seed=await f.openPOS('composed-server-seed','9876');let extension;const requests=[],draftAttempts=[],ownerEvents=[],snapshots=new Map();
 const critical=['app/pos/portable/portable-workspace-state.tsx','app/pos/portable/portable-pair-session-guard.tsx','app/pos/portable/paired-workstation-bridge.tsx','app/pos/portable/portable-workspace-window.tsx','app/pos/single-workspace-window.tsx','app/pos/portable/use-portable-draft.ts','lib/portable-recovery-key.ts'];
 const baselinePlugin={name:'composed-frozen-ui',setup(builder){if(!baselineUI)return;builder.onLoad({filter:/\.(?:tsx?|mjs)$/},({path:filename})=>{const relative=path.relative(process.cwd(),filename).replaceAll('\\','/');if(!critical.includes(relative))return;const content=require('node:child_process').execFileSync('git',['show',baselineUI+':'+relative],{encoding:'utf8',windowsHide:true});return{contents:content,loader:relative.endsWith('tsx')?'tsx':'ts',resolveDir:path.dirname(filename)};});}};
 const routerPlugin={name:'composed-browser-navigation',setup(builder){builder.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'composed-navigation'}));builder.onLoad({filter:/.*/,namespace:'composed-navigation'},()=>({contents:'const router={refresh(){},push(path){location.assign(path)},replace(path){location.replace(path)},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);',loader:'ts'}));}};
 const server=await workstationBrowserServer(f,{modern:true,staffSession:seed,actualUI:true,customerJourney:true,browserEntryPath:'tests/helpers/portable-reset-composed-entry.tsx',browserActionModules:{'app/pos/portable/actions.ts':browserActions,'app/pos/portable-pairs-actions.ts':`export async function managePortablePairAction(salonId,input){return fetch('/__composed/owner/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({salonId,input})}).then(response=>response.json())}`},browserPlugins:[baselinePlugin,routerPlugin],testRoutes:async ctx=>extension?extension(ctx):false});
 try{
 const{fixture,scope,api}=server.testContext;
 const originalClient=fixture.client.bind(fixture);
 fixture.client=()=>{const client=originalClient();return{...client,rpc(name,args){
  const promise=(async()=>{
   if(name==='reward_display')return{data:null,error:null}; // Explicit uninstalled rewards/catalog boundary.
   if(name==='enroll_pos_portable_device'){const result=(await f.sql("select enroll_pos_portable_device($1,$2,$3,$4,$5,$6) as r",[args.p_access_id,args.p_passcode,args.p_device,args.p_secret,args.p_label,args.p_user_agent],'anon'))[0].r;return{data:result,error:null};}
   if(name==='get_pos_portable_access_context'){const result=await client.rpc(name,args);return result.data?{...result,data:{salon_name:'Composed fixture salon',salon_timezone:'America/Chicago',...result.data}}:result;}
   if(name==='get_pos_workspace_draft'){
    const admitted=(await f.sql('select get_portable_device_admission($1,$2) as r',[args.p_key,args.p_signature],'anon'))[0].r;if(!admitted||admitted.deviceId!==args.p_device)return{data:null,error:null};
    let row=(await f.db.query('select d.token from portable_workstations w join pos_live_drafts d on d.id=w.draft_id where w.key_id=$1 and w.authority_retired_at is null order by w.created_at limit 1',[args.p_key])).rows[0];
    if(!row){const key=(await f.db.query('select salon_id from pos_portable_access_keys where id=$1',[args.p_key])).rows[0];const token='composed-draft-'+randomUUID();const d=(await f.db.query('insert into pos_live_drafts(salon_id,token) values($1,$2) returning id,token',[key.salon_id,token])).rows[0];await f.db.query('insert into pos_workspace_drafts(key_id,device_id,draft_id) values($1,$2,$3) on conflict(key_id,device_id) do update set draft_id=excluded.draft_id',[args.p_key,args.p_device,d.id]);row=d;}
    return{data:{token:row.token},error:null};
   }
   return client.rpc(name,args);
  })().catch(error=>({data:null,error}));promise.abortSignal=()=>promise;return promise;
 }};};
 fixture.ownerContext=()=>{const authenticated=scope.getStore()?.ownerAuthenticated;ownerEvents.push({boundary:'context',authenticated});return{user:authenticated?{id:f.id(999)}:null,salonId:f.id(1),accountId:f.id(500),role:'OWNER'};};
 fixture.ownerPermission=async(permission,context)=>{ownerEvents.push({boundary:'permission',permission,salonId:context.salonId});const allowed=scope.getStore()?.ownerAuthenticated&&(await f.sql('select user_has_salon_permission($1,$2) as allowed',[context.salonId,[permission]]))[0].allowed;if(!allowed)throw Error('Owner permission is required.');};
 fixture.ownerTarget=async(salonId,callback,mode)=>{ownerEvents.push({boundary:'settings-target',salonId,mode});return callback();};
 fixture.ownerNotification=async keyId=>{ownerEvents.push({boundary:'notification-capture',keyId});return async()=>ownerEvents.push({boundary:'notification-delivery',keyId});};
 fixture.ownerRevalidate=path=>ownerEvents.push({boundary:'revalidate',path});
 fixture.ownerClient=()=>scope.getStore()?.ownerAuthenticated?{
  from(table){if(table!=='pos_portable_access_keys')throw Error('Unexpected Owner relation.');const filters=new Map();return{select(columns){if(columns!=='id')throw Error('Unexpected Owner selection.');return this;},eq(name,value){if(!['id','salon_id'].includes(name))throw Error('Unexpected Owner filter.');filters.set(name,value);return this;},async maybeSingle(){ownerEvents.push({boundary:'key-ownership',keyId:filters.get('id'),salonId:filters.get('salon_id')});const rows=await f.sql('select id from pos_portable_access_keys where id=$1 and salon_id=$2',[filters.get('id'),filters.get('salon_id')]);return{data:rows[0]??null,error:null};}};},
  rpc(name,args){if(name!=='manage_portable_id')throw Error('Unexpected Owner RPC.');ownerEvents.push({boundary:'rpc',action:args.p_action,keyId:args.p_key,requestId:args.p_request});const promise=(async()=>{try{return{data:(await f.sql('select manage_portable_id($1,$2,$3,$4,$5,$6) as r',[args.p_action,args.p_salon,args.p_key,args.p_access_id,args.p_passcode,args.p_request]))[0].r,error:null};}catch(error){return{data:null,error};}})();promise.abortSignal=signal=>{if(!(signal instanceof AbortSignal))throw Error('Owner RPC requires a deadline signal.');return promise;};return promise;}
 }:null;
 fixture.composedHeaders=()=>scope.getStore()?.headers??new Headers();
 fixture.composedRoleAdmission=(...args)=>api.exports.admitPortablePosRole(...args);
 fixture.composedWorkstationRead=(...args)=>api.exports.getPortableWorkstationSession(...args);
 fixture.composedWorkstationWrite=(...args)=>api.exports.handlePortableWorkstationRequest(...args);
 const dummyNames=['PortableReentryMarker','PortableGlassTheme','SalonIdentityContext','PortableOfflineShell','PortableNativeStorageBoundary','PortablePanels','PortableShellRefresh','PortableWorkspaceTabs','PortableWorkspaceStateProvider','WorkspaceLanguageProvider','WorkspaceText','PortableTouchKeyboard','ReceiptContextProvider','PortableEntry','PortablePosLoginForm'];
 const dummy=dummyNames.map(name=>`export function ${name}(props){return props.children??null}`).join('\n');
 const modules={
  'next/cache':`export const revalidatePath=path=>globalThis.__portableWorkstationFixture.ownerRevalidate(path);`,
  '@/lib/current-context':`export const getCurrentBusinessContext=async()=>globalThis.__portableWorkstationFixture.ownerContext();export const isSalonManageContext=context=>context.role==='OWNER';`,
  '@/lib/permissions':`export const requirePermission=(...args)=>globalThis.__portableWorkstationFixture.ownerPermission(...args);`,
  '@/lib/settings-target-context':`export const withSettingsTarget=(...args)=>globalThis.__portableWorkstationFixture.ownerTarget(...args);`,
  'next/headers':`export const cookies=async()=>globalThis.__portableWorkstationFixture.cookies();export const headers=async()=>globalThis.__portableWorkstationFixture.composedHeaders();`,
  'next/navigation':`export function redirect(to){throw Object.assign(Error('Fixture redirect'),{fixtureRedirect:to})}const clientHook=()=>{throw Error('Client navigation must not execute in the server Layout descriptor fixture')};export const useRouter=clientHook,usePathname=clientHook,useSearchParams=clientHook;`,
  'next/image':`export default function Image(){return null}`,
  'next/server':`export class NextResponse extends Response{constructor(body,init){super(body,init);this.cookies={set:(name,value,options)=>globalThis.__portableWorkstationFixture.cookies().set(name,value,options)}}static json(body,init){const response=new NextResponse(JSON.stringify(body),init);response.headers.set('Content-Type','application/json');return response}}`,
  '@/lib/supabase/server':`export const createSupabaseServerClient=()=>globalThis.__portableWorkstationFixture.client();export const createAuthenticatedSupabaseServerClient=async()=>globalThis.__portableWorkstationFixture.ownerClient();`,
  '@/lib/portable-workstation-server':`export const admitPortablePosRole=(...args)=>globalThis.__portableWorkstationFixture.composedRoleAdmission(...args);export const prepareOwnerConnectionNotification=(...args)=>globalThis.__portableWorkstationFixture.ownerNotification(...args);export const getPortableWorkstationSession=(...args)=>globalThis.__portableWorkstationFixture.composedWorkstationRead(...args);export const handlePortableWorkstationRequest=(...args)=>globalThis.__portableWorkstationFixture.composedWorkstationWrite(...args);`,
  '@/lib/market-payments':`export const marketServiceClient=()=>({from(){return{select(){return this},eq(){return this},async maybeSingle(){return{data:null,error:null}}}}});`,
  '@/lib/reylumi-membership-runtime':`export const reylumiMembershipRuntime=async()=>null;export const membershipPluginActive=()=>false;`,
  '@/lib/receipt-brand-server':`export const loadPortableReceiptBrand=async()=>null;`,
 };
 const authSource=selectedAuth();const result=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`import Layout from '@/app/(app)/pos/portable/layout';import * as auth from '@/app/pos/portable/actions';import * as owner from '@/app/pos/portable-pairs-actions';export{Layout,auth,owner};export {POST as prepareDevice,GET as checkDevice} from '@/app/api/pos/portable/device/route';`},bundle:true,write:false,format:'cjs',platform:'node',external:['react','react/jsx-runtime'],jsx:'automatic',define:{'process.env.KINGPOS_PORTABLE_DRAFT_OUTBOX':'"1"'},plugins:[{name:'composed-actual-server-branches',setup(builder){
  builder.onResolve({filter:/.*/},args=>{
   // This Node build inspects actual Layout elements, not client CSS or hooks.
   // The separate browser build keeps the actual client components and styles.
   if(args.path.endsWith('.css'))return{path:args.path,namespace:'composed-server-style'};
   if(['@/app/pos/portable/portable-session-boundary','@/app/pos/portable/portable-browser-pin-gate'].includes(args.path))return; // Keep the actual authority wrappers, never a shell stub.
   if(args.path==='@/app/pos/portable/actions')return{path:args.path,namespace:'composed-server'};
   if(Object.hasOwn(modules,args.path))return{path:args.path,namespace:'composed-server'};
   if(args.importer.replaceAll('\\','/').endsWith('/pos/portable/layout.tsx')&&(/^@\/components\//.test(args.path)||/^\.\//.test(args.path)||args.path.startsWith('@/app/pos/portable/')))return{path:args.path,namespace:'composed-shell-stub'};
  });
  builder.onLoad({filter:/.*/,namespace:'composed-server'},args=>({contents:args.path==='@/app/pos/portable/actions'?authSource:modules[args.path],loader:'tsx',resolveDir:process.cwd()}));
  builder.onLoad({filter:/.*/,namespace:'composed-server-style'},()=>({contents:'export default {};',loader:'js'}));
  builder.onLoad({filter:/.*/,namespace:'composed-shell-stub'},()=>({contents:dummy+'\nexport default function UnrelatedPanel(){return null}',loader:'tsx',resolveDir:process.cwd()}));
 }}]});
 const compiled={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(compiled,compiled.exports,require);
 const manifests={kind:'composed-browser-sql',frozenLifecycleRevision:baselineUI,actual:['app/pos/settings/portable-pair-settings.tsx','app/pos/portable-pairs-actions.ts','app/(app)/pos/portable/layout.tsx','app/pos/portable/portable-session-boundary.tsx',...critical,'app/pos/portable/portable-entry.tsx','app/pos/portable/portable-login-form.tsx','app/pos/portable/actions.ts (selected actual auth functions)','app/api/pos/portable/device/route.ts','lib/portable-device-preparation.ts','lib/portable-session-lifecycle.ts','lib/portable-session-reentry.ts','lib/portable-session-protocol.ts','app/api/pos/workstation/route.ts','lib/portable-workstation-server.ts','lib/portable-workstation-client.ts'],boundaries:['Next headers/cookies/redirect transport adapter; synthetic Owner session/context plus SQL permission/key ownership checks; external notification/revalidation recorded','actual Layout auth branch executed; unrelated SSR chrome/catalog stubs and client re-mount, not RSC hydration','synthetic owning/auth/catalog tables and no installed rewards display; real PGlite Portable migrations/RPC','unrelated POS draft sync records attempts only; no financial transaction acceptance','Desktop browser engines and separate contexts approximate storage partitioning; not physical Safari/Home Screen/native'],sessionBoundaryHash:createHash('sha256').update(fs.readFileSync('app/pos/portable/portable-session-boundary.tsx')).digest('hex'),hashes:Object.fromEntries(critical.map(file=>[file,createHash('sha256').update(baselineUI?require('node:child_process').execFileSync('git',['show',baselineUI+':'+file],{windowsHide:true}):fs.readFileSync(file)).digest('hex')]))};
 function cookieContext(request){
  const values=new Map((request.headers.cookie??'').split(';').filter(Boolean).map(pair=>{const at=pair.indexOf('=');return[pair.slice(0,at).trim(),decodeURIComponent(pair.slice(at+1))]})),writes=[];
  const cookies={get:name=>values.has(name)?{name,value:values.get(name)}:undefined,getAll:()=>[...values].map(([name,value])=>({name,value})),set(name,value,options){values.set(name,value);writes.push(`${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax${options?.httpOnly?'; HttpOnly':''}; Max-Age=${options?.maxAge??31536000}`)},delete(name){values.delete(name);writes.push(`${name}=; Path=/; Max-Age=0`)}};
  const headers=new Headers();for(const[name,value]of Object.entries(request.headers))if(value!==undefined)headers.set(name,Array.isArray(value)?value.join(','):value);
  return{cookies,writes,headers,ownerAuthenticated:values.get('composed-owner-session')==='fixture-owner'};
 }
 function findProvider(node){if(!node||typeof node!=='object')return null;if(Array.isArray(node)){for(const item of node){const value=findProvider(item);if(value)return value;}return null;}if(node.type?.name==='PortableWorkspaceStateProvider')return node.props;return findProvider(node.props?.children);}
 function findBoundary(node){if(!node||typeof node!=='object')return null;if(Array.isArray(node)){for(const item of node){const value=findBoundary(item);if(value)return value;}return null;}if(node.type?.name==='PortableSessionBoundary')return node.props;return findBoundary(node.props?.children);}
 async function prepare(url,context){
  context.headers.set('x-reylumi-pos-path',url.pathname);
  if(url.searchParams.has('stale'))return structuredClone(snapshots.get(url.searchParams.get('stale')));
  if(url.pathname==='/__composed/owner')return{mode:'owner',salonId:f.id(1),canManage:context.ownerAuthenticated};
  const layout=await compiled.exports.Layout({children:null});const provider=findProvider(layout);
  if(url.pathname==='/pos/portable/display'){
   const session=await api.exports.getPortableWorkstationSession(undefined,'customer').catch(()=>null);return session?.current?{mode:'customer',session}:{mode:'login',customerRoute:true,rememberedAccessId:await compiled.exports.auth.getRememberedPortablePosAccessId()};
  }
  if(!provider)return{mode:'login',rememberedAccessId:await compiled.exports.auth.getRememberedPortablePosAccessId()};
  const session=await compiled.exports.auth.getCurrentPortablePosSession();const station=await api.exports.getPortableWorkstationSession(undefined,'staff');
  if(!station.current)return{mode:'login',rememberedAccessId:session?.access_id??''};
  const row=(await f.db.query('select d.id,d.token,d.status from pos_live_drafts d join portable_workstations w on w.draft_id=d.id where w.id=$1',[station.current.id])).rows[0];
  const boundaryProps=findBoundary(layout);if(!boundaryProps)throw Error('Actual Layout did not provide its PortableSessionBoundary.');const{children:boundaryChildren,...boundary}=boundaryProps;const{children,...props}=provider;const data={mode:'staff',accessId:session.access_id,boundary,provider:props,draft:row};if(url.searchParams.has('record'))snapshots.set(url.searchParams.get('record'),structuredClone(data));return data;
 }
 extension=async({request,response,url,origin})=>{
  const path=url.pathname;if(!['/pos/portable','/pos/portable/display','/__composed/state','/__composed/login','/__composed/forget','/__composed/manifest','/__composed/owner','/__composed/owner/action','/api/pos/portable/device','/api/pos/portable/draft'].includes(path))return false;
  const context=cookieContext(request);requests.push({path,method:request.method});
  await scope.run(context,async()=>{
   const json=value=>{if(context.writes.length)response.setHeader('Set-Cookie',context.writes);response.setHeader('Content-Type','application/json');response.end(JSON.stringify(value));};
   if(path==='/__composed/manifest'){json(manifests);return;}
   if(path==='/__composed/owner/action'){let raw='';for await(const chunk of request)raw+=chunk;const{salonId,input}=JSON.parse(raw);json(await compiled.exports.owner.managePortablePairAction(salonId,input));return;}
   if(path==='/api/pos/portable/device'){
    let raw='';for await(const chunk of request)raw+=chunk;const handler=request.method==='GET'?compiled.exports.checkDevice:compiled.exports.prepareDevice;const result=await handler(new Request(origin+request.url,{method:request.method,headers:context.headers,...(raw?{body:raw}:{})}));response.statusCode=result.status;json(await result.json());return;
   }
   if(path==='/__composed/login'||path==='/__composed/forget'){
    try{if(path.endsWith('/login')){let raw='';for await(const chunk of request)raw+=chunk;const input=JSON.parse(raw),form=new FormData();for(const[key,value]of Object.entries(input))form.set(key,String(value));json(await compiled.exports.auth.signInPortablePosAction({error:null},form));}else await compiled.exports.auth.forgetPortablePosAccessIdAction();}
    catch(error){if(error.fixtureRedirect)json({redirect:error.fixtureRedirect});else{response.statusCode=500;json({error:error.message});}}return;
   }
   if(path==='/api/pos/portable/draft'){
    let raw='';for await(const chunk of request)raw+=chunk;const operation=JSON.parse(raw),session=await compiled.exports.auth.getCurrentPortablePosSession();const allowed=Boolean(session&&session.enrollment_generation===operation.enrollmentGeneration&&session.device_id===operation.originDeviceId);draftAttempts.push({id:operation.id,allowed,generation:operation.enrollmentGeneration,token:operation.token});response.statusCode=allowed?503:401;json({kind:allowed?'retry':'blocked'});return;
   }
   const prepared=await prepare(url,context);if(!prepared)throw Error('Unknown cached HTML fixture');if(path==='/__composed/state'){json(prepared);return;}
   if(context.writes.length)response.setHeader('Set-Cookie',context.writes);response.setHeader('Content-Type','text/html');response.setHeader('Cache-Control','no-store');response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script>window.__COMPOSED_BOOTSTRAP__='+JSON.stringify(prepared).replaceAll('<','\\u003c')+';</script><script src="/fixture.js"></script></body></html>');
  });return true;
 };
 return{...server,requests,draftAttempts,ownerEvents,snapshots,manifest:manifests,ownerCookies:()=>[{name:'composed-owner-session',value:'fixture-owner',url:server.origin,httpOnly:true,sameSite:'Lax'}]};
 }catch(error){await server.close();throw error;}
}
