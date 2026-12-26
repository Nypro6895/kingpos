import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Real handlers, request signatures and manual cancellation. Each case supplies
// its own configuration and an in-memory transport with no network fallback.
const orderId = "10000000-0000-4000-8000-000000000111";
const token = "10000000-0000-4000-8000-000000000112";
const sessionId = "cs_fixture1", account = "acct_fixture1", intentId = "pi_fixture1", chargeId = "ch_fixture1";
const checkout = "https://checkout.stripe.com/c/pay/fixture";
const lookup = "checkout/sessions/" + sessionId;
const expanded = lookup + "?expand[]=payment_intent.latest_charge";
const metadata = { booking_deposit_order: orderId };
const scripts = new Map();
function load(file, imports = {}, globals = {}) {
  if (!scripts.has(file)) {
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    scripts.set(file, new vm.Script(outputText, { filename: file }));
  }
  const exports = {};
  scripts.get(file).runInNewContext({
    exports, Error, Date, Response, Buffer, URL, URLSearchParams, AbortSignal, Uint8Array,
    TextDecoder, setTimeout, clearTimeout, ...globals,
    require(name) {
      assert.ok(Object.hasOwn(imports, name), "Unexpected import " + name);
      return imports[name];
    },
  });
  return exports;
}
const requestBody = load("lib/request-body.ts");
const checkoutUrl = load("lib/booking-checkout-url.ts");

function setup({ key = "sk_live", node = "production", vercel = "production", live = true } = {}) {
  const signatureKey = crypto.randomBytes(32).toString("hex");
  const env = { NODE_ENV: node, VERCEL_ENV: vercel,
    BOOKING_STRIPE_SECRET_KEY: key + "_local_fixture", BOOKING_STRIPE_WEBHOOK_SECRET: signatureKey };
  const order = { id: orderId, token, status: "pending", is_test: false, stripe_account: account, stripe_session: sessionId,
    stripe_intent: null, amount_cents: 1500, checkout: "hosted", created_at: new Date().toISOString() };
  const subscription = { stripe_account: account, enabled: true };
  const state = { requests: [], responses: [], updates: [], rpcs: [], errors: [], order, subscription, record: {}, final: {} };
  const session = (extra = {}) => ({
    id: sessionId, livemode: live, mode: "payment", status: "complete", payment_status: "paid", client_reference_id: orderId,
    currency: "usd", amount_total: 1500, metadata: { ...metadata },
    payment_intent: { id: intentId, metadata: { ...metadata }, livemode: live, currency: "usd", amount_received: 1500,
      status: "succeeded", latest_charge: { id: chargeId, livemode: live, payment_intent: intentId, amount_refunded: 0 } },
    ...extra,
  });
  const open = (extra = {}) => session({ status: "open", payment_status: "unpaid", payment_intent: null, url: checkout, ...extra });
  function respond(path, body) { state.responses.push({ path, body }); }
  async function fetch(url, init) {
    const req = new URL(url);
    const path = req.pathname.slice(4) + req.search;
    const next = state.responses.shift();
    state.requests.push({ path, method: init.method, account: init.headers["Stripe-Account"], key: init.headers["Idempotency-Key"] });
    if (req.origin !== "https://api.stripe.com" || !req.pathname.startsWith("/v1/") || next?.path !== path) {
      state.errors.push(path);
      throw Error("Unexpected simulated provider request");
    }
    return Response.json(next.body);
  }
  const db = {
    from(table) {
      assert.ok(["booking_deposit_orders", "booking_deposit_subscriptions"].includes(table));
      const row = table === "booking_deposit_orders" ? order : subscription;
      const where = {};
      let patch;
      function run(optional) {
        if (patch && state.failWrite) return { data: null, error: { code: "offline" } };
        if (!Object.keys(where).every(k => row[k] === where[k])) return { data: null, error: optional ? null : { code: "no-row" } };
        if (patch) { Object.assign(row, patch); state.updates.push({ table, where, ...patch }); }
        return { data: { ...row }, error: null };
      }
      return {
        select() { return this; }, eq(k, v) { where[k] = v; return this; }, is(k, v) { return this.eq(k, v); },
        abortSignal() { return this; }, update(values) { patch = values; return this; },
        single() { return run(false); }, maybeSingle() { return run(true); },
        then(yes, no) { return Promise.resolve(run(true)).then(yes, no); },
      };
    },
    rpc(name, args) {
      state.rpcs.push({ name, ...args });
      if (name === "booking_deposit_record_payment") order.stripe_intent = args.p_intent;
      const data = name === "booking_deposit_record_payment" ? state.record : name === "booking_deposit_finalize" ? state.final : true;
      const result = Promise.resolve({ data, error: null });
      return Object.assign(result, { abortSignal() { return result; } });
    },
  };
  const base = { "node:crypto": crypto, "server-only": {}, "@/lib/market-payments": { marketServiceClient: () => db },
    "@/lib/reylumi-config": { REYLUMI_METADATA_BASE: "https://example.invalid" } };
  const deposit = load("lib/booking-deposit.ts", {
    ...base, "@/lib/market-access": {}, "@/lib/reylumi-membership-runtime": {}, "@/lib/market-plugins": {},
    "@/lib/supabase/server": {}, "@/types/booking-deposit": load("types/booking-deposit.ts"),
    "@/lib/public-booking-review": load("lib/public-booking-review.ts", { "@/types/booking-deposit": load("types/booking-deposit.ts") }),
    "@/lib/booking-checkout-url": checkoutUrl,
  }, { fetch, process: { env } });
  const route = load("app/api/booking-payment/webhook/route.ts", {
    ...base, "@/lib/booking-deposit": deposit, "@/lib/request-body": requestBody,
  });
  const manual = load("lib/manual-booking-deposit.ts", {
    ...base, "@/lib/booking-deposit": deposit, "@/lib/booking-reviewed-lines": load("lib/booking-reviewed-lines.ts"),
  });
  async function send(type = "checkout.session.completed", object = {}, event = {}, sign = true) {
    const data = { object: { id: sessionId, livemode: live, payment_intent: intentId, metadata, ...object } };
    const body = JSON.stringify({ type, account, livemode: live, data, ...event });
    const t = Math.floor(Date.now() / 1000);
    const mac = crypto.createHmac("sha256", signatureKey).update(t + "." + body).digest("hex");
    const response = await route.POST(new Request("https://example.invalid/events", { method: "POST", body,
      headers: { "stripe-signature": sign ? "t=" + t + ",v1=" + mac : "" } }));
    assert.deepEqual(state.errors, []);
    return response.status;
  }
  const start = (input = order) => deposit.checkoutBookingDepositOrder(input, { mode: "fixed" }, "receipt@example.invalid");
  const untouched = () => {
    assert.deepEqual(state.rpcs, []); assert.deepEqual(state.updates, []); assert.deepEqual(state.errors, []);
  };
  return { state, deposit, manual, respond, send, session, open, start, untouched };
}

