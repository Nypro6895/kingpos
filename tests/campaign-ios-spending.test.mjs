import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const id = "12345678-0000-4000-8000-000000000001";
const previousId = "12345678-0000-4000-8000-000000000002";
const salon = "fixture-salon";
const disabled = "This advertising action is unavailable in the app.";
const topup = { enabled: true, amount: 500, threshold: 200, limit: 1500 };
const registry = readFileSync("lib/app-local-commands-server.generated.ts", "utf8");
const compiled = new Map();
function load(file, imports) {
  if (!compiled.has(file)) {
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    compiled.set(file, new Function("require", "exports", outputText));
  }
  const module = {};
  compiled.get(file)(name => imports[name] ?? {}, module);
  return module;
}

// Keep the actual actions, scoped wrappers, app-local command map and native
// detection. The only simulated data comes from the isolated owner/provider.
function fixture(ua, authorized = true) {
  const events = [];
  const client = {
    async rpc(name, data) {
      events.push([name, data]);
      return { data: name === "campaign_credit_fund" ? "pending_review" : id, error: null };
    },
    from(table) {
      events.push(["from", table]);
      return {
        select() { return this; }, eq() { return this; }, order() { return this; },
        update(row) { events.push(["update", row]); return this; },
        async range() { return { data: [], error: null }; },
        async single() { return { data: { keep_running: false, status: "running", auto_topup_enabled: false }, error: null }; },
      };
    },
  };
  const imports = {
    "next/headers": { headers: async () => new Headers({ "user-agent": ua }) },
    "next/cache": { revalidatePath() {} },
    "@/lib/ios-client": load("lib/ios-client.ts", {}),
    "@/lib/market-target-context": { withMarketTarget: async (target, run) => {
      assert.equal(target, salon); events.push(["scope", target]); return run();
    } },
    "@/lib/owner-campaigns": {
      requireCampaignOwner: async () => {
        events.push(["owner"]);
        if (!authorized) throw new Error("Owner required.");
        return { client, salonId: salon, userId: "owner" };
      },
      ownerCampaignSettings: async () => {
        events.push(["settings"]); return { enabled: true, promptsEnabled: true, version: 8 };
      },
      readOwnerCampaigns: async owner => ({ campaigns: [owner.salonId] }),
    },
    "@/lib/owner-campaign-rules": { campaignQuote: () => ({ totalCents: 200 }), validateCampaignLocation() {} },
    "@/lib/campaign-payments": {
      campaignPaymentReady: async () => { events.push(["ready"]); return true; },
      createCreditCheckout: async (...args) => { events.push(["checkout", ...args.slice(1)]); return "fixture-checkout"; },
      createCampaignCardSetup: async () => { events.push(["setup"]); return "fixture-setup"; },
      finishCampaignCardSetup: async (_, session) => { events.push(["finish", session]); },
      getCampaignCardSummary: async () => ({ brand: "fixture" }),
    },
  };
  for (const name of ["lib/campaign-spending-server", "app/campaigns/actions", "app/campaigns/credit-actions", "app/market/scoped-market-actions"]) {
    imports["@/" + name] = load(name + ".ts", imports);
  }
  const { runAppLocalCommand } = load("lib/app-local-commands-server.generated.ts", imports);
  const domain = { ...imports["@/app/campaigns/actions"], ...imports["@/app/campaigns/credit-actions"] };
  const scoped = imports["@/app/market/scoped-market-actions"];
  const local = (name, useScope, args) => {
    const file = useScope ? "market/scoped-market-actions" : "campaigns/" + (name in imports["@/app/campaigns/actions"] ? "actions" : "credit-actions");
    const alias = registry.split("\n").find(line => line.includes("{" + name + " as ") && line.includes("@/app/" + file + '"'))?.match(/as (action\d+)/)?.[1];
    assert.ok(alias, name + " missing from app-local registry");
    const key = registry.split("\n").find(line => line.includes("(" + alias + " as unknown"))?.split('"')[1];
    assert.ok(key);
    return runAppLocalCommand(key, useScope ? [salon, ...args] : args);
  };
  return { domain, scoped, local, events };
}

const attempts = [
  ["createOwnerCampaignAction", [{ id, location: "Madison", country: "US", state: "WI", city: "Madison", target: { sourceId: previousId }, creditLimit: 120 }], "campaign_create_versioned"],
  ["runAgainOwnerCampaignAction", [{ id, previousId, days: 3, settingsVersion: 8, creditLimit: 200 }], "campaign_run_again"],
  ["fundSavedCampaignAction", [id], "campaign_credit_fund"],
  ["changeOwnerCampaignAction", [id, "resume", previousId], "owner_campaign_resume"],
  ["changeOwnerCampaignAction", [id, "resume", null, "non_owner"], "owner_campaign_change"],
  ["saveCampaignLimitAction", [id, 200, true], "campaign_set_credit_limit"],
  ["saveCampaignLimitAction", [id, 300, false], "campaign_set_credit_limit"],
  ["buyCampaignCreditsAction", [1500, true], "checkout"],
  ["campaignCardSetupAction", [], "setup"],
  ["saveCampaignTopupAction", [topup], "campaign_credit_preferences"],
];

