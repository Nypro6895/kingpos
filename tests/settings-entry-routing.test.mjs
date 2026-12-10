import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

const result = buildSync({
  entryPoints: ["lib/settings-entry.ts"],
  bundle: true,
  format: "esm",
  write: false,
  platform: "node",
});
const { resolveSettingsSection, moreSettingsEntry, servicesSettingsEntry, staffSettingsEntry } = await import(
  "data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64")
);

const groups = [
  { id: "personal", items: [{ id: "personal-profile" }] },
  { id: "salon-a", items: [{ id: "salon-a-services" }, { id: "salon-a-staff-team" }] },
  { id: "salon-b", items: [{ id: "salon-b-services" }, { id: "salon-b-booking" }] },
  { id: "staff-a", items: [{ id: "staff-a-profile" }, { id: "staff-a-schedule" }] },
];

test("exact Settings entry is kept even while the user works at a different salon", () => {
  assert.deepEqual(resolveSettingsSection("salon-b-services", groups, {salonId:"a",mode:"manage"}), {
    group:"salon-b", item:"salon-b-services", step:"detail",
  });
  assert.equal(resolveSettingsSection("salon-c-services", groups, {salonId:"a",mode:"manage"}).unresolved, true);
});

test("legacy aliases fail closed for ambiguity, denied permissions and a different workspace mode", () => {
  assert.equal(resolveSettingsSection("services", groups).unresolved, true);
  assert.equal(resolveSettingsSection("staff-team", groups, {salonId:"b",mode:"manage"}).unresolved, true);
  assert.equal(resolveSettingsSection("booking", groups, {salonId:"a",mode:"manage"}).unresolved, true);
  assert.equal(resolveSettingsSection("services", groups, {salonId:"a",mode:"staff"}).unresolved, true);
  assert.equal(resolveSettingsSection("staff-schedule", groups, {salonId:"a",mode:"manage"}).unresolved, true);
  assert.equal(resolveSettingsSection("staff-schedule", groups, {salonId:"a",mode:"staff"}).item, "staff-a-schedule");
  assert.equal(resolveSettingsSection("services", groups, {salonId:"b",mode:"manage"}).item, "salon-b-services");
});

test("More opens Staff and Services directly while keeping operational destinations and encoded identifiers", () => {
  assert.equal(moreSettingsEntry("owner-staff", "/staff", "a"), "/settings?section=salon-a-staff-team");
  assert.equal(moreSettingsEntry("owner-services", "/services", "b"), "/settings?section=salon-b-services");
  assert.equal(moreSettingsEntry("owner-payroll", "/payroll", "b"), "/payroll");
  assert.equal(staffSettingsEntry("a","profile","staff-booking-preferences"), "/settings?section=staff-a-profile#staff-booking-preferences");
  const url = new URL(servicesSettingsEntry("a","id&section=salon-b-services"), "https://example.invalid");
  assert.equal(url.searchParams.get("section"), "salon-a-services");
  assert.equal(url.searchParams.get("service"), "id&section=salon-b-services");
});
