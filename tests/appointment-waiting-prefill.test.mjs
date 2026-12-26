import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import ts from 'typescript';

function load(file, dependencies = {}) {
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  }).outputText, {
    module, exports: module.exports, crypto: {randomUUID},
    require(name) { if (name in dependencies) return dependencies[name]; throw new Error(`Unexpected runtime dependency: ${name}`); },
  }, {filename: file});
  return module.exports;
}
const selection = load('lib/appointment-waiting-selection.ts');
const held = load('lib/held-pos-ticket.ts', {
  '@/lib/appointment-waiting-selection': selection,
  '@/lib/portable-device-storage': {portableDeviceStorage: {}},
});
const services = new Set(['manicure', 'pedicure']);
const staff = new Set(['A', 'B']);
const request = (id, name, staffId) => ({id, name, assignedStaffId:staffId, assignedStaffName:staffId});
const visit = {
  id:'visit', appointmentId:'booking', assignedStaffId:'A', assignedStaffName:'A',
  requestedServices:[request('manicure','Manicure','A'),request('pedicure','Pedicure','B')],
};
const plain = value => JSON.parse(JSON.stringify(value));

test('repeated service prefills consume individual booked staff in the current priced cart only', () => {
  const rows = ['A','B'].map((staffId,index) => Object.freeze({
    bookingLineId:String(index+1),serviceId:'manicure',serviceName:'Manicure',staffId,staffName:staffId,
  }));
  const draft = selection.appointmentWaitingSelection({...visit,appointmentAssignments:Object.freeze(rows)},services,staff);
  const suggest = (priced,available=staff,assignments=draft.appointmentAssignments) =>
    selection.appointmentServiceStaffId(assignments,'manicure',available,priced);
  const a = {service_id:'manicure',staff_id:'A'}, b = {...a,staff_id:'B'};
  assert.equal(draft.selectedStaffId,'A');
  assert.equal(suggest([a]),'B');
  assert.equal(suggest([b]),'A');
  assert.equal(suggest([a,b]),null);
  assert.equal(suggest([a,a]),null);
  assert.equal(suggest([{...a,staff_id:'other'}]),null);
  assert.equal(suggest([{...a,service_id:'pedicure'}]),'A');
  assert.equal(suggest([a],new Set(['A'])),null);
  assert.equal(suggest([],staff,rows.map(row=>({...row,bookingLineId:''}))),null);
  assert.equal(suggest([a],staff,rows.map(row=>({...row,staffId:'A'}))),'A');
  assert.equal(suggest([a],staff,[rows[0],{...rows[1],staffId:null}]),null);
  assert.equal(suggest([a],staff,plain(rows)),'B');
  assert.equal(suggest([]),'A');
  const requested = [visit.requestedServices[0],visit.requestedServices[0],visit.requestedServices[1]];
  assert.deepEqual(plain(selection.remainingRequestedServices(requested,[a])),visit.requestedServices);
  assert.deepEqual(plain(selection.remainingRequestedServices(requested,[a,b])),[visit.requestedServices[1]]);
});

test('the actual live draft action mapper retains booked staff metadata for display snapshots', () => {
  const source = ts.createSourceFile('actions.ts',fs.readFileSync('app/pos/actions.ts','utf8'),ts.ScriptTarget.Latest,true);
  const mapper = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'normalizeRequestedService');
  assert.ok(mapper,'actual snapshot normalizer exists');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(`${mapper.getText(source)}\nexports.parse = normalizeRequestedService;`,{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,{exports});
  const customer = {id:'customer',visitId:'checkin',requestedServices:[exports.parse({...request('manicure','Manicure','A'),basePrice:35})]};
  const current = {customerId:null,customerVisitId:null,selectedStaffId:'B'};
  assert.equal(customer.requestedServices[0].assignedStaffId,'A');
  assert.equal(selection.appointmentCustomerSelection(customer,current,services,staff).selectedStaffId,'A');
  assert.equal(exports.parse({id:'manicure',name:'Manicure',assignedStaffId:{invalid:true}}).assignedStaffId,null);
});

test('opening booked Waiting selects A and its service without overwriting the cart priced lines', () => {
  const lines = [{staffId:'B',serviceId:'other',amount:40}];
  const current = {selectedStaffId:'B',selectedServiceId:'other',editingLineId:'old-line',amountInput:'40',lines};
  const next = {...current,...selection.appointmentWaitingSelection(visit,services,staff)};
  assert.equal(next.selectedStaffId,'A');assert.equal(next.selectedServiceId,'manicure');
  assert.equal(next.editingLineId,null);assert.equal(next.amountInput,'');
  assert.equal(next.lines,lines);assert.deepEqual(lines,[{staffId:'B',serviceId:'other',amount:40}]);
});

test('each booked service keeps its own staff after the row is removed from Waiting', () => {
  const draft = selection.appointmentWaitingSelection(visit,services,staff);
  assert.equal(selection.appointmentServiceStaffId(draft.appointmentAssignments,'manicure',staff),'A');
  assert.equal(selection.appointmentServiceStaffId(draft.appointmentAssignments,'pedicure',staff),'B');
  const restored = JSON.parse(JSON.stringify(draft));
  assert.equal(selection.appointmentServiceStaffId(restored.appointmentAssignments,'pedicure',staff),'B');
});

test('effective manual assignment DTO takes precedence over legacy booking snapshots', () => {
  const appointmentAssignments = [{bookingLineId:'line',serviceId:'manicure',serviceName:'Manicure',staffId:'B',staffName:'B'}];
  const next = selection.appointmentWaitingSelection({...visit,appointmentAssignments},services,staff);
  assert.equal(next.selectedStaffId,'B');assert.equal(next.appointmentAssignments,appointmentAssignments);
});

