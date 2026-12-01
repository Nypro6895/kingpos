import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Check the same policy used by the Auth trigger before sending or consuming an OTP.
// Only a boolean is returned; never expose the other account's identity.
export async function accountPhoneAvailabilityError(supabase: SupabaseClient, phone: string) {
  const { data, error } = await supabase.rpc("check_my_account_phone_available", { p_phone: phone });
  if (error || typeof data !== "boolean") {
    return { code: "verification_unavailable" as const, error: "Phone verification is temporarily unavailable. Your attempt was not counted. Please try again shortly." };
  }
  return data ? null : { code: "phone_conflict" as const, error: "This phone number is already used by another account. Use a different number or contact support to recover the existing account." };
}
