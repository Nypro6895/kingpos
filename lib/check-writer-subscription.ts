import { checkWriterAccessActive, checkWriterPaidActive } from "./check-writer-access";
import { membershipPluginAccess, reylumiMembershipRuntime } from "@/lib/reylumi-membership-runtime";
import { CHECK_WRITER_PRINTING_AVAILABLE } from "./check-writer-availability";
import "server-only";
import type { marketServiceClient } from "@/lib/market-payments";
export async function checkWriterSubscription(
  service: ReturnType<typeof marketServiceClient>,
  salonId: string,
  actor: string,
) {
  const { data, error } = await service
    .from("check_writer_subscriptions")
    .select("paid_until,stripe_subscription,payment_owner,trial_ends_at,trial_owner")
    .eq("salon_id", salonId)
    .maybeSingle();
  if (error) throw Error("Check Writer subscription could not load.");
  let verifiedCanceled = false;
  if (data?.stripe_subscription) {
    const purchase = await service
      .from("market_card_purchases")
      .select("status,synced_at")
      .eq("salon_id", salonId)
      .eq("plugin_id", "print-check")
      .eq("subscription_id", data.stripe_subscription)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    verifiedCanceled =
      !purchase.error &&
      purchase.data?.status === "canceled" &&
      Boolean(purchase.data.synced_at);
  }
  const membership = await reylumiMembershipRuntime(salonId);
  return {
    installed: membershipPluginAccess(membership, "print-check", Boolean(data)),
    active: membershipPluginAccess(membership, "print-check", checkWriterAccessActive(data, actor)) && (checkWriterAccessActive(data, actor) || CHECK_WRITER_PRINTING_AVAILABLE),
    paid: checkWriterPaidActive(data, actor),
    subscribed: Boolean(data?.stripe_subscription) && !verifiedCanceled,
    paidUntil: data?.paid_until ?? null,
  };
}
