// Existing owned, network-isolated fixture only. No booking or assignment writes.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createClient} from '@supabase/supabase-js';
import {refreshSyntheticCookie} from './qa-notification-confirm-perf.mjs';

const root='C:\\Reylumi-worktrees\\notification-confirm-20261215';
assert.equal(process.cwd().toLowerCase(),root.toLowerCase());
const meta=JSON.parse(readFileSync('artifacts/notification-confirm-20261215/full-source/preview-server.json','utf8'));
assert.equal(meta.source,root);assert.equal(meta.fixture.network,'none');
const docker=process.env.TEST_DOCKER_PATH||'C:/Program Files/Docker/Docker/resources/bin/docker.exe';
const context=process.env.TEST_DOCKER_CONTEXT||'desktop-linux';
const hidden=[];
function command(args,input){const result=spawnSync(docker,['--context',context,...args],{input,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:8*1024*1024});if(result.status!==0)throw Error('Owned fixture command failed (details withheld).');return result.stdout.trim();}
const container=JSON.parse(command(['inspect',meta.fixture.db,'--format','{"label":{{json (index .Config.Labels "com.codex.task")}},"network":{{json .HostConfig.NetworkMode}},"ports":{{json .HostConfig.PortBindings}}}']));
assert.equal(container.label,meta.fixture.label);assert.equal(container.network,'none');assert.equal(Object.keys(container.ports||{}).length,0);
const sql=text=>command(['exec','-i',meta.fixture.db,'psql','-X','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d','postgres','-At'],text);
function request(port,url,method,body){const quote=value=>JSON.stringify(String(value));const config=[`url = ${quote(`http://127.0.0.1:${port}${url}`)}`,`request = ${quote(method)}`,'silent','show-error','include','max-time = 20','header = "Content-Type: application/json"',`data = ${quote(JSON.stringify(body))}`].join('\n');const raw=command(['exec','-i',meta.fixture.db,'curl','--config','-'],config);const at=raw.indexOf('\r\n\r\n')>=0?raw.indexOf('\r\n\r\n'):raw.indexOf('\n\n');const sep=raw.includes('\r\n\r\n')?4:2;assert.match(raw.slice(0,at),/^HTTP\/\S+ 2\d\d/);return JSON.parse(raw.slice(at+sep));}
const fingerprint=()=>sql("select json_build_object('bookings', (select md5(string_agg(row_to_json(b)::text,'' order by id)) from public.bookings b),'lines',(select md5(string_agg(row_to_json(l)::text,'' order by id)) from public.booking_lines l))");
const before=fingerprint();
const login=await fetch(meta.staffLoginUrl,{redirect:'manual'});assert.equal(login.status,302);
const cookies=login.headers.getSetCookie().map(value=>{const match=/^([^=]+)=([^;]*)/.exec(value);return{name:match[1],value:match[2]};});
const sets={staff:cookies};
refreshSyntheticCookie({sql,json:text=>JSON.parse(sql(text)),request,rememberToken:value=>hidden.push(value)},sets,'staff');
const token=cookies.find(cookie=>cookie.name==='sb-access-token').value;hidden.push(token);
const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
assert.match(claims.sub,/^[0-9a-f-]{36}$/i);
const identity=JSON.parse(sql(`select json_build_object('staffId',s.id,'salonId',s.salon_id,'otherStaffId',(select other.id from public.staff other where other.salon_id=s.salon_id and other.id<>s.id limit 1)) from public.staff s join public.users u on u.id=s.user_id where u.auth_user_id='${claims.sub}' limit 1`));
assert.ok(identity.staffId&&identity.salonId&&identity.otherStaffId);
const client=createClient(new URL(meta.staffLoginUrl).origin,'isolated-notification-anon',{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
// The local proxy exposes PostgREST at /rest/v1; Supabase resolves this normally.
const cases=[];
for(const now of['2000-01-01T00:00:00.000Z',new Date().toISOString()]){
 const lineQuery=await client.from('booking_lines').select('id,booking_id,bookings!inner(status)').eq('salon_id',identity.salonId).eq('assigned_staff_id',identity.staffId).gte('scheduled_start_at',now).not('line_status','in','(cancelled,completed)').not('bookings.status','in','(cancelled,completed,no_show)');
 assert.equal(lineQuery.error,null);const expected=new Set(lineQuery.data.map(row=>row.booking_id)).size;
 const countQuery=staff=>client.from('bookings').select('id, booking_lines!inner(id)',{count:'exact',head:true}).eq('salon_id',identity.salonId).not('status','in','(cancelled,completed,no_show)').eq('booking_lines.salon_id',identity.salonId).eq('booking_lines.assigned_staff_id',staff).gte('booking_lines.scheduled_start_at',now).not('booking_lines.line_status','in','(cancelled,completed)');
 const result=await countQuery(identity.staffId);assert.equal(result.error,null);assert.equal(result.data,null);assert.equal(result.count,expected);
 const denied=await countQuery(identity.otherStaffId);assert.equal(denied.error,null);assert.equal(denied.count,0);
 cases.push({clock:now.startsWith('2000')?'all-fixture-future':'current',visibleLines:lineQuery.data.length,oldDistinctBookings:expected,headCount:result.count,headBody:null,unassignedStaffCount:denied.count});
}
assert.equal(fingerprint(),before,'Existing bookings and lines must remain identical.');
const result={checkedAt:new Date().toISOString(),fixtureNetwork:'none',normalSyntheticPasswordGrant:true,bookingDataUnchanged:true,realSupabaseClientAndPostgrest:true,cases,limits:'Existing four-row synthetic fixture verifies real HEAD/root-count/RLS behavior; scale/truncation covered separately without claiming production latency.'};
mkdirSync('artifacts/app-performance-wave2-20261216',{recursive:true});writeFileSync('artifacts/app-performance-wave2-20261216/staff-count-postgrest.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
hidden.fill('discarded');
