import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(file, modules = {}) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, URLSearchParams, Date,
    require(name) {
      assert.ok(Object.hasOwn(modules, name), `Unexpected dependency ${name}`);
      return modules[name];
    },
  });
  return exports;
}

const salonId = "22222222-2222-4222-8222-222222222222";
const staffId = "33333333-3333-4333-8333-333333333333";
const requestId = "44444444-4444-4444-8444-444444444444";
const when = new Date("2026-12-09T16:00:00Z");
const request = {
  id: requestId, salon_id: salonId, staff_id: staffId, status: "pending",
  direction: "salon_invite", salon_name: "Sample Salon", created_at: when.toISOString(),
};
const navigation = load("lib/staff-settings-navigation.ts");
const { staffDashboardRequestToFeedItem } = load("lib/notification-feed-items.ts", {
  "@/lib/current-context": {},
  "@/lib/staff-settings-navigation": navigation,
});

test("only new code invitations route from Notifications to the existing-profile code form", () => {
  const current = staffDashboardRequestToFeedItem({ ...request, connection_method: "link_code" }, when);
  assert.equal(current.action.type, "link");
  assert.equal(current.action.href, `/my-place?staff=${staffId}#staff`);
  assert.equal(current.action.label, "Enter link code");
  assert.equal(current.unread, true);
  assert.equal(staffDashboardRequestToFeedItem(request, when).action.type, "staff-invite");
  assert.equal(staffDashboardRequestToFeedItem({ ...request, direction: "staff_application" }, when).action.type, "staff-application");
  assert.equal(staffDashboardRequestToFeedItem({ ...request, connection_method: "link_code", status: "accepted" }, when).unread, false);
});

function setup({ owner = true, reply } = {}) {
  const calls = [];
  const changes = [];
  const actions = load("app/staff/staff-link-code-actions.ts", {
    "next/cache": { revalidatePath: (...args) => changes.push(args) },
    "@/lib/current-context": { getCurrentBusinessContext: async () => ({ currentMembership: owner }), isOwnerMembership: value => value },
    "@/lib/permissions": { requirePermission: async key => assert.equal(key, "staff.manage") },
    "@/lib/settings-target-context": {
      withSettingsTarget: async (target, action, mode) => {
        assert.equal(target, salonId);
        assert.equal(mode, "manage");
        return action();
      },
    },
    "@/lib/staff-salon-connections": { initializeAcceptedStaffProfileDefaults: async () => {} },
    "@/lib/supabase/server": {
      createAuthenticatedSupabaseServerClient: async () => ({
        rpc: async (name, args) => {
          calls.push({ name, args: JSON.parse(JSON.stringify(args ?? {})) });
          return reply;
        },
      }),
    },
  });
  return { actions, calls, changes };
}

test("owner view returns only the current receipt and does not refresh or issue another code", async () => {
  const { actions, calls, changes } = setup({ reply: { data: {
    requestId, code: "057130", expiresAt: "2026-12-11T16:00:00Z", privateContact: "unused",
  } } });
  const viewed = await actions.viewStaffLinkCode(salonId, requestId);
  assert.equal(viewed.ok, true);
  assert.equal(Object.hasOwn(viewed.data, "privateContact"), false);
  assert.deepEqual(calls, [{ name: "staff_link_code_view", args: { p_salon_id: salonId, p_request_id: requestId } }]);
  assert.equal(changes.length, 0);
  const unauthorized = setup({ owner: false });
  assert.equal((await unauthorized.actions.issueStaffLinkCode(salonId, staffId)).ok, false);
  assert.equal(unauthorized.calls.length, 0);
});

test("candidate responses only return the profile fields needed by My Place", async () => {
  const { actions } = setup({ reply: { data: [
    { staffId, salonId, requestId, salonName: "Salon", staffName: "Staff", secret: "unneeded" },
    { staffId: "invalid", salonId, requestId, salonName: "Salon", staffName: "Staff" },
  ] } });
  const candidates = await actions.listStaffLinkCodeCandidates();
  assert.equal(candidates.ok, true);
  assert.equal(candidates.data.length, 1);
  assert.equal(Object.hasOwn(candidates.data[0], "secret"), false);
});
