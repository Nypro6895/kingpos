import "server-only";
import { createClient } from "@supabase/supabase-js";
import { apnsConfiguration, sendApns, type ApnsMessage } from "./apns-provider";
import { deliverClaimedMessages } from "./deliver-claimed-messages";

type Claim = { id: string; claim_id: string; token: string; environment: "development" | "production"; expires_at: string; title: string; body: string; badge: number; thread: string; notification_id: string | null; summary_id: string | null };
export async function dispatchNotificationDeliveries() {
  if (process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH === "1") return { configured: false, disabled: true, processed: 0, accepted: 0 };
  const config = apnsConfiguration(), url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { configured: false, processed: 0, accepted: 0 };
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  // In-app Daily updates are independent of Apple delivery configuration.
  const maintenance = await client.rpc("notification_enqueue_daily_changes", { p_limit: 100 });
  if (maintenance.error) throw Error("Could not prepare Daily notifications.");
  if (!config) return { configured: false, processed: 0, accepted: 0 };
  const { data, error } = await client.rpc("claim_notification_deliveries", { p_limit: 20, p_environment: config.environment });
  if (error) throw Error("Could not claim notification deliveries.");
  let accepted = 0, processed = 0;
  await deliverClaimedMessages((data ?? []) as Claim[], row => row.token, async row => {
    // Authorization, preferences, expiry, read state and quiet hours are checked
    // by the claim RPC. Claims are fenced again immediately before provider I/O.
    const { data: prepared, error: validationError } = await client.rpc("prepare_notification_delivery", { p_id: row.id, p_claim: row.claim_id });
    if (validationError) throw Error("Could not validate notification delivery.");
    const current = prepared as Claim | null;
    const message: ApnsMessage | null = current ? { id: current.id, token: current.token, environment: current.environment, expiresAt: current.expires_at, title: current.title, body: current.body, badge: Number(current.badge), thread: current.thread, ...(current.notification_id ? { notificationId: current.notification_id } : { summaryId: current.summary_id! }) } : null;
    const outcome = message ? await sendApns(message, config) : { state: "failed" as const, reason: "no-longer-eligible", revoke: false };
    const { error: finishError } = await client.rpc("finish_notification_delivery", { p_id: row.id, p_claim: row.claim_id, p_state: outcome.state, p_reason: outcome.reason, p_revoke: outcome.revoke === true });
    if (finishError) throw Error("Notification outcome was not saved; claim remains locked for review.");
    if (outcome.state === "accepted") accepted++;
    processed++;
  });
  return { configured: true, processed, accepted };
}
