import "server-only";
import { headers } from "next/headers";
import { isReylumiIOSClient } from "@/lib/ios-client";

// Both the hosted WKWebView and native app-local transport send this marker.
// It only restricts the channel. Every action still verifies owner and salon.
export async function isNativeCampaignRequest() {
  return isReylumiIOSClient((await headers()).get("user-agent"));
}

export async function requireCampaignSpendingAllowed() {
  if (await isNativeCampaignRequest()) {
    throw new Error("This advertising action is unavailable in the app.");
  }
}
