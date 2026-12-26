import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

// Exercise the real role builders, destination guard and both transport entry points.
// Isolate external reads and cookie writes, never connect to a salon.
function load(file, imports = {}, extra = "") {
  const module = { exports: {} };
  const { code } = transformSync(readFileSync(file, "utf8") + "\n" + extra, { loader: "ts", format: "cjs", target: "es2022" });
  new Function("module", "exports", "require", code)(module, module.exports, name => imports[name] ?? {});
  return module.exports;
}
const settings = load("lib/settings-entry.ts");
const shared = { "@/lib/settings-entry": settings };
const { placeShortcuts, placeWorkspaceHref } = load("app/my-place/place-shortcuts.ts", shared);
const context = load("lib/current-context.ts", {
  ...shared,
  react: { cache: fn => fn },
  "@/lib/routes": load("lib/routes.ts"),
  "@/lib/staff-profile": { getStaffProfilePhotoUrl: () => null },
  "@/lib/salon-lifecycle-rules": load("lib/salon-lifecycle-rules.ts"),
}, "export { buildManageWorkspaceOption, buildStaffWorkspaceOption, buildPersonalWorkspaceOption };");
const account = { id: "business", name: "Business", status: "active" };
const salon = { id: "alpha", name: "A", status: "active" };
function manage(permissions, status = "active") {
  return context.buildManageWorkspaceOption({
    salon: { ...salon, status }, account, avatarUrl: null,
    membership: { role: { code: permissions ? "MANAGER" : "OWNER" } },
    permissionCodes: new Set(permissions),
  });
}
const owner = manage();
const staff = context.buildStaffWorkspaceOption({ account, salon, avatarUrl: null, staff: null });
const origin = "https://test.invalid";
function fixture(workspace) {
  const writes = [];
  const business = { user: { id: "tester" }, currentWorkspace: context.buildPersonalWorkspaceOption(), workspaceOptions: [workspace] };
  const imports = {
    ...shared,
    "@/lib/current-context": {
      ...context, getCurrentBusinessContext: async () => business,
      setNormalizedWorkspaceContext: async w => writes.push(w.id),
    },
    "next/cache": { revalidatePath() {} },
  };
  const selection = load("lib/workspace-selection.ts", imports);
  const { GET } = load("app/(app)/workspace/open/route.ts", {
    ...imports, "@/lib/workspace-selection": selection,
    "next/server": { NextResponse: { redirect: url => url } },
  });
  const { runAppLocalShellCommand } = load("lib/app-local-shell-server.ts", {
    ...imports, "@/lib/workspace-selection": selection,
    "@/lib/request-origin": { effectiveRequestOrigin: () => origin, isSameOriginMutation: () => true },
    "next/headers": { headers: () => new Headers() },
    "./request-business-context": { getRequestBusinessContext: async () => business },
    "./experience-context": { getExperienceContext: () => ({ scope: "test-scope" }) },
  });
  const app = destination => runAppLocalShellCommand("shell.switch-workspace",
    { destination, workspaceId: workspace.id }, new Request(origin), "test-scope");
  return { writes, GET, app };
}

const ownerLinks = {
  hours: "/settings?section=salon-alpha-booking#opening-hours",
  booking: "/settings?bookingAccess=booking-page&section=salon-alpha-booking#booking-access",
  profile: "/salon-profile",
  business: "/settings?section=salon-alpha",
  services: "/settings?section=salon-alpha-services",
  "staff-team": "/settings?section=salon-alpha-staff-team",
  pos: "/settings?section=salon-alpha-pos-display",
  details: "/settings?section=salon-alpha-salon-profile",
};
const staffLinks = {
  "staff-profile": "/settings?section=staff-alpha-profile",
  appointments: "/staff/appointments",
  payroll: "/staff/my-work?tab=payroll",
};
for (const [name, workspace, expected] of [["owner", owner, ownerLinks], ["staff", staff, staffLinks]]) {
  test(name + " shortcuts preserve the selected salon, page, query and anchor", async () => {
    const links = placeShortcuts(workspace);
    assert.deepEqual(Object.fromEntries(links.map(item => [item.id, item.destination])), expected);
    assert.equal(links.length, Object.keys(expected).length);
    const { GET, app, writes } = fixture(workspace);
    for (const link of links) {
      const url = await GET(new Request(new URL(link.href, origin)));
      assert.equal(url.href, origin + expected[link.id]);
      assert.deepEqual(await app(link.destination), { handled: true, data: { path: expected[link.id] } });
      assert.equal(writes.at(-1), workspace.id);
    }
    assert.equal(writes.length, 2 * links.length);
  });
}