test("Hosted iOS and both legacy and salon-scoped app-local replays stop before campaign/provider mutations", async () => {
  for (const ua of ["ReylumiIOS/1.0", "Mozilla/5.0 (iPad) AppleWebKit/605.1.15 ReylumiIOS/1.0.1"]) {
    const { domain, scoped, local, events } = fixture(ua);
    for (const [name, args] of attempts) {
      for (const [targeted, call] of [
        [false, () => domain[name](...args)], [true, () => scoped[name](salon, ...args)],
        [false, () => local(name, false, args)], [true, () => local(name, true, args)],
      ]) {
        events.length = 0;
        assert.deepEqual(await call(), { ok: false, message: disabled }, name);
        assert.deepEqual(events, targeted ? [["scope", salon], ["owner"]] : [["owner"]], name);
      }
    }
    assert.equal(await domain.ownerCampaignPromptAction(), null);
    assert.equal((await domain.changeOwnerCampaignAction(id, ["resume"])).ok, false);
    assert.equal((await domain.saveCampaignTopupAction({ ...topup, enabled: "false" })).ok, false);
    assert.ok(events.every(([name]) => ["scope", "owner"].includes(name)));
  }
});

test("Real Safari, desktop and Android keep spending paths and quoted amounts", async () => {
  for (const ua of ["Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1", "Mozilla/5.0 (Windows NT 10.0)", "ReylumiAndroid/1.0"]) {
    const { scoped, events } = fixture(ua);
    for (const [name, args, effect] of attempts) {
      events.length = 0;
      assert.equal((await scoped[name](salon, ...args)).ok, true, name);
      assert.deepEqual(events.slice(0, 2), [["scope", salon], ["owner"]]);
      const calls = events.filter(([event]) => event === effect);
      assert.equal(calls.length, 1, name);
      if (effect === "checkout") assert.deepEqual(calls[0], ["checkout", 1500, true]);
      if (effect === "campaign_create_versioned") assert.equal(calls[0][1].p_limit, 120);
      if (effect === "campaign_set_credit_limit") assert.equal(calls[0][1].p_limit, args[1]);
    }
  }
});

test("Owner controls, reminders, history and existing card reconciliation remain available in native iOS", async () => {
  const { domain, scoped, events } = fixture("ReylumiIOS/1.0");
  for (const verb of ["pause", "cancel"]) assert.equal((await scoped.changeOwnerCampaignAction(salon, id, verb)).ok, true);
  for (const verb of ["block", "stop", "unblock"]) assert.equal((await scoped.campaignPaymentControlAction(salon, verb)).ok, true);
  assert.deepEqual(events.filter(([name]) => name === "owner_campaign_change").map(([, data]) => data.p_action), ["pause", "cancel"]);
  assert.equal((await scoped.saveCampaignTopupAction(salon, { ...topup, enabled: false })).ok, true);
  assert.equal(events.find(([name]) => name === "campaign_credit_preferences")[1].p_enabled, false);
  await scoped.saveCampaignRemindersAction(salon, true);
  assert.deepEqual(events.find(([name]) => name === "update")[1], { low_credit_reminders: true });
  assert.deepEqual((await scoped.loadOwnerCampaignsAction(salon)).campaigns, [salon]);
  assert.deepEqual((await scoped.loadCampaignLedgerAction(salon)).entries, []);
  assert.equal((await domain.loadCampaignCardAction()).brand, "fixture");
  await domain.completeCampaignCardAction("already-authorized");
  assert.deepEqual(events.at(-1), ["finish", "already-authorized"]);
  assert.equal(events.some(([name]) => ["ready", "checkout", "setup"].includes(name)), false);
});

test("Channel checks never confer ownership or expose data when permission is denied", async () => {
  for (const ua of ["ReylumiIOS/1.0", "Safari/604.1"]) {
    const { domain, events } = fixture(ua, false);
    for (const [name, args] of attempts) assert.deepEqual(await domain[name](...args), { ok: false, message: "Owner required." });
    for (const read of [domain.loadOwnerCampaignsAction, domain.campaignWalletAction, domain.loadCampaignLedgerAction, domain.ownerCampaignPromptAction]) {
      await assert.rejects(read(), /Owner required/);
    }
    assert.ok(events.every(([name]) => name === "owner"));
  }
});
