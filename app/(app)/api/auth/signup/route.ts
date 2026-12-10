import { isSameOriginMutation } from "@/lib/request-origin";
import { isSignupPhoneAvailable } from "@/lib/signup-phone-availability";
import { DUPLICATE_SIGNUP_PHONE_MESSAGE } from "@/lib/signup-phone-policy";
import { writeLoginPolicy, sessionCookieOptions } from "@/lib/supabase/session-policy";
import { createSignupTicket, getAbuseErrorResponse } from "@/lib/abuse-server";
import { recordAdvertisingSignup } from "@/lib/advertising-attribution";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  createSupabaseServerClient,
  createAuthenticatedSupabaseServerClient,
  createUserScopedSupabaseServerClient,
} from "@/lib/supabase/server";
import {
  fallbackPostAuthWorkspaceNavigation,
  getPostAuthWorkspaceNavigation,
} from "@/lib/post-auth-routing";
import { sanitizeAuthReturnPath } from "@/lib/auth-routing";
import { getSupabaseAuthErrorResponse } from "@/lib/supabase/auth-errors";
import { writeNormalizedWorkspaceContextCookies } from "@/lib/current-context";
import { NextResponse } from "next/server";
import { normalizePhoneForIdentity } from "@/lib/phone-normalization";
import { signupPhonePath } from "@/lib/signup-phone-routing";
import { getGuestManageBooking } from "@/lib/public-booking";
import { postBookingClaimPath, postBookingPersonalPath } from "@/lib/post-booking-account";

const LOGIN_PATH = "/login";
const SIGNUP_PATH = "/signup";

function readString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function wantsJsonResponse(request: Request) {
  return (request.headers.get("accept") ?? "")
    .toLowerCase()
    .includes("application/json");
}

function redirectResponse(request: Request, path: string) {
  return NextResponse.redirect(new URL(path, request.url), 303);
}

function signupErrorResponse(
  request: Request,
  message: string,
  status: number,
  nextPath: string,
  security?: { code?: string; challengeRequired?: boolean; accountExists?: boolean },
) {
  if (wantsJsonResponse(request)) {
    return NextResponse.json({ error: message, ...security }, { status, headers: { "Cache-Control": "no-store" } });
  }

  const params = new URLSearchParams({
    error: message,
    next: nextPath,
  });

  return redirectResponse(request, `${SIGNUP_PATH}?${params.toString()}`);
}

