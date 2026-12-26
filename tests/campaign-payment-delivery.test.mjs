import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Exercise both signed HTTP bodies, the real event dispatcher and the same
// settlement code used by the browser return. No ambient environment or I/O.
const orderId = "40000000-0000-4000-8000-000000000001";
const otherId = "40000000-0000-4000-8000-000000000002";
const sessionId = "cs_fixture123";
const intentId = "pi_fixture123";
const eventId = "evt_fixture123";
const expired = "checkout.session.expired";
const succeeded = "payment_intent.succeeded";
const signedAt = 1_800_000_000;
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [Clock.now()])); }
  static now() { return signedAt * 1000; }
}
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
    exports, Date: Clock, Response, Buffer, TextDecoder, Uint8Array, setTimeout, clearTimeout,
    AbortSignal, URLSearchParams, ...globals,
    require(name) {
      assert.ok(Object.hasOwn(imports, name), "Unmocked dependency " + name);
      return imports[name];
    },
  });
  return exports;
}
const { paymentSignature } = load("lib/platform-payment.ts", {
  "server-only": {}, "node:crypto": crypto, "./market-payments": {},
});
const reader = load("lib/request-body.ts");

function fixture(t, { channel = "campaign", key = channel === "campaign" ? "sk_live_QA" : "",
  webhook = channel === "campaign" ? "fixture-campaign-signature" : "",
  node = "test", vercel = "development", live = true, type = expired } = {}) {
  const shared = channel === "shared";
  const env = Object.freeze({ NODE_ENV: node, VERCEL_ENV: vercel,
    CAMPAIGN_STRIPE_SECRET_KEY: key, CAMPAIGN_STRIPE_WEBHOOK_SECRET: webhook });
  const config = { enabled: true, mode: "live", secretKey: "sk_live_QA", webhookSecret: "fixture-shared-signature" };
  const metadata = { campaign_credit_order: orderId };
  const intent = { id: intentId, livemode: live, status: "succeeded", currency: "usd", amount_received: 1500,
    customer: "cus_fixture", setup_future_usage: "off_session", payment_method: "pm_fixture", metadata: { ...metadata } };
  const session = { id: sessionId, livemode: live, mode: "payment", status: "complete", payment_status: "paid", amount_total: 1500, currency: "usd",
    payment_intent: intentId, metadata: { ...metadata } };
  const event = { id: eventId, type, livemode: live, data: { object: {
    id: type === expired ? sessionId : intentId, livemode: live, metadata: { ...metadata },
  } } };
  const state = {
    order: { id: orderId, salon_id: "salon", owner_id: "owner", amount_cents: 1500, status: "pending", automatic: false, checkout_session_id: sessionId },
    receipt: null, stages: [], cancellations: 0, attempts: 0, failUpdate: false, rpc: [], reads: [], unexpected: [],
  };
  function unexpected(operation) {
    state.unexpected.push(operation);
    throw Error("Unexpected operation in payment fixture");
  }
  t.after(() => assert.deepEqual(state.unexpected, []));

  const client = {
    from(table) {
      const log = table === "market_card_events";
      if (!log && table !== "campaign_credit_orders") unexpected(table);
      const where = {};
      let patch;
      function matches(row) { return row && Object.entries(where).every(([k, v]) => row[k] === v); }
      return {
        eq(k, v) { where[k] = v; return this; },
        select() { return this; },
        async maybeSingle() {
          if (!log || where.id !== eventId) unexpected("receipt lookup");
          return { data: state.receipt && { ...state.receipt }, error: null };
        },
        async single() {
          if (log) unexpected("order lookup");
          return { data: matches(state.order) ? { ...state.order } : null, error: null };
        },
        async upsert(value) {
          if (!log || value.id !== eventId) unexpected("receipt insert");
          state.receipt = { ...value }; state.stages.push(value.status);
          return { error: null };
        },
        update(value) { patch = value; return this; },
        // Supabase resolves write failures as {error}. Throwing here instead
        // would hide a missing error check in the real expiry implementation.
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            if (log) {
              if (!matches(state.receipt) || where.id !== eventId) unexpected("receipt update");
              Object.assign(state.receipt, patch); state.stages.push(patch.status);
            } else {
              state.attempts++;
              if (where.id !== orderId || where.automatic !== false || where.status !== "pending" || patch.status !== "cancelled")
                unexpected("expiry without id, manual and pending guards");
              if (state.failUpdate) return { error: { message: "fixture database detail" } };
              if (matches(state.order)) { Object.assign(state.order, patch); state.cancellations++; }
            }
            return { error: null };
          }).then(resolve, reject);
        },
      };
    },
    async rpc(name, params) {
      if (name !== "campaign_credit_paid") unexpected(name);
      state.rpc.push({ ...params });
      return { error: null };
    },
  };
  const owner = { client, userId: "owner", salonId: "salon" };
  const provider = async (path, form) => {
    if (form) unexpected("provider write");
    state.reads.push(path);
    if (path === "events/" + eventId) return structuredClone(event);
    if (path === "payment_intents/" + intentId) return structuredClone(intent);
    if (path === "checkout/sessions/" + sessionId) return structuredClone(session);
    unexpected("provider endpoint");
  };
  const platform = { paymentSignature, paymentConfig: async () => config, paymentStripe: provider };
  const globals = {
    process: Object.freeze({ env }),
    async fetch(url, init) {
      const prefix = "https://api.stripe.com/v1/";
      if (!key || !url.startsWith(prefix) || init.method !== "GET" || init.body) unexpected("unexpected fetch");
      return Response.json(await provider(url.slice(prefix.length)));
    },
  };
  const campaign = load("lib/campaign-payments.ts", {
    "server-only": {}, "node:crypto": crypto, "./platform-payment": platform,
    "@/lib/explore-advertising": { advertisingClient: () => client },
    "@/lib/reylumi-config": {}, "@/lib/campaign-credit-display": {},
    "@/lib/campaign-credit-queue": { runCampaignCreditQueue: ({ paymentReady }) => paymentReady() },
  }, globals);
  const market = load("lib/market-card.ts", {
    "server-only": {}, "./market-payments": { marketServiceClient: () => client },
    "./platform-payment": platform, "./campaign-payments": campaign, "./market-card-rules": {}, "./market-tax": {},
  }, globals);
  const route = shared ? "payments/webhook" : "campaigns/payment-webhook";
  const { POST } = load("app/api/" + route + "/route.ts", {
    "next/server": { NextResponse: Response }, "@/lib/request-body": reader,
    "@/lib/platform-payment": platform, "@/lib/market-card": market, "@/lib/campaign-payments": campaign,
  }, globals);
  async function send(valid = true) {
    const body = JSON.stringify(event) + "\n";
    const secret = shared ? config.webhookSecret : env.CAMPAIGN_STRIPE_WEBHOOK_SECRET;
    const digest = crypto.createHmac("sha256", valid ? secret : "wrong-fixture-key").update(signedAt + "." + body).digest("hex");
    return POST(new Request("https://fixture.invalid/api/" + route, {
      method: "POST", body, headers: valid === null ? {} : { "stripe-signature": "t=" + signedAt + ",v1=" + digest },
    }));
  }
  return { state, event, owner, intent, session, send, campaign };
}

