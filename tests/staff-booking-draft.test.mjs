import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const now = "2026-12-01T18:00:00.000Z";
class BookingDate extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return Date.parse(now); }
}

// Exercise the actual storage, intent isolation and normalization functions,
// without importing the React component or making any booking/backend calls.
const client = ts.createSourceFile("public-booking-client.tsx",
  readFileSync("app/book/[salonId]/public-booking-client.tsx", "utf8"),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functionNames = ["bookingDraftContext", "draftStorageKey", "writeStoredBookingDraft",
  "readStoredBookingDraft", "normalizeStoredBookingDraft", "uniqueStrings", "serviceStaffNames",
  "staffEligibleForServices", "zonedDateKey", "addDaysKey"];
const constantNames = new Set(["STEP_SERVICES", "STEP_PROFESSIONAL", "STEP_TIME", "STEP_REVIEW",
  "PUBLIC_BOOKING_DRAFT_VERSION", "PUBLIC_BOOKING_DRAFT_PREFIX", "PUBLIC_BOOKING_DRAFT_TTL",
  "PUBLIC_BOOKING_AUTH_DRAFT_TTL"]);
const declarations = client.statements.filter(node =>
  ts.isFunctionDeclaration(node) && functionNames.includes(node.name?.text) ||
  ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration =>
    ts.isIdentifier(declaration.name) && constantNames.has(declaration.name.text)));
assert.equal(declarations.filter(ts.isFunctionDeclaration).length, functionNames.length,
  "all production draft functions must be extracted");
// Draft normalization now also clamps dates against the salon's booking window.
// Compile the real helper in the same clock-controlled context as the component.
const calendarBounds = readFileSync("lib/public-booking-calendar-bounds.ts", "utf8");
const compiled = ts.transpileModule(calendarBounds + "\n" + declarations.map(node => node.getText(client)).join("\n") +
  `\nexport { ${functionNames.join(", ")} };`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function runtime() {
  const records = new Map();
  const sessionStorage = {
    get length() { return records.size; },
    key: index => [...records.keys()][index] ?? null,
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, String(value)),
    removeItem: key => records.delete(key),
  };
  const exports = {};
  vm.runInNewContext(compiled, { exports, Date: BookingDate, Intl, window: { sessionStorage } });
  return { ...exports, sessionStorage };
}

function page(staffId = "anna", accountId = null) {
  return {
    salon: { salonId: "salon" }, currentUser: accountId ? { id: accountId } : null,
    staffLink: staffId ? { staffId, available: true } : undefined,
    initialSelection: { inspiration: null, lookId: null, serviceIds: [], serviceId: null,
      staffId: staffId || null, staffMode: staffId ? "specific" : "any", source: "direct",
      date: "2026-12-01", dateExplicit: false },
    settings: { timezoneIana: "America/Chicago", maximumAdvanceWindowDays: 30, anyProfessionalEnabled: true },
    staff: [{ id: "anna", displayName: "Anna" }, { id: "lea", displayName: "Lea" }],
    services: [
      { id: "nails", isAddOnOnly: false, addOnIds: ["french", "art"] },
      { id: "wax", isAddOnOnly: false, addOnIds: [] },
      { id: "french", isAddOnOnly: true, addOnIds: [] },
      { id: "art", isAddOnOnly: true, addOnIds: [] },
    ],
    staffByService: { nails: ["anna", "lea"], wax: ["lea"], french: ["anna", "lea"], art: ["lea"] },
  };
}

function selection(overrides = {}) {
  return { date: "2026-12-02", identityMode: "guest", inspirationRemoved: false,
    staffLinkReleased: false, lineStaffByKey: {}, notes: "Keep the preferred shape.",
    selectedServiceIds: ["nails"], selectedAddOnSelections: [], selectedSlotStart: "2026-12-02T16:00:00.000Z",
    staffId: "anna", staffMode: "specific", step: 3, ...overrides };
}

const plain = value => JSON.parse(JSON.stringify(value));

test("a personal draft prunes incompatible services and add-ons while keeping its linked staff", () => {
  const api = runtime();
  const restored = api.normalizeStoredBookingDraft(selection({
    selectedServiceIds: ["nails", "wax", "deleted"],
    selectedAddOnSelections: [
      { parentServiceId: "nails", serviceId: "french" },
      { parentServiceId: "nails", serviceId: "art" },
      { parentServiceId: "nails", serviceId: "deleted" },
    ], staffMode: "split", staffId: "lea", lineStaffByKey: { "service:nails": "lea" },
  }), page());
  assert.deepEqual(plain(restored.selectedServiceIds), ["nails"]);
  assert.deepEqual(plain(restored.selectedAddOnSelections), [{ parentServiceId: "nails", serviceId: "french" }]);
  assert.equal(restored.staffId, "anna");
  assert.equal(restored.staffMode, "specific");
  assert.equal(restored.staffLinkReleased, false);
  assert.equal(restored.selectedSlotStart, "");
  assert.equal(restored.step, 0, "changed selections must return to services for review");
});

test("a legacy personal draft parked on Staff resumes at Time and preserves its staff", () => {
  const restored = runtime().normalizeStoredBookingDraft(selection({ step: 1, selectedSlotStart: "" }), page());
  assert.equal(restored.step, 2, "personal booking must never restore a hidden Staff step");
  assert.equal(restored.staffId, "anna");
  assert.equal(restored.staffMode, "specific");
  assert.deepEqual(plain(restored.selectedServiceIds), ["nails"]);
});

test("an auth handoff cannot cross from Anna to Lea or from a personal link to generic booking", () => {
  const api = runtime();
  assert.equal(api.writeStoredBookingDraft(page(), selection(), true), true);
  assert.equal(api.readStoredBookingDraft(page("lea", "customer")), null);
  assert.equal(api.readStoredBookingDraft(page(null, "customer")), null);
  const restored = api.readStoredBookingDraft(page("anna", "customer"));
  assert.equal(restored.staffId, "anna");
  assert.equal(restored.staffLinkReleased, false);
  assert.equal(restored.step, 3);
  assert.equal(api.sessionStorage.getItem(api.draftStorageKey(page(), true)), null,
    "only a matching intent consumes the one-time auth draft");
});

test("a released personal draft preserves the explicit release and alternative staff through sign-in", () => {
  const api = runtime();
  const released = selection({ staffLinkReleased: true, staffId: "lea", selectedServiceIds: ["wax"] });
  assert.equal(api.writeStoredBookingDraft(page(), released, true), true);
  const restored = api.readStoredBookingDraft(page("anna", "customer"));
  assert.equal(restored.staffLinkReleased, true);
  assert.equal(restored.staffId, "lea");
  assert.equal(restored.staffMode, "specific");
  assert.deepEqual(plain(restored.selectedServiceIds), ["wax"]);
  assert.equal(restored.selectedSlotStart, released.selectedSlotStart);
  assert.equal(restored.step, 3);
});

test("a signed-in account cannot consume another account's personal auth draft", () => {
  const api = runtime();
  assert.equal(api.writeStoredBookingDraft(page("anna", "first-customer"), selection(), true), true);
  assert.equal(api.readStoredBookingDraft(page("anna", "second-customer")), null);
  assert.equal(api.readStoredBookingDraft(page("anna", "first-customer")).staffId, "anna");
});
