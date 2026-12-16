import test from'node:test';import assert from'node:assert/strict';import{build}from'esbuild';import{readFileSync}from'node:fs';import{execFileSync}from'node:child_process';import{createRequire}from'node:module';
const require=createRequire(import.meta.url),f=globalThis.todayStatisticsRead={calls:[],permissions:['booking.view']};
globalThis.todayStatsQuery=table=>{const q={};for(const name of['select','eq','gte','lt','lte','order','range','returns','in'])q[name]=()=>q;q.then=(resolve,reject)=>{f.calls.push(table);return Promise.resolve({data:table==='role_permissions'?[{permission_id:'permission'}]:table==='permissions'?f.permissions.map(code=>({code})):table==='customer_visits'?[{id:'visit',checked_in_at:'2026-12-16T00:00:00Z',status:'checked_in'}]:[],error:null}).then(resolve,reject);};return q;};
const mocks={
 'server-only':'', './dashboard-deadline':`export const withDashboardDeadline=promise=>promise;`,
 './supabase/server':`export const createAuthenticatedSupabaseServerClient=async()=>{globalThis.todayStatisticsRead.calls.push('auth');return{from:globalThis.todayStatsQuery,rpc:async()=>({data:{counterSales:0,counterSalesCount:0,redeemed:0,redeemedCount:0},error:null})};};`,
 '@/lib/supabase/server':`export const createAuthenticatedSupabaseServerClient=async()=>{globalThis.todayStatisticsRead.calls.push('auth');return{from:globalThis.todayStatsQuery};};`,
 '@/lib/current-context':`export const getCurrentBusinessContext=async()=>{throw Error('Unexpected context reload');};export const isOwnerMembership=()=>false;`,
 './bookings':`export const zonedDateTimeToUtcIso=({date,time})=>date+'T'+time+':00Z';`,
};
const source=process.env.TODAY_STATS_BASELINE_REF?execFileSync('git',['show',process.env.TODAY_STATS_BASELINE_REF+':lib/today-statistics-server.ts'],{encoding:'utf8'}):readFileSync('lib/today-statistics-server.ts','utf8');
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd()+'/lib',loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'today-source-authority',setup(api){api.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:process.cwd()}));}}]});
const module={exports:{}};new Function('module','exports','require',bundle.outputFiles[0].text)(module,module.exports,require);
function context(){return{user:{id:'actor'},accountId:'account',currentSalon:{id:'salon',status:'active'},currentMembership:{id:'membership',role_id:'role'},permissionCodes:f.permissions};}
test('Today visits-only read reuses its fresh render grants rather than refetching the role six times',async()=>{
 f.calls=[];f.permissions=['booking.view'];const data=await module.exports.loadTodayStatistics(context(),'2026-12-16','UTC',{visits:true,tickets:false});
 console.log(JSON.stringify({synthetic:true,authChecks:f.calls.filter(x=>x==='auth').length,roleQueries:f.calls.filter(x=>['role_permissions','permissions'].includes(x)).length,visitQueries:f.calls.filter(x=>x==='customer_visits').length}));
 assert.equal(data.checkIns,1);assert.equal(data.closedTickets,null);assert.equal(f.calls.filter(x=>x==='auth').length,1);assert.equal(f.calls.some(x=>['role_permissions','permissions'].includes(x)),false);
});
test('missing membership/permission and signed-out context never expose private statistics',async()=>{
 f.calls=[];f.permissions=[];const denied=await module.exports.loadTodayStatistics(context(),'2026-12-16','UTC',{visits:true,tickets:true});assert.equal(denied.checkIns,null);assert.equal(denied.closedTickets,null);assert.equal(f.calls.includes('customer_visits'),false);assert.equal(f.calls.includes('pos_tickets'),false);
 f.calls=[];f.permissions=['booking.view'];const absent={...context(),currentMembership:null};assert.equal((await module.exports.loadTodayStatistics(absent,'2026-12-16','UTC')).checkIns,null);assert.equal(f.calls.includes('customer_visits'),false);
 await assert.rejects(module.exports.loadTodayStatistics({...context(),user:null},'2026-12-16','UTC'),/access/);
});
