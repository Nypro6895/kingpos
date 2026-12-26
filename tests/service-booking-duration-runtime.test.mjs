import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { buildSync } from "esbuild";

const salon = "11111111-1111-4111-8111-111111111111", service = "22222222-2222-4222-8222-222222222222", staff = "33333333-3333-4333-8333-333333333333";
class Clock extends Date { constructor(...args) { super(...(args.length ? args : ["2026-10-12T12:00:00Z"])); } static now() { return Date.parse("2026-10-12T12:00:00Z"); } }
function compile(source, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => dependencies[name] ?? {}, Date: Clock, Intl, console });
  return exports;
}
function definitions(path, names) {
  const ast = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  return ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map(node => node.getText(ast)).join("\n");
}
const dates = compile(definitions("lib/bookings.ts", ["isIsoDate", "pad", "timeZoneParts", "timeZoneOffsetMs", "zonedDateTimeToUtcIso", "formatDateInTimeZone"]));
const domain = { exports: {} };
new Function("module", "exports", buildSync({ stdin: { contents: 'export * from "./lib/public-booking-contact";export * from "./lib/public-booking-link-selection";export * from "./lib/salon-booking-availability";export * from "./lib/service-contract";', loader: "ts", resolveDir: process.cwd() }, bundle: true, write: false, platform: "node", format: "cjs" }).outputFiles[0].text)(domain, domain.exports);
function context(visible) {
  return { state: "ready", profile: { salon_id: salon, name: "Synthetic salon", public_discovery_enabled: true },
    settings: { booking_enabled: true, online_booking_visible: true, guest_booking_enabled: true, any_professional_enabled: true, timezone_iana: "America/Chicago", slot_interval_minutes: 15 },
    services: [{ id: service, name: "Synthetic service", duration_minutes: 45, base_price: 40, ...(visible === undefined ? {} : { show_duration_on_booking: visible }) }],
    staff: [{ id: staff, display_name: "Anna" }], assignments: [{ service_id: service, staff_id: staff, custom_duration_minutes: 50, custom_price: 42 }],
    availability_rules: [1, 2, 3, 4, 5, 6].map(day => ({ staff_id: staff, day_of_week: day, rule_type: "working", starts_at_local: "09:00", ends_at_local: "17:00" })),
    add_on_links: [], looks: [], busy_lines: [], time_blocks: [] };
}
function api(input, manage) {
  return compile(readFileSync("lib/public-booking.ts", "utf8"), {
    "@/lib/market-payments": { marketServiceClient: () => ({ rpc: async (name) => {
      assert.equal(name, "get_booking_opportunity_context");
      return { data: input, error: null };
    } }) },
    "@/lib/bookings": dates,
    "@/lib/read-context-scope": { getReadAbortSignal: () => undefined },
    "@/lib/public-booking-contact": domain.exports, "@/lib/public-booking-link-selection": domain.exports, "@/lib/salon-booking-availability": domain.exports,
    "@/lib/salon-operating-status": { getPublicSalonOperatingHours: async () => ({ timeZone: "America/Chicago", weeklyHours: [], specialHours: [], status: { kind: "open" } }) },
    "@/lib/supabase/server": { createSupabaseServerClient: () => ({ rpc: async name => ({ data: name === "get_public_booking_context" ? input : manage, error: null }) }), createAuthenticatedSupabaseServerClient: async () => null },
    "@/lib/content-booking": { loadPublicContentBookingOptions: async () => [] }, "@/lib/booking-deposit": { publicBookingDeposit: async () => null },
    "@/lib/salon-profile": { getSalonProfileMediaUrl: () => null }, "@/lib/staff-profile": { getStaffProfileAvatarUrl: () => null },
  });
}

