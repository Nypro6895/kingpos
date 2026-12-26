import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { build } = require("esbuild");
async function bundle(entry, stubs = {}) {
  const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: "node", format: "cjs",
    plugins: [{ name: "fixture", setup(b) {
      b.onResolve({ filter: /.*/ }, args => Object.hasOwn(stubs, args.path) ? { path: args.path, namespace: "fixture" } : undefined);
      b.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: stubs[args.path], loader: "js" }));
    } }],
  });
  const mod = { exports: {} }; new Function("require", "module", "exports", result.outputFiles[0].text)(require, mod, mod.exports);
  return mod.exports;
}
const catalog = await bundle("lib/notification-catalog.ts");
test("selective defaults and real reason identities preserve personal opt-outs", () => {
  const effective = catalog.effectiveNotificationPreference;
  assert.equal(effective("service_relay_offer", "device", [], {}), true);
  for (const type of ["payment_receipt", "salon_check_in", "ticket_recorded", "forum_reply", "unknown_type"]) assert.equal(effective(type, "device", [], {}), false, type);
  assert.equal(effective("financial_input_updated.staff", "device", [], {}), true);
  assert.equal(effective("financial_input_updated.owner_manager", "device", [], {}), false);
  assert.equal(effective("financial_input_updated.staff", "device", [], { team: false }), false);
  assert.equal(effective("booking_change", "in_app", [], { booking: false }), false);
  assert.equal(effective("security_account_changed", "device", [], { security: false }), true, "an old login-alert opt-out is not an opt-out of new security events");
  assert.equal(catalog.DEFAULT_NOTIFICATION_SETTINGS.quietEnabled, false);
  const rows = [{ notification_type: "booking_change", channel: "device", enabled: true, salon_id: null }];
  assert.equal(effective("booking_change", "device", rows, { booking: false }), true);
  assert.equal(catalog.notificationPreferenceType("financial_input_updated", "staff"), "financial_input_updated.staff");
  assert.equal(catalog.notificationCatalogEntry("manual_turn"), undefined);
  assert.equal(catalog.notificationCatalogEntry("reward_booking_pending"), undefined);
});
test("settings validation accepts DST-aware IANA zones and rejects malformed controls", () => {
  assert.equal(catalog.validNotificationSettingsPatch({ quietStart: "22:00", quietEnd: "07:00", timeZone: "America/Los_Angeles", deviceEnabled: false }), true);
  for (const previewMode of ["private", "compact", "detail"]) assert.equal(catalog.validNotificationSettingsPatch({ previewMode }), true);
  for (const previewMode of [null, "", "Private", "sensitive", true, ["detail"], 1]) assert.equal(catalog.validNotificationSettingsPatch({ previewMode }), false);
  assert.equal(catalog.notificationSettingsFromRow().previewMode, "compact");
  assert.equal(catalog.notificationSettingsFromRow({ preview_mode: "private", sensitive_preview: true }).sensitivePreview, false);
  const privateRow = { notification_type: "preview.private", channel: "device", salon_id: null, enabled: true };
  const detailRow = { ...privateRow, notification_type: "preview.detail" };
  assert.equal(catalog.notificationPreviewMode([detailRow, privateRow]), "private");
  assert.equal(catalog.notificationPreviewMode([{ ...privateRow, channel: "in_app" }, detailRow]), "detail");
  assert.equal(catalog.notificationPreviewMode([{ ...detailRow, salon_id: "ignore" }]), "compact");
  for (const value of [null, [], {}, { quietStart: "24:00" }, { timeZone: "not-a-zone" }, { deviceEnabled: "false" }, { user_id: "someone" }]) assert.equal(catalog.validNotificationSettingsPatch(value), false);
});
test("SQL preferences: identity, RLS, masters, legacy opt-outs, scope overrides and independent channels", async () => {
  const { PGlite } = require("@electric-sql/pglite");
  const db = new PGlite();
  const person = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002", salon = "10000000-0000-4000-8000-000000000001";
  try {
    await db.exec([
      "create role anon; create role authenticated; create role service_role;",
      "create table public.users(id uuid primary key); create table public.locations(id uuid primary key,account_id uuid);",
      "create table public.notification_preferences(user_id uuid,category text,enabled boolean);",
      "create table public.account_security_preferences(user_id uuid primary key,login_alerts_enabled boolean default true,updated_at timestamptz default now());",
      "create table public.app_notifications(id uuid,recipient_user_id uuid,salon_id uuid,notification_type text,recipient_kind text);",
      "create table public.staff(salon_id uuid,is_active boolean,account_user_id uuid,user_id uuid);",
      "create table public.salon_memberships(salon_id uuid,user_id uuid,status text);",
      "create table public.account_memberships(account_id uuid,user_id uuid,status text);",
      "create function public.current_public_user_id() returns uuid language sql stable as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;",
      "create function public.notification_category(t text) returns text language sql immutable as $$ select case when t='login_alert' then 'security' when t like '%booking%' then 'booking' else 'team' end $$;",
      "create function public.notification_delivery_enabled(uuid,text,text) returns boolean language sql as $$ select true $$;",
      "insert into public.users values('" + person + "'),('" + other + "');",
      "insert into public.locations values('" + salon + "',null);",
      "insert into public.account_security_preferences(user_id,login_alerts_enabled) values('" + person + "',false);",
    ].join("\n"));
    await db.exec(await readFile("supabase/migrations/20261202010000_notification_preferences.sql", "utf8"));
    await db.exec("create trigger notification_preference_delivery before insert on public.app_notifications for each row execute function public.filter_notification_preference()");
    await db.query("select set_config('test.actor',$1,false)", [person]);
    const enabled = async (type, channel, at = null) => (await db.query("select public.notification_channel_enabled($1,$2,$3,$4) as ok", [person, type, channel, at])).rows[0].ok;
    assert.equal(await enabled("booking_change", "device"), true);
    assert.equal(await enabled("unknown_type", "device"), false);
    assert.equal(await enabled("financial_input_updated.staff", "device"), true);
    assert.equal(await enabled("financial_input_updated.owner_manager", "device"), false);
    await db.query("select public.set_notification_type_preference('financial_input_updated.owner_manager','in_app',false)");
    await db.query("select public.set_notification_type_preference('financial_input_updated.staff','in_app',true)");
    await db.query("insert into public.app_notifications(id,recipient_user_id,salon_id,notification_type,recipient_kind) values('30000000-0000-4000-8000-000000000001',$1,$2,'financial_input_updated','owner_manager')", [person,salon]);
    assert.equal((await db.query("select count(*)::integer as amount from public.app_notifications where notification_type='financial_input_updated'")).rows[0].amount, 1, "owner audit must survive before staff-reason rows are finalized");
    assert.equal(await enabled("login_alert", "device"), false);
    await db.query("select public.set_notification_type_preference('login_alert','in_app',true)");
    assert.equal(await enabled("login_alert", "in_app"), true);
    assert.equal(await enabled("login_alert", "device"), false, "enabling in-app must not undo an earlier security phone opt-out");
    await db.query("insert into public.notification_preferences values($1,'booking',false)", [person]);
    assert.equal(await enabled("booking_change", "device"), false);
    await db.query("select public.set_notification_type_preference('booking_change','device',true)");
    assert.equal(await enabled("booking_change", "device"), true);
    await db.query("select public.set_notification_delivery_settings($1)", [{ device_enabled: false }]);
    assert.equal(await enabled("booking_change", "device"), false);
    await db.query("select public.set_notification_delivery_settings($1)", [{ device_enabled: true, time_zone: "America/Los_Angeles" }]);
    await db.query("insert into public.app_notifications(recipient_user_id,salon_id) values($1,$2)", [person, salon]);
    await db.query("select public.set_notification_type_preference('booking_change','device',false,$1)", [salon]);
    assert.equal(await enabled("booking_change", "device", salon), false);
    assert.equal(await enabled("booking_change", "device"), true);
    await assert.rejects(db.query("select public.set_notification_type_preference('booking_change','device',true,$1)", ["20000000-0000-4000-8000-000000000001"]), /not available/);
    await assert.rejects(db.query("select public.set_notification_delivery_settings($1)", [{ quiet_start: "25:00" }]), /Invalid time/);
    await assert.rejects(db.query("select public.set_notification_delivery_settings($1)", [{ quiet_enabled: true, quiet_start: "07:00" }]), /different start/);
    const config = (await db.query("select * from public.notification_delivery_settings")).rows[0];
    assert.equal(config.time_zone, "America/Los_Angeles"); assert.equal(config.quiet_start, "22:00:00");
    await db.exec(await readFile("supabase/migrations/20261225115000_notification_preview_settings.sql", "utf8"));
    const mode = async who => (await db.query("select public.notification_preview_mode($1) as mode", [who])).rows[0].mode;
    const patch = async settings => (await db.query("select public.set_notification_delivery_settings($1) as saved", [settings])).rows[0].saved;
    assert.equal(await mode(person), "compact");
    assert.equal((await patch({ sensitive_preview: true })).preview_mode, "compact");
    const detailed = await patch({ preview_mode: "detail" });
    assert.equal(detailed.preview_mode, "detail");
    assert.equal(detailed.sensitive_preview, true);
    assert.equal(detailed.time_zone, "America/Los_Angeles", "previous settings are retained");
    assert.equal(await mode(other), "compact");
    assert.equal(await enabled("booking_change", "device", salon), false);
    for (const preview_mode of ["full", "PRIVATE", null, 0, ["detail"]]) await assert.rejects(patch({ preview_mode }), /Invalid preview mode/);
    await assert.rejects(patch({ preview_mode: "private", quiet_enabled: true, quiet_start: "07:00" }), /different start/);
    assert.equal(await mode(person), "detail", "a rejected save rolls back the entire patch");
    for (const key of ["preview.detail", "preview.private"]) {
      await assert.rejects(db.query("select public.set_notification_type_preference($1,'device',true)", [key]), /Invalid notification preference/);
    }
    assert.equal((await patch({ preview_mode: "private", sensitive_preview: true })).sensitive_preview, false);
    assert.equal(await mode(person), "private");
    assert.equal((await patch({ sensitive_preview: true })).sensitive_preview, false, "legacy clients cannot override private mode");
    assert.equal((await patch({ preview_mode: "compact" })).sensitive_preview, false, "changing the preview never restores amounts automatically");
    assert.equal(await mode(person), "compact");
    assert.equal((await db.query("select count(*)::int as n from notification_type_preferences where notification_type like 'preview.%'")).rows[0].n, 2);
    await db.exec("set role authenticated");
    await assert.rejects(mode(other), /permission denied/);
    assert.equal((await patch({ preview_mode: "private" })).preview_mode, "private");
    await db.query("select set_config('test.actor',$1,false)", [other]);
    assert.equal((await db.query("select * from public.notification_type_preferences where notification_type like 'preview.%'")).rows.length, 0);
    await db.query("select set_config('test.actor',$1,false)", [person]);
    assert.equal((await db.query("select * from public.notification_type_preferences where user_id=$1", [other])).rows.length, 0);
    await assert.rejects(db.query("insert into public.notification_type_preferences(user_id,notification_type,channel,enabled) values($1,'booking_change','device',true)", [other]), /permission denied/);
    await db.exec("reset role");
  } finally { await db.close(); }
});
test("preferences API rejects cross-origin/invalid types before data access and keeps legacy calls", async () => {
  const calls = [];
  globalThis.notificationPreferenceApiFixture = {
    client: {
      rpc: async (name, args) => { calls.push([name, args]); return { data: name === "current_public_user_id" ? "00000000-0000-4000-8000-000000000001" : args?.p_settings ?? {}, error: null }; },
      from: table => ({
        upsert: async value => { calls.push(["legacy", value]); return { error: null }; },
        select: () => ({
          data: [], maybeSingle: async () => ({ data: table === "notification_delivery_settings" ? { sensitive_preview: true } : null }),
          order: async () => ({ data: ["preview.private", "preview.detail", "booking_change"].map(notification_type => ({ notification_type, channel: "device", salon_id: null, enabled: true })) }),
        }),
      }),
    },
  };
  const api = await bundle("app/api/notifications/preferences/route.ts", {
    "@/lib/supabase/server": "export async function createAuthenticatedSupabaseServerClient(){return globalThis.notificationPreferenceApiFixture.client}",
    "@/lib/current-context": "export const getCurrentBusinessContext=async()=>({workspaceOptions:[]});export const isSalonStaffContext=()=>false;",
    "next/headers": "export async function headers(){return new Headers()}",
  });
  const post = (value, origin = "https://reylumi.com") => api.POST(new Request("https://reylumi.com/api/notifications/preferences", { method: "POST", headers: { origin }, body: typeof value === "string" ? value : JSON.stringify(value) }));
  assert.equal((await post({ type: "booking_change", channel: "device", enabled: true }, "https://invalid.test")).status, 403);
  assert.equal((await post({ type: "manual_turn", channel: "device", enabled: true })).status, 400);
  assert.equal((await post({ type: "booking_change", channel: ["device"], enabled: true })).status, 400);
  assert.equal((await post({ settings: { deviceEnabled: "yes" } })).status, 400);
  assert.equal((await post({ settings: { previewMode: "invalid" } })).status, 400);
  assert.equal((await post({ type: "preview.detail", channel: "device", enabled: true })).status, 400);
  assert.equal((await post("null")).status, 400);
  assert.equal(calls.length, 0);
  const read = await (await api.GET()).json();
  assert.equal(read.settings.previewMode, "private");
  assert.equal(read.settings.sensitivePreview, false);
  assert.deepEqual(read.typePreferences.map(row => row.notification_type), ["booking_change"]);
  const response = await post({ kind: "settings", settings: { previewMode: "detail" } });
  assert.equal((await response.json()).settings.previewMode, "detail");
  assert.deepEqual(calls.at(-1), ["set_notification_delivery_settings", { p_settings: { preview_mode: "detail" } }]);
  assert.equal((await post({ type: "booking_change", channel: "device", enabled: false })).status, 200);
  assert.equal(calls.at(-1)[0], "set_notification_type_preference");
  assert.equal((await post({ category: "booking", enabled: false })).status, 200);
  assert.equal(calls.at(-1)[0], "legacy");
  delete globalThis.notificationPreferenceApiFixture;
});
test("named native preference/device transport keeps origin and account fences", async () => {
  let scope = "person-a", fallback = 0;
  const calls = [], previousWindow = globalThis.window, previousLocation = globalThis.location;
  globalThis.window = { fetch: async () => { fallback++; return Response.json({}); } };
  globalThis.location = { href: "reylumi-app://local/settings" };
  globalThis.notificationNativeFixture = {
    isNative: true,
    read: async (name, args, options) => { calls.push([name, args, options.scope]); return { data: { status: 200, headers: {}, body: "{}" } }; },
    command: async (name, args, options) => { calls.push([name, args, options.scope]); return { status: 200, headers: {}, body: "{}" }; },
  };
  const transport = await bundle("lib/app-local-personal-http-client.ts", {
    "./app-local-host": "export const getAppLocalHost=()=>globalThis.notificationNativeFixture;",
  });
  const remove = transport.installAppLocalPersonalHttpClient(() => scope);
  try {
    await window.fetch("https://reylumi.com/api/notifications/preferences");
    assert.equal(calls.at(-1)[0], "http.notifications.preferences");
    await window.fetch("https://reylumi.com/api/notifications/preferences", { method: "POST", body: JSON.stringify({ type: "booking_change", channel: "device", enabled: false }) });
    assert.equal(calls.at(-1)[0], "http.notifications.preferences.save");
    await window.fetch("https://reylumi.com/api/notifications/devices", { method: "DELETE", body: JSON.stringify({ installationId: "fixture" }) });
    assert.equal(calls.at(-1)[0], "http.notifications.device.remove");
    await window.fetch("https://other.invalid/api/notifications/preferences");
    assert.equal(fallback, 1);
    globalThis.notificationNativeFixture.command = async () => { scope = "person-b"; return { status: 200, headers: {}, body: "{}" }; };
    await assert.rejects(window.fetch("https://reylumi.com/api/notifications/preferences", { method: "POST", body: "{}" }), /account has changed/);
  } finally {
    remove(); globalThis.window = previousWindow; globalThis.location = previousLocation;
    delete globalThis.notificationNativeFixture;
  }
});
