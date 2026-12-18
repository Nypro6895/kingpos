"use server";

import { getCurrentKingUser } from "@/lib/users/current-user";
import { handlePhoneSecurity } from "@/lib/account-phone-change";
import type { PhoneSecurityInput, PhoneSecurityResult } from "@/types/phone-security";

export async function authorizePhoneChangeAction(input: PhoneSecurityInput): Promise<PhoneSecurityResult> {
  try {
    const user = await getCurrentKingUser();
    if (!user?.auth_user_id) return { error: "Sign in again to manage your phone." };
    return await handlePhoneSecurity(user, input);
  } catch {
    return { error: "Phone verification is unavailable. Check your account email and connection, then retry." };
  }
}
