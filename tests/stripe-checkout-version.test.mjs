import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Exercise the real Checkout form builders and transports. All provider replies
// are local, and only the explicitly supplied configuration is visible to them.
const orderId = "10000000-0000-4000-8000-000000000111";
const account = "acct_fixture";
const url = "https://checkout.stripe.com/c/pay/fixture";
const scripts = new Map();

function fixture() {
  const requests = [];
  const env = { NODE_ENV: "test", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1234",
    SUPABASE_SERVICE_ROLE_KEY: "fixture", GIFT_CARD_STRIPE_WEBHOOK_SECRET: "fixture" };
  for (const module of ["CAMPAIGN", "BOOKING", "MARKET"]) {
    env[module + "_STRIPE_SECRET_KEY"] = "sk_test_fixture";
    env[module + "_STRIPE_WEBHOOK_SECRET"] = "fixture";
  }
  const rows = {
    campaign_credit_orders: { id: orderId, owner_id: "owner", salon_id: "salon", credits: 500,
      amount_cents: 500, status: "pending", automatic: false, checkout_session_id: null },
    campaign_wallets: { payment_owner: "owner", stripe_customer: "cus_fixture", payment_revision: 0 },
    campaign_card_setups: {}, booking_deposit_orders: { id: orderId },
    market_payment_settings: { enabled: true }, vietnamese_plugin_subscriptions: { installed: true },
    gift_card_settings: { installed: true, stripe_account: account }, booking_deposit_subscriptions: {},
    gift_card_online_orders: { id: orderId, status: "pending", token: orderId, created_at: new Date().toISOString() },
  };
  const db = {
    rpc(name) {
      if (name === "market_billing_public_catalog") return { error: { code: "PGRST202" } };
      assert.ok(["campaign_credit_order", "vietnamese_checkout_claim"].includes(name));
      return { data: orderId };
    },
    from(name) {
      const row = rows[name];
      assert.ok(row, name);
      return {
        select() { return this; }, eq() { return this; }, is() { return this; },
        insert(data) { Object.assign(row, data); return {}; },
        update(data) { Object.assign(row, data); return this; },
        single() { return { data: row }; }, maybeSingle() { return { data: row }; },
      };
    },
  };
  let last;
  async function fetch(target, options) {
    const request = new URL(target);
    assert.equal(request.origin, "https://api.stripe.com");
    const path = request.pathname.slice(4);
    const form = new URLSearchParams(options.body);
    const headers = new Headers(options.headers);
    const version = headers.get("Stripe-Version");
    requests.push({ path, method: options.method, version, form, account: headers.get("Stripe-Account"), key: headers.get("Idempotency-Key") });
    if (path === "accounts/" + account) return Response.json({ id: account, charges_enabled: true, payouts_enabled: true });
    if (path === "checkout/sessions") {
      if (form.has("payment_method_types[0]") && version !== "2024-06-20") return Response.json({}, { status: 400 });
      last = { id: "cs_fixture", url, status: "open", payment_status: "unpaid", mode: form.get("mode"), livemode: false,
        currency: "usd", amount_total: Number(form.get("line_items[0][price_data][unit_amount]")),
        client_reference_id: form.get("client_reference_id"),
        metadata: Object.fromEntries([...form].filter(([name]) => name.startsWith("metadata[")).map(([k, v]) => [k.slice(9, -1), v])) };
      return Response.json(last);
    }
    if (path === "checkout/sessions/cs_fixture") return Response.json(last);
    if (path === "checkout/sessions/cs_fixture/expire") return Response.json({ ...last, status: "expired" });
    if (path === "refunds" || path === "billing_portal/sessions") return Response.json({});
    throw Error("Unexpected request " + path);
  }
  function load(file, dependencies = {}) {
    if (!scripts.has(file)) {
      const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      });
      scripts.set(file, new vm.Script(outputText, { filename: file }));
    }
    const imports = {
      "server-only": {}, "node:crypto": crypto, "@/lib/reylumi-config": { REYLUMI_METADATA_BASE: "https://fixture.invalid" },
      "@/lib/market-payments": { marketServiceClient: () => db }, ...dependencies,
    };
    const exports = {};
    scripts.get(file).runInNewContext({
      exports, process: { env }, fetch, URL, URLSearchParams, AbortSignal, crypto: crypto.webcrypto,
      require(name) { assert.ok(Object.hasOwn(imports, name), "Unexpected import " + name); return imports[name]; },
    });
    return exports;
  }
  const campaign = () => load("lib/campaign-payments.ts", {
    "./platform-payment": {}, "@/lib/explore-advertising": {}, "@/lib/campaign-credit-queue": {},
    "@/lib/campaign-credit-display": load("lib/campaign-credit-display.ts"),
  });
  const booking = () => load("lib/booking-deposit.ts", {
    "@/lib/market-access": {}, "@/lib/reylumi-membership-runtime": {}, "@/lib/market-plugins": {}, "@/lib/supabase/server": {},
    "@/types/booking-deposit": load("types/booking-deposit.ts"),
    "@/lib/public-booking-review": load("lib/public-booking-review.ts", { "@/types/booking-deposit": load("types/booking-deposit.ts") }),
    "@/lib/booking-checkout-url": load("lib/booking-checkout-url.ts"),
  });
  const market = () => load("lib/market-payments.ts", {
    "@supabase/supabase-js": { createClient: () => db }, "@/types/vietnamese-plugin": { VIETNAMESE_MONTHLY_CENTS: 590 },
  });
  function checkout(mode, key, connected = null) {
    const creates = requests.filter(r => r.path === "checkout/sessions" && r.method === "POST");
    assert.equal(creates.length, 1);
    const request = creates[0];
    assert.equal(request.version, "2024-06-20");
    assert.equal(request.form.get("payment_method_types[0]"), "card");
    assert.equal(request.form.get("mode"), mode);
    assert.equal(request.account, connected);
    assert.equal(request.key, key);
    return request.form;
  }
  return { requests, owner: { client: db, salonId: "salon", userId: "owner" }, load, campaign, booking, market, checkout };
}

