import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
// The runner supplies the exact permitted compiler file when dependencies live
// behind a Windows junction; resolving its parent must not broaden filesystem access.
const ts = require(process.env.TYPESCRIPT_MODULE_PATH || "typescript");
const source = readFileSync(new URL("../app/my-place/actions.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  reportDiagnostics: true,
});
assert.equal(compiled.diagnostics.length, 0);

// Compile the real action without resolving its server/provider imports. These
// bounded business fixtures test acknowledgment only, never backend acceptance.
let networkAttempts = 0;
globalThis.fetch = () => {
  networkAttempts += 1;
  throw new Error("Network is forbidden in the Staff acknowledgment regression.");
};

function loadAction(options = {}) {
  const fixture = {
    result: { request_id: "demo-request", status: "accepted", staff_id: "demo-staff" },
    authenticated: true,
    authCalls: 0,
    acceptCalls: [],
    otherCalls: [],
    revalidations: [],
    ...options,
  };
  const unused = () => { throw new Error("Unrelated action dependency invoked."); };
  const services = Object.fromEntries([
    "declineStaffInviteByRequestId", "cancelStaffSalonApplication",
    "revokeSalonStaffInvite", "reviewStaffSalonApplication",
  ].map((name) => [name, async (...args) => {
    fixture.otherCalls.push({ name, args });
    return { status: "declined" };
  }]));
  services.acceptStaffInviteByRequestId = async (id) => {
    fixture.acceptCalls.push(id);
    if (fixture.acceptError) throw fixture.acceptError;
    return fixture.result;
  };
  services.searchPublicStaffApplicationSalons = unused;
  services.submitStaffSalonApplication = unused;
  const modules = {
    "@/lib/current-context": { isOwnerMembership: unused },
    "@/lib/my-place-context": { getMyPlaceWorkspaceContext: unused },
    "@/lib/permissions": { hasPermission: unused, requirePermission: unused },
    "@/lib/supabase/server": {
      createAuthenticatedSupabaseServerClient: async () => {
        fixture.authCalls += 1;
        return fixture.authenticated ? { rpc: unused, from: unused } : null;
      },
    },
    "@/lib/salon-profile": {
      getSalonProfileHref: unused, updateCurrentSalonProfileIdentityMedia: unused,
    },
    "@/lib/salon-settings": { SALON_SETTING_SELECT: "unused" },
    "@/lib/location/salon-map-location": { syncCurrentSalonMapLocationAddressState: unused },
    "@/lib/staff-salon-connections": services,
    "@/lib/salon-lifecycle": {
      disableSalon: unused, reactivateSalon: unused,
      getSalonLifecycle: unused, getSalonClosureReview: unused,
    },
    "next/cache": { revalidatePath: (...args) => fixture.revalidations.push(args) },
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled.outputText, {
    module, exports: module.exports, Error,
    require: (name) => {
      assert.ok(Object.hasOwn(modules, name), `Unapproved runtime import: ${name}`);
      return modules[name];
    },
  }, { timeout: 1000, filename: "actual-my-place-actions.fixture.cjs" });
  return { fixture, respond: module.exports.respondPlaceRequest };
}

const successPaths = [
  ["/staff"], ["/staff/connections"], ["/notifications"],
  ["/my-place"], ["/", "layout"],
];
const confirmationMessage = "We could not confirm your staff connection. Contact Support.";

test("confirmed accepted invite preserves one helper call and existing success revalidation", async () => {
  const { fixture, respond } = loadAction();
  const result = await respond("demo-request", "accept_invite");
  assert.equal(result.ok, true);
  assert.equal(result.data, null);
  assert.equal(fixture.authCalls, 1);
  assert.deepEqual(fixture.acceptCalls, ["demo-request"]);
  assert.deepEqual(fixture.otherCalls, []);
  assert.deepEqual(fixture.revalidations, successPaths);
});

