import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

// Exercise the exported action with an authenticated, in-memory data boundary.
// No application credentials, DB connections or service mutations are used.
const source = transformSync(readFileSync("app/salon-settings/actions.ts", "utf8"), {
  loader: "ts", format: "cjs", target: "es2022",
}).code;

function teamAction({ allowed = true, stale = false } = {}) {
  const calls = [];
  let current = "active";
  const context = () => ({ user: { id: "user" }, currentSalon: { id: current }, currentAccount: { id: "account-" + current } });
  const dependencies = {
    "@/lib/current-context": { getCurrentBusinessContext: context, isSalonManageContext: () => true },
    "@/lib/permissions": { hasPermission: (code) => allowed || code !== "salon_settings.manage" },
    "@/lib/salon-profile": { getSalonProfileHref: (id) => "/salons/" + id },
    "@/lib/settings-target-context": {
      async withSettingsTarget(id, action, mode) {
        assert.equal(mode, "manage");
        if (id === "revoked") throw Error("access changed");
        const previous = current;
        if (!stale) current = id;
        try { return await action(); } finally { current = previous; }
      },
    },
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: () => ({
      rpc(name, values) { calls.push({ name, values }); return { data: values.changes.length }; },
    }) },
    "next/cache": { revalidatePath() {} },
  };
  const module = { exports: {} };
  new Function("module", "exports", "require", source)(module, module.exports, name => dependencies[name] ?? {});
  return { calls, save: module.exports.updateStaffPublicTeamBatchAction };
}

const access = { salonId: "selected", changes: [
  { staffId: "ann", onlineBookingEnabled: false },
  { staffId: "ben", salonProfileContentPostingEnabled: true },
] };

test("Staff tools target the selected salon and leave unrelated fields and team order alone", async () => {
  const { calls, save } = teamAction();
  assert.deepEqual(await save(access), { error: null, updatedCount: 2 });
  assert.deepEqual(calls, [{
    name: "update_staff_public_team_batch",
    values: {
      target_salon_id: "selected", target_account_id: "account-selected",
      changes: [
        { staff_id: "ann", online_booking_enabled: false },
        { staff_id: "ben", salon_profile_content_posting_enabled: true },
      ],
    },
  }]);
});

test("Invalid, stale and revoked settings targets do not write to the active salon", async () => {
  for (const [input, options] of [
    [access, { stale: true }], [access, { allowed: false }], [{ ...access, salonId: "revoked" }],
    [{ ...access, salonId: "" }], [{ ...access, changes: [{ staffId: "ann", profileDisplayOrder: 4 }] }],
    [{ ...access, changes: [{ staffId: "ann", onlineBookingEnabled: "false" }] }],
    [{ ...access, changes: [access.changes[0], access.changes[0]] }],
  ]) {
    const { calls, save } = teamAction(options);
    assert.ok((await save(input)).error);
    assert.deepEqual(calls, []);
  }
});

test("The public team editor in existing clients keeps the original array contract", async () => {
  const { calls, save } = teamAction();
  const result = await save([{ staffId: "ann", profileDisplayOrder: 7, onlineBookingEnabled: true, salonProfileContentPostingEnabled: false }]);
  assert.equal(result.updatedCount, 1);
  assert.deepEqual(calls[0].values, {
    target_salon_id: "active", target_account_id: "account-active",
    changes: [{ staff_id: "ann", profile_display_order: 7, online_booking_enabled: true, salon_profile_content_posting_enabled: false }],
  });
});

test("POS settings allow either ticket grant to read and only tickets.manage to save", async () => {
  const grants = new Set();
  const context = { user: { id: "user" }, salonId: "selected", currentSalon: { id: "selected" } };
  const query = { select() { return this; }, eq() { return this; }, maybeSingle() { return { data: {} }; }, data: [] };
  let writes = 0;
  const env = {
    "@/lib/current-context": { getCurrentBusinessContext: () => context, isSalonManageContext: () => true, isOwnerMembership: () => false },
    "@/lib/permissions": {
      hasPermission: code => grants.has(code),
      requirePermission(code) { if (!grants.has(code)) throw Error("Permission denied"); },
    },
    "@/lib/settings-target-context": { withSettingsTarget(id, run, mode) { assert.equal(mode, "manage"); return run(); } },
    "@/lib/read-context-scope": { runWithReadContext: run => run() },
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: () => ({ from: () => query }) },
    "@/lib/pos-settings": { getCurrentSalonPosSettings: () => ({}) },
    "@/lib/pos-portable-access": { getCurrentSalonPortablePosAccessState: () => ({}) },
    "@/lib/windows-pos-release": { getWindowsPosRelease: () => null },
    "@/app/pos/settings/actions": { savePosSettingsGroup() { writes++; return { ok: true }; } },
  };
  function load(path) {
    const { code } = transformSync(readFileSync(path, "utf8"), { loader: "ts", format: "cjs", target: "es2022" });
    const module = { exports: {} };
    new Function("module", "exports", "require", code)(module, module.exports, name => env[name] ?? {});
    return module.exports;
  }
  const { loadDirectSettings } = load("app/settings/direct-settings-actions.ts");
  const { saveDirectPosGroup } = load("app/settings/direct-pos-actions.ts");
  const read = () => loadDirectSettings("pos-display", "selected");
  const save = (id = "selected") => saveDirectPosGroup(id, new FormData());
  await assert.rejects(read, /Permission denied/);
  assert.equal((await save()).ok, false);
  grants.add("tickets.view");
  assert.equal((await read()).canManage, false);
  assert.equal((await save()).ok, false);
  grants.delete("tickets.view");
  grants.add("tickets.manage");
  assert.equal((await read()).canManage, true);
  assert.equal((await read()).canManagePortable, false);
  assert.equal((await save("different-salon")).ok, false);
  assert.equal(writes, 0);
  assert.equal((await save()).ok, true);
  assert.equal(writes, 1);
  grants.add("salon_settings.manage");
  assert.equal((await read()).canManagePortable, true);
});
