import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { buildSync } from "esbuild";

const salonId = "11111111-1111-4111-8111-111111111111";
const serviceId = "22222222-2222-4222-8222-222222222222";
const staffId = "33333333-3333-4333-8333-333333333333";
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

// Keep real timezone conversion and slot generation; only external data is mocked.
const dates = ts.createSourceFile("bookings.ts", readFileSync("lib/bookings.ts", "utf8"), ts.ScriptTarget.Latest, true);
const dateNames = ["isIsoDate", "pad", "timeZoneParts", "timeZoneOffsetMs", "zonedDateTimeToUtcIso", "formatDateInTimeZone"];
const dateSource = dates.statements.filter(node => ts.isFunctionDeclaration(node) && dateNames.includes(node.name?.text)).map(node => node.getText(dates)).join("\n");
const dateFunctions = compile(dateSource);
const pure = { exports: {} };
new Function("module", "exports", buildSync({ stdin: { contents: 'export * from "./lib/public-booking-contact";export * from "./lib/public-booking-link-selection";export * from "./lib/salon-booking-availability";', loader: "ts", resolveDir: process.cwd() }, bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text)(pure, pure.exports);

function fixture() {
  return {
    state: "ready",
    profile: { salon_id: salonId, name: "Test salon", public_discovery_enabled: true },
    settings: { booking_enabled: true, online_booking_visible: true, guest_booking_enabled: true,
      any_professional_enabled: false, timezone_iana: "America/Chicago", maximum_advance_window_days: 14,
      minimum_lead_time_minutes: 120, same_day_booking_enabled: false, slot_interval_minutes: 15 },
    services: [{ id: serviceId, name: "Full Set", duration_minutes: 45, base_price: 40 }],
    staff: [{ id: staffId, display_name: "Professional" }],
    assignments: [{ service_id: serviceId, staff_id: staffId, custom_duration_minutes: null, custom_price: null }],
    availability_rules: [1, 2, 3, 4, 5, 6].map(day => ({ staff_id: staffId, day_of_week: day, rule_type: "working", starts_at_local: "09:00:00", ends_at_local: "17:00:00" })),
    add_on_links: [], looks: [], busy_lines: [], time_blocks: [],
  };
}

function loader(context, monitor) {
  return compile(readFileSync("lib/public-booking.ts", "utf8"), {
    "@/lib/market-payments": { marketServiceClient: () => ({ rpc: async (name, args) => {
      assert.equal(name, "get_booking_opportunity_context");
      return { data: monitor?.(name, args) ?? context, error: null };
    } }) },
    "@/lib/bookings": dateFunctions,
    "@/lib/public-booking-contact": pure.exports,
    "@/lib/public-booking-link-selection": pure.exports,
    "@/lib/salon-booking-availability": pure.exports,
    "@/lib/read-context-scope": { getReadAbortSignal: () => undefined },
    "@/lib/salon-operating-status": { getPublicSalonOperatingHours: async () => ({ timeZone: "America/Chicago", weeklyHours: context.testWeeklyHours ?? [], specialHours: context.testSpecialHours ?? [], override: context.testOverride ?? null, status: { kind: "open" } }) },
    "@/lib/supabase/server": {
      createSupabaseServerClient: () => ({ rpc: async (name,args) => {
        const observed=monitor?.(name,args);
        return {data:observed ?? (name === "get_public_booking_context" ? context : null),error:null};
      } }),
      createAuthenticatedSupabaseServerClient: async () => null,
    },
    "@/lib/content-booking": { loadPublicContentBookingOptions: async () => [] },
    "@/lib/booking-deposit": { publicBookingDeposit: async () => null, prepareBookingDeposit: async () => null },
    "@/lib/salon-profile": { getSalonProfileMediaUrl: () => null },
    "@/lib/staff-profile": { getStaffProfileAvatarUrl: () => null },
  });
}

test("guest change links load conflicts around the chosen date even beyond the default search horizon",async()=>{
  const context=fixture(), token="a".repeat(64), reads=[];
  const start="2027-01-12T15:00:00.000Z",end="2027-01-12T15:45:00.000Z";
  Object.assign(context.settings,{online_booking_window_enabled:true,maximum_advance_window_days:180});
  const api=loader(context,(name,args)=>{
    if(name==="get_public_booking_by_manage_token") return {ok:true,
      booking:{id:salonId,salon_id:salonId,start_at:start,end_at:end,timezone:"America/Chicago",can_change:true},
      lines:[{service_id:serviceId,staff_id:staffId,scheduled_start_at:start,scheduled_end_at:end,duration_minutes:45}]};
    if(name==="get_booking_opportunity_context"){
      reads.push(args);
      const blocked=args.p_range_start<=start&&args.p_range_end>end;
      return {...context,time_blocks:blocked?[{staff_id:staffId,starts_at:start,ends_at:end}]:[]};
    }
    if(name==="reschedule_public_booking_by_manage_token")assert.fail("busy slot must be rejected before submitting a move");
  });
  const page=await api.getGuestManagePageData(token);
  assert.equal(page.ok,true);
  assert(page.slots.length>0);assert(page.slots.every(slot=>slot.startAt!==start));
  const slots=await api.loadGuestManageSlots({token,date:"2027-01-12"});
  assert(slots.length>0);assert(slots.every(slot=>slot.startAt!==start));
  const result=await api.rescheduleGuestBooking({token,startAt:start});
  assert.equal(result.ok,false);assert.equal(result.code,"unavailable_slot");
  assert.equal(reads.length,3);
  assert(reads.every(args=>args.p_range_start<start&&args.p_range_end>end));
});

test("metadata-first public entry avoids future conflict transfer while exact selected links preserve initial slot verification", async () => {
  const calls = [], api = loader(fixture(), (name, args) => { calls.push({ name, args }); });
  const generic = await api.getPublicBookingPageData(salonId, {}, pure.exports.publicBookingEntryReadOptions({}));
  const genericRead = calls.find(call => call.name === "get_public_booking_context");
  assert.equal(Date.parse(genericRead.args.p_range_end) - Date.parse(genericRead.args.p_range_start), 1);
  assert.equal(generic.state, "ready"); assert.equal(generic.services.length, 1); assert.equal(generic.staff.length, 1);
  assert.equal(generic.slots.length, 0); assert.notEqual(generic.availabilityResolved, true);
  calls.length = 0;
  const query = { serviceId, staffId, startAt: "2026-10-13T14:00:00Z" };
  const selected = await api.getPublicBookingPageData(salonId, query, pure.exports.publicBookingEntryReadOptions(query));
  assert.equal(selected.initialSelection.startAt, "2026-10-13T14:00:00.000Z"); assert.equal(selected.initialSelection.initialStep, 3);
  assert.equal(selected.availabilityResolved, true);
  assert.equal(Date.parse(calls.find(call => call.name === "get_booking_opportunity_context").args.p_range_end) - Date.parse(calls.find(call => call.name === "get_booking_opportunity_context").args.p_range_start), 3 * 86400000);
});

test("the direct booking link stays open before a required professional is selected", async () => {
  const api = loader(fixture());
  const page = await api.getPublicBookingPageData(salonId, {});
  assert.equal(page.state, "ready");
  assert.equal(page.initialSelection.initialStep, 0);
  assert.equal(page.initialSelection.serviceId, null);
  assert.deepEqual(Array.from(page.initialSelection.serviceIds), []);
  assert.equal(page.initialSelection.staffMode, "specific");
  assert.equal(page.initialSelection.staffId, null);
  assert.equal(page.slots.length, 0, "no professional has been selected yet");
  assert.ok(page.readiness.every(item => item.complete));

  const slots = await api.loadPublicBookingSlots({ salonId, selection: { serviceId, staffId, staffMode: "specific", findEarliest: true } });
  assert.ok(slots.length > 0, "selecting the professional reveals real working hours");
  assert.equal(slots[0].startAt, "2026-10-12T20:15:00.000Z", "The first future slot ignores legacy same-day and lead-time restrictions");
});

test("fully booked time ranges keep services, professionals, and dates editable", async () => {
  const context = fixture();
  context.settings.any_professional_enabled = true;
  context.time_blocks = [{ staff_id: staffId, starts_at: "2026-10-12T00:00:00Z", ends_at: "2026-11-30T00:00:00Z" }];
  const api = loader(context);
  for (const params of [{}, { serviceId }, { serviceId, staffId, date: "2026-10-13" }]) {
    const page = await api.getPublicBookingPageData(salonId, params);
    assert.equal(page.state, "ready");
    assert.equal(page.slots.length, 0);
    assert.equal(page.services.length, 1);
    assert.equal(page.staff.length, 1);
  }
});

test("disabled booking and incomplete setup still block the public wizard", async () => {
  for (const state of ["booking_disabled", "not_found", "not_public"]) {
    const context = fixture(); context.state = state;
    assert.equal((await loader(context).getPublicBookingPageData(salonId, {})).state, state);
  }
  for (const field of ["services", "assignments", "availability_rules"]) {
    const context = fixture(); context[field] = [];
    assert.equal((await loader(context).getPublicBookingPageData(salonId, {})).state, "incomplete", field);
  }
});

test("direct and embedded entries preserve exact-time links and recover from unavailable times", async () => {
  const api = loader(fixture());
  for (const options of [undefined, { deferAvailability: true, resolveKnownAvailability: true }]) {
    const page = await api.getPublicBookingPageData(salonId, { serviceId, staffId, startAt: "2026-10-13T14:00:00Z" }, options);
    assert.equal(page.state, "ready");
    assert.equal(page.initialSelection.initialStep, 3);
    assert.equal(page.initialSelection.startAt, "2026-10-13T14:00:00.000Z");
    const unavailable = await api.getPublicBookingPageData(salonId, { serviceId, staffId, startAt: "2026-10-13T03:00:00Z" }, options);
    assert.equal(unavailable.state, "ready");
    assert.equal(unavailable.initialSelection.requestedTimeUnavailable, true);
    assert.equal(unavailable.initialSelection.initialStep, 2);
  }
});

test("explicit service links retain the selected service", async () => {
  const page = await loader(fixture()).getPublicBookingPageData(salonId, { serviceId });
  assert.equal(page.initialSelection.serviceId, serviceId);
  assert.deepEqual(Array.from(page.initialSelection.serviceIds), [serviceId]);
  assert.equal(page.initialSelection.initialStep, 1);
});

test("generic links with any professional enabled still require a service choice", async () => {
  const context = fixture();
  context.settings.any_professional_enabled = true;
  const page = await loader(context).getPublicBookingPageData(salonId, {});
  assert.equal(page.initialSelection.serviceId, null);
  assert.deepEqual(Array.from(page.initialSelection.serviceIds), []);
  assert.equal(page.initialSelection.initialStep, 0);
  assert.equal(page.slots.length, 0);
});

test("multi-service staff handoff preserves an explicit complete eligible service list and requested time", async () => {
  const context = fixture(), second = "44444444-4444-4444-8444-444444444444";
  context.services.push({ id: second, name: "Pedicure", duration_minutes: 30, base_price: 35 });
  context.assignments.push({ service_id: second, staff_id: staffId, custom_duration_minutes: null, custom_price: null });
  const page = await loader(context).getPublicBookingPageData(salonId, { serviceIds: `${serviceId},${second}`, staffId, date: "2026-10-13", startAt: "2026-10-13T14:00:00Z" });
  assert.deepEqual(Array.from(page.initialSelection.serviceIds), [serviceId, second]);
  assert.equal(page.initialSelection.staffId, staffId);
  assert.equal(page.initialSelection.startAt, "2026-10-13T14:00:00.000Z");
  assert.equal(page.initialSelection.initialStep, 3);
});

test("explicit future dates are valid outside legacy advance windows while earliest search remains finite", async () => {
  const api = loader(fixture());
  const slots = await api.loadPublicBookingSlots({ salonId, selection: { serviceId, staffId, staffMode: "specific", date: "2027-10-12" } });
  assert.ok(slots.length > 0);
  assert.ok(slots.every(slot => slot.startAt.startsWith("2027-10-12")));
});

test("the opt-in online window applies inclusive lead and advance limits to explicit dates", async () => {
  const context = fixture();
  Object.assign(context.settings, { online_booking_window_enabled: true, minimum_lead_time_minutes: 30, maximum_advance_window_days: 1 });
  const api = loader(context);
  const selection = { serviceId, staffId, staffMode: "specific", date: "2026-10-12" };
  const today = await api.loadPublicBookingSlots({ salonId, selection });
  assert.equal(today[0].startAt, "2026-10-12T20:30:00.000Z", "lead endpoint is inclusive despite legacy same-day false");
  const tomorrow = await api.loadPublicBookingSlots({ salonId, selection: { ...selection, date: "2026-10-13" } });
  assert.equal(tomorrow.at(-1).startAt, "2026-10-13T20:00:00.000Z", "maximum start endpoint is inclusive; service may end later");
  assert.deepEqual(Array.from(await api.loadPublicBookingSlots({ salonId, selection: { ...selection, date: "2027-10-12" } })), []);
  const page = await api.getPublicBookingPageData(salonId, { serviceId, staffId });
  assert.equal(page.settings.onlineBookingWindowEnabled, true);
  assert.equal(page.settings.minimumLeadTimeMinutes, 30);
  assert.equal(page.settings.maximumAdvanceWindowDays, 1);
  context.settings.online_booking_window_enabled = false;
  assert.ok((await api.loadPublicBookingSlots({ salonId, selection: { ...selection, date: "2027-10-12" } })).length, "turning off restores explicit-date availability");
});

test("an enabled invalid online window fails closed while disabled legacy settings remain compatible", async () => {
  for (const edits of [
    { minimum_lead_time_minutes: -1 }, { minimum_lead_time_minutes: 10081 },
    { maximum_advance_window_days: 0 }, { maximum_advance_window_days: 731 },
    { minimum_lead_time_minutes: 1440, maximum_advance_window_days: 1 },
  ]) {
    const context = fixture();
    Object.assign(context.settings, edits, { online_booking_window_enabled: true });
    assert.equal((await loader(context).getPublicBookingPageData(salonId, {})).settings, null);
    context.settings.online_booking_window_enabled = false;
    assert.equal((await loader(context).getPublicBookingPageData(salonId, {})).settings.onlineBookingWindowEnabled, false);
  }
});

function longDay(interval) {
  const context = fixture();
  context.services[0].duration_minutes = 30;
  context.settings.slot_interval_minutes = interval;
  context.availability_rules = [2, 3].map(day_of_week => ({
    staff_id: staffId, rule_type: "working", day_of_week, starts_at_local: "09:00:00", ends_at_local: "19:00:00",
  }));
  return context;
}

test("one complete day survives exact links, earliest-day search and the 24/36/96 former cutoffs", async () => {
  const date = "2026-10-13", startAt = "2026-10-13T23:30:00.000Z";
  const selection = { date, serviceId, staffId, staffMode: "specific" };
  for (const [interval, count] of [[15, 39], [10, 58], [5, 115]]) {
    const api = loader(longDay(interval));
    const slots = await api.loadPublicBookingSlots({ salonId, selection });
    assert.equal(slots.length, count);
    assert.equal(slots.at(-1).startAt, startAt);
    const earliest = await api.loadPublicBookingSlots({ salonId, selection: { ...selection, date: "2026-10-14", findEarliest: true } });
    assert.equal(earliest.length, count);
    assert.ok(earliest.every(slot => slot.date === date));
    const page = await api.getPublicBookingPageData(salonId, { serviceId, staffId, startAt });
    assert.equal(page.slots.length, count);
    assert.equal(page.initialSelection.startAt, startAt);
    assert.equal(page.initialSelection.initialStep, 3);
  }
});

test("late starts work for create, guest and account moves, but an off-grid start still fails", async () => {
  const context = longDay(5), token = "a".repeat(64), writes = [];
  const startAt = "2026-10-13T23:30:00.000Z", offGrid = "2026-10-13T23:29:00.000Z";
  const selection = { date: "2026-10-13", serviceId, staffId, staffMode: "specific" };
  const api = loader(context, (name, args) => {
    if (name === "get_public_booking_by_manage_token") return { ok: true,
      booking: { id: salonId, salon_id: salonId, start_at: "2026-10-13T14:00:00Z", end_at: "2026-10-13T14:30:00Z", timezone: "America/Chicago", can_change: true },
      lines: [{ service_id: serviceId, staff_id: staffId, scheduled_start_at: "2026-10-13T14:00:00Z", scheduled_end_at: "2026-10-13T14:30:00Z", duration_minutes: 30 }] };
    if (name === "create_public_booking" || name === "reschedule_public_booking_by_manage_token") {
      writes.push(args);
      return { ok: true, booking_id: salonId, manage_token: token };
    }
  });
  const create = value => api.createPublicBooking({ ...selection, salonId, startAt: value, idempotencyKey: "late-start-fixture",
    customerFirstName: "Test", customerLastName: "Guest", customerPhone: "3125550101" });
  assert.equal((await create(startAt)).ok, true);
  assert.equal((await create(offGrid)).code, "unavailable_slot");
  assert.equal((await api.getGuestManagePageData(token)).slots.length, 115);
  assert.equal((await api.loadGuestManageSlots({ token, date: selection.date })).length, 115);
  assert.equal((await api.rescheduleGuestBooking({ token, startAt })).ok, true);
  assert.equal((await api.rescheduleGuestBooking({ token, startAt: offGrid })).code, "unavailable_slot");
  assert.deepEqual(writes.map(args => args.p_start_at), [startAt, startAt]);
  const move = { salonId, bookingId: salonId, selection };
  assert.equal((await api.loadPublicBookingRescheduleSlots(move)).length, 115);
  assert.equal((await api.loadPublicBookingRescheduleSlots({ ...move, targetStart: startAt }))[0].startAt, startAt);
  assert.equal((await api.loadPublicBookingRescheduleSlots({ ...move, targetStart: offGrid })).length, 0);
});

test("staff shifts override only an effective weekday and shared breaks still apply", async () => {
  const context = longDay(15), api = loader(context);
  const selection = { date: "2026-10-13", serviceId, staffId, staffMode: "specific" };
  const shared = { ...context.availability_rules[0], staff_id: null };
  const personal = { ...shared, staff_id: staffId, starts_at_local: "10:00:00" };
  context.availability_rules = [shared, { ...personal, day_of_week: 3 },
    { ...personal, effective_start_date: "2026-10-14" }, { ...personal, effective_end_date: "2026-10-12" },
    { ...shared, rule_type: "break", starts_at_local: "11:00:00", ends_at_local: "11:30:00" },
    { ...personal, rule_type: "break", starts_at_local: "13:00:00", ends_at_local: "13:30:00" }];
  const load = () => api.loadPublicBookingSlots({ salonId, selection });
  const sharedSlots = await load();
  assert.equal(sharedSlots[0].startAt, "2026-10-13T14:00:00.000Z");
  assert.equal(sharedSlots.length, 33);
  context.availability_rules.push({ ...personal, effective_start_date: selection.date, effective_end_date: selection.date });
  const overrides = await load();
  assert.equal(overrides[0].startAt, "2026-10-13T15:00:00.000Z");
  assert.equal(overrides.length, 29);
  assert.ok(!overrides.some(slot => ["2026-10-13T16:00:00.000Z", "2026-10-13T18:00:00.000Z"].includes(slot.startAt)));
});

test("public slot reads intersect salon opening hours and special closures with staff working hours", async () => {
  const context = fixture();
  context.testWeeklyHours = [{ dayOfWeek: 2, opensAtLocal: "12:00", closesAtLocal: "13:00" }];
  const input = { salonId, selection: { serviceId, staffId, staffMode: "specific", date: "2026-10-13" } };
  const slots = await loader(context).loadPublicBookingSlots(input);
  assert.deepEqual(Array.from(slots, slot => slot.startAt), ["2026-10-13T17:00:00.000Z", "2026-10-13T17:15:00.000Z"]);
  context.testSpecialHours = [{ id: "closed-day", localDate: "2026-10-13", status: "closed", opensAtLocal: null, closesAtLocal: null, reason: "Closed" }];
  assert.equal((await loader(context).loadPublicBookingSlots(input)).length, 0);
});
