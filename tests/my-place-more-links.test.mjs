import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// Render the real group builder and each menu surface. Replace only framework
// boundaries and reads, so a denied route cannot start a private or payment read.
const imports = {
  react: React, "react/jsx-runtime": jsx, "server-only": {},
  "next/link": { default: "a" },
  "next/navigation": { redirect: href => { throw new Error("redirect " + href); } },
  "@/components/feedback-link": { default: "a" },
  "@/components/workspace-language": { WorkspaceText: ({ text }) => text, useWorkspaceTranslation: () => text => text },
  "@/components/workspace-navigation-icon": { WorkspaceNavigationIcon: () => null },
  "@/components/experience-page": { withExperiencePage: page => page },
  "@/components/owned-salon-page": { withOwnedSalonPage: page => page },
  "@/components/experience-scope": { useExperienceScope: () => ({ context: { salonId: "abc" } }) },
  "./more-layout.module.css": { default: {} }, "./role-more-content.css": {},
};
function load(path) {
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
    fileName: path,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const result = {};
  new Function("exports", "require", outputText)(result, id => imports[id] ?? {});
  return result;
}
let context;
const reads = [];
const current = {
  getCurrentBusinessContext: async () => context,
  isOwnerMembership: membership => membership?.role?.code === "OWNER",
  isSalonManageContext: value => value.workspaceType === "salon" && value.salonMode === "manage",
};
imports["./current-context"] = imports["@/lib/current-context"] = current;
imports["@/lib/active-owner-workspace"] = load("lib/active-owner-workspace.ts");
imports["@/lib/settings-entry"] = load("lib/settings-entry.ts");
imports["@/app/role-navigation"] = load("app/role-navigation.ts");
const groups = imports["@/app/role-more-groups"] = load("app/role-more-groups.ts");
const { RoleMoreAccess } = imports["./role-more-access"] = load("components/role-more-access.tsx");
imports["@/components/market-target-access-notice"] = load("components/market-target-access-notice.tsx");
const { default: MorePage } = load("app/(app)/more/page.tsx");
const { AppLocalMore } = load("components/app-local-more.tsx");
const { RoleMoreContent } = load("components/role-more-content.tsx");
const protectedLinks = ["/gift-cards/manage", "/campaigns", "/reward-system"];
const hrefs = html => Array.from(html.matchAll(/href="([^"]+)"/g), m => m[1]);
function workspace(role, active = true) {
  const salonMode = role === "STAFF" ? "staff" : role === "PERSONAL" ? null : "manage";
  const currentWorkspace = {
    salonMode, roleCode: role, roleLabel: role === "OWNER" ? "Owner" : role,
    quickActions: active ? [{ id: "today" }] : [], menuActions: [],
  };
  return {
    currentWorkspace, salonMode, workspaceType: salonMode ? "salon" : "personal",
    user: { status: "active" }, currentSalon: { id: "abc", status: active ? "active" : "temporarily_closed" },
    currentAccount: { status: "active" }, currentMembership: { role: { code: role } },
  };
}
for (const [role, active, expected] of [
  ["OWNER", true, true], ["OWNER", false, false], ["MANAGER", true, false],
  ["STAFF", true, false], ["PERSONAL", true, false],
]) {
  test(`web, native and popup More destinations agree for ${role} active=${active}`, async () => {
    context = workspace(role, active);
    const roleKind = imports["@/app/role-navigation"].roleNavigationKindForContext(context);
    const ownerTools = groups.showOwnerTools(context.currentWorkspace);
    const render = element => hrefs(renderToStaticMarkup(jsx.jsx(RoleMoreAccess, { ownerTools, children: element })));
    const web = hrefs(renderToStaticMarkup(await MorePage()));
    const installed = render(jsx.jsx(AppLocalMore, { roleKind, campaignInstalled: false, salonId: "abc" }));
    const popup = render(jsx.jsx(RoleMoreContent, { roleKind, activeItemIds: [], onNavigate() {} }));
    assert.deepEqual(installed, web);
    assert.deepEqual(popup, ["/more", ...web]);
    assert.equal(new Set(web).size, web.length);
    for (const path of ["/my-place", "/help", "/support", "/settings"]) assert.ok(web.includes(path), path);
    for (const path of protectedLinks) assert.equal(web.includes(path), expected, path);
    if (roleKind === "owner") {
      assert.ok(web.includes("/settings?section=salon-abc-staff-team"));
      assert.ok(web.includes("/settings?section=salon-abc-services"));
    }
    if (role === "PERSONAL") assert.ok(web.includes("/gift-cards"));
  });
}
test("missing navigation cannot temporarily expose private shortcuts", () => {
  assert.equal(groups.showOwnerTools({ ...workspace("OWNER").currentWorkspace, canUseOwnerTools: false }), false);
  assert.equal(groups.showOwnerTools({ ...workspace("OWNER").currentWorkspace, quickActions: [], canUseOwnerTools: true }), true);
  const pending = hrefs(renderToStaticMarkup(jsx.jsx(AppLocalMore, { roleKind: "owner", campaignInstalled: true })));
  for (const path of protectedLinks) assert.ok(!pending.includes(path));
  assert.ok(pending.includes("/help"));
});

