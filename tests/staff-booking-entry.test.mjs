import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { buildSync } from "esbuild";
import ts from "typescript";

const salonId = "11111111-1111-4111-8111-111111111111";
const serviceId = "22222222-2222-4222-8222-222222222222";
const staffId = "33333333-3333-4333-8333-333333333333";
const secondServiceId = "44444444-4444-4444-8444-444444444444";
const otherStaffId = "55555555-5555-4555-8555-555555555555";
const addOnId = "66666666-6666-4666-8666-666666666666";
const lookId = "77777777-7777-4777-8777-777777777777";
const now = "2026-10-12T20:00:00.000Z";
class BookingDate extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return Date.parse(now); }
}

function compile(source, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: name => dependencies[name] ?? {}, Date: BookingDate, Intl, console });
  return exports;
}

// Real selection normalization and scheduling, with only external reads replaced.
const dates = ts.createSourceFile("bookings.ts", readFileSync("lib/bookings.ts", "utf8"), ts.ScriptTarget.Latest, true);
const dateNames = ["isIsoDate", "pad", "timeZoneParts", "timeZoneOffsetMs", "zonedDateTimeToUtcIso", "formatDateInTimeZone"];
const dateFunctions = compile(dates.statements
  .filter(node => ts.isFunctionDeclaration(node) && dateNames.includes(node.name?.text))
  .map(node => node.getText(dates)).join("\n"));

