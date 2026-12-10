import test from 'node:test';
import assert from 'node:assert/strict';
import {startPublicBookingFixture,createPublicFixtureController,publicFixtureSlots} from './public-booking-flow-fixture.mjs';

test('guest fixture captures only local submissions, models conflict retry and releases held calls',async()=>{
 const controller=createPublicFixtureController(),s=controller.session('qa');
 s.scenario='conflict-once';const input={serviceIds:['gel'],startAt:'2099-12-11T16:00:00Z'};
 assert.equal((await controller.call('qa','create',input)).body.code,'unavailable_slot');
 assert.equal((await controller.call('qa','create',input)).body.confirmationStatus,'requested');
 s.scenario='delay';let completed=false;const held=controller.call('qa','create',input).then(result=>{completed=true;return result;});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(completed,false);assert.equal(controller.release('qa'),1);assert.equal((await held).body.ok,true);
 assert.equal(s.requests.filter(r=>r.kind==='create').length,3);
 s.scenario='network';assert.equal((await controller.call('qa','create',input)).status,503);
});
test('guest fixture sample adds service and cleanup durations and inherits selected professional',()=>{
 const [base]=publicFixtureSlots({serviceIds:['gel'],date:'2099-12-11',staffId:'tracy'});
 const [extra]=publicFixtureSlots({serviceIds:['gel'],addOnSelections:[{parentServiceId:'gel',serviceId:'art'}],date:'2099-12-11',staffId:'tracy'});
 assert.equal((Date.parse(base.endAt)-Date.parse(base.startAt))/60000,50);
 assert.equal((Date.parse(extra.endAt)-Date.parse(extra.startAt))/60000,70);
 assert.deepEqual(extra.lines.map(l=>l.staffId),['tracy','tracy']);
 assert.deepEqual(publicFixtureSlots({serviceIds:[],date:'2099-12-11'}),[]);
});
test('guest fixture controller exposes no production route or external write fallback',async()=>{
 const fixture=await startPublicBookingFixture({compile:false});try{
  const status=await(await fetch(fixture.origin+'/__fixture/status?session=qa')).json();assert.equal(status.synthetic,true);
  const denied=await fetch(fixture.origin+'/api/staff/create-appointment');assert.equal(denied.status,404);
  const response=await fetch(fixture.origin+'/__fixture/create?session=qa',{method:'POST',body:JSON.stringify({customerFirstName:'Synthetic'})});assert.equal((await response.json()).confirmationStatus,'requested');
  const saved=await(await fetch(fixture.origin+'/__fixture/status?session=qa')).json();assert.equal(saved.requests.length,1);assert.equal(saved.requests[0].input.customerFirstName,'Synthetic');
 }finally{await fixture.close();}
});