for (const channel of ["campaign", "shared"]) {
  test(channel + " expiry requests retry on DB error and acknowledges only a successful manual cancellation", async t => {
    const { state, send } = fixture(t, { channel });
    state.failUpdate = true;
    const failed = await send();
    assert.equal(failed.status, 500);
    assert.doesNotMatch(await failed.text(), /fixture database detail/);
    assert.equal(state.order.status, "pending");
    assert.equal(state.attempts, 1);
    assert.deepEqual(state.stages, channel === "shared" ? ["pending", "failed"] : []);
    state.failUpdate = false;
    assert.equal((await send()).status, 200);
    assert.equal(state.order.status, "cancelled");
    assert.equal((await send()).status, 200);
    assert.equal(state.cancellations, 1);
    assert.deepEqual(state.rpc, []);
    if (channel === "shared") {
      assert.equal(state.receipt.attempts, 2);
      assert.deepEqual(state.stages, ["pending", "failed", "pending", "processed"]);
      assert.equal(state.attempts, 2);
      assert.deepEqual(state.reads, ["events/" + eventId, "events/" + eventId]);
    }
  });

  test(channel + " expiry cannot overwrite paid, processing, automatic, unrelated or newer checkouts", async t => {
    for (const patch of [{ status: "paid" }, { status: "processing" }, { automatic: true },
      { id: otherId }, { checkout_session_id: "cs_newer123" }]) {
      const { state, send } = fixture(t, { channel });
      Object.assign(state.order, patch);
      const original = { ...state.order };
      assert.equal((await send()).status, 200);
      assert.deepEqual(state.order, original);
      assert.equal(state.cancellations, 0);
      assert.deepEqual(state.rpc, []);
    }
  });

  test(channel + " ignores unsigned, wrongly signed and non-live deliveries before mutation", async t => {
    for (const type of [expired, succeeded]) {
      for (const scenario of ["unsigned", "tampered", "test", "no-mode"]) {
        const { state, send, event } = fixture(t, { channel, type });
        if (scenario === "test") event.livemode = event.data.object.livemode = false;
        if (scenario === "no-mode") delete event.livemode;
        const response = await send(scenario === "unsigned" ? null : scenario !== "tampered");
        if (scenario === "unsigned" || scenario === "tampered") {
          assert.equal(response.status, 400);
          assert.deepEqual(state.reads, []);
        }
        assert.deepEqual(state.stages, []);
        assert.equal(state.attempts, 0);
        assert.deepEqual(state.rpc, []);
      }
    }
  });

  test(channel + " validates fresh provider identity, mode, status and currency before crediting", async t => {
    for (const patch of [{ id: "pi_other" }, { livemode: false }, { livemode: undefined }, { status: "processing" }, { currency: "eur" }]) {
      const { state, intent, campaign } = fixture(t, { channel });
      Object.assign(intent, patch);
      await assert.rejects(campaign.fulfillCreditPayment(intentId));
      assert.deepEqual(state.reads, ["payment_intents/" + intentId]);
      assert.deepEqual(state.rpc, []);
    }
    const { state, send } = fixture(t, { channel, type: succeeded });
    assert.equal((await send()).status, 200);
    if (channel === "shared") assert.equal((await send()).status, 200);
    assert.deepEqual(state.rpc, [{ p_order: orderId, p_reference: intentId, p_amount: 1500,
      p_customer: "cus_fixture", p_method: "pm_fixture" }]);
  });
}

