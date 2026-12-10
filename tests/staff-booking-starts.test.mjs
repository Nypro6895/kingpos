import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const output=await build({entryPoints:['lib/staff-booking-starts.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {staffAvailableStarts}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
const start=(time,extra={})=>({startLocal:`2026-12-11T${time}`,startAt:`2026-12-11T${time}:00Z`,...extra});

test('staff start choices reject malformed payloads and stale dates',()=>{
  assert.deepEqual(staffAvailableStarts(null,'2026-12-11'),[]);
  assert.deepEqual(staffAvailableStarts([start('09:00')],'invalid'),[]);
  assert.deepEqual(staffAvailableStarts([null,{},start('29:00'),start('10:80'),start('09:00',{startLocal:'2026-12-12T09:00'}),start('09:15',{startAt:'invalid'})],'2026-12-11'),[]);
});
test('staff start choices sort, deduplicate local clocks and expose no end plans',()=>{
  const input=[start('11:00',{endAt:'2026-12-11T12:00:00Z',lines:[{private:'unneeded'}]}),start('09:00'),start('09:00',{startAt:'2026-12-11T10:00:00Z'})];
  const before=structuredClone(input);
  assert.deepEqual(staffAvailableStarts(input,'2026-12-11'),[start('09:00'),start('11:00')]);
  assert.deepEqual(input,before,'server response is not mutated');
});
test('staff start choices retain late hours for salons using a five-minute interval',()=>{
  const input=Array.from({length:288},(_,i)=>start(`${String(Math.floor(i*5/60)).padStart(2,'0')}:${String(i*5%60).padStart(2,'0')}`));
  const choices=staffAvailableStarts(input,'2026-12-11');
  assert.equal(choices.length,288);assert.equal(choices.at(-1).startLocal,'2026-12-11T23:55');
});
