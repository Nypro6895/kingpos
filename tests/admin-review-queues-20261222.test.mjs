import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as react from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const admin = "app/(app)/admin/";
function load(file, dependencies = {}) {
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const modules = { react, "react/jsx-runtime": jsxRuntime, ...dependencies };
  new Function("exports", "require", outputText)(exports, name => modules[name] ?? {});
  return exports;
}

const types = load("types/platform-admin.ts");
const P = types.PLATFORM_ADMIN_PERMISSIONS;
const validation = load("lib/platform-admin/validation.ts", { "@/types/platform-admin": types });
const filters = load("lib/admin-campaign-filters.ts", { "./platform-admin/validation": validation });
const adId = "40b5ec99-b9f4-44c2-9130-f3f874203eba";
const otherId = "39308f2c-6a67-4c49-8bab-963a315780fc";
const common = {
  "@/components/experience-page": { withExperiencePage: page => page },
  "next/link": { default: props => react.createElement("a", props) },
  "next/navigation": { useRouter: () => ({}) },
  "@/types/platform-admin": types,
  "@/lib/platform-admin/permissions": types,
  "@/lib/platform-admin/validation": validation,
};
const render = async (Page, params = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));

test("campaign focus is a single validated ID, separate from paginated list filters", () => {
  const { adminCampaignFilters } = filters;
  for (const invalid of ["", "-".repeat(36), "z".repeat(36), adId + "x", [adId, otherId]]) {
    assert.throws(() => adminCampaignFilters({ campaign: invalid }), /UUID/);
  }
  const focused = adminCampaignFilters({ campaign: adId, page: "4", status: "pending", q: "other", month: "2020-02" });
  assert.equal(focused.focus, adId);
  assert.equal(focused.group, null);
  assert.equal(focused.page, 1);
  assert.equal(focused.q + focused.from + focused.to + focused.endExclusive + focused.month, "");
  assert.deepEqual(adminCampaignFilters({}).states, ["pending_review"]);
  const list = adminCampaignFilters({ status: "issues", page: "2", month: "2024-02", q: " Chicago " });
  assert.deepEqual(list.states, ["awaiting_payment", "paused", "rejected"]);
  assert.equal(list.to, "2024-02-29");
  assert.equal(list.q, "Chicago");
  assert.equal(list.page, 2);
  assert.throws(() => adminCampaignFilters({ from: "2026-02-30" }), /valid date/);
});

test("ad notification renders exactly its live record across decisions, respecting access and archives", async () => {
  const template = { id: adId, title: "Selected campaign", source_type: "custom", created_at: "2026-12-21",
    status: "pending_review", archived_at: null, spent_cents: 0, total_price_cents: 100 };
  let permitted = true, queries = 0;
  const campaignList = load(admin + "plugins/campaigns/campaign-list.tsx", {
    ...common,
    "@/lib/campaign-status": load("lib/campaign-status.ts"),
    "@/lib/campaign-credit-display": load("lib/campaign-credit-display.ts"),
  });
  const Page = load(admin + "plugins/campaigns/page.tsx", {
    ...common,
    "@/lib/admin-campaign-filters": filters, "./campaign-list": campaignList,
    "../../_components/admin-icon": { AdminIcon: () => null },
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async key => {
      assert.equal(key, P.advertisingReview);
      if (!permitted) throw Error("Denied");
      return { permissions: [P.advertisingReview] };
    } },
    "@/lib/explore-advertising": { advertisingClient: () => ({ from: table => {
      if (table === "owner_campaign_creatives") return { select() { return this; }, eq() { return this; }, maybeSingle() { return { data: null }; } };
      assert.equal(table, "admin_campaign_list");
      queries++;
      let data = [template, { ...template, id: otherId, title: "Unrelated campaign", archived_at: null }];
      return {
        select() { return this; }, order() { return this; },
        is(k, v) { data = data.filter(row => row[k] === v); return this; },
        eq(k, v) { data = data.filter(row => row[k] === v); return this; },
        in(k, vs) { data = data.filter(row => vs.includes(row[k])); return this; },
        range(start, end) { return { data: data.slice(start, end + 1), count: data.length }; },
      };
    } }) },
  }).default;
  for (const status of ["pending_review", "running", "paused", "rejected", "completed", "cancelled", "awaiting_payment"]) {
    template.status = status;
    const html = await render(Page, { campaign: adId, q: "other", status: "pending", page: "9" });
    assert.match(html, /Selected campaign/);
    assert.match(html, /href="\/admin\/plugins\/campaigns">← Back to review queue/);
    assert.doesNotMatch(html, /Unrelated campaign|Ad status|Ad pages|View ad|>Credits<|>Settings</);
    assert.equal((html.match(/>Details</g) ?? []).length, 1);
    assert.equal(html.includes(">Approve<"), status === "pending_review");
  }
  template.archived_at = "2026-12-22";
  assert.match(await render(Page, { campaign: adId }), /no longer available/);
  const prior = queries;
  assert.match(await render(Page, { campaign: "bad" }), /ad link is invalid/);
  permitted = false;
  await assert.rejects(render(Page, { campaign: adId }), /Denied/);
  assert.equal(queries, prior);
});

