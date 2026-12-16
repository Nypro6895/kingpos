import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {bookingReadFixture} from '../tests/helpers/booking-read-runtime-fixture.mjs';

// Executes actual before/after loaders with synthetic IO only. Does not connect
// to a database, authenticate a real person, send messages or modify business data.
const baselineCommit=execFileSync('git',['rev-parse','5e27933'],{encoding:'utf8'}).trim();
const old=path=>execFileSync('git',['show',baselineCommit+':'+path],{encoding:'utf8'});
const hash=value=>createHash('sha256').update(value).digest('hex');
const beforeBooking=old('lib/bookings.ts'),beforeBeauty=old('lib/beauty-relationship.ts');
const results=[];
for(const count of [0,1,3,25,105]){
 const before=bookingReadFixture({count,bookingSource:beforeBooking,beautySource:beforeBeauty}),after=bookingReadFixture({count});
 const oldResult=await before.read(),newResult=await after.read();assert.deepEqual(newResult,oldResult);
 const summarize=fixture=>({networkQueries:fixture.events.filter(event=>event.phase==='start').length,authenticatedClientConstructions:fixture.clients.length,customerViewChecks:fixture.permissions.filter(permission=>permission==='customers.view').length,queryStarts:fixture.events.filter(event=>event.phase==='start').map(event=>event.name)});
 results.push({syntheticBookings:count,uniqueCustomers:count,completeDtoIdentical:true,dtoSha256:hash(JSON.stringify(newResult)),before:summarize(before),after:summarize(after)});
}
const evidence={recordedAt:new Date().toISOString(),baselineCommit,scope:'Owner full booking workspace after unchanged context/authentication; actual TypeScript loader and profile mapper with deterministic synthetic database IO',limitations:['Network boundary counts are not live latency or physical-device measurements.','Per-customer SQL authority checks still execute inside the invoker batch wrapper.','One-customer reads keep the same number of database requests; their improvement comes from dependency-wave scheduling.','The complete workspace still awaits all required catalogs/history/money fields; Glance remains a read-only preview.'],sourceSha256:{beforeBookings:hash(beforeBooking),beforeBeauty:hash(beforeBeauty),afterBookings:hash(readFileSync('lib/bookings.ts')),afterBeauty:hash(readFileSync('lib/beauty-relationship.ts')),batchMigration:hash(readFileSync('supabase/migrations/20261216020000_booking_beauty_profile_batch.sql'))},results};
mkdirSync('artifacts/notification-booking-read-latency-20261215',{recursive:true});
writeFileSync('artifacts/notification-booking-read-latency-20261215/read-boundaries.json',JSON.stringify(evidence,null,2)+'\n');
console.log(JSON.stringify(results.map(({syntheticBookings,before,after,completeDtoIdentical})=>({syntheticBookings,beforeQueries:before.networkQueries,afterQueries:after.networkQueries,beforeClients:before.authenticatedClientConstructions,afterClients:after.authenticatedClientConstructions,completeDtoIdentical})),null,2));