test("signed live confirmation and replay use the saved Connect account and the same intent", async () => {
  const f = setup();
  f.respond(expanded, f.session());
  assert.equal(await f.send(), 200);
  assert.deepEqual(f.state.rpcs.map(x => x.name), ["booking_deposit_record_payment", "booking_deposit_finalize"]);
  f.state.record = { booking_id: orderId };
  f.respond(expanded, f.session());
  assert.equal(await f.send("checkout.session.async_payment_succeeded"), 200);
  assert.equal(f.state.rpcs.length, 3);
  assert.equal(f.state.rpcs[0].p_intent, intentId);
  assert.equal(f.state.rpcs[2].p_intent, intentId);
  assert.ok(f.state.requests.every(q => q.account === account && q.method === "GET"));
});

test("invalid signatures, other accounts and another session cannot confirm the appointment", async () => {
  const f = setup();
  assert.equal(await f.send(undefined, {}, {}, false), 400);
  assert.equal(await f.send(undefined, {}, { account: "acct_other" }), 500);
  assert.equal(await f.send(undefined, { id: "cs_other" }), 500);
  assert.equal(await f.send(undefined, { livemode: false }), 500);
  f.untouched(); assert.equal(f.state.requests.length, 0);
});

for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.expired",
  "charge.refunded", "account.application.deauthorized"]) {
  test("a signed test event never mutates live data for " + type, async () => {
    const f = setup();
    for (const livemode of [false, undefined]) assert.equal(await f.send(type, { livemode }, { livemode }), 200);
    f.untouched(); assert.equal(f.state.requests.length, 0);
  });
}

