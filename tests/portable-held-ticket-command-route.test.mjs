import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,cancelId,ownerIds,before,allowlist,id} from './helpers/portable-held-ticket-command-fixture.mjs';

test('Portable allowlist retains all30 existing IDs and adds only the reviewed guarded cancellation',()=>{
  assert.equal(before.ids.length,30);
  assert.deepEqual(allowlist.ids,[...before.ids,cancelId]);
  assert.equal(new Set(allowlist.ids).size,31);
  assert.equal(cancelId,'action.793d4e54fd1eae5c30244c72');
  for(const ownerId of ownerIds)assert(!allowlist.ids.includes(ownerId));
});

test('actual command POST freshly validates Portable scope and dispatches cancellation with server-bound salon/device and revision',async()=>{
  const f=fixture(),result=await f.send();
  assert.equal(result.status,200);assert.equal(result.body.data.value.ok,true);
  assert.equal(f.calls.scopeReads,1);assert.equal(f.calls.handlerReads,1);assert.deepEqual(f.calls.dispatch,[cancelId]);
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.rpc)),[{name:'phone_checkin_cancel_pos_ticket',args:{p_salon:id(1),p_visit:id(3),p_expected:7,p_key:id(2),p_signature:'server-device-signature'}}]);
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls.broadcast)),[[id(1),'pos']]);
});

test('actual command POST rejects malformed and stale Portable scopes before dispatch',async()=>{
  for(const [scope,status,reads]of [['malformed',400,0],[id(1)+':'+id(9),409,1]]){
    const f=fixture(),result=await f.send({scope});assert.equal(result.status,status);assert.equal(result.body.ok,false);
    assert.equal(f.calls.scopeReads,reads);assert.equal(f.calls.handlerReads,0);assert.deepEqual(f.calls.dispatch,[]);assert.deepEqual(f.calls.rpc,[]);
  }
});

test('locked, missing-cookie and revoked Portable sessions cannot dispatch the new command',async()=>{
  for(const [options,status]of [[{cookies:{'kingpos-portable-local-lock':'1'}},401],[{cookies:{'kingpos-portable-pos-session':undefined}},401],[{sessionRevoked:true},503]]){
    const f=fixture(options),result=await f.send();assert.equal(result.status,status);assert.equal(result.body.ok,false);
    assert.equal(f.calls.handlerReads,0);assert.deepEqual(f.calls.dispatch,[]);assert.deepEqual(f.calls.rpc,[]);
  }
});

test('the original handler independently rejects revoked posUse and failed context without a cancellation RPC',async()=>{
  for(const options of [{handlerCapabilities:[]},{handlerThrow:true}]){
    const f=fixture(options),result=await f.send();assert.equal(result.status,200);assert.ok(result.body.data.value.error);assert.equal(result.body.data.value.ok,undefined);
    assert.equal(f.calls.scopeReads,1);assert.equal(f.calls.handlerReads,1);assert.deepEqual(f.calls.rpc,[]);assert.deepEqual(f.calls.broadcast,[]);
  }
});

test('cancellation RPC failures for revision, salon and receipts remain errors without success broadcast',async()=>{
  for(const message of ['Ticket changed','Ticket unavailable in this salon','Ticket already has a receipt']){
    const f=fixture({rpcError:message}),result=await f.send();assert.equal(result.status,200);assert.equal(result.body.data.value.error,message);assert.equal(result.body.data.value.ok,undefined);
    assert.equal(f.calls.rpc.length,1);assert.deepEqual(f.calls.broadcast,[]);
  }
});

test('owner/settings pins, unknown pins and unexpected argument keys remain unavailable to Portable',async()=>{
  for(const input of [...ownerIds.map(name=>({name})),{name:'action.'+'0'.repeat(24)},{args:{values:[{visitId:id(3),revision:7}],salonId:id(90)}}]){
    const f=fixture(),result=await f.send(input);assert.equal(result.status,403);assert.equal(result.body.ok,false);assert.deepEqual(f.calls.dispatch,[]);assert.equal(f.calls.handlerReads,0);
  }
});

test('cross-origin requests cannot reach the Portable session or handler',async()=>{
  const f=fixture(),result=await f.send({origin:'https://outside.invalid'});assert.equal(result.status,403);assert.equal(result.body.ok,false);assert.equal(f.calls.scopeReads,0);assert.deepEqual(f.calls.dispatch,[]);
});
