import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {noDesktopReceipt} from './helpers/portable-no-desktop-receipt.mjs';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function original(file,names,globals={}) {
 const source=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
 const functions=names.map(name=>{
  const declaration=source.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);
  assert.ok(declaration,'Exercise original '+name);return declaration.getText(source);
 }).join('\n');
 const exports={};
 vm.runInNewContext(ts.transpileModule(functions+'\nexport {'+names.join(',')+'};',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,Promise,Map,Set,JSON,Date,queueMicrotask,...globals});
 return exports;
}
const surface={addEventListener(){},removeEventListener(){},visibilityState:'visible'};
const preview={cartId:'cart-a',revision:'revision-a',payload:{token:'private-token',staffLines:[],subtotal:25,totalBeforeTip:25,total:25,tip:0,tax:0,discount:0,customer:null}};
const request={id:'intent-a',kind:'customer',cartId:'cart-a',revision:'wire:revision-a',customer:{id:'customer-a',name:'Sample'}};

function staffFixture(customer) {
 let events;const sent=[];let tipCalls=0;
 const connection={current:()=>({role:'staff'}),request:async()=>({current:{}}),reconcile(){},send:async(...args)=>{sent.push(args);},close(){}};
 const api=original('lib/portable-workstation-client.ts',['connectPairedStaffReceipt'],{
  connectDesktopStaffReceipt:noDesktopReceipt(surface).connectDesktopStaffReceipt,window:surface,setInterval:()=>1,clearInterval(){},notifyPortableBenefitsChanged(){},subscribePortableBenefitsChanged:()=>()=>{},
  workstationRevision:async value=>'wire:'+value,
  connectWorkstation(options){events=options;return connection;},
 });
 const publisher=api.connectPairedStaffReceipt({customer,tip(){tipCalls++;return true;},dismissCompleted(){}});
 publisher.publish(structuredClone(preview));
 return {publisher,sent,emit:async payload=>{events.event({kind:'intent',payload});await tick();},tipCalls:()=>tipCalls};
}

test('paired customer ack waits for the shared attachment and concurrent duplicate intents join one callback',async()=>{
 let resolve,calls=0;
 const pending=new Promise(done=>resolve=done);
 const f=staffFixture(async value=>{calls++;assert.equal(value.revision,'revision-a');return pending;});await tick();
 const first=f.emit(request),duplicate=f.emit(request);await tick();
 assert.equal(calls,1);assert.equal(f.sent.filter(([kind])=>kind==='ack').length,0,'No success before the durable claim resolves');
 resolve(true);await Promise.all([first,duplicate]);await tick();
 const acknowledgements=f.sent.filter(([kind])=>kind==='ack');assert.equal(acknowledgements.length,2);assert.ok(acknowledgements.every(([,ack])=>ack.accepted===true));
 await f.emit(request);assert.equal(calls,1,'A later same-intent replay uses the canonical ack');f.publisher.close();
});

test('paired failed attachment rejects the ack and a closed writer never acknowledges a pending change',async()=>{
 const rejected=staffFixture(async()=>{throw Error('Fixture claim conflict');});await tick();await rejected.emit(request);
 assert.equal(rejected.sent.find(([kind])=>kind==='ack')[1].accepted,false);rejected.publisher.close();
 let resolve;const closing=staffFixture(()=>new Promise(done=>resolve=done));await tick();const pending=closing.emit(request);await tick();closing.publisher.close();resolve(true);await pending;
 assert.equal(closing.sent.filter(([kind])=>kind==='ack').length,0);
});

test('paired stale-cart requests reject without invoking the writer; tips retain their original synchronous path',async()=>{
 let calls=0;const f=staffFixture(async()=>{calls++;return true;});await tick();
 await f.emit({...request,cartId:'other-cart'});assert.equal(calls,0);assert.equal(f.sent.find(([kind])=>kind==='ack')[1].accepted,false);
 await f.emit({id:'tip-one',kind:'tip',cartId:'cart-a',revision:'wire:revision-a',amount:5});assert.equal(f.tipCalls(),1);assert.equal(f.sent.filter(([kind])=>kind==='ack').at(-1)[1].accepted,true);f.publisher.close();
});

