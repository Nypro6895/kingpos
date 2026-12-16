import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

// Execute the production action module and production readiness calculator.
// Stubs stop only at permission/context, persistence, public server and Next cache boundaries.
const profileSource = readFileSync("lib/salon-profile.ts", "utf8");
const profileAst = ts.createSourceFile("salon-profile.ts", profileSource, ts.ScriptTarget.Latest, true);
const uuidDeclaration = profileAst.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(item => item.name.getText(profileAst) === "UUID_PATTERN"));
const uuidValidation = profileAst.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "isValidSalonProfileId");
assert(uuidDeclaration && uuidValidation, "the actual profile UUID validator must exist");
const stubs = {
  "server-only": "",
  "next/cache": `export const revalidatePath=path=>globalThis.__setupActions.calls.push({kind:'invalidate',path});`,
  "@/lib/current-context": `export const getCurrentBusinessContext=async()=>globalThis.__setupActions.context;export const isOwnerMembership=membership=>membership?.role?.code==='OWNER';`,
  "@/lib/settings-target-context": `export async function withSettingsTarget(id,run,mode){const h=globalThis.__setupActions;h.calls.push({kind:'target',id,mode});const selected=h.targets[id];if(!selected)throw Error('No access to target salon');const prior=h.context;h.context=selected;try{return await run()}finally{h.context=prior}}`,
  "@/lib/booking-setup": `export async function getCurrentSalonBookingSetup(context){const h=globalThis.__setupActions;h.calls.push({kind:'read-setup',salon:context.currentSalon.id});return structuredClone(h.setup)}`,
  "@/lib/salon-operating-status": `export async function getCurrentSalonOperatingHoursSettings(context){const h=globalThis.__setupActions;h.calls.push({kind:'read-hours',salon:context.currentSalon.id});return structuredClone(h.hours)}`,
  "@/lib/salon-settings": `
    export async function getCurrentSalonSetting(context){const h=globalThis.__setupActions;h.calls.push({kind:'read-setting',salon:context.currentSalon.id});h.settingReads++;if(h.changeBeforePublish&&h.settingReads===2)h.setting.business_name='Concurrent name';return{setting:structuredClone(h.setting)}}
    export async function updateCurrentSalonSetting(input,context){const h=globalThis.__setupActions;h.calls.push({kind:'write-setting',salon:context.currentSalon.id,input:structuredClone(input)});if(h.failWrite)throw Error('Persistence unavailable');Object.assign(h.setting,input);return structuredClone(h.setting)}
  `,
  "@/lib/salon-profile": `
    ${uuidDeclaration.getText(profileAst)}
    ${uuidValidation.getText(profileAst)}
    export async function getCurrentSalonProfileIdentitySettings(context){const h=globalThis.__setupActions;h.calls.push({kind:'read-identity',salon:context.currentSalon.id});return structuredClone(h.identity)}
    export const getSalonProfileMediaUrl=path=>path?'https://assets.test/'+path:null;
    export async function updateCurrentSalonProfileIdentityMedia(input,context){const h=globalThis.__setupActions;h.calls.push({kind:'write-media',salon:context.currentSalon.id,input:structuredClone(input)});if(h.failMedia===input.kind)throw Error('Media persistence unavailable');h.identity['public_profile_'+input.kind+'_path']=input.path;}
  `,
  "@/lib/public-booking": `export async function getPublicBookingReadiness(id){const h=globalThis.__setupActions;h.calls.push({kind:'public-booking',id});if(h.failPublicBooking||h.failPublicBookingOnce){h.failPublicBookingOnce=false;throw Error('Public booking unavailable')}return h.bookingPublic}`,
  "@/lib/supabase/server": `export async function createAuthenticatedSupabaseServerClient(){const h=globalThis.__setupActions;if(h.noSession)return null;return{
    from(table){const query={table};return{select(columns){query.columns=columns;return this},eq(column,value){query.column=column;query.value=value;return this},async maybeSingle(){h.calls.push({kind:'db-booking',...query});return{data:structuredClone(h.booking),error:h.bookingError?{message:'Booking read unavailable'}:null}}}},
    async rpc(name,args){h.calls.push({kind:'rpc',name,args});return{data:h.profilePublic,error:h.profileRpcError?{message:'Public visibility unavailable'}:null}}
  }}`,
};
const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
const request = (change = {}) => ({ publish: true, originalPublished: false, media: {}, ...change });
function context(id, role = "OWNER") {
  return { user: { id: "synthetic-owner", status: "active" }, salonMode: "manage", currentSalon: { id, status: "active" }, currentAccount: { id: id === A ? "primary-account" : "secondary-account", status: "active" }, currentMembership: { id: id + ":membership", role: { code: role } } };
}
function fixture() {
  return {
    calls: [], settingReads: 0, context: context(A), targets: { [A]: context(A), [B]: context(B) },
    setting: { salon_id: B, business_name: "Synthetic second-account salon", phone: "5551234567", email: "synthetic@example.test", website: "https://salon.example.test", address_line1: "1 Test Street", address_line2: "Suite 2", city: "Test City", state: "WI", postal_code: "53005", country: "US", business_description: "Synthetic salon description", allow_staff_applications: true, operating_timezone_iana: "America/Chicago", public_discovery_enabled: false },
    identity: { public_profile_logo_path: "old-logo.webp", public_profile_cover_path: "old-cover.webp" },
    profilePublic: true, bookingPublic: true,
    hours: { timeZone: "America/Chicago", status: { localDate: "2026-12-14" }, specialHours: [], weeklyHours: [{ dayOfWeek: 1, opensAtLocal: "09:00", closesAtLocal: "17:00" }] },
    booking: { booking_enabled: true, online_booking_visible: true, guest_booking_enabled: true, timezone_iana: "America/Chicago", slot_interval_minutes: 15, default_cleanup_buffer_minutes: 0 },
    setup: { salonId: B, staff: [{ id: "staff-b", is_active: true, online_booking_enabled: true }], services: [{ id: "service-b", name: "Synthetic service", is_active: true, online_booking_enabled: true, duration_minutes: 45, base_price: 40, category: "Nails" }], assignments: [{ id: "assignment-b", staff_id: "staff-b", service_id: "service-b", is_active: true, online_bookable: true, custom_price: null, custom_duration_minutes: null, effective_start_date: null, effective_end_date: null }], availabilityRules: [{ id: "rule-b", staff_id: "staff-b", day_of_week: 1, rule_type: "working", starts_at_local: "09:00", ends_at_local: "17:00", is_active: true, effective_start_date: null, effective_end_date: null }] },
  };
}
const writes = h => h.calls.filter(call => call.kind.startsWith("write-"));