test("isolated test keys work only outside production and never accept live results", async t => {
  for (const key of ["sk_test_QA", "rk_test_QA"]) {
    const { state, send } = fixture(t, { key, live: false, type: succeeded });
    assert.equal((await send()).status, 200);
    assert.equal(state.rpc.length, 1);
    for (const options of [{ node: "production", live: false }, { vercel: "production", live: false }, { live: true }]) {
      const fx = fixture(t, { ...options, key });
      if (!options.live) {
        assert.equal(await fx.campaign.campaignPaymentReady(), false);
        assert.equal(await fx.campaign.processCampaignCreditQueue(), false);
      }
      await assert.rejects(fx.campaign.fulfillCreditPayment(intentId));
      await fx.send();
      if (!options.live) assert.deepEqual(fx.state.reads, []);
      assert.deepEqual(fx.state.rpc, []);
      assert.equal(fx.state.attempts, 0);
    }
  }
});

test("an incomplete dedicated configuration cannot borrow shared readiness for checkout or automatic credits", async t => {
  for (const [options, expected] of [
    [{ key: "sk_live_QA", webhook: "" }, false], [{ key: "sk_test_QA", webhook: "" }, false],
    [{ key: "" }, false], [{ channel: "shared" }, true], [{}, true], [{ key: "sk_test_QA" }, true],
  ]) {
    const { campaign, state } = fixture(t, options);
    assert.equal(await campaign.campaignPaymentReady(), expected);
    assert.equal(await campaign.processCampaignCreditQueue(), expected);
    assert.deepEqual(state.reads, []);
    assert.deepEqual(state.rpc, []);
  }
});