function localFixture() {
 const channels=[],timers=[];
 class BroadcastChannel {
  constructor(name){this.name=name;this.sent=[];channels.push(this);}
  postMessage(value){this.sent.push(value);}
  close(){this.closed=true;}
 }
 const api=original('lib/pos-local-display.ts',['connectLocalReceipt','requestLocalReceiptCustomer','requestLocalReceiptTip'],{
  BroadcastChannel,crypto:{randomUUID:()=> 'local-intent'},setTimeout(fn,delay){const timer={fn,delay};timers.push(timer);return timer;},clearTimeout(timer){timer.cleared=true;},
 });
 return {api,channels,timers};
}

test('same-origin async customer acknowledgements also join duplicate requests and retain failed work',async()=>{
 const f=localFixture();let resolve,calls=0;
 const publisher=f.api.connectLocalReceipt('token',{customer:async()=>{calls++;return new Promise(done=>resolve=done);}});
 const channel=f.channels[0],data={kind:'customer',value:{...request,revision:'revision-a'}};
 channel.onmessage({data});channel.onmessage({data});await tick();assert.equal(calls,1);assert.equal(channel.sent.length,0);
 resolve(true);await tick();assert.equal(channel.sent.length,2);assert.ok(channel.sent.every(ack=>ack.kind==='customer-ack'&&ack.accepted));
 channel.onmessage({data});assert.equal(calls,1);assert.equal(channel.sent.length,3);publisher.close();
});

test('same-origin callback failures send rejection, and closing suppresses a late callback ack',async()=>{
 const f=localFixture();const rejected=f.api.connectLocalReceipt('token',{customer:async()=>{throw Error('Fixture failure');}});
 f.channels[0].onmessage({data:{kind:'customer',value:request}});await tick();assert.equal(f.channels[0].sent[0].accepted,false);rejected.close();
 let resolve;const pending=f.api.connectLocalReceipt('token',{customer:()=>new Promise(done=>resolve=done)});
 f.channels[1].onmessage({data:{kind:'customer',value:request}});await tick();pending.close();resolve(true);await tick();assert.equal(f.channels[1].sent.length,0);
});

test('same-origin customer confirmation gets sixty seconds while the tip timeout remains two seconds',async()=>{
 const f=localFixture();const customer=f.api.requestLocalReceiptCustomer('token',preview,request.customer);assert.equal(f.timers.at(-1).delay,60000);
 f.channels[0].onmessage({data:{kind:'customer-ack',id:'local-intent',accepted:true}});assert.equal(await customer,true);
 const tip=f.api.requestLocalReceiptTip('token',preview,5);assert.equal(f.timers.at(-1).delay,2000);f.timers.at(-1).fn();assert.equal(await tip,false);
});

test('paired customer confirmation gets sixty seconds without changing the existing tip acknowledgement deadline',async()=>{
 let events;const timers=[],sent=[];
 const connection={send:async(...args)=>sent.push(args),reconcile(){},close(){},request:async()=>({})};
 const api=original('lib/portable-workstation-client.ts',['createPairedDisplayTransport','createCloudPairedDisplayTransport'],{
  withDesktopCustomerReceipt:noDesktopReceipt(surface).withDesktopCustomerReceipt,
  window:surface,document:surface,setInterval:()=>1,clearInterval(){},setTimeout(fn,delay){const timer={fn,delay};timers.push(timer);return timer;},clearTimeout(timer){timer.cleared=true;},
  beginCustomerRoleOperation:()=>()=>{},appLocalRequestId:(()=>{let n=0;return()=>String(++n);})(),validWorkstationPreview:()=>true,
  workstationRequest:async()=>({current:{id:'station',generation:1,canInteract:true}}),
  connectWorkstation(options){events=options;return connection;},
 });
 const transport=api.createPairedDisplayTransport('station',undefined,undefined,1),unsubscribe=transport.subscribe(()=>{},()=>{});await tick();
 events.event({kind:'preview',sequence:1,payload:{...preview,revision:'wire:revision-a'}});
 const wire={...preview,revision:'wire:revision-a'};
 const customer=transport.customer(wire,request.customer);assert.equal(timers.at(-1).delay,60000);await tick();events.event({kind:'ack',payload:{id:sent.at(-1)[1].id,accepted:true}});assert.equal(await customer,true);
 const tip=transport.tip(wire,5);assert.equal(timers.at(-1).delay,12000);await tick();events.event({kind:'ack',payload:{id:sent.at(-1)[1].id,accepted:true}});assert.equal(await tip,true);unsubscribe();
});
