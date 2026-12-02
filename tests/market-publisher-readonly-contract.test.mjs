import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import ts from 'typescript';
import React from 'react';
const require=createRequire(import.meta.url),id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const state=globalThis.marketPublisherContract={calls:[],data:null,error:null,context:null,target:null,readFailure:null};
const contextSource=ts.createSourceFile('current-context.ts',fs.readFileSync('lib/current-context.ts','utf8'),ts.ScriptTarget.Latest,true);
const predicates=contextSource.statements.filter(n=>ts.isFunctionDeclaration(n)&&['isOwnerMembership','isSalonManageContext'].includes(n.name?.text)).map(n=>n.getText(contextSource)).join('\n');
assert.equal(contextSource.statements.filter(n=>ts.isFunctionDeclaration(n)&&['isOwnerMembership','isSalonManageContext'].includes(n.name?.text)).length,2);
async function load(contents,mocks={}){
 const result=await build({stdin:{contents,resolveDir:process.cwd(),sourcefile:'publisher-contract-entry.ts'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',plugins:[{name:'counted-io-real-contracts',setup(api){
  api.onResolve({filter:/.*/},args=>args.path==='server-only'?{path:args.path,namespace:'empty'}:Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined);
  api.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'',loader:'js'}));
  api.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'ts'}));
 }}]});
 const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);return module.exports;
}
const clientMock=`const s=globalThis.marketPublisherContract;export async function createAuthenticatedSupabaseServerClient(){s.calls.push({client:true});return{rpc:async(name,args)=>{s.calls.push({name,args});return{data:s.data,error:s.error}}}}`;
const owner=await load(`export * from './lib/market-platform/owner';export * from './lib/market-platform/owner-read-model';`,{
 '@/lib/current-context':predicates,
 '@/lib/market-plugins':`export async function marketPluginContext(){throw Error('Owner read must not perform a mutation-context read')}`,
 '@/lib/supabase/server':clientMock,
});
const publicLoader=await load(`export * from './lib/market-publisher-server';export * from './lib/market-publishers';export * from './lib/market-product-link';`,{
 '@/lib/market-bank-billing':`const s=globalThis.marketPublisherContract;export async function marketBankPublicCatalog(){s.calls.push({publicCatalog:true});return s.publicCatalog}`,
 '@/lib/supabase/server':clientMock,
});
const page=await load(`export {default as Page} from './app/(app)/market/page';export {ReadConnectionError} from './lib/bounded-get';`,{
 '@/components/experience-page':`export const withExperiencePage=(page)=>page;`,
 '@/components/market-target-access-notice':`export const MarketTargetAccessNotice='access-notice';`,
 '@/lib/market-target-context':`const s=globalThis.marketPublisherContract;export async function resolveMarketTarget(id){s.calls.push({target:id});if(!s.target)throw Error('Denied target');return s.target;}`,
 '@/lib/scoped-business-context':`const s=globalThis.marketPublisherContract;export async function runInBusinessContext(c,fn){s.calls.push({scope:c.testScope});return fn();}`,
 '@/lib/request-business-context':`export async function getRequestBusinessContext(){return globalThis.marketPublisherContract.context;}`,
 '@/lib/experience-context':`export const getExperienceContext=(c)=>({scope:c.testScope});`,
 '@/lib/market-experience-data':`const s=globalThis.marketPublisherContract;export async function loadMarketExperienceData(c,q){s.calls.push({mainRead:q});if(s.readFailure)throw s.readFailure;return{marketSalonId:c.currentSalon?.id};}`,
 '@/lib/market-platform/owner':`const s=globalThis.marketPublisherContract;export async function loadOwnerMarketplace(c){s.calls.push({developerRead:c.currentSalon?.id});return s.developer;}`,
 '@/lib/experience-live-resource-server':`export const createLiveResourceSnapshot=(data)=>({data});`,
 '@/app/market/market-experience-client':`export const MarketExperienceClient='market-experience';`,
 '@/app/market/market-startup-view':`export const MarketStartupView='market-startup';`,
 '@/app/market/market-developer-recovery':`export const MarketDeveloperRecovery='developer-recovery';`,
});
const action=await load(`export {platformAction} from './app/(market-platform)/developer-platform/actions';export {developerMutationConfirmed} from './lib/market-platform/mutation-confirmation';`,{
 '@/lib/supabase/server':clientMock,
 '@/lib/market-platform/owner':`export const platformPublicOrigin=()=>{throw Error('Profile update cannot connect an app')};`,
 '@/lib/market-platform/commerce':`export const startSellerOnboarding=()=>{throw Error('No commerce')};export const refreshSellerStatus=startSellerOnboarding;export const requestFullTestRefund=startSellerOnboarding;`,
});
function ownerContext(){return{user:{id:id(1),status:'active'},workspaceType:'salon',salonMode:'manage',currentMembership:{role:{code:'OWNER'}},currentSalon:{id:id(10),status:'active',name:'Fixture Salon'},testScope:'owner-fixture'};}
function workspace(){return{salonId:id(10),salonName:'Fixture Salon',observedAt:'2026-12-02T00:00:00Z',testPaymentsEnabled:false,catalog:[],installations:[]};}
function reset(){state.calls=[];state.data=workspace();state.error=null;state.context=ownerContext();state.target=null;state.readFailure=null;state.developer={status:'ready',data:workspace()};}
async function renderPage(query){const rendered=await page.Page({searchParams:Promise.resolve(query)});return rendered.type===React.Suspense?await rendered.props.children.type(rendered.props.children.props):rendered;}
const oldFlag=process.env.MARKET_PLATFORM_ENABLED;
test.after(()=>{if(oldFlag===undefined)delete process.env.MARKET_PLATFORM_ENABLED;else process.env.MARKET_PLATFORM_ENABLED=oldFlag;});

