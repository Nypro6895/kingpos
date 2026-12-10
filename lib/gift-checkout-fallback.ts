import type { GiftSession } from "@/types/gift-card";
import { giftPublicLink, giftPublicOrigin } from "./gift-public-link";

export const GIFT_CHECKOUT_COMPATIBILITY_MESSAGE = "Review this checkout online to confirm your gift card. Scan the salon's gift card QR in your browser, or update Reylumi.";
export const GIFT_CHECKOUT_EXPIRED_MESSAGE = "This checkout is unavailable. Ask the salon to reopen gift cards, then scan its new QR in your browser.";

export function giftCheckoutPath(mobile: unknown) {
  return typeof mobile === "string" && /^[a-f0-9]{64}$/.test(mobile) ? `/gift-cards#mobile=${mobile}` : null;
}

export function giftCheckoutUrl(session: Pick<GiftSession,"mobile"|"status"|"expires"|"total"> | null | undefined, now = Date.now()) {
  if (!session || session.status !== "open" || !Number.isSafeInteger(session.total) || session.total <= 0
    || !Number.isFinite(Date.parse(session.expires)) || Date.parse(session.expires) <= now || !giftCheckoutPath(session.mobile)) return null;
  return giftPublicLink("mobile",session.mobile);
}

/** Response navigation stays within the configured HTTPS identity authority. */
export function readGiftCheckoutUrl(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.origin !== giftPublicOrigin() || url.username || url.password || url.search || url.pathname !== "/gift-cards"
      || !/^#mobile=[a-f0-9]{64}$/.test(url.hash)) return null;
    return url.href;
  } catch { return null; }
}
