import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { giftApprovalFixture } from './helpers/gift-approval-fixture.mjs';
const require = createRequire(import.meta.url);

test('Gift approvals preserve owner proof and bind the exact displayed checkout, without live I/O', async t => {
  const f = await giftApprovalFixture();
  const { db, ids } = f;
  async function scenario(name, run) { await t.test(name, async () => { await f.reset(); await run(); }); }
  try {
    await scenario('normal wallet confirmation and lost-response retry keep the original expiry and revision', async () => {
      const expected = await f.quote(); const first = await f.approve(expected); const saved = await f.session();
      assert.equal(first.session.approved, true); assert.equal(saved.amount, 2500);
      const retry = await f.approve(expected); const after = await f.session();
      assert.deepEqual(retry, first); assert.equal(after.revision, saved.revision); assert.equal(after.approval_expires.getTime(), saved.approval_expires.getTime());
    });
    await scenario('a delayed approval cannot authorize a changed total', async () => {
      const expected = await f.quote();
      await db.exec("update gift_card_sessions set total=7500,receipt=receipt||'{\"lines\":[{\"total\":75}]}'::jsonb,revision=revision+1;update gift_card_sessions set receipt_key=gift_card_hash(receipt::text)");
      await assert.rejects(f.approve(expected), /Checkout changed/); assert.equal((await f.session()).approved, false);
      const fresh = await f.approve(await f.quote()); assert.equal(fresh.session.amount, 7500);
    });
    await scenario('same-total receipt edits and a different session also require review', async () => {
      const expected = await f.quote(); await db.exec('update gift_card_sessions set revision=revision+1');
      await assert.rejects(f.approve(expected), /Checkout changed/);
      await assert.rejects(f.approve({ ...await f.quote(), expectedSessionId: ids.otherSession }), /Checkout changed/);
    });
    await scenario('older and malformed approval requests fail safely without affecting wallet reads', async () => {
      for (const expected of [undefined, { expectedSessionId: ids.session }, { ...await f.quote(), expectedRevision: '0' }, { ...await f.quote(), expectedRevision: -1 }]) await assert.rejects(f.approve(expected), /Refresh/);
      assert.equal((await f.wallet('list')).cards.length, 1); assert.equal((await f.session()).approved, false);
      await assert.rejects(db.query('select reward_visit_gifts($1,$2)', [ids.visit, ids.card]), /Refresh/);
      const read = await db.query('select reward_visit_gifts($1,null) v', [ids.visit]); assert.equal(read.rows[0].v.cards.length, 1);
    });
    await scenario('phone recognition and another account cannot approve the card', async () => {
      const expected = await f.quote(); await f.actor(ids.staff);
      await f.command('wallet_request', { cardId: ids.card }); assert.equal((await f.session()).approved, false);
      await assert.rejects(f.approve(expected), /Card unavailable/);
      await assert.rejects(f.personal(ids.card, expected), /does not belong/);
      await f.actor(null); await assert.rejects(f.approve(expected), /Sign in/);
    });
    await scenario('personal visit confirmations use the same quote and retry rule', async () => {
      const expected = await f.quote(); const approved = await f.personal(ids.card, expected); assert.equal(approved.session.approved, true);
      assert.equal((await f.personal(ids.card, expected)).session.revision, approved.session.revision);
      await db.exec('update gift_card_sessions set revision=revision+1,approved=false');
      await assert.rejects(f.personal(ids.card, expected), /Checkout changed/); assert.equal((await f.session()).approved, false);
    });
    await scenario('expiry, transfers, generation changes and changed-customer cancellation do not replay approval', async () => {
      const expected = await f.quote(); await f.approve(expected);
      await db.exec("update gift_card_sessions set approval_expires=now()-interval '1 second'"); await assert.rejects(f.approve(expected), /Checkout changed/);
      await db.exec("update gift_card_sessions set approval_expires=now()+interval '1 minute';update gift_cards set generation=generation+1"); await assert.rejects(f.approve(expected), /Checkout changed/);
      await db.query('update gift_cards set owner_id=$1', [ids.staff]); await assert.rejects(f.approve(expected), /Card unavailable/);
      await db.exec("update gift_card_sessions set status='cancelled'"); await assert.rejects(f.approve(expected), /Checkout expired/);
    });
    await scenario('old internal approval helper is not directly callable by an authenticated client', async () => {
      await db.exec('set role authenticated');
      await assert.rejects(db.query("select gift_card_wallet_before_checkout_binding('approve','{}')"), /permission denied/);
      await db.exec('reset role');
    });
    await scenario('unclaimed bearer and owned presentation code behavior remains intact', async () => {
      const presentation = await f.wallet('present', { cardId: ids.card }); await f.actor(ids.staff);
      await f.command('code', { token: presentation.token }); assert.equal((await f.session()).approved, true);
      await f.newSession(ids.otherSession, 'synthetic-mobile-two'); const replay = await f.command('code', { token: presentation.token }, ids.otherSession); assert.match(replay.message, /Card unavailable/);
      await db.exec("update gift_cards set owner_id=null,generation=1"); const bearer = (await db.query('select gift_card_credentials($1) v', [ids.card])).rows[0].v;
      await f.command('code', { token: bearer.token }, ids.otherSession); assert.equal((await f.session(ids.otherSession)).approved, true);
    });
    await scenario('settlement still records one debit and safely replays its original result', async () => {
      await f.approve(await f.quote()); const s = await f.session(); await f.actor(ids.staff); await db.exec('begin');
      try {
        await db.query("insert into pos_tickets values($1,$2,'closed',$3,'FIXTURE-1')", [ids.ticket, ids.salon, ids.customer]); await db.query('insert into pos_payments values($1,$2,25)', [ids.ticket, ids.salon]);
        await db.query("select set_config('reylumi.gift_session',$1,true)", [ids.session]); const args = [s.id, s.revision, ids.ticket, JSON.stringify(s.receipt)];
        await db.query('select gift_card_finalize_session($1,$2,$3,$4::jsonb)', args); await db.query('select gift_card_finalize_session($1,$2,$3,$4::jsonb)', args);
        assert.equal((await db.query('select balance from gift_cards')).rows[0].balance, 7500); assert.equal((await db.query("select count(*)::integer n from gift_card_ledger where kind='redeem'")).rows[0].n, 1); await db.exec('commit');
      } catch (error) { await db.exec('rollback'); throw error; }
    });
  } finally { await db.close(); }
});