test("browser confirmation binds session ID, mode, owner, salon and intent to one order", async t => {
  for (const scenario of ["session", "stale", "mode", "no-mode", "owner", "salon", "order", "amount", "currency", "automatic"]) {
    const { session, intent, owner, state, campaign } = fixture(t);
    if (scenario === "session") session.id = "cs_other";
    if (scenario === "stale") state.order.checkout_session_id = "cs_newer123";
    if (scenario === "mode") session.livemode = false;
    if (scenario === "no-mode") delete session.livemode;
    if (scenario === "owner") owner.userId = "different-owner";
    if (scenario === "salon") owner.salonId = "another-salon";
    if (scenario === "order") intent.metadata.campaign_credit_order = otherId;
    if (scenario === "amount") session.amount_total = 1499;
    if (scenario === "currency") session.currency = "eur";
    if (scenario === "automatic") state.order.automatic = true;
    await assert.rejects(campaign.confirmCampaignCheckout(owner, sessionId), scenario);
    assert.deepEqual(state.rpc, []);
    assert.equal(state.reads.length, scenario === "order" ? 2 : 1);
  }
  const { campaign, owner, state, session } = fixture(t);
  session.payment_status = "unpaid";
  assert.equal(await campaign.confirmCampaignCheckout(owner, sessionId), false);
  assert.deepEqual(state.rpc, []);
  session.payment_status = "paid";
  assert.equal(await campaign.confirmCampaignCheckout(owner, sessionId), true);
  assert.equal(state.rpc.length, 1);
  assert.equal(state.rpc[0].p_order, orderId);
});

test("card setup requires the requested live session and setup intent before saving", async () => {
  for (const scenario of ["session-id", "session-mode", "intent-id", "intent-mode", "valid"]) {
    const session = { id: sessionId, mode: "setup", status: "complete", livemode: true,
      setup_intent: "seti_fixture", customer: "cus_fixture",
      metadata: { campaign_card_setup: otherId, campaign_owner: "owner", campaign_salon: "salon" } };
    const intent = { id: session.setup_intent, livemode: true, status: "succeeded",
      customer: session.customer, payment_method: "pm_fixture" };
    if (scenario === "session-id") session.id = "cs_other";
    if (scenario === "session-mode") session.livemode = false;
    if (scenario === "intent-id") intent.id = "seti_other";
    if (scenario === "intent-mode") intent.livemode = false;
    const saved = [];
    let webhookLookups = 0;
    const client = { async rpc(name, params) { saved.push({ name, ...params }); return { error: null }; } };
    const campaign = load("lib/campaign-payments.ts", {
      "server-only": {}, "node:crypto": crypto, "@/lib/reylumi-config": {},
      "@/lib/campaign-credit-display": {}, "@/lib/campaign-credit-queue": {},
      "@/lib/explore-advertising": { advertisingClient() { webhookLookups++; return client; } },
      "./platform-payment": { async paymentStripe(path) {
        if (path === "checkout/sessions/" + sessionId) return session;
        assert.equal(path, "setup_intents/seti_fixture");
        return intent;
      } },
    }, { process: { env: { NODE_ENV: "production" } } });
    const finish = () => campaign.finishCampaignCardSetup({ client, userId: "owner", salonId: "salon" }, sessionId);
    if (scenario === "valid") {
      await finish();
      assert.deepEqual(saved, [{ name: "campaign_save_card", p_setup: otherId, p_owner: "owner",
        p_customer: "cus_fixture", p_method: "pm_fixture" }]);
    } else {
      await assert.rejects(finish(), /card setup is not complete/);
      assert.deepEqual(saved, []);
      if (scenario.startsWith("session-")) {
        await assert.rejects(campaign.fulfillCampaignCardSetup(sessionId), /Invalid card setup/);
        assert.equal(webhookLookups, 0);
      }
    }
  }
});

