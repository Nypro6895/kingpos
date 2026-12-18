/** Appointment payments only use Stripe Checkout. Match the exact authority
 * before URL parsing, which would otherwise discard an explicit default port. */
export function bookingCheckoutUrl(value: unknown): string | null {
  if (typeof value !== "string" || !/^https:\/\/checkout\.stripe\.com\//i.test(value) ||
      /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.origin === "https://checkout.stripe.com" && !url.username && !url.password
      ? url.href : null;
  } catch { return null; }
}
