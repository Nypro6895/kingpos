import assert from 'node:assert/strict';
import { fixtureId } from './portable-workstation-fixture.mjs';

/** Deterministic reward/gift domain boundary. No provider, ledger or live credentials. */
export async function portableBenefitsFixture(f, { draftId = fixtureId(30) } = {}) {
  await f.db.exec('alter table pos_live_drafts add column customer jsonb;');
  await f.db.exec('create table gift_card_sessions(id uuid primary key,customer_id uuid,draft_token text not null,created_at timestamptz not null default clock_timestamp());');
  const customers = [
    { id: fixtureId(901), name: 'NENE Fixture', phone: '4145550191', points: 150, visitId: fixtureId(911), last4: '0191' },
    { id: fixtureId(902), name: 'LILY Fixture', phone: '4145550192', points: 25, visitId: fixtureId(912), last4: '0192' },
  ];
  const states = new Map(), calls = [], readWaiters = [], giftReadWaiters = [];
  const state = customer => {
    if (!states.has(customer.id)) states.set(customer.id, { customer, request: null, revision: 0, consent: false, eligibleCents: 0 });
    return states.get(customer.id);
  };
  const view = value => ({ enabled: true, salonId: fixtureId(1), salonName: 'Isolated fixture salon', visitId: value.customer.visitId, available: value.customer.points, reserved: value.request?.status === 'confirmed' ? value.request.points : 0, pending: 0,
    offers: [{ id: 'five-off', title: '$5 off', points: 100, valueCents: 500, minimumCents: 4000 }], request: value.request,
  });
  async function resolve(visitId) {
    if (visitId) {
      const known = customers.find(customer => customer.visitId === visitId);
      if (known) return state(known);
      const { rows } = await f.db.query('select * from fixture_customer_checkins where id=$1', [visitId]);
      assert.equal(rows.length, 1, 'check-in rewards must reference an existing scoped visit');
      return state({ id: rows[0].customer_id, visitId, name: rows[0].first_name, points: 150, last4: '0101' });
    }
    const { rows } = await f.db.query('select customer from pos_live_drafts where id=$1', [draftId]);
    const chosen = customers.find(customer => customer.id === rows[0]?.customer?.id);
    return chosen ? state(chosen) : null;
  }
  async function reward(op, args = {}, customer = true) {
    const value = await resolve(args.visitId);
    if (!value) return { view: null };
    if (op === 'load' && fixture.holdReads) await new Promise(resolve => readWaiters.push(resolve));
    if (op === 'quote') {
      value.eligibleCents = Math.round((args.receipt?.lines ?? []).reduce((sum, line) => sum + Number(line.total ?? 0), 0) * 100);
      if (value.request && ['requested', 'suggested', 'confirmed'].includes(value.request.status)) {
        const quote = value.eligibleCents >= 4000 ? 'fixture-quote-' + value.customer.visitId : null;
        if (value.request.quote !== quote) value.request = { ...value.request, quote, revision: ++value.revision };
        if (quote && value.consent && value.request.status === 'requested') value.request = { ...value.request, status: 'confirmed' };
      }
    } else if (op === 'suggest' || op === 'request') {
      assert.equal(args.offerId, 'five-off');
      assert.ok(value.customer.points >= 100, 'fixture preserves affordable-offer gate');
      if (customer) assert.equal(args.consent, true, 'customer request requires explicit consent');
      value.consent = customer && args.consent === true;
      value.request = { id: fixtureId(940), title: '$5 off', points: 100, valueCents: 500, status: customer ? 'requested' : 'suggested', quote: null, revision: ++value.revision, expires: new Date(Date.now() + 3600000).toISOString() };
    } else if (op === 'confirm') {
      if (fixture.failNextConfirm) { fixture.failNextConfirm = false; throw Error('Ticket changed. Review the current reward.'); }
      assert.equal(customer, true); assert.ok(value.request); assert.equal(args.quote, value.request.quote); assert.equal(args.revision, value.request.revision);
      value.request = { ...value.request, status: 'confirmed', revision: ++value.revision };
    } else if (op === 'cancel' && value.request) value.request = { ...value.request, status: 'cancelled', revision: ++value.revision };
    else assert.ok(['load', 'quote'].includes(op), 'approved reward fixture operation: ' + op);
    return { view: structuredClone(view(value)) };
  }
  const fixture = { customers, calls, states, holdReads: false, holdGiftReads: false, failNextConfirm: false, giftApproved: false, readWaiters, giftReadWaiters, releaseReads() { this.holdReads = false; readWaiters.splice(0).forEach(resolve => resolve()); }, releaseGiftReads() { this.holdGiftReads = false; giftReadWaiters.splice(0).forEach(resolve => resolve()); },
    async select(customer = customers[0], { syncGift = true } = {}) {
      const value = customer ? { id: customer.id, name: customer.name, phone: customer.phone, visitId: customer.visitId } : null;
      await f.db.query('update pos_live_drafts set customer=$1::jsonb where id=$2', [JSON.stringify(value), draftId]);
      if (syncGift && customer) await this.syncGift(customer);
      return value;
    },
    async syncGift(customer) {
      const token = (await f.db.query('select token from pos_live_drafts where id=$1', [draftId])).rows[0].token;
      await f.db.query('insert into gift_card_sessions(id,customer_id,draft_token) values($1,$2,$3) on conflict(id) do update set customer_id=excluded.customer_id,draft_token=excluded.draft_token,created_at=clock_timestamp()', [customer.id, customer.id, token]);
    },
    async rpc(name, args) {
      if (!['reward_display', 'reward_pos', 'gift_card_display'].includes(name)) return undefined;
      calls.push({ name, args: structuredClone(args), at: performance.now() });
      if (name === 'reward_pos') { assert.equal(args.p_salon, fixtureId(1)); return { data: await reward(args.p_op, args.p_args, false), error: null }; }
      const draft = (await f.db.query('select token from pos_live_drafts where id=$1', [draftId])).rows[0];
      assert.equal(args.p_token, draft.token, 'display benefits use the server-resolved private draft only');
      if (name === 'reward_display') return { data: await reward(args.p_op, args.p_args), error: null };
      if (args.p_op === 'appearance') return { data: { salonName: 'Isolated fixture salon', design: { background: '#fff0e8', color: '#262626', image: '', logo: '', elements: [] } }, error: null };
      const current = await resolve();
      const result = { data: { installed: true, ...(current ? { session: { id: current.customer.id, revision: 1, mode: 'use', entry: 'wallet', status: 'open', amount: fixture.giftApproved ? 2500 : 0, total: 5000, purchase: 0, card: { id: fixtureId(990), salonId: fixtureId(1), salonName: current.customer.name, balance: 2500, last4: current.customer.last4, status: 'active', design: { background: '#fff0e8', color: '#262626', image: '', logo: '', elements: [] }, generation: 1 }, approved: fixture.giftApproved, qrVisible: false, mobile: '', expires: new Date(Date.now() + 3600000).toISOString() } } : {}) }, error: null };
      if (args.p_op === 'read' && fixture.holdGiftReads) await new Promise(resolve => giftReadWaiters.push(resolve));
      return result;
    },
  };
  return fixture;
}