test("manager permissions, historical salons and missing identities only offer permitted shortcuts", async () => {
  for (const [workspace, ids] of [
    [manage(["booking.view"]), []], [manage(["booking.manage"]), []],
    [manage(["booking.view", "booking.manage"]), ["booking"]],
    [manage(["salon_settings.view"]), ["hours", "business", "details"]],
    [manage(["tickets.manage"]), ["pos"]], [manage(["tickets.view"]), []],
    [manage(["staff.view"]), ["staff-team"]], [manage(["services.view"]), ["services"]],
    [manage(["salon_profile.view"]), ["profile"]],
    [manage(undefined, "disabled"), ["hours", "profile", "business", "services", "staff-team", "details"]],
    [manage(undefined, "permanently_closed"), ["hours", "profile", "business", "staff-team", "details"]],
    [{ ...owner, salonId: null }, []], [context.buildPersonalWorkspaceOption(), []],
  ]) {
    const links = placeShortcuts(workspace);
    assert.deepEqual(links.map(link => link.id), ids);
    for (const link of links) {
      const { GET } = fixture(workspace);
      assert.equal((await GET(new Request(new URL(link.href, origin)))).href, origin + link.destination);
    }
  }
});

test("old workspace links and manager-only landing pages converge on All Settings", async () => {
  for (const [legacy, id] of [["/salon-settings","business"], ["/salon-settings#operating-hours","hours"], ["/bookings?tab=settings","booking"], ["/pos/settings","pos"], ["/services","services"], ["/staff","staff-team"]]) {
    const { GET } = fixture(owner);
    const target = await GET(new Request(new URL(placeWorkspaceHref(owner.id, legacy), origin)));
    assert.equal(target.href, origin + ownerLinks[id]);
  }
  assert.deepEqual((await fixture(staff).app("/staff/my-work?profile=1")).data, { path: staffLinks["staff-profile"] });
  assert.equal(context.getWorkspaceLandingHref(manage(["salon_settings.view"])), ownerLinks.business);
  assert.equal(context.getWorkspaceLandingHref(manage(["services.view"])), ownerLinks.services);
  assert.equal(context.getWorkspaceLandingHref(owner), "/staff/today");
  assert.equal(settings.workspaceSettingsHref("/account", null, null), "/settings?section=personal-profile");
  assert.equal(settings.workspaceSettingsHref("/settings/login-security", null, null), "/settings?section=login-security");
});

test("denied, ambiguous and wrong-salon destinations stay on My Place without writing a workspace", async () => {
  for (const [workspace, href] of [
    [owner, "/settings?section=salon-beta-services"], [owner, staffLinks["staff-profile"]],
    [owner, ownerLinks.services + "&section=salon-beta-services"], [staff, ownerLinks.details],
    [manage(["booking.view"]), ownerLinks.booking], [manage(["tickets.view"]), "/pos/settings"],
    [manage(["staff.view"]), "/salon-settings"], [staff, "//other.invalid/"], [staff, "https://other.invalid"],
  ]) {
    const { GET, app, writes } = fixture(workspace);
    const result = await GET(new Request(new URL(placeWorkspaceHref(workspace.id, href), origin)));
    assert.equal(result.pathname, "/my-place");
    assert.ok(result.searchParams.get("error"));
    await assert.rejects(app(href), { status: 403 });
    assert.deepEqual(writes, []);
  }
});
