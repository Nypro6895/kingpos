import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const source=ts.transpileModule(readFileSync('lib/appointment-edit-draft.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const module={exports:{}};new Function('module','exports',source)(module,module.exports);const api=module.exports;
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const root={key:id(1),lineId:id(1),serviceId:id(10),staffId:id(30)};
const addon={key:id(2),lineId:id(2),serviceId:id(11),staffId:id(30),parentKey:id(1)};
const custom={key:id(3),lineId:id(3),serviceId:null,staffId:id(31)};
const lines=[root,addon,custom];
test('baseline retains saved IDs, nullable custom service, parent identity and exact original-time omission',()=>{
  const booking={start_at:'2026-12-11T20:00:00Z',public_notes:'',notes:'Obsolete fallback',internal_notes:'Private',lines:lines.map(l=>({id:l.lineId,service_id:l.serviceId,assigned_staff_id:l.staffId,parent_booking_line_id:l.parentKey??null}))};
  const baseline=api.appointmentEditDraftFor(booking,'America/Chicago');assert.equal(baseline.startLocal,'2026-12-11T14:00');assert.deepEqual(baseline.lines,lines);assert.equal(baseline.publicNotes,'');
  assert.deepEqual(api.appointmentEditPayload(baseline,baseline),{lines});assert.equal(api.appointmentEditDirty(baseline,baseline),false);
  const notes={...baseline,internalNotes:'Edited'};assert.equal(api.appointmentEditMaterial(notes,baseline),false);assert.deepEqual(api.appointmentEditPayload(notes,baseline),{lines,internalNotes:'Edited'});
});
test('inactive historical lines never enter the active edit plan',()=>{
  const booking={start_at:'2026-12-11T20:00:00Z',lines:[{id:id(1),service_id:id(10),assigned_staff_id:id(30),line_status:'scheduled'},{id:id(4),service_id:id(11),line_status:'cancelled'},{id:id(5),service_id:id(12),line_status:'no_show'}]};
  assert.deepEqual(api.appointmentEditDraftFor(booking,'America/Chicago').lines.map(row=>row.key),[id(1)]);
});
test('replacement creates a fresh service identity, retains compatible addon snapshots by identity, and removes only incompatible branch',()=>{
  const unrelated={key:id(4),lineId:id(4),serviceId:id(12),staffId:id(30),parentKey:id(1)};
  const actual=api.replaceAppointmentDraftService([...lines,unrelated],id(1),id(20),[id(11)],id(90));
  assert.deepEqual(actual,[{key:id(90),serviceId:id(20),staffId:id(30)},{...addon,parentKey:id(90)},custom]);assert.equal(lines[0],root);assert.equal(actual[2],custom);
  assert.equal(api.replaceAppointmentDraftService(lines,id(1),id(10),[],id(90)),lines,'same service does not reprice or replace identity');
});
test('saved custom service remains untouched by default but explicit replacement/removal is allowed',()=>{
  const replaced=api.replaceAppointmentDraftService(lines,id(3),id(20),[],id(93));
  assert.equal(replaced[0],root);assert.equal(replaced[1],addon);assert.deepEqual(replaced[2],{key:id(93),serviceId:id(20),staffId:id(31)});
  assert.deepEqual(api.removeAppointmentDraftLine(lines,id(3)),[root,addon]);
});
test('A-to-B-to-A restores the saved line identity while retaining chosen staff and explicit addon removal',()=>{
  const changed=api.replaceAppointmentDraftService(lines,id(1),id(20),[id(11)],id(94));
  const assigned=api.assignAppointmentDraftStaff(changed,id(94),id(32));
  const removed=api.removeAppointmentDraftLine(assigned,id(2));
  const restored=api.replaceAppointmentDraftService(removed,id(94),id(10),[id(11)],id(95),root);
  assert.deepEqual(restored,[{...root,staffId:id(32)},custom]);
});
test('removal is local and atomic with dependent addons; last remaining main service stays',()=>{
  assert.deepEqual(api.removeAppointmentDraftLine(lines,id(1)),[custom]);assert.deepEqual(api.removeAppointmentDraftLine(lines,id(2)),[root,custom]);
  assert.equal(api.removeAppointmentDraftLine([root,addon],id(1)).length,2);assert.deepEqual(lines,[root,addon,custom]);
});
test('staff changes inherit through addon descendants, preserve other lines, and allow explicit unassigned',()=>{
  const actual=api.assignAppointmentDraftStaff(lines,id(1),id(32));assert.equal(actual[0].staffId,id(32));assert.equal(actual[1].staffId,id(32));assert.equal(actual[2],custom);
  assert.ok(api.assignAppointmentDraftStaff(lines,id(1),null).slice(0,2).every(l=>l.staffId===null));
});
test('one-choice addon replaces its peer, toggles off explicitly and inherits only its actual parent',()=>{
  const updated=api.setAppointmentDraftAddon(lines,id(1),id(12),[id(11),id(12)],id(91));assert.deepEqual(updated,[root,{key:id(91),serviceId:id(12),staffId:id(30),parentKey:id(1)},custom]);
  assert.deepEqual(api.setAppointmentDraftAddon(lines,id(1),id(11),[id(11)],id(91)),[root,custom]);
  assert.equal(api.setAppointmentDraftAddon(lines,id(2),id(12),[],id(91)),lines,'an addon cannot become a main-service parent');
});
test('payload carries changed selection/notes only and never sends price, duration, totals or a client end time',()=>{
  const baseline={startLocal:'2026-12-11T14:00',publicNotes:'Before',internalNotes:'Private',overrideReason:'',lines};
  const next={...baseline,startLocal:'2026-12-12T15:30',publicNotes:'',overrideReason:'  Explicit owner reason  '};const payload=api.appointmentEditPayload(next,baseline);
  assert.deepEqual(payload,{lines,startLocal:next.startLocal,publicNotes:'',overrideReason:'Explicit owner reason'});assert.equal(api.appointmentEditMaterial(next,baseline),true);
  for(const forbidden of['endLocal','endAt','price','total','duration','unitPrice'])assert.equal(forbidden in payload,false);
});
test('acknowledged canonical view preserves money links/customer/history and uses only real saved line IDs',()=>{
  const booking={id:id(90),salon_id:id(91),lines:[],customer:{name:'Original'},deposit_paid_cents:2000,deposit_receipt_url:'https://pay.stripe.com/synthetic',events:[{id:'history'}],inspiration:{id:'inspiration'}};
  const line={key:id(1),lineId:id(1),serviceId:id(10),parentKey:null,lineType:'service',name:'Canonical saved service',category:'Nails',description:null,staffId:id(30),unitPrice:47,quantity:2,lineTotal:94,durationMinutes:57,cleanupBufferMinutes:7,startAt:'2026-12-11T21:00:00Z',endAt:'2026-12-11T22:04:00Z',serviceNote:'Saved note',internalStaffNote:'Private note'};
  const committed={booking:{id:id(90),salonId:id(91),expectedUpdatedAt:'2026-12-10T15:01:00Z',status:'confirmed',confirmationStatus:'confirmed',publicNotes:null,internalNotes:'Canonical private'},startAt:line.startAt,endAt:line.endAt,total:94,lines:[line]};
  const result=api.appointmentCommittedBooking(booking,committed,[{id:id(30),name:'Nene'}]);assert.equal(result.subtotal,94);assert.equal(result.lines[0].id,id(1));assert.equal(result.lines[0].quantity,2);assert.equal(result.lines[0].assignedStaffName,'Nene');assert.equal(result.customer,booking.customer);assert.equal(result.events,booking.events);assert.equal(result.inspiration,booking.inspiration);assert.equal(result.deposit_paid_cents,2000);assert.equal(result.deposit_receipt_url,booking.deposit_receipt_url);assert.equal(result.notes,null);
  assert.throws(()=>api.appointmentCommittedBooking(booking,{...committed,lines:[{...line,lineId:null}]},[]),/could not be checked/);assert.throws(()=>api.appointmentCommittedBooking(booking,{...committed,booking:{...committed.booking,id:id(99)}},[]),/could not be checked/);
});
