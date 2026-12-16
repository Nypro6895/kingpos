import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const compiled = buildSync({ entryPoints: ["lib/salon-setup-readiness.ts"], bundle: true, write: false, platform: "node", format: "cjs" });
const loaded = { exports: {} };
new Function("module", "exports", compiled.outputFiles[0].text)(loaded, loaded.exports);
const { salonSetupReadiness, setupParts, setupPartIndex } = loaded.exports;

function rule(change = {}) {
  return { id: "rule-a", staff_id: "staff-a", day_of_week: 1, rule_type: "working", starts_at_local: "09:00", ends_at_local: "17:00", is_active: true, effective_start_date: null, effective_end_date: null, ...change };
}
function assignment(change = {}) {
  return { id: "assignment-a", staff_id: "staff-a", service_id: "service-a", is_active: true, online_bookable: true, custom_duration_minutes: null, custom_price: null, effective_start_date: null, effective_end_date: null, ...change };
}
function baseline() {
  return {
    setting: { business_name: "Synthetic salon", phone: "5551234567", address_line1: "1 Test Street", city: "Test City", state: "WI", postal_code: "53005", business_description: "Synthetic salon description", public_discovery_enabled: false },
    salonStatus: "active", profileLive: false, bookingLive: false,
    hours: { timeZone: "America/Chicago", status: { localDate: "2026-12-14" }, specialHours: [], weeklyHours: [{ dayOfWeek: 1, opensAtLocal: "09:00", closesAtLocal: "17:00" }] },
    booking: { booking_enabled: true, online_booking_visible: true, guest_booking_enabled: true, timezone_iana: "America/Chicago", slot_interval_minutes: 15, default_cleanup_buffer_minutes: 0 },
    setup: {
      staff: [{ id: "staff-a", is_active: true, online_booking_enabled: true }],
      services: [{ id: "service-a", name: "Synthetic service", is_active: true, online_booking_enabled: true, duration_minutes: 45, base_price: 40, category: "Nails", booking_parent_service_id: null }],
      assignments: [assignment()], availabilityRules: [rule()],
    },
  };
}
function check(change = () => {}) {
  const input = baseline(); change(input);
  return salonSetupReadiness(input);
}
function expectsNext(name, part, change) {
  test(name, () => { const result = check(change); assert.equal(result.next, part); assert.equal(result.complete, part === "finish"); });
}