const pure = { exports: {} };
new Function("module", "exports", buildSync({ stdin: { contents: 'export * from "./lib/public-booking-contact";export * from "./lib/public-booking-link-selection";export * from "./lib/salon-booking-availability";', loader: "ts", resolveDir: process.cwd() }, bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text)(pure, pure.exports);

function fixture() {
  return {
    state: "ready",
    profile: { salon_id: salonId, name: "Test salon", public_discovery_enabled: true },
    settings: { booking_enabled: true, online_booking_visible: true, guest_booking_enabled: true,
      any_professional_enabled: true, timezone_iana: "America/Chicago", maximum_advance_window_days: 14,
      minimum_lead_time_minutes: 0, same_day_booking_enabled: false, slot_interval_minutes: 15,
      split_staff_appointment_enabled: true },
    services: [
      { id: serviceId, name: "Full Set", duration_minutes: 45, base_price: 40 },
      { id: secondServiceId, name: "Wax", duration_minutes: 15, base_price: 15 },
      { id: addOnId, name: "French", duration_minutes: 10, base_price: 10, booking_parent_service_id: serviceId },
    ],
    staff: [{ id: staffId, display_name: "Tracy" }, { id: otherStaffId, display_name: "Lucy" }],
    assignments: [
      { service_id: serviceId, staff_id: staffId, custom_duration_minutes: null, custom_price: null },
      { service_id: addOnId, staff_id: staffId, custom_duration_minutes: null, custom_price: null },
      { service_id: secondServiceId, staff_id: otherStaffId, custom_duration_minutes: null, custom_price: null },
    ],
    availability_rules: [staffId, otherStaffId].flatMap(staff_id => [1, 2, 3, 4, 5, 6].map(day_of_week => ({
      staff_id, day_of_week, rule_type: "working", starts_at_local: "09:00:00", ends_at_local: "17:00:00",
    }))),
    add_on_links: [{ parent_service_id: serviceId, add_on_service_id: addOnId }],
    looks: [], busy_lines: [], time_blocks: [],
  };
}

function loader(context) {
  return compile(readFileSync("lib/public-booking.ts", "utf8"), {
    "@/lib/market-payments": { marketServiceClient: () => ({ rpc: async (name) => {
      assert.equal(name, "get_booking_opportunity_context");
      return { data: context, error: null };
    } }) },
    "@/lib/read-context-scope": { getReadAbortSignal: () => undefined },
    "@/lib/bookings": dateFunctions,
    "@/lib/public-booking-contact": pure.exports,
    "@/lib/public-booking-link-selection": pure.exports,
    "@/lib/salon-booking-availability": pure.exports,
    "@/lib/salon-operating-status": { getPublicSalonOperatingHours: async () => ({ timeZone: "America/Chicago", weeklyHours: [1,2,3,4,5,6].map(dayOfWeek=>({dayOfWeek,opensAtLocal:"09:00",closesAtLocal:"17:00"})), specialHours: [], override: null, status: { kind: "open" } }) },
    "@/lib/supabase/server": {
      createSupabaseServerClient: () => ({ rpc: async name => ({ data: name === "get_public_booking_context" ? context : null, error: null }) }),
      createAuthenticatedSupabaseServerClient: async () => null,
    },
    "@/lib/content-booking": { loadPublicContentBookingOptions: async () => [] },
    "@/lib/booking-deposit": { publicBookingDeposit: async () => null },
    "@/lib/salon-profile": { getSalonProfileMediaUrl: () => null },
    "@/lib/staff-profile": { getStaffProfileAvatarUrl: () => null },
  });
}

test("a staff-only link starts with that staff and no implicit service", async () => {
  for (const options of [undefined, { deferAvailability: true }]) {
    const page = await loader(fixture()).getPublicBookingPageData(salonId, { staffId }, options);
    assert.equal(page.state, "ready");
    assert.equal(page.staffLink.staffId, staffId);
    assert.equal(page.staffLink.available, true);
    assert.equal(page.initialSelection.staffMode, "specific");
    assert.equal(page.initialSelection.staffId, staffId);
    assert.equal(page.initialSelection.serviceId, null);
    assert.equal(page.initialSelection.serviceIds.length, 0);
    assert.equal(page.initialSelection.initialStep, 0);
    assert.equal(page.slots.length, 0);
  }
});

test("a compatible staff/service link enters time selection for the requested professional", async () => {
  const page = await loader(fixture()).getPublicBookingPageData(salonId, { staffId, serviceId });
  assert.equal(page.staffLink.available, true);
  assert.equal(page.initialSelection.initialStep, 2);
  assert.equal(page.initialSelection.serviceId, serviceId);
  assert.equal(page.initialSelection.staffId, staffId);
  assert.ok(page.slots.length > 0);
  assert.ok(page.slots.every(slot => slot.lines.every(line => line.staffId === staffId)));
});

test("an incompatible service link preserves the requested staff and asks for a service", async () => {
  const page = await loader(fixture()).getPublicBookingPageData(salonId, { staffId, serviceId: secondServiceId });
  assert.equal(page.staffLink.available, true);
  assert.equal(page.initialSelection.staffMode, "specific");
  assert.equal(page.initialSelection.staffId, staffId);
  assert.equal(page.initialSelection.serviceId, null);
  assert.equal(page.initialSelection.serviceIds.length, 0);
  assert.equal(page.initialSelection.initialStep, 0);
  assert.equal(page.slots.length, 0);
});

test("a disabled or missing public staff link is flagged instead of resolving to another professional", async () => {
  const context = fixture();
  // The public RPC omits disabled, inactive and departed staff.
  context.staff = context.staff.filter(staff => staff.id !== staffId);
  const page = await loader(context).getPublicBookingPageData(salonId, { staffId });
  assert.equal(page.staffLink.staffId, staffId);
  assert.equal(page.staffLink.available, false);
  assert.equal(page.initialSelection.staffId, null);
  assert.equal(page.slots.length, 0);
});

test("a public staff member assigned only add-ons cannot accept a staff booking link", async () => {
  const context = fixture();
  context.assignments = context.assignments.filter(row => row.staff_id !== staffId || row.service_id === addOnId);
  const page = await loader(context).getPublicBookingPageData(salonId, { staffId });
  assert.equal(page.staffLink.available, false);
});

test("generic and inspiration links keep their existing staff selection behavior", async () => {
  const context = fixture();
  const generic = await loader(context).getPublicBookingPageData(salonId, {});
  assert.equal(generic.staffLink == null, true);
  assert.equal(generic.initialSelection.staffId, null);
  assert.equal(generic.initialSelection.staffMode, "any");
  context.looks.push({ id: lookId, title: "Lucy's wax", service_id: secondServiceId, recommended_staff_id: otherStaffId });
  const inspired = await loader(context).getPublicBookingPageData(salonId, { lookId, staffId });
  assert.equal(inspired.staffLink == null, true);
  assert.equal(inspired.initialSelection.staffId, otherStaffId);
  assert.equal(inspired.initialSelection.serviceId, secondServiceId);
});

test("full staff availability never falls back to another professional", async () => {
  const context = fixture();
  context.assignments.push({ ...context.assignments[0], staff_id: otherStaffId });
  context.time_blocks.push({ staff_id: staffId, starts_at: "2026-10-12T00:00:00Z", ends_at: "2026-11-30T00:00:00Z" });
  const page = await loader(context).getPublicBookingPageData(salonId, { staffId, serviceId });
  assert.equal(page.staffLink.available, true);
  assert.equal(page.initialSelection.staffId, staffId);
  assert.equal(page.slots.length, 0);
});

test("a personal staff selection schedules every primary and inherited add-on with that staff", async () => {
  const context = fixture();
  context.assignments.push({ ...context.assignments[2], staff_id: staffId });
  const slots = await loader(context).loadPublicBookingSlots({ salonId, selection: {
    serviceIds: [serviceId, secondServiceId], staffId, staffMode: "specific", date: "2026-10-13",
    addOnSelections: [{ parentServiceId: serviceId, serviceId: addOnId }],
  } });
  assert.ok(slots.length > 0);
  assert.equal(slots[0].lines.length, 3);
  assert.ok(slots.every(slot => slot.lines.every(line => line.staffId === staffId)));
  assert.equal(slots[0].startAt, "2026-10-13T14:00:00.000Z");
  assert.equal(slots[0].endAt, "2026-10-13T15:10:00.000Z");
});
