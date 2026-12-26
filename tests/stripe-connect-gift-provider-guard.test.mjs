import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const scripts = new Map();
const account = "acct_fixture", salonId = "salon", owner = "owner";
const metadata = { gift_card_order: "10000000-0000-4000-8000-000000000111" };
const payment = "pi_fixture", session = "cs_fixture", charge = "ch_fixture";
const completed = "checkout.session.completed", disputed = "charge.dispute.created";
const origin = "https://local.invalid";

// All local inputs and provider responses are isolated per case. No transport fallback.
function fixture({ live = false, prefix = live ? "sk_live_" : "sk_test_", production = false, hosted = false } = {}) {
  const secret = crypto.randomBytes(32).toString("hex");
  const env = {
    BOOKING_STRIPE_SECRET_KEY: prefix + "fixture", BOOKING_STRIPE_CONNECT_CLIENT_ID: "fixture",
    GIFT_CARD_STRIPE_WEBHOOK_SECRET: secret, NODE_ENV: production ? "production" : "test",
    VERCEL_ENV: hosted ? "production" : "development",
  };
  const state = {
    cookie: { nonce: "nonce", salonId, owner, expires: Date.now() + 30000 },
    token: { stripe_user_id: account, scope: "read_write", livemode: live },
    hits: [], saves: [], calls: [], lookups: 0,
    order: { id: metadata.gift_card_order, stripe_session: session, stripe_account: account, amount: 900, payment_intent: null },
    intent: {
      id: payment, livemode: live, metadata: { ...metadata }, currency: "usd", amount_received: 900, status: "succeeded",
      latest_charge: { id: charge, payment_intent: payment, livemode: live, amount_refunded: 0 },
    },
  };
  const jar = {
    get: () => state.cookie && { value: JSON.stringify(state.cookie) },
    delete: () => { state.cookie = null; },
    set: (_name, value) => { state.cookie = JSON.parse(value); },
  };
  const db = {
    from(table) {
      state.lookups++;
      const row = state.order;
      let matched = true;
      return {
        select() { assert.equal(table, "gift_card_online_orders"); return this; },
        eq(key, value) { matched &&= row[key] === value; return this; },
        single() { return { data: matched ? row : null }; },
        maybeSingle() { return this.single(); },
        upsert(value) { assert.equal(table, "booking_deposit_subscriptions"); state.saves.push({ ...value }); return {}; },
      };
    },
    rpc(name, args) { assert.equal(name, "gift_card_online_fulfill"); state.calls.push({ ...args }); return {}; },
  };
  const imports = {
    "server-only": {}, "node:crypto": crypto, "next/headers": { cookies: async () => jar }, "next/cache": {},
    "@/lib/market-payments": { marketServiceClient: () => db }, "@/lib/market-access": {},
    "@/lib/market-plugins": { marketPluginContext: async () => ({ salonId }) },
    "@/lib/current-context": { getCurrentBusinessContext: async () => ({ user: { id: owner } }) },
    "@/lib/settings-target-context": { withSettingsTarget: async (_, fn) => fn() },
    "@/lib/reylumi-config": { REYLUMI_METADATA_BASE: origin },
    "@/lib/reylumi-membership-runtime": {}, "@/lib/supabase/server": {}, "@/lib/booking-checkout-url": {},
    "@/types/booking-deposit": {}, "@/lib/booking-deposit-subscription": {}, "@/lib/read-context-scope": {},
  };
  async function transport(url, options) {
    const path = new URL(url).pathname;
    state.hits.push(path);
    if (path === "/oauth/token") return Response.json(state.token);
    if (path === "/v1/accounts/" + account) return Response.json({ id: account, charges_enabled: true, payouts_enabled: true });
    assert.equal(path, "/v1/checkout/sessions/" + session);
    assert.equal(options.headers["Stripe-Account"], account);
    return Response.json({ id: session, mode: "payment", livemode: live, metadata, currency: "usd", amount_total: 900,
      payment_status: "paid", status: "complete", payment_intent: state.intent });
  }
  function load(file) {
    if (!scripts.has(file)) {
      const result = ts.transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      });
      scripts.set(file, new vm.Script(result.outputText, { filename: file }));
    }
    const exports = {};
    scripts.get(file).runInNewContext({
      exports, process: { env }, fetch: transport, URL, URLSearchParams, Response, Buffer,
      AbortSignal, TextDecoder, Uint8Array, setTimeout, clearTimeout,
      require(key) { assert.ok(Object.hasOwn(imports, key), key); return imports[key]; },
    });
    return exports;
  }
  imports["@/types/booking-deposit"] = load("types/booking-deposit.ts");
  for (const name of ["market-target-url", "request-body", "public-booking-review", "booking-deposit", "gift-card-stripe"]) {
    imports["@/lib/" + name] = load("lib/" + name + ".ts");
  }
  const { GET } = load("app/api/booking-payment/connect/route.ts");
  const { POST } = load("app/api/gift-cards/webhook/route.ts");
  const { connectBookingStripeAction } = load("app/market/booking-deposit-actions.ts");
  async function connect() {
    const response = await GET(new Request(origin + "/?state=nonce&code=fixture"));
    assert.equal(state.cookie, null);
    return new URL(response.headers.get("location")).searchParams.get("bookingStripe");
  }
  async function post(type = completed, fields = {}, event = {}) {
    const object = { id: session, livemode: live, metadata, payment_intent: payment, ...fields };
    const payload = JSON.stringify({ type, livemode: live, account, data: { object }, ...event });
    const time = Math.floor(Date.now() / 1000);
    const signature = crypto.createHmac("sha256", secret).update(time + "." + payload).digest("hex");
    return (await POST(new Request(origin, { method: "POST", body: payload,
      headers: { "stripe-signature": "t=" + time + ",v1=" + signature } }))).status;
  }
  return { state, connect, post, start: () => connectBookingStripeAction(salonId) };
}

