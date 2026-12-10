import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

// Selected exact migration functions on synthetic tables. This deliberately
// excludes live Auth, providers and canonical receipt-generation side effects.
const read = name => readFileSync(`supabase/migrations/${name}.sql`, 'utf8');
const core = read('20261030050000_digital_gift_cards');
const helpers = read('20261030050004_gift_card_settlement_helpers');
const rewards = read('20261030061000_reward_gift_unified');
function fn(source, name) {
  const match = source.match(new RegExp(`create (?:or replace )?function public\\.${name}\\([^]*?\\$\\$;`, 'i'));
  assert.ok(match, `Missing ${name}`); return match[0];
}
export async function giftApprovalFixture() {
  const db = new PGlite();
  const ids = Object.fromEntries(['owner', 'staff', 'salon', 'customer', 'card', 'session', 'otherSession', 'visit', 'ticket', 'request'].map((name, i) => [name, `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`]));
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('fixture.actor',true),'')::uuid$$;
    create table locations(id uuid primary key,name text);
    create table customers(id uuid primary key,location_id uuid,customer_user_id uuid,name text,phone text);
    create table customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,status text);
    create table gift_card_settings(salon_id uuid,installed boolean,design jsonb);
    create table gift_cards(id uuid primary key default gen_random_uuid(),salon_id uuid,owner_id uuid,controller_id uuid,seed text,generation integer,balance integer,issued integer,status text,request_id uuid,design jsonb,credential_hash text default '',manual_hash text default '',last4 text default '',created_at timestamptz default now());
    create table gift_card_presentations(id uuid primary key default gen_random_uuid(),card_id uuid,owner_id uuid,generation integer,secret_hash text unique,manual_hash text unique,session_id uuid,expires_at timestamptz default now()+interval '2 minutes');
    create table gift_card_ledger(id uuid primary key default gen_random_uuid(),card_id uuid,salon_id uuid,kind text,delta integer,request_id uuid,actor_id uuid,ticket_id uuid,created_at timestamptz default now(),unique(card_id,request_id));
    create table gift_card_sessions(id uuid primary key,salon_id uuid,draft_token text,receipt jsonb,receipt_key text,customer_id uuid,revision integer default 0,prompt integer default 0,mode text default 'use',entry text default 'code',status text default 'open',amount integer default 0,total integer default 0,purchase integer default 0,card_id uuid,card_generation integer,approved boolean default false,approval_expires timestamptz,qr_visible boolean default false,mobile text unique,attempts integer default 0,delivery_card uuid,collected boolean default false,result jsonb,payment_method text,collected_by uuid,expires_at timestamptz default now()+interval '10 minutes',created_at timestamptz default now(),completed_at timestamptz,dismissed_screen text default '');
    create table pos_tickets(id uuid primary key,salon_id uuid,status text,customer_id uuid,ticket_number text);
    create table pos_payments(ticket_id uuid,salon_id uuid,amount numeric);
  `);
  for (const name of ['gift_card_hash', 'gift_card_secret', 'gift_card_credentials', 'gift_card_view', 'gift_card_session_view', 'gift_card_session_command', 'gift_card_wallet']) await db.exec(fn(core, name));
  for (const name of ['gift_card_validate_session', 'gift_card_finalize_session']) await db.exec(fn(helpers, name));
  await db.exec(fn(rewards, 'reward_visit_gifts'));
  const lifecycle = read('20261112000000_gift_screen_lifecycle');
  const start = lifecycle.indexOf("body := pg_get_functiondef('public.gift_card_session_view(");
  const end = lifecycle.indexOf("body := pg_get_functiondef('public.gift_card_pos(");
  assert.ok(start > 0 && end > start);
  await db.exec('do $migration$ declare body text; anchor text; replacement text; begin ' + lifecycle.slice(start, end) + ' end $migration$;');
  const recovery = read('20261113220000_gift_ticket_delivery_recovery');
  await db.exec(recovery.slice(recovery.indexOf('do $$'), recovery.indexOf('create function public.gift_card_ticket_delivery(')));
  const unified = read('20261113120000_gift_ticket_unified');
  await db.exec(unified.slice(unified.indexOf('alter function public.gift_card_session_view('), unified.indexOf('-- Retain every existing receipt')));
  await db.exec(`
    revoke all on function public.gift_card_session_command(uuid,text,jsonb,boolean) from public,anon,authenticated;
    revoke all on function public.gift_card_validate_session(uuid,integer,jsonb),public.gift_card_finalize_session(uuid,integer,uuid,jsonb) from public,anon,authenticated,service_role;
    revoke all on function public.gift_card_wallet(text,jsonb),public.reward_visit_gifts(uuid,uuid) from public,anon;
    grant execute on function public.gift_card_wallet(text,jsonb),public.reward_visit_gifts(uuid,uuid) to authenticated;
    revoke all on gift_cards,gift_card_sessions,gift_card_presentations,gift_card_ledger from public,anon,authenticated;
  `);
  await db.exec(read('20261210000200_gift_approval_checkout_binding'));
  async function actor(id) { await db.query("select set_config('fixture.actor',$1,false)", [id ?? '']); }
  async function newSession(id = ids.session, mobile = 'synthetic-mobile-one') {
    const receipt = JSON.stringify({ customerId: ids.customer, lines: [{ total: 25 }], marker: 'cart-A' });
    await db.query('insert into gift_card_sessions(id,salon_id,draft_token,customer_id,total,receipt,receipt_key,mobile) values($1,$2,$3,$4,2500,$5::jsonb,gift_card_hash(($5::jsonb)::text),$6)', [id, ids.salon, 'synthetic-draft-' + id, ids.customer, receipt, mobile]);
  }
  async function reset() {
    await db.exec('reset role; truncate locations,customers,customer_visits,gift_card_settings,gift_cards,gift_card_presentations,gift_card_ledger,gift_card_sessions,pos_tickets,pos_payments;');
    await actor(ids.owner);
    await db.query("insert into locations values($1,'Synthetic salon')", [ids.salon]);
    await db.query("insert into customers values($1,$2,$3,'Synthetic customer','+15555550100')", [ids.customer, ids.salon, ids.owner]);
    await db.query("insert into customer_visits values($1,$2,$3,'checkout')", [ids.visit, ids.salon, ids.customer]);
    await db.query("insert into gift_cards(id,salon_id,owner_id,seed,generation,balance,issued,status,request_id,design) values($1,$2,$3,'synthetic-seed-only',2,10000,10000,'active',$4,'{}')", [ids.card, ids.salon, ids.owner, ids.request]);
    await db.query('select gift_card_credentials($1)', [ids.card]);
    await newSession();
  }
  async function session(id = ids.session) { return (await db.query('select * from gift_card_sessions where id=$1', [id])).rows[0]; }
  async function quote() { const s = await session(); return { expectedSessionId: s.id, expectedRevision: s.revision, expectedTotal: s.total }; }
  async function wallet(op, args = {}) { return (await db.query('select gift_card_wallet($1,$2::jsonb) v', [op, JSON.stringify(args)])).rows[0].v; }
  async function approve(expected) { return wallet('approve', { mobile: 'synthetic-mobile-one', cardId: ids.card, ...expected }); }
  async function command(op, args = {}, id = ids.session) { const s = await session(id); return (await db.query('select gift_card_session_command($1,$2,$3::jsonb,true) v', [id, op, JSON.stringify({ revision: s.revision, ...args })])).rows[0].v; }
  async function personal(card, expected) { return (await db.query('select reward_visit_gifts($1,$2,$3,$4,$5) v', [ids.visit, card, expected?.expectedSessionId ?? null, expected?.expectedRevision ?? null, expected?.expectedTotal ?? null])).rows[0].v; }
  return { db, ids, actor, reset, newSession, session, quote, wallet, approve, command, personal };
}
