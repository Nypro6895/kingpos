import test from 'node:test';
import assert from 'node:assert/strict';
import {startStaffAppointmentFixture,ids} from './staff-appointment-fixture.mjs';

test('staff source QA fixture bundles actual dialog/privacy/viewport code with only local API boundaries',async()=>{
  const fixture=await startStaffAppointmentFixture();try{
    const page=await fetch(fixture.origin+'/?session=fixture-test&contacts=1');assert.equal(page.status,200);assert.match(await page.text(),/LOCAL WRITES ONLY/);
    const status=await fetch(fixture.origin+'/__fixture/status?session=fixture-test').then(r=>r.json());
    assert.equal(status.synthetic,true);assert.equal(status.contactVisible,true);assert.match(status.componentSha256,/^[a-f0-9]{64}$/);
    for(const source of ['app/staff/appointments/staff-create-appointment.tsx','app/staff/appointments/staff-customer-fields.tsx','lib/staff-booking-starts.ts','components/use-overlay-viewport.ts','app/staff/appointments/staff-appointments.css'])assert.ok(status.inputs.includes(source),source);
    assert.ok(!status.inputs.some(file=>/supabase\/(?:server|service)|node_modules\/next\//.test(file)));
    const catalog=await fetch(fixture.origin+'/api/staff/create-appointment?catalog=1&session=fixture-test').then(r=>r.json());assert.equal(catalog.slotIntervalMinutes,5);assert.equal(catalog.customerContactVisible,true);
    const available=await fetch(fixture.origin+'/api/staff/create-appointment?session=fixture-test',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'availability',date:'2026-12-11',staffId:ids.self,serviceIds:[ids.gel]})}).then(r=>r.json());
    assert.ok(available.slots.length>0);assert.equal(Date.parse(available.slots[0].endAt)-Date.parse(available.slots[0].startAt),50*60000);
    assert.equal((await fetch(fixture.origin+'/not-a-product-route')).status,404);
  }finally{await fixture.close();}
});
