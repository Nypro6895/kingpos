import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { buildSync } from "esbuild";

const salonId = "11111111-1111-4111-8111-111111111111";
const serviceId = "22222222-2222-4222-8222-222222222222";
const staffId = "33333333-3333-4333-8333-333333333333";
const contentId = "abcdef12-4444-4444-8444-444444444444";
const profileId = "55555555-5555-4555-8555-555555555555";
const bookingId = "66666666-6666-4666-8666-666666666666";
const lookHref = `https://reylumi.com/explore/posts/looks/${contentId}`;
const updateHref = `https://reylumi.com/explore/posts/updates/${contentId}`;
const beautyHref = `https://reylumi.com/explore/beauty/${profileId}/posts/${contentId}`;
const now = "2026-12-10T15:00:00.000Z";
class BookingDate extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return Date.parse(now); }
}

function compile(source, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, Date: BookingDate, Intl, URL, crypto: webcrypto, console,
    require: name => dependencies[name] ?? {},
  });
  return exports;
}
const note = compile(readFileSync("lib/booking-post-note.ts", "utf8"));
function resolver(rpc, available = true) {
  return compile(readFileSync("lib/booking-post-note-server.ts", "utf8"), {
    "@/lib/booking-post-note": note,
    "@/lib/supabase/server": { createSupabaseServerClient: () => available ? { rpc } : null },
  });
}

test("only the three canonical post routes can become clickable booking notes", () => {
  for (const href of [lookHref, updateHref, beautyHref]) assert.equal(note.canonicalBookingPostHref(href), href);
  for (const href of [
    `http://reylumi.com/explore/posts/looks/${contentId}`, `${lookHref}?next=https://example.invalid`, `${lookHref}#comments`,
    `${lookHref}/`, `${lookHref}\n`, ` ${lookHref}`, lookHref.replace("reylumi.com", "reylumi.com.evil.invalid"),
    lookHref.replace("https://", "https://user@"), lookHref.replace("reylumi.com", "reylumi.com:443"),
    lookHref.replace("reylumi.com", "REYLUMI.COM"), `/explore/posts/looks/${contentId}`,
    `https://reylumi.com/explore/looks/${contentId}`, lookHref.replace(contentId, "not-a-post"),
    `javascript:alert(1)`, `${lookHref}/../${contentId}`, lookHref.replace("/posts/", "\\posts/"),
  ]) assert.equal(note.canonicalBookingPostHref(href), null, href);
});

test("notes keep the full customer message, add one source line, and accept only supported builders", () => {
  const message = `Please keep this shape.\n${"x".repeat(3975)}`;
  const appended = note.appendBookingPostNote(message, lookHref);
  assert.equal(appended, `${message}\n\nBooked from post: ${lookHref}`);
  assert.equal(note.appendBookingPostNote(appended, lookHref), appended);
  assert.equal(note.appendBookingPostNote(null, lookHref), `Booked from post: ${lookHref}`);
  assert.equal(note.appendBookingPostNote("  My note  ", null), "My note");
  assert.equal(note.appendBookingPostNote(null, null), null);
  assert.equal(note.appendBookingPostNote(message, "https://example.invalid"), message);
  assert.equal(note.buildBookingPostHref({ contentId: contentId.toUpperCase(), sourceType: "salon_profile_look" }), lookHref);
  assert.equal(note.buildBookingPostHref({ contentId, sourceType: "salon_profile_update" }), updateHref);
  assert.equal(note.buildBookingPostHref({ contentId, sourceType: "beauty_post", profileId }), beautyHref);
  for (const input of [{ contentId: `${contentId}\n`, sourceType: "salon_profile_look" }, { contentId, sourceType: "beauty_post" }, { contentId, sourceType: "unknown" }]) assert.equal(note.buildBookingPostHref(input), null);
});