test("public booking duration visibility maps false, defaults old payloads to true and never changes slot calculations", async () => {
  const slotsByVisibility = [];
  for (const visible of [undefined, true, false]) {
    const instance = api(context(visible));
    const page = await instance.getPublicBookingPageData(salon, {});
    assert.equal(page.services[0].showDurationOnBooking, visible !== false);
    assert.equal(page.services[0].durationMinutes, 45); assert.equal(page.services[0].basePrice, 40);
    const slots = await instance.loadPublicBookingSlots({ salonId: salon, selection: { serviceId: service, staffId: staff, staffMode: "specific", date: "2026-10-13" } });
    assert(slots.length > 0);
    assert.equal(slots[0].lines[0].showDurationOnBooking, visible !== false);
    assert.equal(slots[0].lines[0].durationMinutes, 50); assert.equal(slots[0].lines[0].unitPrice, 42);
    slotsByVisibility.push(JSON.parse(JSON.stringify(slots.map(slot => ({ startAt: slot.startAt, endAt: slot.endAt, lines: slot.lines })), (key, value) => key === 'showDurationOnBooking' ? undefined : value)));
  }
  assert.deepEqual(slotsByVisibility[0], slotsByVisibility[1]); assert.deepEqual(slotsByVisibility[1], slotsByVisibility[2]);
});
test("guest management line DTO retains numeric snapshots while hiding their presentation", async () => {
  const payload = { ok: true, booking: { id: service, salon_id: salon, start_at: "2026-10-13T15:00:00Z", end_at: "2026-10-13T15:50:00Z", status: "confirmed", timezone: "America/Chicago" },
    salon: { name: "Synthetic salon" }, customer: {}, lines: [{ service_id: service, staff_id: staff, scheduled_start_at: "2026-10-13T15:00:00Z", scheduled_end_at: "2026-10-13T15:50:00Z", duration_minutes: 50, unit_price: 42, show_duration_on_booking: false }] };
  const result = await api(context(false), payload).getGuestManageBooking("a".repeat(64));
  assert.equal(result.ok, true); assert.equal(result.booking.lines[0].showDurationOnBooking, false);
  assert.equal(result.booking.lines[0].durationMinutes, 50); assert.equal(result.booking.lines[0].unitPrice, 42);
  assert.equal(result.booking.booking.endAt, "2026-10-13T15:50:00.000Z");
});
test("profile mapping preserves duration and default-visible compatibility", () => {
  const source = definitions("lib/salon-profile.ts", ["readMoney", "mapPublicService"]);
  const mapper = compile(source + "\nexport {mapPublicService};").mapPublicService;
  for (const value of [undefined, true, false]) {
    const mapped = mapper({ id: service, name: "Synthetic service", base_price: "40", duration_minutes: 45, show_duration_on_booking: value });
    assert.equal(mapped.showDurationOnBooking, value !== false); assert.equal(mapped.durationMinutes, 45); assert.equal(mapped.basePrice, 40);
  }
});
test("optional service config validates booleans and the real writer omits undefined values", async () => {
  const input = { serviceId: service, name: "Synthetic service", basePrice: 40, durationMinutes: 45, category: null, description: null, isActive: true, onlineBookingEnabled: true, bookingStaffIds: [staff], addOnServiceIds: [] };
  assert.equal(domain.exports.validateServiceConfig(input).valid, true);
  for (const invalid of [null, "false", 0]) assert.equal(domain.exports.validateServiceConfig({ ...input, showDurationOnBooking: invalid }).valid, false);
  const calls = [];
  const writer = compile(readFileSync("lib/services.ts", "utf8"), {
    "@/lib/current-context": { getCurrentBusinessContext: async () => ({ user: { id: "owner" }, currentAccount: { id: "account" }, currentSalon: { id: salon } }), isSalonManageContext: () => true },
    "@/lib/permissions": { requirePermission: async () => {} },
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => ({ rpc: async (name, args) => { calls.push({ name, args }); return { data: { ok: true, service_ids: [service] }, error: null }; } }) },
  });
  for (const visible of [undefined, false, true]) await writer.saveServiceConfigurations([{ ...input, ...(visible === undefined ? {} : { showDurationOnBooking: visible }) }]);
  assert.equal("show_duration_on_booking" in calls[0].args.p_configs[0], false);
  assert.equal(calls[1].args.p_configs[0].show_duration_on_booking, false);
  assert.equal(calls[2].args.p_configs[0].show_duration_on_booking, true);
});