test("credit checkout pins only the creation request and keeps its consent and amount", async () => {
  const f = fixture();
  assert.equal(await f.campaign().createCreditCheckout(f.owner, 500, true), url);
  const body = f.checkout("payment", "campaign-checkout:" + orderId);
  assert.equal(body.get("line_items[0][price_data][unit_amount]"), "500");
  assert.equal(body.get("payment_intent_data[setup_future_usage]"), "off_session");
  assert.deepEqual(f.requests.map(r => [r.method, r.version]), [["POST", "2024-06-20"], ["GET", null]]);
});

test("direct card setup pins the same Checkout version without a purchase", async () => {
  const f = fixture();
  assert.equal(await f.campaign().createCampaignCardSetup(f.owner), url);
  const setupId = f.requests[0].form.get("metadata[campaign_card_setup]");
  assert.ok(setupId);
  const body = f.checkout("setup", "campaign-card:" + setupId);
  assert.equal(body.get("customer"), "cus_fixture");
  assert.equal(body.has("line_items[0][price_data][unit_amount]"), false);
});

for (const mode of ["hosted", "embedded"]) {
  test("Connect deposit " + mode + " preserves account, return mode and idempotency", async () => {
    const f = fixture();
    const input = { id: orderId, token: orderId, stripe_account: account, amount_cents: 1500, checkout: mode, created_at: new Date().toISOString() };
    await f.booking().checkoutBookingDepositOrder(input, { mode: "fixed" }, "receipt@example.invalid");
    const body = f.checkout("payment", "booking-deposit:" + orderId, account);
    assert.equal(body.get("ui_mode"), mode);
    assert.equal(body.get("line_items[0][price_data][unit_amount]"), "1500");
  });
}

test("gift card Checkout uses the same Connect contract without changing account lookup", async () => {
  const f = fixture();
  const gift = f.load("lib/gift-card-stripe.ts", { "@/lib/booking-deposit": f.booking() });
  assert.equal((await gift.prepareGiftOnline("salon", 2500, orderId, null)).url, url);
  f.checkout("payment", "gift-purchase:" + orderId, account);
  assert.equal(f.requests[0].path, "accounts/" + account);
  assert.equal(f.requests[0].version, null);
});

test("legacy explicit card subscription pins the Checkout contract", async () => {
  const f = fixture();
  assert.equal(await f.market().vietnameseCheckout("salon", "owner"), url);
  const form = f.checkout("subscription", "vi-checkout:" + orderId);
  assert.equal(form.get("line_items[0][price_data][recurring][interval]"), "month");
});

test("other requests retain their original version behavior", async () => {
  const f = fixture(), legacy = f.market(), deposit = f.booking();
  await legacy.marketStripe("checkout/sessions", new URLSearchParams({ mode: "payment" }));
  await legacy.marketStripe("billing_portal/sessions", new URLSearchParams());
  await deposit.depositStripe("checkout/sessions/cs_fixture/expire", account, new URLSearchParams());
  await deposit.depositStripe("refunds", account, new URLSearchParams({ payment_intent: "pi_fixture" }));
  assert.deepEqual(f.requests.map(r => r.version), [null, null, null, null]);
  const shared = f.load("lib/platform-payment.ts", { "./market-payments": {} });
  await shared.paymentStripe("billing_portal/sessions", new URLSearchParams(), undefined, { secretKey: "fixture" });
  assert.equal(f.requests.at(-1).version, "2024-06-20");
});
