import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const compiled = await build({ entryPoints: ["lib/salon-setup-hours.ts"], bundle: true, write: false, platform: "node", format: "esm" });
const helpers = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
const { emptySetupWeek, openingSetupWeek, setupOpeningPayload, staffSetupWeek, setupWeeklyRules, setupHasAdvancedSchedule, setupWeekError, setupHoursFingerprint, setupBookingPayload, setupLastStartExample } = helpers;
const rule = (patch = {}) => ({ id: "rule", salon_id: "salon", staff_id: null, rule_type: "working", day_of_week: 1, starts_at_local: "09:00:00", ends_at_local: "19:00:00", timezone_iana: "America/Chicago", is_active: true, effective_start_date: null, effective_end_date: null, ...patch });
const opening = openingSetupWeek([1, 2, 3, 4, 5, 6].map(dayOfWeek => ({ dayOfWeek, opensAtLocal: "09:00", closesAtLocal: "19:00" })));
const current = { auto_assign_enabled: false, reminder_enabled: true, confirmation_email_enabled: false, confirmation_sms_enabled: true, any_professional_enabled: false,
  booking_enabled: true, online_booking_visible: false, guest_booking_enabled: false, cancellation_window_minutes: 240, confirmation_mode: "request_confirmation", default_cleanup_buffer_minutes: 7,
  maximum_advance_window_days: 365, minimum_lead_time_minutes: 99, same_day_booking_enabled: false, slot_interval_minutes: 10, split_staff_appointment_enabled: false,
  ticket_creation_mode: "on_service_start", timezone_iana: "America/New_York", deposit_required_enabled: true, deposit_policy: { preserved: true }, late_cancellation_policy: { preserved: true } };

test("opening hours retain split intervals, days off and overnight windows", () => {
  const source = [{ dayOfWeek: 1, opensAtLocal: "09:00:00", closesAtLocal: "12:00:00" }, { dayOfWeek: 1, opensAtLocal: "13:00:00", closesAtLocal: "19:00:00" }, { dayOfWeek: 6, opensAtLocal: "22:00:00", closesAtLocal: "02:00:00" }];
  const week = openingSetupWeek(source);
  assert.equal(week[0].working.length, 0);
  assert.equal(week[1].working.length, 2);
  assert.equal(setupWeekError(week, true), null);
  assert.deepEqual(setupOpeningPayload(week).map(({ dayOfWeek, opensAtLocal, closesAtLocal }) => ({ dayOfWeek, opensAtLocal, closesAtLocal })), source.map(row => ({ ...row, opensAtLocal: row.opensAtLocal.slice(0, 5), closesAtLocal: row.closesAtLocal.slice(0, 5) })));
});

test("resume reads own working week without broadening it to shared days", () => {
  const rules = [rule(), rule({ day_of_week: 2 }), rule({ staff_id: "linh", starts_at_local: "10:00", ends_at_local: "17:00" })];
  const week = staffSetupWeek(rules, "linh", opening);
  assert.deepEqual(week[1].working, [{ start: "10:00", end: "17:00" }]);
  assert.deepEqual(week[2].working, []);
  const payload = setupWeeklyRules(week, "America/Chicago", rules);
  assert(payload.some(row => row.dayOfWeek === 2 && row.ruleType === "break" && row.startsAtLocal === "09:00" && row.endsAtLocal === "19:00"), "an explicit off day must block the SQL shared-hours fallback");
});

test("a newly edited own break keeps every effective shared break in public reads", () => {
  const rules = [rule(), rule({ day_of_week: 2 }), rule({ rule_type: "break", starts_at_local: "12:00", ends_at_local: "13:00" }), rule({ rule_type: "break", day_of_week: 2, starts_at_local: "11:00", ends_at_local: "12:00" })];
  const week = staffSetupWeek(rules, "linh", opening);
  week[1].breaks = [{ start: "15:00", end: "15:30" }];
  const payload = setupWeeklyRules(week, "America/Chicago", rules);
  assert(payload.some(row => row.dayOfWeek === 1 && row.ruleType === "break" && row.startsAtLocal === "12:00"));
  assert(payload.some(row => row.dayOfWeek === 2 && row.ruleType === "break" && row.startsAtLocal === "11:00"));
  assert(payload.some(row => row.dayOfWeek === 1 && row.ruleType === "break" && row.startsAtLocal === "15:00"));
  assert.equal(rules.length, 4, "the source/shared rules are never mutated");
});

test("own all-day shared-window breaks reload as a day off", () => {
  const rules = [rule(), rule({ staff_id: "linh", rule_type: "break" })];
  const week = staffSetupWeek(rules, "linh", opening);
  assert.deepEqual(week[1], { working: [], breaks: [] });
  assert.equal(setupWeekError(week), null);
});