async function rewardsApiFixture(entry = 'app/api/rewards/route.ts') {
  const fixture = { authenticated: true, calls: [], error: null, session: {id:'00000000-0000-4000-8000-000000000001',mobile:'a'.repeat(64),status:'open',expires:new Date(Date.now()+600000).toISOString(),total:2500} }; globalThis.giftApprovalApiFixture = fixture;
  const stubs = {
    'next/server': 'export const after=fn=>fn();export class NextRequest extends Request{}',
    'next/headers': 'export const cookies=async()=>({get:()=>undefined});',
    '@/lib/supabase/server': `const client={rpc:async(name,args)=>{const f=globalThis.giftApprovalApiFixture;f.calls.push({name,args});return{data:{session:name==='gift_card_public'||name==='reward_visit_gifts'&&args.p_card===null?f.session:{approved:true}},error:f.error}}};export const createAuthenticatedSupabaseServerClient=async()=>globalThis.giftApprovalApiFixture.authenticated?client:null;export const createSupabaseServerClient=()=>client;`,
    '@/lib/current-context': 'export const getCurrentBusinessContext=async()=>({});',
    '@/lib/market-plugins': 'export const marketPluginContext=async()=>({});',
    '@/lib/platform-admin/auth': 'export const requirePlatformAdmin=async()=>{};',
    '@/lib/platform-admin/permissions': 'export const PLATFORM_ADMIN_PERMISSIONS={};',
    '@/lib/pos-staff-realtime-server': 'export const broadcastPosStaffChange=async()=>{};',
    '@/lib/gift-display-appearance': 'export const getGiftDisplayAppearance=async()=>{};',
    '@/lib/market-payments': 'export const marketServiceClient=()=>{throw Error("No provider or production operations in this fixture");};',
    '@/lib/gift-card-stripe': 'export const connectGiftStripe=async()=>{throw Error("No provider calls");};export const prepareGiftOnline=connectGiftStripe;export const syncGiftOnline=connectGiftStripe;',
    '@/lib/pos-settings': 'export const getCurrentSalonPosSettings=async()=>({});',
  };
  const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{ name: 'fixture', setup(b) { b.onResolve({ filter: /^(next\/server|next\/headers|@\/lib\/)/ }, a => stubs[a.path] ? ({ path: a.path, namespace: 'fixture' }) : undefined); b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: stubs[a.path] })); } }] });
  const module = { exports: {} }; new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, module, module.exports);
  const post = (body, origin = 'https://fixture.invalid') => module.exports.POST(new Request('https://fixture.invalid/api/rewards', { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify(body) }));
  return { fixture, post };
}