test('Owner catalog remains default-off and actual context predicates deny staff/personal/inactive salon before RPC',async()=>{
 reset();delete process.env.MARKET_PLATFORM_ENABLED;assert.equal((await owner.loadOwnerMarketplace(state.context)).status,'disabled');assert.deepEqual(state.calls,[]);
 process.env.MARKET_PLATFORM_ENABLED='true';
 for(const context of [{...ownerContext(),user:null},{...ownerContext(),salonMode:'staff'},{...ownerContext(),workspaceType:'personal'},{...ownerContext(),currentMembership:{role:{code:'STAFF'}}},{...ownerContext(),currentSalon:{id:id(10),status:'inactive'}}]){
  reset();assert.equal((await owner.loadOwnerMarketplace(context)).status,'select-salon');assert.deepEqual(state.calls,[]);
 }
});
test('real Owner read binds expected salon and rejects foreign or malformed canonical observations',async()=>{
 reset();process.env.MARKET_PLATFORM_ENABLED='true';assert.equal((await owner.loadOwnerMarketplace(state.context)).status,'ready');
 assert.deepEqual(state.calls.at(-1),{name:'market_platform_owner_workspace',args:{p_salon:id(10)}});
 for(const data of [{...workspace(),salonId:id(11)},{...workspace(),observedAt:'invalid'},{...workspace(),catalog:null}]){
  reset();state.data=data;assert.equal((await owner.loadOwnerMarketplace(state.context)).status,'unavailable');
 }
 reset();state.error={code:'42501',message:'Owner access required'};assert.equal((await owner.loadOwnerMarketplace(state.context)).status,'unavailable');
});
test('approved catalog projection preserves optional canonical publisher UUID and rejects fabricated identity',()=>{
 const version={id:id(21),app_id:id(20),version:'1.2.0',sha256:'a'.repeat(64),canonical:'{}',publisher:'Fixture developer',entitled:false,connectionReady:false,
  manifest:{schemaVersion:1,type:'hosted-app',version:'1.2.0',name:'Fixture tool',description:'Sample data',launchUrl:'https://example.invalid/app',privacyUrl:'https://example.invalid/privacy',supportUrl:'https://example.invalid/support',scopes:[],price:{currency:'usd',amountCents:0,billing:'one-time-version'}}};
 const without=owner.readOwnerMarketplace({...workspace(),catalog:[version]},id(10));assert.ok(without);assert.equal(without.catalog[0].publisherId,undefined);
 const withId=owner.readOwnerMarketplace({...workspace(),catalog:[{...version,publisherId:id(30)}]},id(10));assert.equal(withId.catalog[0].publisherId,id(30));
 assert.equal(owner.readOwnerMarketplace({...workspace(),catalog:[{...version,publisherId:'Reylumi'}]},id(10)),null);
});
test('official publisher uses public catalog only and retains Print Check unavailable status even before paid catalog setup',async()=>{
 reset();state.publicCatalog={available:true,settings:{version:0},catalog:[],hidden_plugin_ids:[]};
 const publisher=await publicLoader.loadMarketPublisher('reylumi');assert.equal(publisher.official,true);
 const check=publisher.plugins.find(app=>app.id==='print-check');assert.ok(check);assert.equal(check.availabilityNote,'Print Check is not available.');
 assert.match(check.price,/4\.90/);assert.deepEqual(state.calls,[{publicCatalog:true}]);
 assert.equal(publicLoader.internalPublisherId('unknown-reylumi-name'),undefined);
});
test('publisher URLs and product identity never grant authority from names or external navigation input',()=>{
 assert.equal(publicLoader.safePublisherWebsite('javascript:alert(1)'),undefined);assert.equal(publicLoader.safePublisherWebsite('https://user:secret@example.invalid/'),undefined);
 assert.equal(publicLoader.publisherOrganizationId('developer-'+id(30)),id(30));assert.equal(publicLoader.publisherOrganizationId('developer-Reylumi'),undefined);
 assert.equal(publicLoader.marketProductKey('https://example.invalid'),undefined);assert.equal(publicLoader.marketProductKey('external:../../x'),undefined);
 assert.equal(publicLoader.marketProductHref('internal','booking-deposit'),'/market/booking-deposit');assert.equal(publicLoader.marketProductId('external:'+id(20),'external'),id(20));
});
test('normal expected read failure can recover only freshly scoped developer data; payment/unknown failures do not',async()=>{
 reset();state.readFailure=new page.ReadConnectionError('network');const recovered=await renderPage({salon:id(10),q:'fixture'}).catch(()=>null);
 assert.equal(recovered?.type,'access-notice');assert.ok(!state.calls.some(call=>call.developerRead));
 reset();state.target=ownerContext();state.readFailure=new page.ReadConnectionError('network');const same=await renderPage({salon:id(10),plugin:'external:'+id(20)});
 assert.equal(same.type,'developer-recovery');assert.equal(same.props.initial.data.salonId,id(10));assert.equal(same.props.initialPlugin,'external:'+id(20));
 assert.deepEqual(state.calls.filter(call=>call.developerRead),[{developerRead:id(10)}]);
 for(const query of [{payment:'received'},{payment:'cancelled'},{bookingStripe:'failed'}]){reset();state.readFailure=new page.ReadConnectionError('timeout');await assert.rejects(renderPage(query),page.ReadConnectionError);assert.ok(!state.calls.some(call=>call.developerRead));}
 reset();state.readFailure=Error('Unexpected');await assert.rejects(renderPage({}),/Unexpected/);assert.ok(!state.calls.some(call=>call.developerRead));
});
test('publisher profile update confirms only canonical true and rejects missing/duplicate/stale organization input',async()=>{
 process.env.MARKET_PLATFORM_ENABLED='true';
 const form=()=>{const value=new FormData();for(const[key,text]of Object.entries({operation:'profile',organization:id(30),name:'Fixture developer',email:'support@example.invalid',website:'https://example.invalid',description:'Synthetic fixture'}))value.set(key,text);return value;};
 reset();state.data=true;const saved=await action.platformAction({ok:false,message:''},form());assert.equal(saved.ok,true);assert.deepEqual(state.calls.at(-1),{name:'market_platform_profile_update',args:{p_organization:id(30),p_name:'Fixture developer',p_email:'support@example.invalid',p_website:'https://example.invalid',p_description:'Synthetic fixture'}});
 for(const bad of [null,false,{},1])assert.equal(action.developerMutationConfirmed('profile_update',bad,{}),false);
 reset();const duplicate=form();duplicate.append('organization',id(31));assert.equal((await action.platformAction({ok:false,message:''},duplicate)).ok,false);assert.deepEqual(state.calls,[]);
 reset();const missing=form();missing.delete('organization');assert.equal((await action.platformAction({ok:false,message:''},missing)).ok,false);assert.deepEqual(state.calls,[]);
 reset();state.error={code:'42501',message:'Organization changed. Refresh your developer account before saving.'};assert.equal((await action.platformAction({ok:false,message:''},form())).ok,false);
});
