import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import ts from 'typescript';
import * as crypto from 'node:crypto';

test('Market cron rotates past unfinished checkouts and failed provider reads, with observable DB failures', async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create table market_card_purchases(id uuid primary key default gen_random_uuid(),status text,session_id text,subscription_id text,
      created_at timestamptz default now(),updated_at timestamptz default now());`);
  await db.exec(readFileSync('supabase/migrations/20261225031000_market_reconciliation_queue.sql','utf8'));
  const queue=async()=>(await db.query('select market_card_reconcile_queue() as value')).rows[0].value;
  let readError=false,writeError=false;
  const visits=[];
  const client={
    rpc:async name=>{
      assert.equal(name,'market_card_reconcile_queue');
      return readError?{error:{message:'unavailable'}}:{data:await queue()};
    },
    from:table=>{
      if(table!=='market_card_purchases'){
        const q={select:()=>q,neq:()=>q,eq:()=>q,order:()=>q,limit:async()=>({data:[]})};return q;
      }
      return {update:patch=>{
        const filters={};
        const run=async()=>{
          if(writeError)return {error:{message:'unavailable'}};
          const keys=Object.keys(patch);
          const values=[...Object.values(patch),filters.id,filters.reconcile_attempted_at];
          const fields=keys.map((key,i)=>key+'=$'+(i+1));
          const rows=await db.query('update market_card_purchases set '+fields.join(',')+
            ' where id=$'+(keys.length+1)+' and reconcile_attempted_at is not distinct from $'+(keys.length+2)+' returning *',values);
          return {data:rows.rows[0]??null};
        };
        const q={eq:(k,v)=>{filters[k]=v;return q},is:(k,v)=>q.eq(k,v),not:()=>q,or:()=>q,select:()=>q,maybeSingle:run,single:run};
        return q;
      }};
    },
  };
  const imports={'node:crypto':crypto,'@/lib/market-payments':{marketServiceClient:()=>client},
    '@/lib/platform-payment':{paymentConfig:async()=>({secretKey:'synthetic',mode:'live'})},
    '@/lib/market-tax':{refreshMarketTaxProvider:async()=>{}},
    '@/lib/market-card':{syncCardSubscription:async (sub,id)=>{visits.push({sub,id});if(sub.startsWith('sub_fail'))throw Error('provider not available');return true}}};
  const code=ts.transpileModule(readFileSync('app/api/payments/reconcile/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const route={};
  new Function('exports','require','process','fetch',code)(route,key=>imports[key],{env:{CRON_SECRET:'synthetic'}},()=>{throw Error('No network')});
  const run=async()=>{
    const response=await route.GET(new Request('https://fixture.invalid/',{headers:{authorization:'Bearer synthetic'}}));
    return {status:response.status,...await response.json()};
  };
  assert.equal((await route.GET(new Request('https://fixture.invalid/'))).status,401);
  await db.exec("insert into market_card_purchases(status,created_at) select 'creating',now()-interval '7 days' from generate_series(1,29)");
  for(const n of [29,30,31]){
    const purchase=(await db.query("insert into market_card_purchases(status,subscription_id) values('active','sub_Example') returning id")).rows[0];
    const result=await run();
    assert.equal(result.status,200);assert.equal(result.failed,0);assert.equal(result.attempted,1);
    assert.equal(result.awaitingIds,n);assert.ok(result.oldestAwaitingAt);assert.ok(result.lastProgressAt);
    assert.deepEqual(visits.at(-1),{sub:'sub_Example',id:purchase.id});
    assert.equal((await run()).attempted,0,'cooldown also applies to a rapid cron replay');
    await db.exec("insert into market_card_purchases(status) values ('creating')");
  }
  await db.exec(`insert into market_card_purchases(status,subscription_id,created_at)
    select 'active','sub_fail'||n,now()-interval '3 days' from generate_series(1,30) n;
    insert into market_card_purchases(status,subscription_id) values ('active','sub_Later'),('refunded','sub_Closed');`);
  const first=await run();assert.equal(first.failed,30);assert.equal(first.attempted,30);
  assert.equal((await run()).checked,1);assert.equal(visits.at(-1).sub,'sub_Later');
  assert.ok(!visits.some(v=>v.sub==='sub_Closed'));
  await db.exec("update market_card_purchases set reconcile_attempted_at=now()-interval '6 minutes' where reconcile_outcome='failed'");
  writeError=true;assert.equal((await run()).status,503);writeError=false;
  readError=true;assert.deepEqual(await run(),{status:503,error:'Purchase queue unavailable',checked:0,failed:1});
  await db.exec('set role authenticated');await assert.rejects(queue,/permission denied/);
});