// Exercise the application against a stateful, in-memory order. The provider
// replays its original POST even when a subsequent GET says the session expired.
function checkoutFixture({ bound = true, save = false } = {}) {
  const order = { id: orderId, credits: 1500, amount_cents: 1500, status: "pending", automatic: false,
    salon_id: "salon", owner_id: "owner", checkout_session_id: bound ? sessionId : null };
  const checkout = { id: sessionId, mode: "payment", livemode: true, amount_total: 1500, currency: "usd",
    status: "open", payment_status: "unpaid", url: "https://checkout.stripe.com/c/pay/" + sessionId,
    metadata: { campaign_credit_order: orderId, campaign_save_card: String(save) } };
  const state = { order, checkout, calls: [], attemptedWrites: [], create: structuredClone(checkout),
    expire: { ...structuredClone(checkout), status: "expired", url: null }, failNextSave: false };
  const client = {
    async rpc(name) {
      if (name !== "campaign_credit_order") throw Error("Unexpected settlement");
      return { data: order.id, error: null };
    },
    from(table) {
      assert.ok(["campaign_credit_orders", "campaign_wallets"].includes(table));
      const where = {};
      let patch;
      function run() {
        if (table === "campaign_wallets") return { data: { salon_id: "salon", payment_owner: "owner" }, error: null };
        if (patch) {
          state.attemptedWrites.push({ ...where });
          state.beforeWrite?.();
          if (state.failNextSave) {
            state.failNextSave = false;
            return { data: null, error: { code: "offline" } };
          }
        }
        if (!Object.entries(where).every(([k, v]) => order[k] === v)) return { data: null, error: null };
        if (patch) Object.assign(order, patch);
        return { data: { ...order }, error: null };
      }
      return {
        select() { return this; },
        update(value) { patch = value; return this; },
        eq(k, v) { where[k] = v; return this; },
        is(k, v) { assert.equal(v, null); where[k] = v; return this; },
        async single() { return run(); },
        async maybeSingle() { return run(); },
        then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject); },
      };
    },
  };
  const provider = async (path, form, key) => {
    state.calls.push({ path, form, key });
    if (path === "checkout/sessions" && form) return structuredClone(state.create);
    if (path === "checkout/sessions/" + sessionId && !form) return structuredClone(state.checkout);
    if (path === "checkout/sessions/" + sessionId + "/expire" && form) return structuredClone(state.expire);
    throw Error("Unexpected provider call " + path);
  };
  const api = load("lib/campaign-payments.ts", {
    "server-only": {}, "node:crypto": crypto, "@/lib/reylumi-config": { REYLUMI_METADATA_BASE: "https://example.invalid" },
    "@/lib/campaign-credit-display": { formatCredits: String }, "@/lib/campaign-credit-queue": {},
    "@/lib/explore-advertising": { advertisingClient: () => client }, "./platform-payment": { paymentStripe: provider },
  }, { process: { env: { NODE_ENV: "production" } }, URL });
  const owner = { client, userId: order.owner_id, salonId: order.salon_id };
  state.start = (choice = save) => api.createCreditCheckout(owner, 1500, choice);
  state.cancel = () => api.cancelCampaignCheckout(owner, orderId);
  state.reconcile = () => api.reconcileCampaignCreditOrder(orderId);
  return state;
}

test("new checkout binds exactly once and resumes via GET with the original card choice", async () => {
  for (const save of [false, true]) {
    const f = checkoutFixture({ bound: false, save });
    assert.equal(await f.start(), f.checkout.url);
    assert.equal(await f.start(), f.checkout.url);
    assert.equal(f.order.checkout_session_id, sessionId);
    assert.deepEqual(f.calls.map(c => c.path), ["checkout/sessions", "checkout/sessions/" + sessionId, "checkout/sessions/" + sessionId]);
    assert.equal(f.calls[0].key, "campaign-checkout:" + orderId);
    assert.equal(f.calls[0].form.get("metadata[campaign_save_card]"), String(save));
    assert.equal(f.calls[0].form.get("payment_intent_data[setup_future_usage]"), save ? "off_session" : null);
    assert.deepEqual(f.attemptedWrites, [{ id: orderId, owner_id: "owner", salon_id: "salon",
      automatic: false, status: "pending", checkout_session_id: null }]);
    await assert.rejects(f.start(!save), /original save-card choice/);
    delete f.checkout.metadata.campaign_save_card;
    await assert.rejects(f.start(), /original save-card choice/);
    assert.equal(f.calls.filter(c => c.form).length, 1);
  }
});