function signupSuccessResponse(request: Request, redirectTo: string) {
  if (wantsJsonResponse(request)) {
    return NextResponse.json({ redirectTo });
  }

  return redirectResponse(request, redirectTo);
}

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return Response.json({ error: "Invalid request origin. Reload the page and try again." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const supabase = createSupabaseServerClient();
  const formData = await request.formData();
  let email = readString(formData, "email").toLowerCase();
  const password = readString(formData, "password");
  let displayName = readString(formData, "display_name");
  let phone = normalizePhoneForIdentity(readString(formData, "phone"));
  const requestedPath = readString(formData, "next");
  let nextPath = sanitizeAuthReturnPath(requestedPath);
  const bookingToken = readString(formData, "booking_token").toLowerCase();
  const bookingPath = bookingToken ? postBookingClaimPath(bookingToken) : null;

  if (bookingToken) {
    if (!bookingPath) return signupErrorResponse(request, "This appointment link is unavailable. Your booking is still saved with the salon.", 400, "/beauty");
    nextPath = bookingPath;
    try {
      const booking = await getGuestManageBooking(bookingToken);
      if (!booking.ok) return signupErrorResponse(request, "This appointment link is unavailable. Open your original manage link or contact the salon.", 400, nextPath);
      // Only the validated booking capability supplies signup identity here.
      // Posted contacts and arbitrary booking IDs cannot bind an appointment.
      email = booking.booking.customer.email?.trim().toLowerCase() ?? "";
      displayName = booking.booking.customer.name?.trim() ?? "";
      phone = normalizePhoneForIdentity(booking.booking.customer.phone);
      const existing = await createAuthenticatedSupabaseServerClient();
      if (existing) {
        const claimed = await existing.rpc("claim_guest_booking_by_manage_token", { raw_token: bookingToken });
        if (claimed.error || !claimed.data?.ok || !claimed.data?.booking_id) return signupErrorResponse(request, "This appointment could not be saved to your signed-in account. Open the manage link to retry.", 409, nextPath);
        return signupSuccessResponse(request, postBookingPersonalPath(claimed.data.booking_id));
      }
    } catch {
      return signupErrorResponse(request, "Your appointment could not be checked. Please retry. Your booking is already saved with the salon.", 503, nextPath);
    }
  }

  if (!supabase) {
    return signupErrorResponse(
      request,
      "This feature is temporarily unavailable. Please try again later.",
      500,
      nextPath,
    );
  }

  if (!email || !password) {
    return signupErrorResponse(
      request,
      "Email and password are required.",
      400,
      nextPath,
    );
  }

  if (!phone) {
    return signupErrorResponse(request, "Enter the phone number you use at the salon.", 400, nextPath);
  }

  const onboardingPath = bookingPath ?? signupPhonePath(nextPath === "/explore" ? "/activity" : nextPath);
  const existingAccountResponse = () => signupErrorResponse(request, "An account already uses these details. Sign in to save this appointment.", 409, nextPath, { accountExists: true });

  let signupTicket: string;
  try {
    signupTicket = await createSignupTicket(email);
  } catch (error) {
    const security = getAbuseErrorResponse(error);
    return signupErrorResponse(request, security.error, security.status, nextPath, {
      code: security.code,
      challengeRequired: security.challengeRequired,
    });
  }

  try {
    if (!await isSignupPhoneAvailable(phone)) return bookingPath ? existingAccountResponse() : signupErrorResponse(request, DUPLICATE_SIGNUP_PHONE_MESSAGE, 409, nextPath);
  } catch { return signupErrorResponse(request, "Phone numbers could not be checked. Please try again later.", 503, nextPath); }
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // This server client uses email confirmation's implicit flow. It has no
      // browser PKCE verifier, so confirmation returns to password login.
      emailRedirectTo: new URL(`${LOGIN_PATH}?next=${encodeURIComponent(onboardingPath)}`, request.url).href,
      data: {
        abuse_signup_ticket: signupTicket,
        display_name: displayName || email,
        signup_phone: phone,
        signup_phone_complete: false,
        ...(bookingPath ? { signup_context: "post_booking" } : {}),
      },
    },
  });

  if (error) {
    try { if (!await isSignupPhoneAvailable(phone)) return bookingPath ? existingAccountResponse() : signupErrorResponse(request, DUPLICATE_SIGNUP_PHONE_MESSAGE, 409, nextPath); } catch { /* Preserve original Auth error on a transient recheck failure. */ }
    if (bookingPath && ["email_exists", "user_already_exists"].includes(error.code ?? "")) return existingAccountResponse();
    const authError = getSupabaseAuthErrorResponse(
      error,
      "Unable to create account.",
    );

    return signupErrorResponse(
      request,
      authError.message,
      authError.status,
      nextPath,
    );
  }

  await recordAdvertisingSignup(request, data.user);

  if (!data.session) {
    const loginParams = new URLSearchParams({
      message: "Account created. Please confirm your email, then log in.",
      next: onboardingPath,
    });

    return signupSuccessResponse(
      request,
      `${LOGIN_PATH}?${loginParams.toString()}`,
    );
  }

  const navigation = await getPostAuthWorkspaceNavigation({
    accessToken: data.session.access_token,
    requestedPath: onboardingPath,
  }).catch((error: unknown) => {
    console.error("Unable to resolve post-signup workspace navigation", {
      message: error instanceof Error ? error.message : String(error),
    });

    return { ...fallbackPostAuthWorkspaceNavigation(), redirectTo: onboardingPath };
  });
  let redirectTo = navigation.redirectTo;
  if (bookingPath) {
    // Use the newly issued session, not the previous request's cookie identity.
    // If linking is temporarily unavailable, the explicit return page retries
    // through a POST action after the response has installed these cookies.
    const userClient = createUserScopedSupabaseServerClient(data.session.access_token);
    try {
      const claimed = await userClient?.rpc("claim_guest_booking_by_manage_token", { raw_token: bookingToken });
      redirectTo = claimed?.data?.ok && claimed.data.booking_id ? postBookingPersonalPath(claimed.data.booking_id) : bookingPath;
    } catch { redirectTo = bookingPath; }
  }
  const response = signupSuccessResponse(request, redirectTo);
  response.cookies.set(
    ACCESS_TOKEN_COOKIE,
    data.session.access_token,
    sessionCookieOptions(true),
  );
  response.cookies.set(
    REFRESH_TOKEN_COOKIE,
    data.session.refresh_token,
    sessionCookieOptions(true),
  );
  if (navigation.workspace) {
    writeNormalizedWorkspaceContextCookies(
      response.cookies,
      navigation.workspace,
    );
  }

  writeLoginPolicy(response.cookies, data.session.access_token, true);
  return response;
}