test("production rejects both dedicated test key types, including a production hosting override", async () => {
  for (const config of [{ node: "production", vercel: "preview" }, { node: "test", vercel: "production" }]) {
    for (const key of ["sk_test", "rk_test"]) {
      const f = setup({ ...config, key, live: false });
      await assert.rejects(f.start(), /not connected/);
      await assert.rejects(f.deposit.syncBookingDeposit(orderId), /not connected/);
      assert.equal(await f.send("account.application.deauthorized"), 200);
      f.untouched(); assert.equal(f.state.requests.length, 0);
    }
  }
});

test("isolated test credentials accept only matching test results outside production", async () => {
  const f = setup({ key: "sk_test", node: "test", vercel: "development", live: false });
  assert.equal(await f.send(undefined, { livemode: true }, { livemode: true }), 200);
  f.untouched(); f.respond(expanded, f.session());
  assert.equal(await f.send(), 200);
  assert.equal(f.state.rpcs.length, 2);
});

test("built-in simulated bookings stay separate from provider callbacks and use no provider", async () => {
  const f = setup(); f.state.order.is_test = true; f.state.order.stripe_session = null;
  const result = await f.start(); assert.equal(result.payment.testMode, true);
  await assert.rejects(f.deposit.syncBookingDeposit(orderId), /Test checkout/);
  f.untouched(); assert.equal(f.state.requests.length, 0);
  await f.deposit.confirmBookingDepositTest(token);
  assert.deepEqual(f.state.rpcs.map(x => x.name), ["booking_deposit_finalize"]);
  assert.equal(f.state.requests.length, 0);
});

for (const [reason, change] of [
  ["session ID", s => s.id = "cs_other"], ["live mode", s => s.livemode = false],
  ["checkout type", s => s.mode = "setup"], ["client reference", s => s.client_reference_id = token],
  ["order metadata", s => s.metadata.booking_deposit_order = token], ["amount", s => s.amount_total++],
  ["currency", s => s.currency = "cad"], ["intent mode", s => s.payment_intent.livemode = false],
  ["intent ID", s => s.payment_intent.id = "pi_other"], ["intent order", s => s.payment_intent.metadata.booking_deposit_order = token],
  ["intent amount", s => s.payment_intent.amount_received++], ["intent status", s => s.payment_intent.status = "processing"],
  ["charge mode", s => s.payment_intent.latest_charge.livemode = false],
  ["charge intent", s => s.payment_intent.latest_charge.payment_intent = "pi_other"],
  ["refund bounds", s => s.payment_intent.latest_charge.amount_refunded = 1600],
]) {
  test("verified deposit rejects inconsistent " + reason, async () => {
    const f = setup(), session = f.session(); change(session);
    f.respond(expanded, session); assert.equal(await f.send(), 500);
    f.untouched(); assert.equal(f.state.requests.length, 1);
  });
}

test("polling also rejects a changed stored intent or an untrusted retry session", async () => {
  const f = setup(); f.state.order.stripe_intent = "pi_other";
  f.respond(expanded, f.session());
  await assert.rejects(f.deposit.bookingDepositStatus(token), /Verified payment/);
  f.respond(expanded, f.open()); f.respond(lookup, f.open({ livemode: false }));
  await assert.rejects(f.deposit.bookingDepositStatus(token), /checkout mismatch/); f.untouched();
});

test("checkout binds once, retries the same session and preserves embedded card entry", async () => {
  const f = setup(); f.state.order.stripe_session = null;
  f.respond("checkout/sessions", f.open()); assert.equal((await f.start()).payment.url, checkout);
  assert.equal(f.state.order.stripe_session, sessionId);
  assert.equal(f.state.requests[0].key, "booking-deposit:" + orderId);
  f.respond(lookup, f.open()); assert.equal((await f.start()).payment.url, checkout);
  f.state.order.checkout = "embedded"; f.respond(lookup, f.open({ url: null, client_secret: "fixture-only" }));
  assert.equal((await f.start()).payment.clientSecret, "fixture-only");
  assert.deepEqual(f.state.requests.map(x => x.method), ["POST", "GET", "GET"]);
  assert.equal(f.state.updates.length, 1);
});