test("Connect consumes malformed state without attempting an exchange", async () => {
  for (const expires of [undefined, null, "tomorrow", String(Date.now() + 10000), Date.now(), 0]) {
    const f = fixture();
    f.state.cookie.expires = expires;
    assert.equal(await f.connect(), "failed");
    assert.deepEqual(f.state.hits, []);
    assert.deepEqual(f.state.saves, []);
  }
});
test("Connect prevents test redirects and token exchanges in either production environment", async () => {
  for (const prefix of ["rk_test_", "sk_test_"]) for (const hosted of [true, false]) {
    const f = fixture({ prefix, hosted, production: !hosted });
    f.state.cookie = null;
    assert.ok((await f.start()).error);
    assert.equal(f.state.cookie, null);
    f.state.cookie = { nonce: "nonce", salonId, owner, expires: Date.now() + 10000 };
    assert.equal(await f.connect(), "failed");
    assert.deepEqual(f.state.hits, []);
  }
});
test("Connect rejects an absent or mismatched token mode before account retrieval", async () => {
  for (const live of [true, false]) for (const mode of [!live, undefined, String(live)]) {
    const f = fixture({ live });
    f.state.token.livemode = mode;
    assert.equal(await f.connect(), "failed");
    assert.deepEqual(f.state.hits, ["/oauth/token"]);
    assert.deepEqual(f.state.saves, []);
  }
});
test("Connect saves only the chosen account with deposits initially disabled", async () => {
  for (const live of [true, false]) {
    const f = fixture({ live, production: live });
    assert.equal(await f.connect(), "connected");
    assert.deepEqual(f.state.saves, [{ salon_id: salonId, stripe_account: account, enabled: false }]);
  }
});
test("Gift ignores opposite-mode signed events before any lookup, including dispute fallback", async () => {
  for (const type of [completed, disputed]) {
    const f = fixture();
    assert.equal(await f.post(type, { metadata: {} }, { livemode: true }), 200);
    assert.equal(f.state.lookups, 0);
    assert.deepEqual(f.state.hits, []);
    assert.deepEqual(f.state.calls, []);
  }
});
for (const [name, mutate] of [
  ["stored payment", s => { s.order.payment_intent = "pi_other"; }],
  ["order metadata", s => { s.intent.metadata.gift_card_order = "other"; }],
  ["intent mode", s => { s.intent.livemode = true; }],
  ["charge mode", s => { s.intent.latest_charge.livemode = true; }],
  ["charge payment", s => { s.intent.latest_charge.payment_intent = { id: "pi_other" }; }],
]) test("Gift stops conflicting " + name + " before reconciliation", async () => {
  const f = fixture();
  mutate(f.state);
  assert.equal(await f.post(), 500);
  assert.equal(f.state.hits.length, 1);
  assert.deepEqual(f.state.calls, []);
});
test("Gift cannot force review or fulfillment through unrelated event references", async () => {
  for (const [type, obj] of [
    [completed, { id: "cs_other" }], [completed, { payment_intent: "pi_other" }], [completed, { livemode: true }],
    ["charge.refunded", { id: "ch_other" }], [disputed, { id: "du_fixture", charge, payment_intent: "pi_other" }],
    [disputed, { id: "du_fixture", charge: { id: "ch_other" } }], [disputed, { id: "du_fixture" }],
  ]) {
    const f = fixture();
    assert.equal(await f.post(type, obj), 500);
    assert.deepEqual(f.state.calls, []);
  }
});
test("Gift accepts test restricted keys and live-shaped fixtures, including legacy optional metadata", async () => {
  for (const live of [true, false]) {
    const f = fixture({ live, production: live, prefix: live ? "rk_live_" : "rk_test_" });
    f.state.intent.metadata = {};
    f.state.intent.latest_charge.payment_intent = null;
    assert.equal(await f.post(completed, { payment_intent: { id: payment, livemode: live } }), 200);
    assert.deepEqual(f.state.calls, [{ p_order: metadata.gift_card_order, p_intent: payment, p_refunded: 0 }]);
  }
});
test("Gift retains partial refund and matched dispute review arguments, including fallback lookup", async () => {
  const f = fixture();
  f.state.order.payment_intent = payment;
  f.state.intent.latest_charge.amount_refunded = 123;
  assert.equal(await f.post("charge.refunded", { id: charge }), 200);
  assert.equal(await f.post(disputed, { id: "du_fixture", charge, metadata: {}, payment_intent: { id: payment } }), 200);
  assert.equal(await f.post(disputed, { id: "du_fixture", charge: { id: charge }, payment_intent: null }), 200);
  assert.deepEqual(f.state.calls.map(c => c.p_refunded), [123, 900, 900]);
});