test("checkout creation and stored URL recovery reject untrusted, inconsistent or settled responses", async () => {
  for (const bound of [false, true]) {
    for (const change of [{ currency: "eur" }, { amount_total: 1 }, { status: "complete" }, { payment_status: "paid" },
      { livemode: false }, { mode: "setup" }, { metadata: { campaign_credit_order: otherId, campaign_save_card: "false" } },
      { id: "../other" }, { url: "https://checkout.stripe.com.evil.invalid/" }]) {
      const f = checkoutFixture({ bound });
      Object.assign(bound ? f.checkout : f.create, change);
      await assert.rejects(f.start());
      assert.equal(f.attemptedWrites.length, 0);
      assert.equal(f.order.status, "pending");
      assert.equal(f.calls.length, 1);
    }
  }
  const f = checkoutFixture();
  f.checkout.id = "cs_another";
  await assert.rejects(f.start(), /verified/);
  assert.equal(f.calls[0].form, undefined);
});

test("concurrent session binding cannot overwrite another session or reopen paid orders", async () => {
  for (const patch of [{ checkout_session_id: "cs_newer" }, { status: "paid" }, { automatic: true }, { owner_id: "other" }]) {
    const f = checkoutFixture({ bound: false });
    f.beforeWrite = () => Object.assign(f.order, patch);
    await assert.rejects(f.start(), /changed/);
    assert.equal(f.order.checkout_session_id, patch.checkout_session_id ?? null);
  }
  const f = checkoutFixture({ bound: false });
  f.beforeWrite = () => { f.order.checkout_session_id = sessionId; };
  assert.equal(await f.start(), f.checkout.url);
});

test("after a failed session binding a replayed POST cannot expose a stale checkout URL", async () => {
  const f = checkoutFixture({ bound: false });
  f.failNextSave = true;
  await assert.rejects(f.start(), /could not be prepared/);
  assert.equal(f.order.checkout_session_id, null);
  f.checkout.status = "expired";
  f.checkout.url = null;
  await assert.rejects(f.start(), /previous checkout expired/);
  assert.equal(f.calls[0].key, f.calls[1].key);
  assert.equal(f.order.status, "cancelled");
  assert.equal(f.order.checkout_session_id, sessionId);
});

test("cancellation verifies the same checkout before and after expiry and respects concurrent payment", async () => {
  for (const key of ["checkout", "expire"]) {
    for (const change of [{ id: "cs_other" }, { livemode: false }, { metadata: { campaign_credit_order: otherId } },
      { mode: "setup" }, { amount_total: 1499 }, { payment_status: "paid" }]) {
      const f = checkoutFixture();
      Object.assign(f[key], change);
      await assert.rejects(f.cancel());
      assert.equal(f.calls.length, key === "expire" ? 2 : 1);
      assert.equal(f.attemptedWrites.length, 0);
      assert.equal(f.order.status, "pending");
    }
  }
  for (const state of ["pending", "paid", "cancelled", "another-session"]) {
    const f = checkoutFixture();
    f.beforeWrite = () => {
      if (state === "another-session") f.order.checkout_session_id = "cs_another";
      else f.order.status = state;
    };
    if (state === "another-session") await assert.rejects(f.cancel(), /being checked/);
    else assert.equal(await f.cancel(), state !== "paid");
    assert.equal(f.calls[1].key, "campaign-cancel:" + orderId);
    assert.equal(f.order.status, state === "another-session" ? "pending" : state === "paid" ? "paid" : "cancelled");
  }
});

test("reconciliation cannot apply an intent from an unrelated checkout", async () => {
  for (const change of [{ id: "cs_other" }, { livemode: false }, { mode: "setup" }, { currency: "eur" },
    { amount_total: 1499 }, { metadata: { campaign_credit_order: otherId } }]) {
    const f = checkoutFixture();
    Object.assign(f.checkout, { status: "complete", payment_status: "paid", payment_intent: intentId }, change);
    await assert.rejects(f.reconcile(), /could not be verified/);
    assert.deepEqual(f.calls.map(c => c.path), ["checkout/sessions/" + sessionId]);
  }
});
