import { normalizePhoneForIdentity } from "@/lib/phone-normalization";

type Profile = { auth_user_id: string | null; phone?: string | null; email?: string | null };
type AuthIdentity = { id: string; phone?: string; phone_confirmed_at?: string; email?: string; user_metadata?: Record<string, unknown> };
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const email = (value: unknown) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(value)) ? text(value) : null;
const savedPhone = (value: unknown) => text(value).replace(/\D/g, "").length >= 7 ? text(value) : null;

/** Contact suggestions only. This never grants phone ownership or claims history. */
export function bookingAccountContact(profile: Profile, identity?: AuthIdentity | null) {
  const sameAccount = identity?.id === profile.auth_user_id;
  const confirmedPhone = sameAccount && identity?.phone_confirmed_at ? normalizePhoneForIdentity(identity.phone) : null;
  const signupPhone = sameAccount ? normalizePhoneForIdentity(text(identity?.user_metadata?.signup_phone)) : null;
  return {
    phone: savedPhone(profile.phone) ?? confirmedPhone ?? signupPhone,
    email: email(profile.email) ?? (sameAccount ? email(identity?.email) : null),
  };
}
