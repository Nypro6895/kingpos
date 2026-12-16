import test from 'node:test';import assert from 'node:assert/strict';import{build}from'esbuild';import{createRequire}from'node:module';
const require=createRequire(import.meta.url),module={exports:{}};new Function('module','exports','require',(await build({entryPoints:['lib/booking-status-receipt.ts'],bundle:true,write:false,platform:'node',format:'cjs'})).outputFiles[0].text)(module,module.exports,require);
const {canApplyBookingConfirmation}=module.exports,row={id:'booking',updated_at:'2026-12-16T10:00:00.123456Z'},receipt={id:'booking',status:'confirmed',confirmationStatus:'confirmed',updatedAt:'2026-12-16T10:00:00.123457Z'};
test('exact acknowledgement comparisons preserve PostgreSQL microseconds and reject old, changed, foreign or incomplete rows',()=>{
 assert.equal(canApplyBookingConfirmation(row,row.updated_at,receipt),true);
 assert.equal(canApplyBookingConfirmation({...row,updated_at:'2026-12-16T04:00:00.123456-06:00'},row.updated_at,receipt),true);
 for(const next of[undefined,{...receipt,id:'other'},{...receipt,status:'cancelled'},{...receipt,confirmationStatus:'requested'},{...receipt,updatedAt:row.updated_at},{...receipt,updatedAt:'invalid'}])assert.equal(canApplyBookingConfirmation(row,row.updated_at,next),false);
 for(const version of['2026-12-16T10:00:00.123455Z','2026-12-16T10:00:00.123457Z','invalid'])assert.equal(canApplyBookingConfirmation({...row,updated_at:version},row.updated_at,receipt),false);
});
