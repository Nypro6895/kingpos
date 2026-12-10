import { getPublicAppOrigin, REYLUMI_PUBLIC_APP_URL } from "./public-app-url";

/** Public links must work on the recipient's device. Preview releases can set
 * NEXT_PUBLIC_APP_URL explicitly; a terminal's loopback origin is never public. */
export function giftPublicOrigin() {
  const origin = new URL(getPublicAppOrigin());
  if (origin.protocol !== "https:" || origin.hostname === "localhost" || origin.hostname.endsWith(".localhost")
    || origin.hostname === "127.0.0.1" || origin.hostname === "[::1]") return REYLUMI_PUBLIC_APP_URL;
  return origin.origin;
}

export function giftPublicLink(kind: "card" | "mobile", token: string, page?: { protocol: string; origin: string }) {
  // Retain the third argument for installed callers; it conveys no public
  // authority and must not turn a localhost terminal into a shared QR link.
  void page;
  return `${giftPublicOrigin()}/gift-cards#${kind}=${encodeURIComponent(token)}`;
}