test("dated, expired and overnight existing schedules are protected rather than flattened", () => {
  assert.equal(setupHasAdvancedSchedule([rule({ effective_start_date: "2027-01-01" })], "linh"), true);
  assert.equal(setupHasAdvancedSchedule([rule({ staff_id: "linh", effective_end_date: "2020-01-01" })], "linh"), true);
  assert.equal(setupHasAdvancedSchedule([rule({ starts_at_local: "22:00", ends_at_local: "02:00" })], "linh"), true);
  assert.equal(setupHasAdvancedSchedule([rule({ staff_id: "other", effective_start_date: "2027-01-01" })], "linh"), false);
  assert.equal(setupHasAdvancedSchedule([rule({ effective_end_date: "2020-01-01", is_active: false })], "linh"), false);
});

test("invalid/broken staff ranges cannot turn into a saved schedule", () => {
  const week = emptySetupWeek(); week[1].working = [{ start: "10:00", end: "19:00" }];
  week[1].breaks = [{ start: "09:00", end: "10:30" }]; assert.match(setupWeekError(week), /inside/);
  week[1].breaks = [{ start: "12:00", end: "13:00" }, { start: "12:30", end: "13:30" }]; assert.match(setupWeekError(week), /overlap/);
  week[1].breaks = []; week[1].working[0].end = "09:00"; assert.match(setupWeekError(week), /valid/);
});

test("booking save uses fresh advanced settings and changes only displayed controls", () => {
  const edits = { online: true, confirmationMode: "instant_booking", slotIntervalMinutes: 15, defaultCleanupBufferMinutes: 5, timezoneIana: "America/Los_Angeles" };
  const payload = setupBookingPayload(current, edits);
  assert.equal(payload.bookingEnabled, true); assert.equal(payload.guestBookingEnabled, true); assert.equal(payload.onlineBookingVisible, true);
  for (const [key, source] of Object.entries({ autoAssignEnabled: "auto_assign_enabled", reminderEnabled: "reminder_enabled", confirmationEmailEnabled: "confirmation_email_enabled", confirmationSmsEnabled: "confirmation_sms_enabled", anyProfessionalEnabled: "any_professional_enabled", cancellationWindowMinutes: "cancellation_window_minutes", maximumAdvanceWindowDays: "maximum_advance_window_days", minimumLeadTimeMinutes: "minimum_lead_time_minutes", sameDayBookingEnabled: "same_day_booking_enabled", splitStaffAppointmentEnabled: "split_staff_appointment_enabled", ticketCreationMode: "ticket_creation_mode" })) assert.equal(payload[key], current[source], key);
  assert.equal(payload.timezoneIana, edits.timezoneIana);
  assert.equal("depositPolicy" in payload, false, "the existing booking authority leaves payment policies untouched");
  const off = setupBookingPayload(current, { ...edits, online: false });
  assert.equal(off.bookingEnabled, true, "turning online visibility off preserves internal booking");
  assert.equal(off.guestBookingEnabled, false); assert.equal(off.onlineBookingVisible, false);
});

test("schedule fingerprints ignore transport IDs but detect concurrent time edits", () => {
  assert.equal(setupHoursFingerprint([rule({ id: "one" })]), setupHoursFingerprint([rule({ id: "two", updated_at: "new" })]));
  assert.notEqual(setupHoursFingerprint([rule()]), setupHoursFingerprint([rule({ ends_at_local: "18:00" })]));
});

const setup = (duration, rules = [rule({ staff_id: "linh" })]) => ({ services: [{ id: "gel", name: "Gel manicure", duration_minutes: duration, is_active: true, online_booking_enabled: true }], staff: [{ id: "linh", display_name: "Linh", is_active: true, online_booking_enabled: true }], assignments: [{ service_id: "gel", staff_id: "linh", is_active: true, online_bookable: true }], availabilityRules: rules });
test("last-start example follows real duration, cleanup and the earlier salon/staff end", () => {
  for (const [duration, cleanup, expected] of [[30, 0, "18:30"], [45, 0, "18:15"], [60, 0, "18:00"], [30, 15, "18:15"], [45, 15, "18:00"], [60, 15, "17:45"]]) assert.equal(setupLastStartExample(setup(duration), opening, cleanup, 15).start, expected);
  assert.equal(setupLastStartExample(setup(45, [rule({ staff_id: "linh", ends_at_local: "18:00" })]), opening, 0, 15).start, "17:15");
  const value = setup(45); value.assignments[0].custom_duration_minutes = 60;
  assert.equal(setupLastStartExample(value, opening, 0, 15).start, "18:00");
});

test("last-start example respects split shifts, breaks and the staff's slot anchor", () => {
  const rules = [rule({ staff_id: "linh", starts_at_local: "09:05", ends_at_local: "12:00" }), rule({ staff_id: "linh", starts_at_local: "13:05", ends_at_local: "19:00" })];
  assert.equal(setupLastStartExample(setup(30, rules), opening, 0, 15).start, "18:20");
  rules.push(rule({ staff_id: "linh", rule_type: "break", starts_at_local: "18:00", ends_at_local: "19:00" }));
  assert.equal(setupLastStartExample(setup(30, rules), opening, 0, 15).start, "17:20");
  const addOn = setup(15); addOn.services[0].category = "Add-ons";
  assert.equal(setupLastStartExample(addOn, opening, 0, 15), null);
});