test("unconfirmed invite cannot be acknowledged as success", async () => {
  const { fixture, respond } = loadAction({ result: { status: "pending", staff_id: "demo-staff" } });
  const result = await respond("demo-request", "accept_invite");
  assert.equal(result.ok, false);
  assert.equal(result.message, confirmationMessage);
  assert.deepEqual(fixture.acceptCalls, ["demo-request"]);
  assert.deepEqual(fixture.revalidations, []);
});

for (const [label, returned] of [
  ["null result", null],
  ["undefined result", undefined],
  ["declined", { status: "declined", staff_id: "demo-staff" }],
  ["missing status", { staff_id: "demo-staff" }],
  ["missing Staff ID", { status: "accepted" }],
  ["null Staff ID", { status: "accepted", staff_id: null }],
  ["empty Staff ID", { status: "accepted", staff_id: "" }],
  ["blank Staff ID", { status: "accepted", staff_id: " \t\n " }],
  ["non-string Staff ID", { status: "accepted", staff_id: 123 }],
]) {
  test(`${label} return fails without a retry or success revalidation`, async () => {
    const { fixture, respond } = loadAction({ result: returned });
    const result = await respond("demo-request", "accept_invite");
    assert.equal(result.ok, false);
    assert.equal(result.message, confirmationMessage);
    assert.equal(fixture.authCalls, 1);
    assert.deepEqual(fixture.acceptCalls, ["demo-request"]);
    assert.deepEqual(fixture.otherCalls, []);
    assert.deepEqual(fixture.revalidations, []);
  });
}

test("validation does not rewrite a nonempty Staff ID or add identity operations", async () => {
  const returned = { status: "accepted", staff_id: " demo-staff ", request_id: "demo-request" };
  const { fixture, respond } = loadAction({ result: returned });
  assert.equal((await respond("demo-request", "accept_invite")).ok, true);
  assert.equal(returned.staff_id, " demo-staff ");
  assert.deepEqual(fixture.acceptCalls, ["demo-request"]);
  assert.deepEqual(fixture.otherCalls, []);
});

test("existing helper rejection is preserved without a retry", async () => {
  const { fixture, respond } = loadAction({ acceptError: new Error("Invitation is no longer available.") });
  const result = await respond("demo-request", "accept_invite");
  assert.equal(result.ok, false);
  assert.equal(result.message, "Invitation is no longer available.");
  assert.deepEqual(fixture.acceptCalls, ["demo-request"]);
  assert.deepEqual(fixture.revalidations, []);
});

test("existing authentication check stops acceptance before its helper", async () => {
  const { fixture, respond } = loadAction({ authenticated: false });
  const result = await respond("demo-request", "accept_invite");
  assert.equal(result.ok, false);
  assert.equal(result.message, "Please sign in again.");
  assert.equal(fixture.authCalls, 1);
  assert.deepEqual(fixture.acceptCalls, []);
  assert.deepEqual(fixture.revalidations, []);
});

test("unchanged decline dispatch does not acquire the acceptance-only condition", async () => {
  const { fixture, respond } = loadAction();
  assert.equal((await respond("demo-request", "decline_invite")).ok, true);
  assert.deepEqual(fixture.acceptCalls, []);
  assert.deepEqual(fixture.otherCalls, [{ name: "declineStaffInviteByRequestId", args: ["demo-request"] }]);
  assert.deepEqual(fixture.revalidations, successPaths);
});

test.after(() => {
  assert.equal(networkAttempts, 0);
  assert.equal(typeof process.permission, "object");
  assert.equal(process.permission.has("child"), false);
  assert.equal(process.permission.has("fs.write"), false);
  assert.equal(process.permission.has("worker"), false);
  assert.equal(process.permission.has("addons"), false);
  assert.ok(Object.keys(require.cache).every((name) => !/[\\/]@supabase[\\/]|[\\/]lib[\\/]supabase[\\/]/.test(name)));
});