test("the anonymous resolver verifies exact post type and salon before constructing a URL", async () => {
  const calls = [];
  const api = resolver(async (name, args) => {
    calls.push({ name, args });
    return { error: null, data: name === "get_public_seo_salon_post" ? { salon_id: salonId } : [{ post_id: contentId, salon_id: salonId, profile_id: profileId, href: "https://evil.invalid" }] };
  });
  assert.equal(await api.resolveBookingPostHref({ salonId, contentId: contentId.toUpperCase(), sourceType: "salon_profile_look" }), lookHref);
  assert.equal(await api.resolveBookingPostHref({ salonId, contentId, sourceType: "salon_profile_update" }), updateHref);
  assert.equal(await api.resolveBookingPostHref({ salonId, contentId, sourceType: "beauty_post" }), beautyHref);
  assert.deepEqual(calls.map(call => [call.name, call.args.p_kind ?? null, call.args.p_id ?? call.args.p_post_id]), [
    ["get_public_seo_salon_post", "looks", contentId], ["get_public_seo_salon_post", "updates", contentId], ["get_public_explore_beauty_posts", null, contentId],
  ]);
  assert.equal(calls[2].args.p_page_size, 1);
  assert.equal(calls[2].args.p_profile_id, null);
});

test("absent, malformed, mismatched or no-longer-public content adds no link; transport errors require retry", async () => {
  for (const data of [null, {}, { salon_id: profileId }, []]) {
    assert.equal(await resolver(async () => ({ data, error: null })).resolveBookingPostHref({ salonId, contentId, sourceType: "salon_profile_look" }), null);
  }
  for (const data of [[], [{ post_id: contentId, salon_id: profileId, profile_id: profileId }], [{ post_id: profileId, salon_id: salonId, profile_id: profileId }], [{ post_id: contentId, salon_id: salonId, profile_id: "invalid" }]]) {
    assert.equal(await resolver(async () => ({ data, error: null })).resolveBookingPostHref({ salonId, contentId, sourceType: "beauty_post" }), null);
  }
  const noRpc = resolver(async () => { throw Error("Unexpected lookup"); });
  for (const input of [{ salonId, contentId: null, sourceType: null }, { salonId, contentId: "invalid", sourceType: "salon_profile_look" }, { salonId, contentId, sourceType: "other" }]) assert.equal(await noRpc.resolveBookingPostHref(input), null);
  const input = { salonId, contentId, sourceType: "salon_profile_look" };
  await assert.rejects(() => resolver(async () => ({ data: null, error: { code: "503" } })).resolveBookingPostHref(input), /lookup failed/);
  await assert.rejects(() => resolver(async () => { throw Error("Network unavailable"); }).resolveBookingPostHref(input), /Network unavailable/);
  await assert.rejects(() => resolver(null, false).resolveBookingPostHref(input), /lookup is unavailable/);
});