test("production salon setup actions enforce owner scope and publish/retry boundaries", async t => {
  const { build } = await import("esbuild");
  const bundled = await build({ entryPoints: ["app/salon-setup/actions.ts"], bundle: true, write: false, platform: "node", format: "cjs", plugins: [{ name: "server-boundaries", setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: "boundary" } : undefined);
    builder.onLoad({ filter: /.*/, namespace: "boundary" }, args => ({ contents: stubs[args.path], loader: "ts", resolveDir: process.cwd() }));
  } }] });
  const mod = { exports: {} };
  new Function("module", "exports", "require", bundled.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
  const { loadSalonSetupStatus, finishSalonSetup } = mod.exports;
  const reset = () => globalThis.__setupActions = fixture();
  try {
    await t.test("invalid or missing salon IDs fail before authority or database work", async () => {
      for (const id of [undefined, null, "", "not-a-uuid", "../other", 123]) {
        const h = reset(); await assert.rejects(loadSalonSetupStatus(id), /Choose a salon/); assert.deepEqual(h.calls, []);
        await assert.rejects(finishSalonSetup(id, request()), /Choose a salon/); assert.deepEqual(h.calls, []);
      }
    });
    await t.test("an explicit second-account salon is used for every read without switching the primary context", async () => {
      const h = reset(); const status = await loadSalonSetupStatus(B);
      assert.equal(status.salonId, B); assert.equal(status.next, "profile"); assert.equal(status.complete, false);
      assert.equal(h.context.currentSalon.id, A);
      assert.deepEqual(h.calls.find(call => call.kind === "target"), { kind: "target", id: B, mode: "manage" });
      assert(h.calls.filter(call => call.kind.startsWith("read-")).every(call => call.salon === B));
      assert(h.calls.filter(call => call.kind === "db-booking").every(call => call.table === "booking_settings" && call.column === "salon_id" && call.value === B));
      assert.equal(h.calls.some(call => call.kind === "rpc" || call.kind === "public-booking"), false, "private state does not make speculative public calls");
      assert.deepEqual(writes(h), []);
    });
    for (const [label, change, error] of [
      ["missing authenticated owner", h => { h.targets[B].user = null; }, /Only the salon owner/],
      ["manager membership", h => { h.targets[B].currentMembership.role.code = "MANAGER"; }, /Only the salon owner/],
      ["staff workspace", h => { h.targets[B].salonMode = "staff"; }, /Only the salon owner/],
      ["wrong target returned by context boundary", h => { h.targets[B].currentSalon.id = A; }, /Only the salon owner/],
      ["inactive location", h => { h.targets[B].currentSalon.status = "disabled"; }, /Salon status/],
      ["revoked salon access", h => { delete h.targets[B]; }, /No access/],
    ]) await t.test(`${label} cannot load or publish setup`, async () => {
      const h = reset(); change(h); await assert.rejects(loadSalonSetupStatus(B), error); await assert.rejects(finishSalonSetup(B, request()), error); assert.deepEqual(writes(h), []);
    });
    await t.test("missing login session cannot be treated as completed setup", async () => {
      const h = reset(); h.noSession = true; await assert.rejects(loadSalonSetupStatus(B), /unavailable/); assert.deepEqual(writes(h), []);
    });
    await t.test("consent must be an explicit boolean true", async () => {
      for (const input of [undefined, {}, request({ publish: false }), request({ publish: "true" })]) {
        const h = reset(); await assert.rejects(finishSalonSetup(B, input), /Confirm public visibility/); assert.deepEqual(writes(h), []);
      }
    });
    await t.test("stale publication consent cannot publish or attach media", async () => {
      const h = reset(); h.setting.public_discovery_enabled = true;
      await assert.rejects(finishSalonSetup(B, request({ media: { logo: { path: "new.webp", previous: "old-logo.webp" } } })), /visibility changed/);
      assert.deepEqual(writes(h), []);
    });
    for (const [label, change, part] of [
      ["salon information", h => { h.setting.phone = ""; }, "info"],
      ["staff", h => { h.setup.staff = []; }, "staff"],
      ["services", h => { h.setup.services = []; }, "services"],
      ["opening hours", h => { h.hours.weeklyHours = []; }, "opening"],
      ["staff booking hours", h => { h.setup.availabilityRules = []; }, "shifts"],
      ["booking access", h => { h.booking.online_booking_visible = false; }, "booking"],
      ["absent booking_settings row", h => { h.booking = null; }, "booking"],
    ]) await t.test(`missing ${label} returns the saved incomplete state without publishing`, async () => {
      const h = reset(); change(h); const status = await finishSalonSetup(B, request());
      assert.equal(status.next, part); assert.equal(status.complete, false); assert.deepEqual(writes(h), []);
    });
    for (const [label, change] of [
      ["setting", h => { h.setting = null; }],
      ["foreign setting", h => { h.setting.salon_id = A; }],
      ["foreign setup", h => { h.setup.salonId = A; }],
      ["booking database error", h => { h.bookingError = true; }],
    ]) await t.test(`an unavailable ${label} fails closed`, async () => {
      const h = reset(); change(h); await assert.rejects(finishSalonSetup(B, request()), /Could not read salon setup/); assert.deepEqual(writes(h), []);
    });
    await t.test("publishing sends the full saved settings payload and verifies both public routes", async () => {
      const h = reset(); const before = structuredClone(h.setting);
      const status = await finishSalonSetup(B, request());
      assert.equal(status.complete, true); assert.equal(status.profileLive, true); assert.equal(status.bookingLive, true);
      assert.deepEqual(writes(h), [{ kind: "write-setting", salon: B, input: { ...before, public_discovery_enabled: true } }]);
      assert.deepEqual(h.calls.filter(call => call.kind === "rpc").map(call => call.args), [{ target_salon_id: B }]);
      assert.deepEqual(h.calls.filter(call => call.kind === "public-booking").map(call => call.id), [B]);
      assert.deepEqual(h.calls.filter(call => call.kind === "invalidate").map(call => call.path), ["/explore", `/explore/salons/${B}`, `/book/${B}`, "/settings"]);
    });
    await t.test("existing publication retry is a read/verification operation with no duplicate publication write", async () => {
      const h = reset(); await finishSalonSetup(B, request()); h.calls = [];
      const status = await finishSalonSetup(B, request({ originalPublished: true }));
      assert.equal(status.complete, true); assert.deepEqual(writes(h), []);
    });
    await t.test("already attached logo on retry is retained without a media write/removal", async () => {
      const h = reset(); h.identity.public_profile_logo_path = "saved-logo.webp";
      const status = await finishSalonSetup(B, request({ media: { logo: { path: "saved-logo.webp", previous: "old-logo.webp" } } }));
      assert.equal(status.complete, true); assert.equal(status.logoPath, "saved-logo.webp");
      assert.equal(h.calls.some(call => call.kind === "write-media"), false);
    });
    await t.test("fresh logo and cover writes stay pinned to the salon and stale media does not overwrite", async () => {
      const h = reset();
      const status = await finishSalonSetup(B, request({ media: { logo: { path: "new-logo.webp", previous: "old-logo.webp" }, cover: { path: "new-cover.webp", previous: "old-cover.webp" } } }));
      assert.equal(status.complete, true);
      assert.deepEqual(h.calls.filter(call => call.kind === "write-media"), [{ kind: "write-media", salon: B, input: { kind: "cover", path: "new-cover.webp" } }, { kind: "write-media", salon: B, input: { kind: "logo", path: "new-logo.webp" } }]);
      const stale = reset(); await assert.rejects(finishSalonSetup(B, request({ media: { logo: { path: "new-logo.webp", previous: "stale.webp" } } })), /photos changed/); assert.deepEqual(writes(stale), []);
    });
    await t.test("a persistence error cannot claim publication completed", async () => {
      const h = reset(); h.failWrite = true; await assert.rejects(finishSalonSetup(B, request()), /Persistence unavailable/);
      assert.equal(h.setting.public_discovery_enabled, false); assert.equal(h.calls.some(call => call.kind === "public-booking"), false);
    });
    await t.test("a changed salon name just before publish blocks the stale commit", async () => {
      const h = reset(); h.changeBeforePublish = true; await assert.rejects(finishSalonSetup(B, request()), /information changed/); assert.deepEqual(writes(h), []);
    });
    await t.test("public profile RPC failure after saving visibility remains an unconfirmed outcome", async () => {
      const h = reset(); h.profileRpcError = true; await assert.rejects(finishSalonSetup(B, request()), /Could not check the public profile/);
      assert.equal(h.setting.public_discovery_enabled, true, "successful visibility write is not silently rolled back");
      await assert.rejects(loadSalonSetupStatus(B), /Could not check the public profile/);
      assert.equal(writes(h).length, 1);
    });
    await t.test("a false public profile result cannot produce a completion receipt", async () => {
      const h = reset(); h.profilePublic = false; const status = await finishSalonSetup(B, request());
      assert.equal(status.complete, false); assert.equal(status.profileLive, false); assert.equal(status.next, "profile");
    });
    await t.test("public booking readiness false cannot produce a completion receipt", async () => {
      const h = reset(); h.bookingPublic = false; const status = await finishSalonSetup(B, request());
      assert.equal(status.complete, false); assert.equal(status.bookingLive, false); assert.equal(status.next, "booking");
    });
    await t.test("unknown final booking read recovers through fresh status, never a second publish", async () => {
      const h = reset(); h.failPublicBookingOnce = true; await assert.rejects(finishSalonSetup(B, request()), /Public booking unavailable/);
      assert.equal(h.setting.public_discovery_enabled, true);
      await assert.rejects(finishSalonSetup(B, request()), /visibility changed/);
      const recovered = await loadSalonSetupStatus(B); assert.equal(recovered.complete, true);
      assert.equal(writes(h).length, 1, "recovery does not repeat the publication mutation");
    });
  } finally { delete globalThis.__setupActions; }
});
