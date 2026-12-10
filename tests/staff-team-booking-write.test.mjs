import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function realFunctions(path, names, mocks) {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const functions = source.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text));
  assert.equal(functions.length, names.length);
  const { outputText } = ts.transpileModule(functions.map(node => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, Error, ...mocks });
  return exports;
}

const previousRevision = "2026-12-08T15:00:00.000Z";
const currentRevision = "2026-12-08T16:00:00.000Z";

function fixture({ booking = true, memberOverrides = {}, writeRevision = currentRevision } = {}) {
  const writes = [];
  const member = { id: "al", updated_at: currentRevision, is_active: true, pos_enabled: true,
    online_booking_enabled: booking, salon_profile_content_posting_enabled: false, ...memberOverrides };
  const context = { user: { id: "owner" } };
  const { updateStaffDirectoryBatch } = realFunctions("lib/staff.ts", [
    "updateStaffDirectoryBatch", "cleanOptional", "shouldShowStaffProfileOnline", "publicConsentStatusForVisibility",
  ], {
    STAFF_PERMISSIONS: { manage: "staff.manage" },
    STAFF_SELECT: "stub",
    getCurrentBusinessContext: async () => context,
    requirePermission: async permission => assert.equal(permission, "staff.manage"),
    requireCurrentAccountAndSalon: () => ({ Account: { id: "account" }, salon: { id: "salon" } }),
    staffLegalNameOwnerPatch: () => ({}),
    createAuthenticatedSupabaseServerClient: async () => ({ from(table) {
      assert.equal(table, "staff");
      return {
        select() {
          return { eq: () => ({ in: () => ({ returns: async () => ({ data: [member] }) }) }) };
        },
        update(values) {
          const conditions = new Map();
          const query = {
            eq(key, value) { conditions.set(key, value); return query; },
            select() { return query; },
            async maybeSingle() {
              assert.equal(conditions.get("salon_id"), "salon");
              assert.equal(conditions.get("id"), "al");
              const matches = conditions.get("updated_at") === writeRevision;
              if (matches) writes.push(values);
              return { data: matches ? { id: "al" } : null, error: null };
            },
          };
          return query;
        },
      };
    } }),
  });
  const { saveDirectStaff } = realFunctions("app/settings/direct-settings-actions.ts", ["saveDirectStaff"], {
    withSettingsTarget: (id, action, mode) => { assert.equal(id, "salon"); assert.equal(mode, "manage"); return action(); },
    salonContext: async () => {},
    revalidatePath: () => {},
    updateStaffDirectoryBatch,
  });
  return { writes, save: (fields = {}) => saveDirectStaff("salon", {
    staff_id: "al", display_name: "Ada", is_active: true, pos_enabled: true,
    online_booking_enabled: !booking, salon_profile_content_posting_enabled: false, ...fields,
  }) };
}

test("legacy Team identity edits stay compatible while Booking remains the canonical writer", async () => {
  for (const booking of [true, false]) {
    const f = fixture({ booking });
    assert.equal((await f.save()).ok, true);
    assert.equal(f.writes.length, 1);
    assert.ok(!Object.hasOwn(f.writes[0], "online_booking_enabled"));
    assert.equal(f.writes[0].public_profile_visible, booking);
  }
});

test("legacy Team edits cannot restore stale access, posting, or active state", async () => {
  for (const memberOverrides of [{ is_active: false }, { pos_enabled: false }, { salon_profile_content_posting_enabled: true }]) {
    const f = fixture({ memberOverrides });
    const result = await f.save({ phone: "555-555-0100" });
    assert.equal(result.ok, false);
    assert.match(result.error, /reopen staff/i);
    assert.deepEqual(f.writes, []);
  }
});

test("ordinary Team edits reject a staff revision that changed since the draft was opened", async () => {
  const f = fixture({ memberOverrides: { pos_enabled: false, is_active: false, salon_profile_content_posting_enabled: true } });
  const result = await f.save({ expected_staff_updated_at: previousRevision, phone: "555-555-0100" });
  assert.equal(result.ok, false);
  assert.match(result.error, /profile changed/i);
  assert.deepEqual(f.writes, []);
});