test('personal Gift API forwards only the displayed confirmation quote and rejects missing/invalid quotes', async () => {
  const { fixture, post } = await rewardsApiFixture();
  const id = '00000000-0000-4000-8000-000000000001'; const quote = { expectedSessionId: id, expectedRevision: 4, expectedTotal: 2500 };
  try {
    const valid = { scope: 'personal', op: 'gift-approve', args: { visitId: id, cardId: id, ...quote } };
    assert.equal((await post(valid, null)).status, 403); assert.equal(fixture.calls.length, 0);
    fixture.authenticated = false; assert.equal((await post(valid)).status, 400); assert.equal(fixture.calls.length, 0); fixture.authenticated = true;
    for (const args of [{ visitId: id, cardId: id }, { ...valid.args, expectedRevision: '4' }, { ...valid.args, expectedTotal: -1 }, { ...valid.args, expectedSessionId: 'wrong' }]) { const response = await post({ ...valid, args }); assert.equal(response.status, 400); const body=await response.json();assert.match(body.error,/review/i);assert.equal(body.checkoutUrl,'https://reylumi.com/gift-cards#mobile='+'a'.repeat(64));assert.equal(body.error.includes('a'.repeat(64)),false); }
    assert.ok(fixture.calls.every(call=>call.name==='reward_visit_gifts'&&call.args.p_card===null),'Only existing owned visit reads may prepare a fallback');fixture.calls.length=0;
    const response = await post(valid); assert.equal(response.status, 200); assert.deepEqual(fixture.calls.at(-1), { name: 'reward_visit_gifts', args: { p_visit: id, p_card: id, p_expected_session: id, p_expected_revision: 4, p_expected_total: 2500 } });
    fixture.error = { message: 'Checkout changed. Refresh and review the ticket total before confirming your gift card.' };
    const changed = await post(valid); assert.equal(changed.status, 400); assert.match((await changed.json()).error, /Checkout changed/); fixture.error = null;
    await post({ scope: 'personal', op: 'gift-load', args: { visitId: id } }); assert.deepEqual(fixture.calls.at(-1), { name: 'reward_visit_gifts', args: { p_visit: id, p_card: null } });
  } finally { delete globalThis.giftApprovalApiFixture; }
});

test('wallet Gift API rejects legacy confirmations without mutation and returns a checkout-preserving fallback', async () => {
  const { fixture, post } = await rewardsApiFixture('app/api/gift-cards/route.ts');
  const id = '00000000-0000-4000-8000-000000000001';
  const args = { mobile: 'a'.repeat(64), cardId: id, expectedSessionId: id, expectedRevision: 0, expectedTotal: 2500 };
  try {
    assert.equal((await post({ scope: 'wallet', op: 'approve', args }, null)).status, 403); assert.equal(fixture.calls.length, 0);
    fixture.authenticated = false; const anonymous = await post({ scope: 'wallet', op: 'approve', args }); assert.equal(anonymous.status, 400); assert.match((await anonymous.json()).error, /Sign in/); fixture.authenticated = true;
    const legacy = await post({ scope: 'wallet', op: 'approve', args: { mobile: args.mobile, cardId: id } }); assert.equal(legacy.status, 400);const fallback=await legacy.json();assert.match(fallback.error,/Review/);assert.equal(fallback.checkoutUrl,'https://reylumi.com/gift-cards#mobile='+args.mobile);
    assert.deepEqual(fixture.calls,[{name:'gift_card_public',args:{p_token:args.mobile,p_op:'mobile',p_args:{}}}]);fixture.calls.length=0;
    assert.equal((await post({ scope: 'wallet', op: 'approve', args })).status, 200);
    assert.deepEqual(fixture.calls.at(-1), { name: 'gift_card_wallet', args: { p_op: 'approve', p_args: args } });
    await post({ scope: 'wallet', op: 'list', args: {} }); assert.deepEqual(fixture.calls.at(-1), { name: 'gift_card_wallet', args: { p_op: 'list', p_args: {} } });
    for(const status of ['completed','cancelled']){fixture.session.status=status;const response=await post({scope:'wallet',op:'approve',args:{mobile:args.mobile,cardId:id}});const body=await response.json();assert.equal(body.code,'gift_checkout_unavailable');assert.equal(body.checkoutUrl,undefined);}
    fixture.session.status='open';fixture.session.expires=new Date(Date.now()-1000).toISOString();assert.equal((await(await post({scope:'wallet',op:'approve',args:{mobile:args.mobile,cardId:id}})).json()).checkoutUrl,undefined);
  } finally { delete globalThis.giftApprovalApiFixture; }
});

test('the shared quote helper takes a snapshot of the displayed session and rejects closed or missing checkout state', async () => {
  const result = await build({ entryPoints: ['lib/gift-approval.ts'], bundle: true, write: false, platform: 'node', format: 'cjs' }); const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, module, module.exports);
  const { giftApprovalQuote, readGiftApprovalQuote } = module.exports;
  const session = { id: '00000000-0000-4000-8000-000000000001', revision: 2, total: 2500, status: 'open' };
  const quote = giftApprovalQuote(session); session.total = 7500; session.revision++;
  assert.equal(quote.expectedTotal, 2500); assert.equal(quote.expectedRevision, 2); assert.equal(readGiftApprovalQuote({ ...quote, expectedTotal: NaN }), null);
  assert.throws(() => giftApprovalQuote(undefined), /review/); assert.throws(() => giftApprovalQuote({ ...session, status: 'completed' }), /review/);
});
