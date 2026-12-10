import { sanitizeAuthReturnPath } from "@/lib/auth-routing";
import { isPostBookingClaimPath } from "@/lib/post-booking-account";

// Metadata only resumes onboarding; it is never proof of phone ownership.
export function signupPhonePath(next?: string | null) {
  const safe = sanitizeAuthReturnPath(next, "/activity");
  const target = safe === "/explore" ? "/activity" : safe;
  if (target === "/welcome/phone" || target.startsWith("/welcome/phone?")) return target;
  return `/welcome/phone?next=${encodeURIComponent(target)}`;
}

export function resumeSignupPhonePath(
  user: { user_metadata?: Record<string, unknown> } | null,
  next?: string | null,
) {
  const metadata = user?.user_metadata;
  const safeNext = sanitizeAuthReturnPath(next);
  // The booking's explicit save intent can finish before optional history
  // onboarding. Metadata alone never proves phone or appointment ownership.
  const destination = new URL(safeNext, "https://reylumi.local").pathname;
  const personalReturn = ["/explore", "/beauty", "/my-bookings", "/activity"].some(path => destination === path || destination.startsWith(path + "/"));
  // Quick-booking accounts keep history onboarding optional on personal pages,
  // including later logins. Verified-phone actions still enforce their own proof;
  // owner/staff and other signup continuations retain their existing onboarding.
  if (metadata?.signup_context === "post_booking" && (isPostBookingClaimPath(safeNext) || personalReturn)) return safeNext;
  return typeof metadata?.signup_phone === "string" && !metadata.signup_phone_complete
    ? signupPhonePath(next)
    : sanitizeAuthReturnPath(next);
}