const ui = {
  AdminPageHeader: () => null, Pagination: () => null, EmptyState: ({ title }) => title,
  StatusBadge: ({ value }) => value, formatAdminDateTime: value => value, SelectInput: () => null,
  SearchForm: ({ placeholder }) => react.createElement("input", { placeholder }),
};
const reviewDeps = {
  ...common,
  "../_components/admin-ui": ui,
  "../_components/review-queue-filters": load(admin + "_components/review-queue-filters.tsx", { "./admin-ui": ui }),
  "@/components/salon-member-badge": { SalonName: ({ name }) => name },
  "@/lib/admin-review-queue": load("lib/admin-review-queue.ts"),
  "./review-controls": load(admin + "claims/review-controls.tsx", common),
};
const request = { id: adId, salon_id: otherId, salon_name: "Lakeview", applicant_name: "Morgan", address: "Example Street",
  created_at: "2026-12-22", status: "waiting", attachments: [], events: [] };

test("unavailable ownership checks stay distinct from known management and fail closed per salon", async () => {
  const permissions = [P.locationsRead, P.locationsUpdateStatus];
  let checks = 0;
  const results = [
    { error: { message: "private RPC detail" }, data: [{ claim_state: "unclaimed" }] },
    null, { data: [] }, { data: [{ claim_state: "new_state" }] },
    { data: [{ claim_state: "claimed" }] }, { data: [{ claim_state: "unclaimed" }] },
  ];
  const claims = results.map((_, i) => ({ ...request, id: String(i), salon_id: String(i), salon_name: "Salon " + i }));
  const Page = load(admin + "claims/page.tsx", {
    ...reviewDeps,
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async key => { assert.equal(key, P.locationsRead); return { permissions }; } },
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => ({ rpc: async (name, args) => {
      if (name === "get_business_claim_requests") return { data: claims };
      checks++;
      const result = results[args.target_salon_id];
      if (!result) throw Error("offline");
      return result;
    } }) },
  }).default;
  const html = await render(Page);
  const cards = html.split("<article").slice(1);
  assert.equal(cards.length, results.length);
  for (const card of cards.slice(0, 4)) {
    assert.match(card, /Ownership could not be verified/);
    assert.match(card, /Retry ownership check/);
    assert.match(card, /value="approved" disabled/);
    assert.doesNotMatch(card, /Existing management|private RPC detail/);
  }
  assert.match(cards[4], /Existing management/);
  assert.match(cards[4], /value="approved" disabled/);
  assert.doesNotMatch(cards[5], /value="approved" disabled|Retry ownership check|Existing management/);
  assert.match(html, /Salon, address or applicant/);
  permissions.pop();
  assert.doesNotMatch(await render(Page), /Approve claim|Retry ownership check/);
  assert.equal(checks, results.length);
});

test("verification search describes only the name and address fields actually queried", async () => {
  const Page = load(admin + "verification/page.tsx", {
    ...reviewDeps,
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async () => ({ permissions: [P.locationsRead] }) },
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => ({ rpc: async () => ({ data: [request] }) }) },
  }).default;
  assert.match(await render(Page), /placeholder="Salon name or address"/);
  for (const q of ["lakeview", "example street"]) assert.match(await render(Page, { q }), /<article/);
  assert.doesNotMatch(await render(Page, { q: "Morgan" }), /<article/);
});
