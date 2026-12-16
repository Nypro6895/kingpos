import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({entryPoints:['lib/public-booking-calendar-bounds.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {publicBookingCalendarBounds:bounds,clampPublicBookingCalendarDate:clamp,publicBookingCalendarStartAllowed:allows}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const settings={onlineBookingWindowEnabled:true,minimumLeadTimeMinutes:120,maximumAdvanceWindowDays:2,timezoneIana:'America/Chicago'};

test('calendar dates follow the salon timezone and lead time across midnight',()=>{
 const now=Date.parse('2026-12-16T05:30:00Z');
 assert.deepEqual(bounds(settings,now),{minDate:'2026-12-16',maxDate:'2026-12-17',minStart:now+120*60000,maxStart:now+2*86400000});
 assert.equal(clamp('2026-12-15',settings,now),'2026-12-16');
 assert.equal(clamp('2099-01-01',settings,now),'2026-12-17');
 assert.equal(clamp('2026-02-30',settings,now),'2026-12-16');
});
test('elapsed-day bounds stay correct across DST and include exact start boundaries',()=>{
 const now=Date.parse('2026-03-08T05:30:00Z'); // Mar 7 23:30 CST, before the spring transition.
 const policy={...settings,maximumAdvanceWindowDays:1};
 assert.equal(bounds(policy,now).maxDate,'2026-03-09'); // 24 elapsed hours ends Mar 9 00:30 CDT.
 assert.equal(allows(new Date(now+120*60000).toISOString(),policy,now),true);
 assert.equal(allows(new Date(now+120*60000-1).toISOString(),policy,now),false);
 assert.equal(allows(new Date(now+86400000).toISOString(),policy,now),true);
 assert.equal(allows(new Date(now+86400000+1).toISOString(),policy,now),false);
 assert.equal(allows(new Date(now).toISOString(),{...policy,minimumLeadTimeMinutes:0},now),false);
 assert.equal(allows(new Date(now+1).toISOString(),{...policy,minimumLeadTimeMinutes:0},now),true);
});
test('disabled and pre-opt-in salons keep unlimited explicit dates',()=>{
 const now=Date.parse('2026-12-16T05:30:00Z');
 for(const flag of [false,undefined]){
  const policy={...settings,onlineBookingWindowEnabled:flag};
  assert.equal(bounds(policy,now).minDate,'2026-12-15');
  assert.equal(bounds(policy,now).maxDate,undefined);
  assert.equal(clamp('2099-12-11',policy,now),'2099-12-11');
  assert.equal(allows('2099-12-11T16:00:00Z',policy,now),true);
 }
});