test("setup navigation keeps hours substeps in the same visible step", () => {
  assert.deepEqual([...setupParts], ["info", "staff", "services", "opening", "shifts", "booking", "profile", "finish"]);
  assert.deepEqual(setupParts.map(setupPartIndex), [0, 1, 2, 3, 3, 3, 4, 5]);
});
test("private ready configuration reaches publication without prematurely claiming complete", () => {
  const result = check();
  assert.deepEqual(result.checks, [true, true, true, true, false]);
  assert.equal(result.count, 4); assert.equal(result.complete, false); assert.equal(result.next, "profile");
  assert.equal(result.staffCount, 1); assert.equal(result.serviceCount, 1);
  assert.deepEqual(result.service, { name: "Synthetic service", duration: 45, price: 40 });
});
test("completion requires both configured publication and actual public profile/booking readiness", () => {
  const complete = check(input => { input.setting.public_discovery_enabled = true; input.profileLive = true; input.bookingLive = true; });
  assert.equal(complete.complete, true); assert.deepEqual(complete.checks, [true, true, true, true, true]); assert.equal(complete.count, 5);
  assert.equal(check(input => { input.setting.public_discovery_enabled = true; }).next, "profile");
  assert.equal(check(input => { input.setting.public_discovery_enabled = true; input.profileLive = true; }).next, "booking");
  assert.equal(check(input => { input.profileLive = true; input.bookingLive = true; }).next, "profile");
});
for (const field of ["business_name", "phone", "address_line1", "city", "state", "postal_code", "business_description"]) {
  expectsNext(`missing ${field} returns to salon information`, "info", input => { input.setting[field] = "  "; });
}
expectsNext("inactive salon cannot become complete", "info", input => { input.salonStatus = "disabled"; });
expectsNext("missing staff takes precedence over missing services", "staff", input => { input.setup.staff = []; input.setup.services = []; });
for (const field of ["is_active", "online_booking_enabled"]) {
  expectsNext(`staff ${field}=false cannot receive bookings`, "staff", input => { input.setup.staff[0][field] = false; });
  expectsNext(`service ${field}=false is excluded`, "services", input => { input.setup.services[0][field] = false; });
}
for (const change of [{ category: "Add-ons" }, { booking_parent_service_id: "primary" }, { booking_add_on_group: "one" }]) {
  expectsNext(`add-on marker ${Object.keys(change)[0]} cannot satisfy primary service setup`, "services", input => Object.assign(input.setup.services[0], change));
}
for (const change of [{ is_active: false }, { online_bookable: false }, { staff_id: "unrelated-staff" }, { service_id: "unrelated-service" }, { custom_price: -1 }, { custom_price: "bad" }, { custom_duration_minutes: 0 }]) {
  expectsNext(`ineligible assignment ${JSON.stringify(change)} is excluded`, "services", input => Object.assign(input.setup.assignments[0], change));
}
test("counts and sample include only eligible service/staff pairs, with assignment overrides", () => {
  const result = check(input => {
    input.setup.staff.push({ id: "inactive", is_active: false, online_booking_enabled: true });
    input.setup.services.push({ ...input.setup.services[0], id: "unassigned", name: "Unassigned" });
    input.setup.assignments.push(assignment({ id: "inactive-pair", staff_id: "inactive", service_id: "unassigned" }));
    input.setup.assignments[0].custom_price = "0"; input.setup.assignments[0].custom_duration_minutes = 60;
  });
  assert.equal(result.staffCount, 1); assert.equal(result.serviceCount, 1);
  assert.deepEqual(result.service, { name: "Synthetic service", duration: 60, price: 0 });
});
expectsNext("expired assignment does not satisfy service readiness", "services", input => { input.setup.assignments[0].effective_end_date = "2026-12-13"; });
expectsNext("assignment end date is inclusive", "profile", input => { input.setup.assignments[0].effective_end_date = "2026-12-14"; });
expectsNext("expired working rule cannot satisfy staff hours", "shifts", input => { input.setup.availabilityRules[0].effective_end_date = "2026-12-13"; });
expectsNext("working rule start after its last matching weekday cannot fit an expiring assignment", "shifts", input => {
  input.setup.availabilityRules[0].effective_start_date = "2026-12-15"; input.setup.assignments[0].effective_end_date = "2026-12-20";
});
expectsNext("future rule and assignment find their first common weekday", "profile", input => {
  input.setup.availabilityRules[0].effective_start_date = "2027-01-01"; input.setup.assignments[0].effective_start_date = "2027-01-02";
});
expectsNext("nonoverlapping future date ranges do not produce a fit", "shifts", input => {
  input.setup.availabilityRules[0].effective_start_date = "2027-01-05"; input.setup.assignments[0].effective_end_date = "2027-01-04";
});
test("year and leap-day edges keep inclusive effective dates", () => {
  assert.equal(check(input => {
    input.hours.status.localDate = "2026-12-31"; input.setup.assignments[0].effective_start_date = "2027-01-04"; input.setup.assignments[0].effective_end_date = "2027-01-04";
  }).next, "profile");
  assert.equal(check(input => {
    input.hours.status.localDate = "2028-02-28"; input.setup.availabilityRules[0].day_of_week = 2;
    input.hours.weeklyHours[0].dayOfWeek = 2; input.setup.assignments[0].effective_start_date = "2028-02-29"; input.setup.assignments[0].effective_end_date = "2028-02-29";
  }).next, "profile");
});
expectsNext("empty salon hours returns to opening hours", "opening", input => { input.hours.weeklyHours = []; });
expectsNext("missing salon timezone returns to opening hours", "opening", input => { input.hours.timeZone = ""; });
expectsNext("unrelated staff working hours cannot satisfy the assigned staff", "shifts", input => { input.setup.availabilityRules[0].staff_id = "another-person"; });
expectsNext("salon-wide working rules are used when the assigned staff has no own rules", "profile", input => { input.setup.availabilityRules[0].staff_id = null; });
expectsNext("own working rules override salon-wide rules consistently with the public generator", "shifts", input => {
  input.setup.availabilityRules = [rule({ staff_id: null }), rule({ day_of_week: 2 })];
});
expectsNext("inactive working rules are ignored", "shifts", input => { input.setup.availabilityRules[0].is_active = false; });
expectsNext("weekday mismatch between opening and staff hours cannot fit", "shifts", input => { input.hours.weeklyHours[0].dayOfWeek = 2; });
expectsNext("invalid working interval cannot fit", "shifts", input => { input.setup.availabilityRules[0].ends_at_local = "08:00"; });
expectsNext("interval must fit inside staff AND salon windows", "shifts", input => {
  input.hours.weeklyHours[0].opensAtLocal = "16:30"; input.setup.services[0].duration_minutes = 45;
});
expectsNext("slot start stays on the staff-anchored interval grid", "shifts", input => {
  input.setup.availabilityRules[0].starts_at_local = "09:10"; input.setup.availabilityRules[0].ends_at_local = "10:00";
  input.hours.weeklyHours[0].opensAtLocal = "09:20"; input.hours.weeklyHours[0].closesAtLocal = "10:00";
  input.booking.slot_interval_minutes = 30; input.setup.services[0].duration_minutes = 30;
});
expectsNext("slot grid can move forward to the first fitting start", "profile", input => {
  input.setup.availabilityRules[0].starts_at_local = "09:10"; input.setup.availabilityRules[0].ends_at_local = "10:10";
  input.hours.weeklyHours[0].opensAtLocal = "09:20"; input.hours.weeklyHours[0].closesAtLocal = "10:10";
  input.booking.slot_interval_minutes = 30; input.setup.services[0].duration_minutes = 30;
});
expectsNext("cleanup buffer is included in the full appointment fit", "shifts", input => {
  input.setup.availabilityRules[0].ends_at_local = "10:00"; input.setup.services[0].duration_minutes = 60; input.booking.default_cleanup_buffer_minutes = 1;
});
expectsNext("zero interval cannot be used to generate starts", "shifts", input => { input.booking.slot_interval_minutes = 0; });
expectsNext("staff and salon-wide breaks both block appointments", "shifts", input => {
  input.setup.availabilityRules.push(rule({ id: "global-break", staff_id: null, rule_type: "break", starts_at_local: "09:00", ends_at_local: "13:00" }), rule({ id: "own-break", rule_type: "break", starts_at_local: "13:00", ends_at_local: "17:00" }));
});
expectsNext("unrelated staff breaks do not block the assigned person", "profile", input => {
  input.setup.availabilityRules.push(rule({ staff_id: "other-person", rule_type: "break", starts_at_local: "09:00", ends_at_local: "17:00" }));
});
test("break intervals are half open: ending at a break start or starting at its end is valid", () => {
  for (const time of ["09:00", "10:00"]) {
    assert.equal(check(input => {
      input.setup.services[0].duration_minutes = 60;
      input.setup.availabilityRules[0].starts_at_local = time; input.setup.availabilityRules[0].ends_at_local = time === "09:00" ? "10:00" : "11:00";
      input.setup.availabilityRules.push(rule({ rule_type: "break", starts_at_local: time === "09:00" ? "10:00" : "09:00", ends_at_local: time === "09:00" ? "11:00" : "10:00" }));
    }).next, "profile");
  }
});
expectsNext("a dated all-day break can expire before a later valid weekly appointment", "profile", input => {
  input.setup.availabilityRules.push(rule({ rule_type: "break", effective_end_date: "2026-12-20" }));
});
expectsNext("break expiry after assignment expiry cannot unlock a future appointment", "shifts", input => {
  input.setup.availabilityRules.push(rule({ rule_type: "break", effective_end_date: "2026-12-20" })); input.setup.assignments[0].effective_end_date = "2026-12-20";
});
test("multiple dated breaks are re-evaluated at every expiry boundary", () => {
  const result = check(input => {
    input.setup.availabilityRules.push(rule({ id: "b1", rule_type: "break", effective_end_date: "2026-12-20" }), rule({ id: "b2", rule_type: "break", effective_start_date: "2026-12-21", effective_end_date: "2026-12-27" }));
    input.setup.assignments[0].effective_end_date = "2026-12-28";
  });
  assert.equal(result.next, "profile");
});
expectsNext("gaps between opening windows cannot be crossed", "shifts", input => {
  input.setup.services[0].duration_minutes = 90;
  input.hours.weeklyHours = [{ dayOfWeek: 1, opensAtLocal: "09:00", closesAtLocal: "10:00" }, { dayOfWeek: 1, opensAtLocal: "11:00", closesAtLocal: "12:00" }];
});
expectsNext("abutting opening windows form one continuous usable interval", "profile", input => {
  input.setup.services[0].duration_minutes = 90;
  input.hours.weeklyHours = [{ dayOfWeek: 1, opensAtLocal: "09:00", closesAtLocal: "10:00" }, { dayOfWeek: 1, opensAtLocal: "10:00", closesAtLocal: "11:00" }];
});
expectsNext("overnight opening carries into the next weekday for same-day staff appointments", "profile", input => {
  input.hours.weeklyHours = [{ dayOfWeek: 1, opensAtLocal: "22:00", closesAtLocal: "02:00" }];
  input.setup.availabilityRules = [rule({ day_of_week: 2, starts_at_local: "00:00", ends_at_local: "02:00" })];
});
test("one fitting pair is enough and the sample uses the fitting pair", () => {
  const result = check(input => {
    input.setup.staff.push({ id: "staff-b", is_active: true, online_booking_enabled: true });
    input.setup.services.push({ ...input.setup.services[0], id: "service-b", name: "Fitting service", duration_minutes: 30, base_price: 25 });
    input.setup.assignments.push(assignment({ id: "b", staff_id: "staff-b", service_id: "service-b" }));
    input.setup.availabilityRules = [rule({ staff_id: "staff-b" })];
  });
  assert.equal(result.next, "profile"); assert.equal(result.service.name, "Fitting service"); assert.equal(result.staffCount, 2); assert.equal(result.serviceCount, 2);
});
test("temporary closures, holidays and busy calendars do not become structural setup failures", () => {
  const result = check(input => {
    input.hours.override = { mode: "closed", startsOn: "2026-12-14", reopensOn: "2026-12-21" };
    input.hours.specialHours = [{ localDate: "2026-12-14", status: "closed", opensAtLocal: null, closesAtLocal: null }];
    input.setup.timeBlocks = [{ staff_id: "staff-a", starts_at: "2026-12-14T00:00:00Z", ends_at: "2027-01-01T00:00:00Z", is_active: true }];
  });
  assert.equal(result.next, "profile");
});
expectsNext("missing booking settings return to booking rules", "booking", input => { input.booking = null; });
for (const gate of ["booking_enabled", "online_booking_visible", "guest_booking_enabled"]) {
  expectsNext(`disabled ${gate} cannot satisfy booking readiness`, "booking", input => { input.booking[gate] = false; });
}
expectsNext("booking timezone must match saved salon hours", "booking", input => { input.booking.timezone_iana = "America/New_York"; });