imports["@/lib/market-plugins"] = { marketPluginContext: async () => { reads.push("reward"); } };
imports["@/lib/pos-settings"] = { getCurrentSalonPosSettings: async () => { reads.push("gift"); return {}; } };
imports["@/app/campaigns/credit-actions"] = {
  campaignWalletAction: async () => { reads.push("wallet"); return { installed: false }; },
  completeCampaignCardAction: async () => { reads.push("card"); },
};
imports["@/components/gift-card/manage-gift-cards"] = { ManageGiftCards: () => "Gifts" };
imports["@/components/rewardlumi/reward-workspaces"] = { RewardOwner: () => "Rewards" };
imports["@/app/campaigns/campaign-entry"] = { CampaignActivation: () => "Activate" };
const pages = protectedLinks.map(href => load("app/(app)" + href + "/page.tsx").default);
test("stale URLs stay on an access notice without private reads, payment actions or redirects", async () => {
  reads.length = 0;
  for (context of [workspace("MANAGER"), workspace("OWNER", false), workspace("STAFF"), workspace("PERSONAL"),
    { ...workspace("OWNER"), currentAccount: { status: "inactive" } }]) {
    for (const page of pages) {
      const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve({ card_session: "fixture" }) }));
      assert.match(html, /role="alert"/);
      assert.match(html, /Owner access/);
    }
  }
  assert.deepEqual(reads, []);
});
test("active owners reach the correct tools and signed-out visitors retain each login return path", async () => {
  reads.length = 0;
  context = workspace("OWNER");
  for (const [i, page] of pages.entries()) {
    assert.equal(renderToStaticMarkup(await page({ searchParams: Promise.resolve({}) })), ["Gifts", "Activate", "Rewards"][i]);
  }
  assert.deepEqual(reads, ["gift", "wallet", "reward"]);
  context = { user: null };
  for (const [i, page] of pages.entries()) {
    await assert.rejects(page({ searchParams: Promise.resolve({}) }), { message: "redirect /login?next=" + protectedLinks[i] });
  }
});

test("native campaigns cannot read or show cached controls for a denied role or another salon", () => {
  const enabled = [];
  imports["@/components/role-more-access"] = imports["./role-more-access"];
  imports["./app-local-resource"] = {
    useAppLocalResource: (_scope, _name, _args, options) => {
      enabled.push(options.enabled);
      return { data: { wallet: { installed: false } } };
    },
  };
  const { getAppLocalCommercePage } = load("lib/app-local-commerce-registry.tsx");
  for (const [path, ownerTools, allowed] of [
    ["/campaigns", false, false], ["/campaigns?salon=other", true, false],
    ["/campaigns?salon=abc&salon=other", true, false], ["/campaigns?salon=abc", true, true],
  ]) {
    const { Component } = getAppLocalCommercePage(path);
    const html = renderToStaticMarkup(jsx.jsx(RoleMoreAccess, { ownerTools, children: jsx.jsx(Component, {
      path, context: { context: { scope: "scope", salonId: "abc" }, access: { ownerWorkspace: true } },
      navigate: () => assert.fail("unexpected navigation"),
    }) }));
    assert.equal(enabled.at(-1), allowed);
    assert.match(html, allowed ? /Activate/ : /Owner access/);
  }
});
