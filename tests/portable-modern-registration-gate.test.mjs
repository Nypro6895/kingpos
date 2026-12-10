import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const generation='00000000-0000-4000-8000-000000000101',device='00000000-0000-4000-8000-000000000102';
const session={access_id:'front-counter',key_id:'key',salon_id:'salon',salon_name:'Fixture salon',salon_timezone:'America/Chicago',capabilities:['portable.pos.use']};
function nodes(root){if(!root||typeof root!=='object')return[];return[root,...React.Children.toArray(root.props?.children).flatMap(nodes)];}
function fixture(file,registered){
 const state={providerMounts:0,writableMounts:0,opened:[],storageWrites:0,storage:new Map([['original-offline-ticket','original-id-and-data']])};
 const Provider=({children})=>{state.providerMounts++;return React.createElement(React.Fragment,null,children)},Desk=()=>{state.writableMounts++;return React.createElement('p',null,'Writable desk')},pass=({children})=>children??null;
 const caps={posUse:'portable.pos.use',checkInUse:'portable.checkin.use',bookView:'portable.book.view',todayView:'portable.today.view',reportView:'portable.report.view',bookCreate:'portable.book.create'};
 const auth={...session,...(registered?{enrollment_generation:generation,device_id:device}:{})};
 const host={openOnline:async path=>{state.opened.push(path)}};
 const stub=new Proxy({}, {get:(_,key)=>key==='__esModule'?true:key==='default'?pass:pass});
 const values={
  '@/app/pos/portable/actions':new Proxy({getCurrentPortablePosSession:async()=>auth,getRememberedPortablePosAccessId:async()=>'',getPortablePosDeskData:async()=>{throw Error('Unexpected page execution')}},{get:(o,key)=>key in o?o[key]:()=>{}}),
  '@/lib/pos-portable-capabilities':{PORTABLE_POS_CAPABILITIES:caps},'@/lib/pos-portable-routes':{PORTABLE_POS_ROUTE_LINKS:[{id:'pos',href:'/pos/portable',label:'POS'}]},
  '@/app/pos/portable/portable-workspace-state':{PortableWorkspaceStateProvider:Provider},'@/app/pos/pos-desk-client':{PosDeskClient:Desk},
  '@/app/pos/single-workspace-window':{SingleWorkspaceWindow:pass},'@/app/pos/portable/portable-native-storage-boundary':{PortableNativeStorageBoundary:pass},
  '@/lib/app-local-resource':{useAppLocalResource:()=>({data:{defaults:{},liveDraft:null,staff:[],services:[]},loading:false})},'@/lib/app-local-host':{getAppLocalHost:()=>host},
  '@/components/workspace-language':{WorkspaceText:({text})=>text,WorkspaceLanguageProvider:pass},
  '@/lib/market-payments':{marketServiceClient:()=>({from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:null})})})})})},
  '@/lib/reylumi-membership-runtime':{reylumiMembershipRuntime:async()=>({}),membershipPluginActive:()=>false},
  '@/lib/ios-client':{isReylumiIOSClient:()=>false},'next/headers':{headers:async()=>new Headers()},
  '@/lib/portable-native-platform':{portableNativePlatform:()=>null,portableDurablePresentation:()=>false},
  '@/lib/portable-session-lifecycle':{portableSessionIdentity:(...parts)=>JSON.stringify(parts)},
  '@/lib/portable-session-reentry':{reopenPortableSession:async()=>state.opened.push('/pos/portable?portable_reentry=fixture')},
 };
 const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;const exports={};
 vm.runInNewContext(compiled,{exports,require:name=>name==='react'?React:name==='react/jsx-runtime'?require(name):values[name]??stub,process:{env:{KINGPOS_PORTABLE_DRAFT_OUTBOX:'1'}},URL,Headers,Promise,Date,window:{localStorage:{getItem:key=>state.storage.get(key),setItem:()=>{state.storageWrites++;throw Error('Storage must remain untouched')},removeItem:()=>{state.storageWrites++;throw Error('Storage must remain untouched')}}}});
 return{exports,state,Provider,auth,host};
}

test('modern hosted Portable requires complete registration before constructing writable providers and keeps its original ID',async()=>{
 for(const partial of [{}, {enrollment_generation:generation}, {device_id:device}]){
  const f=fixture('app/(app)/pos/portable/layout.tsx',false);Object.assign(f.auth,partial);const tree=await f.exports.default({children:React.createElement('p',null,'Server desk')});const all=nodes(tree);assert.equal(all.some(x=>x.type===f.Provider),false);const screen=all.find(x=>x.type?.name==='PortableLoginScreen');assert.ok(screen);assert.equal(screen.props.registrationId,'front-counter');const loginTree=await screen.type(screen.props);const loginNodes=nodes(loginTree);assert.ok(loginNodes.some(x=>x.props?.rememberedAccessId==='front-counter'));assert.ok(loginNodes.some(x=>x.props?.text==='Sign in to this ID'));assert.equal(f.state.storageWrites,0);assert.equal(f.state.storage.get('original-offline-ticket'),'original-id-and-data');
 }
 const enrolled=fixture('app/(app)/pos/portable/layout.tsx',true);const tree=await enrolled.exports.default({children:React.createElement('p',null,'Server desk')});assert.ok(nodes(tree).some(x=>x.type===enrolled.Provider));
});

test('modern app-local Portable blocks unregistered legacy admission without touching storage; enrolled admission mounts desk',()=>{
 for(const partial of [{}, {enrollmentGeneration:generation}, {deviceId:device}]){
  const f=fixture('components/app-local-portable-workspace.tsx',false),scope='salon:key';const context={context:{scope},grant:{kind:'portable',scope},portable:{scope,capabilities:['portable.pos.use'],devicePrepared:true,...partial}};
  const html=renderToStaticMarkup(React.createElement(f.exports.AppLocalPortableWorkspace,{path:'/pos/portable',context,host:f.host}));assert.match(html,/Sign in to this ID/);assert.match(html,/same ID and its current passcode/);assert.equal(f.state.providerMounts,0);assert.equal(f.state.writableMounts,0);assert.equal(f.state.storageWrites,0);assert.equal(f.state.storage.get('original-offline-ticket'),'original-id-and-data');
 }
 const f=fixture('components/app-local-portable-workspace.tsx',true),scope='salon:key';const context={context:{scope},grant:{kind:'portable',scope},portable:{scope,enrollmentGeneration:generation,deviceId:device,capabilities:['portable.pos.use'],devicePrepared:true,offlineEnabled:true}};const html=renderToStaticMarkup(React.createElement(f.exports.AppLocalPortableWorkspace,{path:'/pos/portable',context,host:f.host}));assert.match(html,/Writable desk/);assert.equal(f.state.providerMounts,1);assert.equal(f.state.writableMounts,1);
});
