import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {randomUUID,webcrypto} from 'node:crypto';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const until=async test=>{for(let i=0;i<100;i++){if(test())return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail('Native frame did not settle');};
function fixture(){
 const intents=new Set(),previews=new Set(),states=new Set(),acks=[],published=[],pending=new Map();let snapshot=null;
 const state={locked:false,scope:'salon:key',generation:'generation',customer:{workstationId:'station',generation:1}};
 const display={session:{state:()=>state,onState:listener=>{states.add(listener);return()=>states.delete(listener);}},receipt:{snapshot:async()=>snapshot,onPreview:listener=>{previews.add(listener);return()=>previews.delete(listener);},intent:value=>new Promise(resolve=>{pending.set(value.id,resolve);for(const listener of intents)listener(value);})}};
 const desktop={session:{onState:listener=>{states.add(listener);return()=>states.delete(listener);}},receipt:{publish:async(scope,generation,preview)=>{published.push({scope,generation,preview});snapshot=preview;for(const listener of previews)listener(preview);},ack:async(id,accepted)=>{acks.push({id,accepted});pending.get(id)?.({accepted});pending.delete(id);},onIntent:listener=>{intents.add(listener);return()=>intents.delete(listener);}}};
 const protocol={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-workstation-protocol.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:protocol,crypto:webcrypto,TextEncoder,btoa});
 const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-desktop-receipt.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,window:{kingposDisplay:display},Promise,Map,Set,JSON,require:name=>name.endsWith('portable-device-storage')?{desktopDevice:()=>desktop}:name.endsWith('app-local-host')?{appLocalRequestId:randomUUID}:protocol});
 const cloud={subscribe:()=>()=>{},command:async()=>({serverOnly:true}),subscribeBenefits:()=>()=>{},getScopeKey:()=>''};
 return{exports,cloud,display,desktop,intents,acks,published,state,protocol};
}
const preview={cartId:'cart',revision:JSON.stringify({token:'must-not-cross',note:'long local payload '.repeat(30),tip:0}),payload:{token:'must-not-cross',staffLines:[],subtotal:25,totalBeforeTip:25,total:25,tip:0,tax:0,discount:0,customer:null}};
test('local Windows Customer tip uses the real durable staff callback, strips bearer, and survives an effect resubscribe',async()=>{
 const f=fixture();let calls=0;
 const publisher=f.exports.connectDesktopStaffReceipt({tip(intent){calls++;assert.equal(intent.revision,preview.revision,'trusted callback retains its original durable revision');return true;},customer:()=>false,dismissCompleted(){}},'salon:key','generation');
 const transport=f.exports.withDesktopCustomerReceipt(f.cloud,'station'),seen=[];
 const first=transport.subscribe(value=>seen.push(value));publisher.publish(preview);await until(()=>seen.length>0);first();
 const second=transport.subscribe(value=>seen.push(value));publisher.publish(preview);await until(()=>f.published.length===2);
 assert.equal(await transport.tip(seen.at(-1),5),true);assert.equal(calls,1);assert.equal('token' in f.published.at(-1).preview.payload,false);
 assert.equal(f.protocol.validWorkstationPreview(f.published.at(-1).preview),true);assert.equal(f.published.at(-1).preview.revision.length,43);assert.equal(JSON.stringify(f.published).includes('must-not-cross'),false,'bearer cannot escape through raw JSON revision');
 assert.equal(f.published.at(-1).scope,'salon:key');assert.equal(f.acks.at(-1).accepted,true);assert.ok(seen.at(-1));second();publisher.close();
});
test('local Customer acknowledgement waits for the existing shared claim transaction and rejects stale revisions/locked screens',async()=>{
 const f=fixture();let resolve,calls=0;
 const publisher=f.exports.connectDesktopStaffReceipt({tip:()=>true,customer:()=>{calls++;return new Promise(done=>resolve=done);},dismissCompleted(){}},'salon:key','generation');
 let current;const transport=f.exports.withDesktopCustomerReceipt(f.cloud,'station'),close=transport.subscribe(value=>{current=value;});publisher.publish(preview);await until(()=>Boolean(current));
 const result=transport.customer(current,{id:'customer',name:'Synthetic person'});await tick();assert.equal(calls,1);assert.equal(f.acks.length,0);
 resolve(true);assert.equal(await result,true);assert.equal(f.acks.at(-1).accepted,true);
 assert.equal(await transport.tip({...current,revision:'old'},5),false);f.state.locked=true;assert.equal(await transport.tip(current,5),false);
 assert.deepEqual(await transport.command('gift',{}),{serverOnly:true},'Financial commands retain the existing server boundary');close();publisher.close();
});