const dates = ts.createSourceFile("bookings.ts", readFileSync("lib/bookings.ts", "utf8"), ts.ScriptTarget.Latest, true);
const dateNames = ["isIsoDate", "pad", "timeZoneParts", "timeZoneOffsetMs", "zonedDateTimeToUtcIso", "formatDateInTimeZone"];
const dateFunctions = compile(dates.statements.filter(node => ts.isFunctionDeclaration(node) && dateNames.includes(node.name?.text)).map(node => node.getText(dates)).join("\n"));
const pure = { exports: {} };
new Function("module", "exports", buildSync({ stdin: { contents: 'export * from "./lib/public-booking-contact";export * from "./lib/public-booking-link-selection";export * from "./lib/salon-booking-availability";', loader: "ts", resolveDir: process.cwd() }, bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text)(pure, pure.exports);
function confirmation(options = {}) {
  const rpcCalls = [], deposits = [];
  const context = {
    state: "ready", profile: { salon_id: salonId, name: "Test salon", public_discovery_enabled: true },
    settings: { booking_enabled: true, online_booking_visible: true, guest_booking_enabled: true, any_professional_enabled: false, timezone_iana: "America/Chicago", maximum_advance_window_days: 14, minimum_lead_time_minutes: 0, same_day_booking_enabled: true, slot_interval_minutes: 15 },
    services: [{ id: serviceId, name: "Full Set", duration_minutes: 45, base_price: 40 }],
    staff: [{ id: staffId, display_name: "Professional" }],
    assignments: [{ service_id: serviceId, staff_id: staffId }],
    availability_rules: [0, 1, 2, 3, 4, 5, 6].map(day => ({ staff_id: staffId, day_of_week: day, rule_type: "working", starts_at_local: "09:00:00", ends_at_local: "17:00:00" })),
    add_on_links: [], looks: [], busy_lines: [], time_blocks: [],
  };
  const rpc = async (name, args) => {
    rpcCalls.push({ name, args });
    if (name === "get_public_booking_context") return { data: context, error: null };
    if (name === "get_public_seo_salon_post") {
      if (options.networkError) throw Error("Network unavailable");
      return { data: options.missingPost ? null : { salon_id: salonId }, error: null };
    }
    if (name === "get_public_explore_beauty_posts") return { data: [{ post_id: contentId, profile_id: profileId, salon_id: salonId }], error: null };
    if (name === "create_public_booking") return { data: { ok: true, booking_id: bookingId, manage_token: "a".repeat(64), status: "pending" }, error: null };
    throw Error(`Unexpected RPC ${name}`);
  };
  const api = compile(readFileSync("lib/public-booking.ts", "utf8"), {
    "@/lib/read-context-scope": { getReadAbortSignal: () => undefined },
    "@/lib/bookings": dateFunctions,
    "@/lib/public-booking-contact": pure.exports,
    "@/lib/public-booking-link-selection": pure.exports,
    "@/lib/salon-booking-availability": pure.exports,
    "@/lib/salon-operating-status": { getPublicSalonOperatingHours: async () => ({ timeZone: "America/Chicago", weeklyHours: [], specialHours: [], override: null, status: { kind: "open" } }) },
    "@/lib/beauty-booking-verification": { BEAUTY_POST_BOOKING_SOURCE_TYPE: "beauty_post" },
    "@/lib/booking-post-note": note,
    "@/lib/booking-post-note-server": resolver(rpc),
    "@/lib/supabase/server": { createSupabaseServerClient: () => ({ rpc }), createAuthenticatedSupabaseServerClient: async () => null },
    "@/lib/salon-profile": { getSalonProfileMediaUrl: () => null },
    "@/lib/staff-profile": { getStaffProfileAvatarUrl: () => null },
    "@/lib/booking-deposit": { publicBookingDeposit: async () => null, prepareBookingDeposit: async (...args) => { deposits.push(args); return options.payment ? { ok: false, code: "payment_required" } : null; } },
  });
  return { ...api, rpcCalls, deposits };
}
const bookingInput = { salonId, serviceId, staffId, staffMode: "specific", startAt: "2026-12-11T15:00:00.000Z", customerFirstName: "Test", customerLastName: "Customer", customerEmail: "test@example.invalid", customerPhone: "5555550100", publicNotes: "Please keep this shape.", inspirationId: contentId, sourceReferenceType: "salon_profile_look", idempotencyKey: "post-note-proof" };

test("confirmation persists each validated source in notes before either ordinary booking or deposit creation", async () => {
  for (const [sourceReferenceType, href] of [["salon_profile_look", lookHref], ["salon_profile_update", updateHref], ["beauty_post", beautyHref]]) {
    for (const checkout of ["none", "embedded", "hosted"]) {
      const payment = checkout !== "none";
      const api = confirmation({ payment });
      const result = await api.createPublicBooking({ ...bookingInput, sourceReferenceType, paymentCheckout: checkout === "hosted" ? "hosted" : "embedded" });
      assert.equal(result.ok, !payment);
      const args = api.deposits[0][0];
      assert.equal(api.deposits[0][3], checkout === "hosted" ? "hosted" : "embedded");
      assert.equal(args.p_public_notes, `${bookingInput.publicNotes}\n\nBooked from post: ${href}`);
      assert.equal(args.p_source_reference_type, sourceReferenceType);
      assert.equal(args.p_source_reference_id, contentId);
      assert.equal(args.p_lines[0].assigned_staff_id, staffId);
      const writes = api.rpcCalls.filter(call => call.name === "create_public_booking");
      assert.equal(writes.length, payment ? 0 : 1);
      if (!payment) assert.equal(writes[0].args.p_public_notes, args.p_public_notes);
    }
  }
});

test("ordinary and unavailable-source bookings preserve notes; failed verification creates neither order nor appointment", async () => {
  for (const [input, options] of [[{ ...bookingInput, inspirationId: null }, {}], [bookingInput, { missingPost: true }]]) {
    const api = confirmation(options);
    assert.equal((await api.createPublicBooking(input)).ok, true);
    assert.equal(api.deposits[0][0].p_public_notes, bookingInput.publicNotes);
    if (!input.inspirationId) assert.equal(api.rpcCalls.filter(call => call.name === "get_public_seo_salon_post").length, 0);
  }
  const api = confirmation({ networkError: true });
  const result = await api.createPublicBooking(bookingInput);
  assert.equal(result.ok, false);
  assert.equal(result.code, "source_post_unavailable");
  assert.equal(api.deposits.length, 0);
  assert.equal(api.rpcCalls.filter(call => call.name === "create_public_booking").length, 0);
});