test("wrong checkout responses, failed writes and conflicting simultaneous binds return no link", async () => {
  const f = setup(); f.state.order.stripe_session = null;
  for (const change of [{ livemode: false }, { id: "pi_other" }, { client_reference_id: token }]) {
    f.respond("checkout/sessions", f.open(change)); await assert.rejects(f.start(), /mismatch/);
  }
  f.state.failWrite = true; f.respond("checkout/sessions", f.open());
  await assert.rejects(f.start(), /could not be saved/);
  f.state.failWrite = false; f.state.order.stripe_session = "cs_newer";
  f.respond("checkout/sessions", f.open());
  await assert.rejects(f.start({ ...f.state.order, stripe_session: null }), /could not be saved/);
  assert.equal(f.state.order.stripe_session, "cs_newer"); f.untouched();
  f.state.order.stripe_session = sessionId; f.respond("checkout/sessions", f.open());
  assert.equal((await f.start({ ...f.state.order, stripe_session: null })).payment.url, checkout); f.untouched();
});

test("expiration is scoped to its pending non-test session and reports write failure for retry", async () => {
  const f = setup(), expired = "checkout.session.expired";
  assert.equal(await f.send(expired, { id: "cs_older" }), 200); f.untouched();
  f.state.failWrite = true; assert.equal(await f.send(expired), 500); f.untouched();
  f.state.failWrite = false; assert.equal(await f.send(expired), 200);
  assert.equal(await f.send(expired), 200); assert.equal(f.state.updates.length, 1);
  assert.equal(f.state.order.status, "expired");
});

test("live deauthorization only disconnects its own account, including when the application object lacks livemode", async () => {
  const f = setup(), deauthorize = "account.application.deauthorized";
  const app = { id: "ca_fixture", livemode: undefined, metadata: undefined };
  assert.equal(await f.send(deauthorize, app, { account: "acct_other" }), 200); f.untouched();
  assert.equal(await f.send(deauthorize, app), 200);
  assert.equal(f.state.subscription.enabled, false); assert.equal(f.state.subscription.stripe_account, null);
});

test("manual cancellation only releases the hold after matching provider expiration", async () => {
  for (const wrong of [{ id: "cs_older" }, { livemode: false }, null]) {
    const f = setup(); f.state.order.manual_entry = "owner";
    f.respond(lookup, f.open()); f.respond(lookup + "/expire", f.open({ status: "expired", ...wrong }));
    if (wrong) await assert.rejects(f.manual.cancelManualBookingDeposit(token), /checkout mismatch/);
    else assert.equal((await f.manual.cancelManualBookingDeposit(token)).ok, true);
    assert.equal(f.state.rpcs.some(r => r.name === "cancel_manual_booking_deposit" && r.p_session_expired), !wrong);
    assert.deepEqual(f.state.errors, []);
  }
});

test("refunded charge must bind to the same intent, account and charge, even when metadata is absent", async () => {
  const f = setup(); f.state.order.stripe_intent = intentId;
  const event = { id: chargeId, payment_intent: intentId, metadata: {} };
  f.respond(expanded, f.session()); assert.equal(await f.send("charge.refunded", { ...event, id: "ch_older" }), 500);
  f.untouched();
  f.state.record = { refunded_cents: 1500 };
  const fullyRefunded = f.session(); fullyRefunded.payment_intent.latest_charge.amount_refunded = 1500;
  f.respond(expanded, fullyRefunded); assert.equal(await f.send("charge.refunded", event), 200);
  assert.equal(f.state.rpcs.length, 1); assert.equal(f.state.rpcs[0].p_refunded, 1500);
});

test("collision refunds the remaining amount once and never marks a mismatched refund as complete", async () => {
  for (const wrong of [{ payment_intent: "pi_other" }, { charge: "ch_other" }, { status: "pending" }, { amount: 1500 }, { livemode: false }, null]) {
    const f = setup(), paid = f.session(); paid.payment_intent.latest_charge.amount_refunded = 200;
    f.state.record = { refunded_cents: 200 }; f.state.final = { refund: true };
    f.respond(expanded, paid);
    f.respond("refunds", { payment_intent: intentId, charge: chargeId, amount: 1300, currency: "usd", status: "succeeded", ...wrong });
    assert.equal(await f.send(), wrong ? 500 : 200);
    assert.equal(f.state.requests[1].key, "booking-refund:" + orderId);
    assert.equal(f.state.updates.length, wrong ? 0 : 1);
    assert.equal(f.state.order.status, wrong ? "pending" : "refunded");
  }
});