test("Team edits reject changes made after the server loaded the draft revision", async () => {
  const f = fixture({ writeRevision: "2026-12-08T17:00:00.000Z" });
  const result = await f.save({ expected_staff_updated_at: currentRevision });
  assert.equal(result.ok, false);
  assert.match(result.error, /profile changed/i);
  assert.deepEqual(f.writes, []);
});

test("marking a staff member inactive disables booking, POS and posting together", async () => {
  const f = fixture();
  assert.equal((await f.save({ expected_staff_updated_at: currentRevision, is_active: false, salon_profile_content_posting_enabled: true })).ok, true);
  for (const key of ["is_active", "online_booking_enabled", "pos_enabled", "salon_profile_content_posting_enabled", "public_profile_visible"]) {
    assert.equal(f.writes[0][key], false, key);
  }
});

test("retrying acknowledged or interrupted creation uses the same Staff record and cannot enable inactive POS", async () => {
  const id = "11223344-1234-4abc-aa91-e7dbe97117b8";
  const records = [];
  const { createStaff } = realFunctions("lib/staff.ts", [
    "createStaff", "shouldShowStaffProfileOnline", "publicConsentStatusForVisibility",
  ], {
    STAFF_PERMISSIONS: { manage: "staff.manage" },
    STAFF_SELECT: "stub",
    getCurrentBusinessContext: async () => ({ user: { id: "owner" } }),
    requirePermission: async permission => assert.equal(permission, "staff.manage"),
    requireCurrentAccountAndSalon: () => ({ Account: { id: "account" }, salon: { id: "salon" } }),
    initializeStaffProfileDefaultsForStaffId: async () => assert.fail("A new unlinked profile has no account defaults"),
    createAuthenticatedSupabaseServerClient: async () => ({ from(table) {
      assert.equal(table, "staff");
      return {
        insert(values) {
          const duplicate = records.some(record => record.id === values.id);
          if (!duplicate) records.push(values);
          return { select() { return this; }, async single() {
            return duplicate ? { error: { code: "23505" } } : { data: values };
          } };
        },
        select() {
          const filters = new Map();
          return { eq(key, value) { filters.set(key, value); return this; }, async maybeSingle() {
            return { data: records.find(record => record.id === filters.get("id") && record.salon_id === filters.get("salon_id")) };
          } };
        },
      };
    } }),
  });
  const input = { creation_request_id: id, display_name: "Ada", is_active: false, pos_enabled: true, online_booking_enabled: true };
  assert.equal((await createStaff(input)).id, id);
  assert.equal((await createStaff(input)).id, id);
  assert.equal(records.length, 1);
  assert.equal(records[0].pos_enabled, false);
  assert.equal(records[0].online_booking_enabled, false);
  assert.equal(records[0].salon_profile_content_posting_enabled, false);
});

test("both invitation account modes keep the specified existing Staff record", async () => {
  const calls = [];
  const { createSalonStaffInvite } = realFunctions("lib/staff-salon-connections.ts", [
    "createSalonStaffInvite", "createNewAccountInvite", "createExistingAccountInvite",
  ], {
    getStaffConnectionAuthContext: async () => ({ salon: { id: "salon" } }),
    resolveExistingInviteAccount: async () => ({ id: "user", email: "qa@fixture.invalid" }),
    assertAccountNotConnectedToSalon: async () => {},
    assertNoPendingInviteForContact: async () => {},
    assertNoPendingInviteForAccount: async () => {},
    assertNoPendingInviteForStaff: async () => {},
    loadStaffForInvite: async (auth, staffId) => {
      assert.equal(auth.salon.id, "salon");
      return { id: staffId, display_name: "Ada" };
    },
    requireStaffConnectionContact: input => ({ email: input.email, phone: input.phone }),
    createUnconnectedStaffForInvite: () => assert.fail("A targeted invite must not create a Staff record"),
    sendStaffInviteEmail: async () => ({ status: "skipped" }),
    insertSalonInviteRequest: async input => { calls.push(input); return { invite_token: "stub" }; },
    toConnectionError: problem => problem,
  });
  for (const mode of ["new_account", "existing_account"]) {
    await createSalonStaffInvite({ mode, staff_id: "al", display_name: "", email: "qa@fixture.invalid" });
  }
  assert.deepEqual(calls.map(call => call.staffId), ["al", "al"]);
  assert.equal(calls[0].accountUserId, null);
  assert.equal(calls[1].accountUserId, "user");
});