test('explicit Any staff on a service does not fall back to a different service staff', () => {
  const next = selection.appointmentWaitingSelection({...visit,requestedServices:[request('manicure','Manicure',null)]},services,staff);
  assert.equal(next.selectedStaffId,null);
});

test('missing or inactive booked staff never inherits the previous selected B', () => {
  const next = selection.appointmentWaitingSelection({...visit,assignedStaffId:'inactive',requestedServices:[request('manicure','Manicure','inactive')]},services,staff);
  assert.equal(next.selectedStaffId,null);
});

test('legacy appointment rows without service staff metadata use their assigned staff', () => {
  const next = selection.appointmentWaitingSelection({...visit,requestedServices:[{id:'manicure',name:'Manicure'}]},services,staff);
  assert.equal(next.selectedStaffId,'A');
});

test('opening a walk-in removes appointment bindings without changing normal staff selection', () => {
  const current = {selectedStaffId:'B',selectedServiceId:'pedicure',editingLineId:'line',amountInput:'35',appointmentStaffSelectionExplicit:true,appointmentAssignments:[{}]};
  const next = {...current,...selection.appointmentWaitingSelection({...visit,appointmentId:null},services,staff)};
  assert.equal(next.selectedStaffId,'B');assert.equal(next.editingLineId,'line');assert.equal(next.amountInput,'35');
  assert.equal(next.appointmentAssignments,undefined);assert.equal(next.appointmentStaffSelectionExplicit,undefined);
});

test('paired check-in preselects booked A before Waiting has refreshed', () => {
  const current = {customerId:null,customerVisitId:null,selectedStaffId:'B',selectedServiceId:'pedicure',editingLineId:'old-line',amountInput:'35'};
  const customer = {id:'customer',visitId:'new-checkin',requestedServices:visit.requestedServices};
  const next = {...current,...selection.appointmentCustomerSelection(customer,current,services,staff)};
  assert.equal(next.selectedStaffId,'A');assert.equal(next.selectedServiceId,'manicure');
  assert.equal(next.editingLineId,null);assert.equal(next.amountInput,'');
  assert.equal(selection.appointmentServiceStaffId(next.appointmentAssignments,'pedicure',staff),'B');
});

test('a repeated display snapshot preserves an explicit staff adjustment on the same visit', () => {
  const current = {customerId:'customer',customerVisitId:'new-checkin',selectedStaffId:'B',appointmentStaffSelectionExplicit:true,
    appointmentAssignments:selection.appointmentSelectionAssignments(visit)};
  const customer = {id:'customer',visitId:'new-checkin',requestedServices:visit.requestedServices};
  assert.deepEqual(plain(selection.appointmentCustomerSelection(customer,current,services,staff)),{});
});

test('a named appointment snapshot hydrates missing bindings for an already selected visit', () => {
  const current = {customerId:'customer',customerVisitId:'new-checkin',selectedStaffId:'B'};
  const customer = {id:'customer',visitId:'new-checkin',requestedServices:visit.requestedServices};
  assert.equal(selection.appointmentCustomerSelection(customer,current,services,staff).selectedStaffId,'A');
});

test('walk-in snapshot null metadata clears old binding without disturbing normal inputs', () => {
  const current = {customerId:'old',customerVisitId:'old-checkin',selectedStaffId:'B',selectedServiceId:'pedicure',editingLineId:'line',amountInput:'35',
    appointmentAssignments:selection.appointmentSelectionAssignments(visit)};
  const customer = {id:'new',visitId:'walkin',requestedServices:[request('manicure','Manicure',null)]};
  const next = {...current,...selection.appointmentCustomerSelection(customer,current,services,staff)};
  assert.equal(next.selectedStaffId,'B');assert.equal(next.selectedServiceId,'pedicure');
  assert.equal(next.editingLineId,'line');assert.equal(next.amountInput,'35');assert.equal(next.appointmentAssignments,undefined);
});

test('opening a held appointment with no priced line preselects the booked service staff', () => {
  const ticket = {visitId:'visit',customerId:'customer',customerName:'Maya',appointmentId:'booking',revision:4,status:'waiting',requestedServices:[],offers:[],lines:[],
    appointmentAssignments:[{bookingLineId:'booked-line',serviceId:'manicure',serviceName:'Manicure',staffId:'A',staffName:'A'}]};
  const cart = held.heldTicketOwnerCart(ticket);
  assert.equal(cart.staffId,'A');assert.equal(cart.serviceId,'manicure');assert.equal(cart.heldTicket.revision,4);
  assert.deepEqual(plain(cart.lines),[]);
});

test('opening an existing priced held ticket keeps its saved staff and amounts', () => {
  const ticket = {visitId:'visit',customerId:'customer',customerName:'Maya',appointmentId:'booking',revision:5,status:'in_service',requestedServices:[],offers:[],
    appointmentAssignments:[{bookingLineId:'booked-line',serviceId:'manicure',serviceName:'Manicure',staffId:'A',staffName:'A'}],
    lines:[{id:'priced',staffId:'B',staffName:'B',serviceId:'manicure',serviceName:'Manicure',amount:35}]};
  const cart = held.heldTicketOwnerCart(ticket);
  assert.equal(cart.lines[0].staffId,'B');assert.equal(cart.lines[0].total,35);assert.equal(cart.activeLineId,'priced');
  assert.equal(cart.staffId,null);assert.equal(cart.serviceId,null);
});
