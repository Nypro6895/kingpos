import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import ts from 'typescript';

// Actual source bodies, with explicit local in-memory boundaries. This does not
// load Auth/Storage SDKs, contact a backend/provider, or prove deletion E2E.
function load(file, dependencies, globals={}) {
  const exports={};
  const code=ts.transpileModule(readFileSync(path.resolve(file),'utf8'),{
    fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText;
  vm.runInNewContext(code,{
    exports,Blob,Date,Intl,console:{error(){}},...globals,
    fetch(){throw Error('External requests are forbidden in this source-contract test');},
    require(id){assert.ok(Object.hasOwn(dependencies,id),`Unapproved dependency ${id}`);return dependencies[id];},
  },{filename:file});
  return exports;
}
const fixtureDate=Date.parse('2030-01-02T12:30:00.000Z');
const exportExpiry=new Date(fixtureDate+7*86400000).toISOString();
const linkExpiry=new Date(fixtureDate+15*60000).toISOString();
const response={error:null,expiresAt:exportExpiry,linkExpiresAt:linkExpiry,filename:'synthetic-backup.json',signedUrl:'http://127.0.0.1/fixture-download'};

test('actual export storage preserves record lifetime and signer TTL while returning a separate conservative link deadline',async()=>{
  let tick=fixtureDate,row;const calls=[];
  class FixedDate extends Date{constructor(...args){super(...(args.length?args:[tick]));}static now(){return tick;}}
  const client={from(table){assert.equal(table,'lifecycle_exports');return{
    insert(value){row=value;calls.push('record');return{select(){return{async single(){return{data:row,error:null};}};}};},
    update(patch){Object.assign(row,patch);return{eq(){return{select(){return{async single(){return{data:row,error:null};}};}};}};},
  };},storage:{from(bucket){assert.equal(bucket,'lifecycle-exports');return{
    async upload(name,body){calls.push('upload');assert.equal(name,row.storage_path);assert.deepEqual(JSON.parse(await body.text()),{synthetic:true});return{error:null};},
    async createSignedUrl(name,seconds){calls.push('sign');assert.equal(name,row.storage_path);assert.equal(seconds,900);tick+=500;return{data:{signedUrl:response.signedUrl},error:null};},
  };}}};
  const actual=load('lib/lifecycle-export-storage.ts',{
    'server-only':{},crypto:{randomUUID},
    '@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>client},
    '@/lib/users/current-user':{getCurrentKingUser:async()=>({id:'synthetic-user'})},
    './lifecycle-export-expiry':{lifecycleExportServiceClient:()=>client},
  },{Date:FixedDate});
  const result=await actual.createStoredLifecycleExport({exportType:'account_deletion',filename:response.filename,manifest:{},payload:{synthetic:true}});
  assert.equal(result.expiresAt,exportExpiry);
  assert.equal(row.expires_at,exportExpiry,'Stored archive expiry is not shortened to the signer TTL');
  assert.equal(result.linkExpiresAt,linkExpiry);
  assert.equal(result.signedUrl,response.signedUrl);
  assert.deepEqual(calls,['record','upload','sign']);
});

function actionModule(file,role){
  const deps={};
  const source=readFileSync(file,'utf8');
  for(const match of source.matchAll(/from\s+["']([^"']+)["']/g))deps[match[1]]=new Proxy({},{get:()=>()=>{throw Error('Unrelated action dependency invoked');}});
  deps['@/lib/lifecycle-export']={createAccountDeletionExport:async()=>({...response}),createSalonLifecycleExport:async({salonId})=>{assert.equal(salonId,'synthetic-salon');return{...response};}};
  deps['@/lib/current-context']={getCurrentBusinessContext:async()=>({user:{id:'synthetic-owner'},currentSalon:{id:'synthetic-salon'}}),isSalonManageContext:()=>role==='owner'};
  return load(file,deps);
}
test('both actual export actions forward the signer deadline without changing the existing record expiry',async()=>{
  const account=await actionModule('app/account/actions.ts','owner').generateAccountDeletionBackupAction();
  const salon=await actionModule('app/salon-settings/actions.ts','owner').generateCurrentSalonBackupAction();
  for(const result of [account,salon]){
    assert.equal(result.error,null);assert.equal(result.expiresAt,exportExpiry);assert.equal(result.linkExpiresAt,linkExpiry);
    assert.equal(result.filename,response.filename);assert.equal(result.signedUrl,response.signedUrl);
  }
});
test('salon export still rejects the wrong workspace before returning a download',async()=>{
  const result=await actionModule('app/salon-settings/actions.ts','personal').generateCurrentSalonBackupAction();
  assert.equal(result.error,'Choose an owner salon workspace first.');assert.equal(result.signedUrl,undefined);assert.equal(result.linkExpiresAt,undefined);
});

function panel(file,kind,result){
  let hook=0;const state=[],tasks=[],downloads=[];
  const jsx=(type,props,key)=>({type,props:props??{},key});
  const deps={
    react:{useState(initial){const index=hook++;if(!Object.hasOwn(state,index))state[index]=initial;return[state[index],value=>{state[index]=typeof value==='function'?value(state[index]):value;}];},useTransition:()=>[false,fn=>tasks.push(Promise.resolve().then(fn))]},
    'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:Symbol('fragment')},
    '../settings/settings-personal-compact.css':{},
    'next/navigation':{useRouter:()=>({refresh(){throw Error('Unexpected refresh during export');}})},
    '@/components/workspace-language':{useWorkspaceTranslation:()=>s=>s,WorkspaceText:({text})=>text},
    '@/components/salon-member-badge':{SalonName:({name})=>name},
    '@/app/settings/settings-child-pages':{SettingsChildPage:({children})=>children},
    '@/components/submit-button':{SubmitButton:()=>null},
    '@/app/account/actions':{generateAccountDeletionBackupAction:async()=>result},
    '@/app/salon-settings/actions':{generateCurrentSalonBackupAction:async()=>result},
  };
  const actual=load(file,deps,{document:{body:{appendChild(){}},createElement(tag){assert.equal(tag,'a');return{click(){downloads.push(this.href);},remove(){}};}}});
  const impact={deletionState:{isPendingDeletion:false,deletionScheduledFor:null},lastOwnerOperationalSalons:[],ownedSalons:[],coOwnedSalons:[],permanentlyClosedSalons:[]};
  function render(){hook=0;return kind==='account'?actual.AccountDeletionPanel({impact}):actual.SalonLifecycleSection({canManageLifecycle:false,closureReview:null,salon:{lifecycleStatus:'active',name:'Synthetic salon',status:'active',closedAt:null,disabledAt:null}});}
  function nodes(){const found=[];function walk(n){if(Array.isArray(n))return n.forEach(walk);if(!n||typeof n!=='object')return;found.push(n);walk(n.props?.children);}walk(render());return found;}
  const text=n=>typeof n==='string'?n:Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?(n.props.text??text(n.props.children)):'';
  return{downloads,async click(){const button=nodes().find(n=>n.type==='button'&&text(n)==='Download backup');assert.ok(button,'Existing export button remains');assert.equal(button.props.disabled,false);button.props.onClick();while(tasks.length)await Promise.all(tasks.splice(0));},text:()=>nodes().filter(n=>n.type==='p').map(text).join('\n')};
}
for(const [kind,file]of[['account','app/account/account-deletion-panel.tsx'],['salon','app/salon-settings/salon-lifecycle-section.tsx']]){
  test(`${kind} export notice uses the temporary link deadline and keeps the same download`,async()=>{
    const fixture=panel(file,kind,response);await fixture.click();
    const format=value=>new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
    assert.match(fixture.text(),new RegExp(format(linkExpiry).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
    assert.ok(!fixture.text().includes(format(exportExpiry)),'Do not describe the seven-day record date as link expiry');
    assert.deepEqual(fixture.downloads,[response.signedUrl]);
  });
  test(`${kind} export is truthful with an older backend that omits the new link deadline`,async()=>{
    const{linkExpiresAt,...older}=response;void linkExpiresAt;
    const fixture=panel(file,kind,older);await fixture.click();
    assert.match(fixture.text(),/This download link is temporary\. Prepare a new export if it no longer works\./);
    assert.doesNotMatch(fixture.text(),/This link expires/);
    assert.deepEqual(fixture.downloads,[response.signedUrl]);
  });
}
