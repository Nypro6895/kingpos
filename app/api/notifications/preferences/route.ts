import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";
import { isSameOriginMutation } from "@/lib/request-origin";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { getCurrentBusinessContext, isSalonStaffContext } from "@/lib/current-context";
import { NOTIFICATION_CATEGORIES } from "@/lib/notification-categories";
import { PREVIEW_FLAGS, notificationCatalogEntry, notificationPreviewMode, notificationSettingsFromRow, validNotificationSettingsPatch, type NotificationTypePreference } from "@/lib/notification-catalog";
import { headers as requestHeaders } from "next/headers";
const headers = { "Cache-Control": "private, no-store" };
const reply = (error: string, status: number) => Response.json({ error }, { status, headers });
const settingsKeys: Record<string, string> = {
  inAppEnabled: "in_app_enabled", deviceEnabled: "device_enabled", quietEnabled: "quiet_enabled",
  quietStart: "quiet_start", quietEnd: "quiet_end", timeZone: "time_zone", morningSummary: "morning_summary", sensitivePreview: "sensitive_preview",
  previewMode: "preview_mode",
};
export async function GET() {
  if ((await requestHeaders()).get("x-reylumi-auth-unavailable") === "1") return reply("Authentication temporarily unavailable", 503);
  try {
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return reply("Please sign in again.", 401);
    const actor = await client.rpc("current_public_user_id");
    if (actor.error || !actor.data) return reply("Please sign in again.", 401);
    const [legacy, types, settings, security, context] = await Promise.all([
      client.from("notification_preferences").select("category,enabled"),
      client.from("notification_type_preferences").select("notification_type,channel,enabled,salon_id").order("salon_id", { nullsFirst: true }),
      client.from("notification_delivery_settings").select("in_app_enabled,device_enabled,quiet_enabled,quiet_start,quiet_end,time_zone,morning_summary,sensitive_preview").maybeSingle(),
      client.from("account_security_preferences").select("login_alerts_enabled").maybeSingle(),
      getCurrentBusinessContext(),
    ]);
    if (legacy.error || types.error || settings.error || security.error) throw new Error("Unavailable");
    const preferences = Object.fromEntries((legacy.data ?? []).map(row => [row.category, row.enabled]));
    if (security.data?.login_alerts_enabled === false) preferences.security = false;
    let staffBooking: { salonId: string; enabled: boolean } | null = null;
    if (isSalonStaffContext(context) && context.currentSalon) {
      const own = await client.rpc("own_staff_booking_preferences", { p_salon_id: context.currentSalon.id });
      if (!own.error && own.data?.ok) staffBooking = { salonId: context.currentSalon.id, enabled: Boolean(own.data.notifications) };
    }
    const rows: NotificationTypePreference[] = types.data ?? [];
    const typePreferences = rows.filter(row => row.notification_type !== PREVIEW_FLAGS.private && row.notification_type !== PREVIEW_FLAGS.detail);
    return Response.json({
      preferences, typePreferences, settings: notificationSettingsFromRow({ ...settings.data, preview_mode: notificationPreviewMode(rows) }), hasSettings: Boolean(settings.data),
      checkInDefault: isSalonStaffContext(context), staffBooking,
      salons: context.workspaceOptions.filter(option => option.salonId).map(option => ({ id: option.salonId, name: option.salonName })),
    }, { headers });
  } catch { return reply("Notification settings are temporarily unavailable.", 503); }
}
export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return reply("Invalid origin.", 403);
  if ((await requestHeaders()).get("x-reylumi-auth-unavailable") === "1") return reply("Authentication temporarily unavailable", 503);
  let input: Record<string, unknown>;
  try {
    const text = await readBoundedRequestText(request, 8192);
    if (text.length > 8192) return reply("Invalid notification settings.", 400);
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return reply("Invalid notification settings.", 400);
    input = value;
  } catch (error) { return reply("Invalid notification settings.", error instanceof RequestBodyError ? error.status : 400); }
  const isSettings = input.kind === "settings" || Object.hasOwn(input, "settings");
  const isType = input.kind === "type" || Object.hasOwn(input, "type");
  const legacy = !isSettings && !isType && NOTIFICATION_CATEGORIES.some(category => category.id === input.category) && typeof input.enabled === "boolean";
  const allowedKeys = isSettings ? ["kind", "settings"] : isType ? ["kind", "type", "channel", "enabled", "salonId"] : ["category", "enabled"];
  if (Object.keys(input).some(key => !allowedKeys.includes(key)) || (input.kind !== undefined && input.kind !== (isSettings ? "settings" : "type"))) return reply("Invalid notification settings.", 400);
  if (isSettings ? !validNotificationSettingsPatch(input.settings) : isType
    ? typeof input.type !== "string" || !notificationCatalogEntry(input.type) || typeof input.channel !== "string" || !["in_app", "device"].includes(input.channel) || typeof input.enabled !== "boolean"
      || (input.salonId !== undefined && input.salonId !== null && (typeof input.salonId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.salonId)))
    : !legacy) return reply("Invalid notification settings.", 400);
  if (isSettings && isType) return reply("Choose one settings change.", 400);
  try {
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return reply("Please sign in again.", 401);
    const actor = await client.rpc("current_public_user_id");
    if (actor.error || !actor.data) return reply("Please sign in again.", 401);
    if (isSettings) {
      const patch = Object.fromEntries(Object.entries(input.settings as Record<string, unknown>).map(([key, value]) => [settingsKeys[key], value]));
      const result = await client.rpc("set_notification_delivery_settings", { p_settings: patch });
      if (result.error) return reply("Could not save settings. Check the times and try again.", 400);
      return Response.json({ ok: true, settings: notificationSettingsFromRow(result.data) }, { headers });
    }
    if (isType) {
      const result = await client.rpc("set_notification_type_preference", { p_type: input.type, p_channel: input.channel, p_enabled: input.enabled, p_salon: input.salonId ?? null });
      if (result.error) return reply(result.error.code === "42501" ? "This salon is not available." : "Could not save notification settings.", result.error.code === "42501" ? 403 : 503);
      return Response.json({ ok: true }, { headers });
    }
    const result = await client.from("notification_preferences").upsert({ user_id: actor.data, category: input.category, enabled: input.enabled, updated_at: new Date().toISOString() });
    if (result.error) throw result.error;
    return Response.json({ ok: true }, { headers });
  } catch { return reply("Could not save notification settings.", 503); }
}
