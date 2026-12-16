import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {bookingReadFixture} from './helpers/booking-read-runtime-fixture.mjs';
const baseline='5e27933';
const original=path=>execFileSync('git',['show',baseline+':'+path],{encoding:'utf8'});
const turns=async(count=8)=>{for(let i=0;i<count;i++)await new Promise(setImmediate);};
const queries=f=>f.events.filter(event=>event.phase==='start');

test('same complete booking DTO preserves every field against the frozen pre-optimization source',async()=>{
 for(const detailOnly of [false,true])for(const rich of [false,true]){
  const old=bookingReadFixture({rich,bookingSource:original('lib/bookings.ts'),beautySource:original('lib/beauty-relationship.ts')}),current=bookingReadFixture({rich});
  const actual=await current.read({detailOnly});assert.deepEqual(actual,await old.read({detailOnly}));
  if(rich){assert.equal(actual.bookings[0].posTicket.totals.total,60);assert.equal(actual.bookings[0].noShowCount,2);assert.equal(actual.bookings[0].inspiration.source_title_snapshot,'Synthetic reference');assert.equal(actual.requests[0].customerName,'Synthetic request customer');}
 }
});
test('slow editor catalog cannot postpone booking detail, customer profile or add-on reads',async()=>{
 const f=bookingReadFixture({hold:['services']});let settled=false;
 const work=f.read().then(value=>{settled=true;return value;});
 await turns();
 for(const name of ['booking_lines','booking_status_events','booking_inspirations','pos_tickets','service_add_on_links','resolve_beauty_profiles_for_salon_customers','get_booking_no_show_counts'])assert.ok(queries(f).some(query=>query.name===name),name+' starts before held service catalog completes');
 assert.equal(settled,false,'full DTO still waits for required catalog, without fake defaults');
 f.release('services');assert.equal((await work).bookings.length,3);
});
test('history cannot hold profile/no-show or request-identity reads and financial source mapping stays canonical',async()=>{
 const f=bookingReadFixture({rich:true,hold:['booking_status_events']});let settled=false;
 const work=f.read().then(value=>{settled=true;return value;});await turns();
 for(const name of ['users','ticket_financial_sources','resolve_beauty_profiles_for_salon_customers','get_booking_no_show_counts'])assert.ok(queries(f).some(query=>query.name===name),name+' is independent of held history');
 assert.equal(settled,false);f.release('booking_status_events');assert.equal((await work).bookings[0].posTicket.totals.total,60);
});
test('profile batch replaces N network calls without changing enriched booking output',async()=>{
 const old=bookingReadFixture({bookingSource:original('lib/bookings.ts'),beautySource:original('lib/beauty-relationship.ts')}),current=bookingReadFixture();
 await old.read();await current.read();
 assert.equal(queries(old).length,18);assert.equal(queries(current).length,16);
 assert.equal(queries(old).filter(query=>query.name==='resolve_beauty_profile_for_salon_customer').length,3);
 assert.equal(queries(current).filter(query=>query.name==='resolve_beauty_profiles_for_salon_customers').length,1);
 assert.equal(current.clients.length,2,'one workspace and one profile-batch authenticated client');
 assert.equal(current.permissions.filter(name=>name==='customers.view').length,1);
});
test('a failed required catalog rejects the full read while dependent work is observed safely',async()=>{
 const f=bookingReadFixture({fail:{services:true}});
 await assert.rejects(f.read(),/services unavailable/);await turns();
 assert.ok(queries(f).some(query=>query.name==='booking_lines'));
});
