import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const source=readFileSync('lib/staff-appointments.ts','utf8'),ast=ts.createSourceFile('staff-appointments.ts',source,ts.ScriptTarget.Latest,true);
const functions=['normalizeStatus','normalizeLineStatus','mapAppointmentLines'].map(name=>{const node=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);assert.ok(node,name);return node.getText(ast);}).join('\n');
const code=ts.transpileModule(functions,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const mapAppointmentLines=new Function(code+';return mapAppointmentLines;')();
test('actual staff projection carries payment/salon scope while retaining its hidden-contact boundary',()=>{
  const base={id:'line',booking:{id:'booking',salon_id:'salon',payment_status:'pending',status:'pending',confirmation_status:'requested',customer_phone:'must-not-project'},line_status:'scheduled',line_total:40,scheduled_start_at:'2099-12-11T15:00:00Z',scheduled_end_at:'2099-12-11T15:35:00Z'};
  const [row]=mapAppointmentLines([base],new Map(),{});assert.equal(row.paymentStatus,'pending');assert.equal(row.salonId,'salon');assert.equal(row.bookingId,'booking');assert.equal(row.customerPhone,null);assert.equal(row.customerContactVisible,false);
  const [legacy]=mapAppointmentLines([{...base,booking:{id:'booking',status:'scheduled',confirmation_status:'confirmed'}}],new Map(),{});assert.equal(legacy.paymentStatus,'not_required');assert.equal(legacy.status,'confirmed');
});
