import "server-only";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { abuseServiceClient, assertAbuseRequest } from "@/lib/abuse-server";
import { getAccessTokenFromRequest, getSupabaseAuthUser, createAuthenticatedSupabaseAuthSessionServerClient } from "@/lib/supabase/server";
import { normalizeAccountPhone, normalizePhoneForIdentity } from "@/lib/phone-normalization";
import { sendEmail, isEmailProviderConfigured } from "@/lib/email";
import { sendSystemSms, systemSmsReady } from "@/lib/system-sms";
import type { KingUser } from "@/types/user";
import type { PhoneSecurityInput, PhoneSecurityResult } from "@/types/phone-security";

const expired = "Verification expired or your session changed. Start again with an email code.";
const unavailable = "Phone verification is temporarily unavailable. Check your connection and retry.";
const manual = "This number needs an independent review. Contact support or verify a different number.";
// A release request can pause sensitive messages. Never start one if Auth
// cannot complete the unlink, even when a client still offers the action.
const canUnlinkPhone = process.env.REYLUMI_AUTH_PHONE_UNLINK_ENABLED === "1";
const unlinkUnavailable = "Phone removal is unavailable. Use another verified number or contact support.";
const messages: Record<string,string> = {
  expired, review: manual, code: "Incorrect or expired code. Use the latest code for this request.",
  throttled: "Too many requests. Wait before sending another code.",
  mfa: "This number is used for two-step verification. Set up a different factor in Login & security before removing it.",
};
const purposes = {
  change: "change your account phone", request: "request a phone release",
  release: "remove your phone and allow a new verification", lost: "report your phone lost",
  dispute: "dispute a phone release", cancel: "withdraw your phone request",
};
type Step = "check" | "throttle" | "issue" | "verify" | "list" | "arm";
async function access(user: KingUser) {
  const [auth, token] = await Promise.all([getSupabaseAuthUser(), getAccessTokenFromRequest()]);
  if (!auth || !token || auth.id !== user.auth_user_id || !auth.email_confirmed_at || !auth.email) throw Error(expired);
  // getSupabaseAuthUser validates this request's token and app admission. The
  // database independently rechecks the associated provider session on commit.
  const { sub, session_id: sid } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
  if (!sid || sub !== auth.id) throw Error(expired);
  const service = abuseServiceClient();
  const step = async (op: Step, phone: string | null, purpose: keyof typeof purposes = "change",
      id?: string, code?: string, requestId?: string) => {
    const digest = code && id ? createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!)
      .update(JSON.stringify(["phone-access-v1", auth.id, sid, purpose, id, code])).digest("hex") : null;
    const { data, error } = await service.rpc("phone_access_step", {
      p_actor: auth.id, p_sid: sid, p_op: op, p_purpose: purpose, p_phone: phone,
      p_id: id ?? null, p_digest: digest, p_request: requestId ?? null,
    });
    if (error || !data) return { error: unavailable };
    if (data.error) return { error: messages[data.error] ?? unavailable };
    if (op !== "list" && data.ok !== true) return { error: unavailable };
    return { error: null, requests: data.requests, phone: data.phone, canReportLost: data.canReportLost === true };
  };
  return { auth, email: auth.email, step };
}

export async function phoneChangeAuthorized(user: KingUser, phone: string | null) {
  const { auth, step } = await access(user);
  if (phone && auth.phone_confirmed_at && normalizePhoneForIdentity(auth.phone) === phone) return true;
  return !(await step("check", phone)).error;
}

export async function preparePhoneOtp(user: KingUser, phone: string, op: "arm" | "throttle") {
  return (await access(user)).step(op, phone);
}

async function unlinkPhone(authId: string, phone: string) {
  const client = await createAuthenticatedSupabaseAuthSessionServerClient();
  if (!client) return expired;
  const before = await client.auth.getUser();
  const user = before.data.user;
  const identity = user?.identities?.find(item => item.provider === "phone");
  if (!user || user.id !== authId || !identity || !user.email_confirmed_at ||
      !user.identities?.some(item => item.provider !== "phone") ||
      normalizePhoneForIdentity(user.phone) !== phone) return manual;
  // Only the signed-in holder can unlink their own identity through Auth.
  // Never erase an Auth row or set a synthetic replacement number.
  await client.auth.unlinkIdentity(identity);
  const after = await client.auth.getUser();
  if (after.error || after.data.user.id !== authId) return "Check your phone in Settings before trying again.";
  if (after.data.user.phone || after.data.user.phone_confirmed_at) {
    return "Your phone is still attached. Replace it with another verified number or contact support.";
  }
  return null;
}

export async function removeAccountPhone(user: KingUser) {
  const { auth, step } = await access(user);
  const previous = normalizePhoneForIdentity(auth.phone);
  if (!previous || !auth.phone_confirmed_at) return (await step("check", null)).error;
  if (!canUnlinkPhone) return unlinkUnavailable;
  const armed = await step("arm", null);
  return armed.error ?? await unlinkPhone(auth.id, previous);
}

export async function handlePhoneSecurity(user: KingUser, input: PhoneSecurityInput): Promise<PhoneSecurityResult> {
  const { auth, email, step } = await access(user);
  if (input.command === "list") return step("list", null);
  const purpose = input.purpose ?? "change";
  if (!Object.hasOwn(purposes, purpose) || typeof input.phone !== "string") return { error: expired };
  if (!canUnlinkPhone && (purpose === "request" || purpose === "release" ||
      (purpose === "change" && !input.phone.trim() && auth.phone_confirmed_at))) {
    return { error: unlinkUnavailable };
  }
  const phone = normalizeAccountPhone(input.phone);
  if ((input.phone.trim() && !phone) || (purpose === "request" && !phone)) return { error: "Enter a valid phone number." };
  const isSms = purpose === "request";
  const requestId = input.requestId;
  if (["release","dispute","cancel"].includes(purpose) && !requestId) return { error: expired };
  if (input.code !== undefined) {
    if (!input.challenge || !/^[0-9]{6}$/.test(input.code.trim())) return { error: "Enter the six-digit code." };
    const checked = await step("verify", phone, purpose, input.challenge, input.code.trim(), requestId);
    if (checked.error) return checked;
    if (purpose === "release") {
      const previous = normalizePhoneForIdentity(auth.phone);
      if (!previous) return { error: expired };
      const error = await unlinkPhone(auth.id, previous);
      if (error) return { error };
    }
    return { error: null, verified: true };
  }
  await assertAbuseRequest("recovery", email);
  if (isSms ? !await systemSmsReady("authSms") : !await isEmailProviderConfigured()) return { error: unavailable };
  const challenge = randomUUID();
  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const result = await step("issue", phone, purpose, challenge, code, requestId);
  if (result.error) return result;
  const message = "Reylumi code " + code + " to " + purposes[purpose] + ". Expires in 10 minutes. Never share this code.";
  const sent = isSms ? Boolean(await sendSystemSms("authSms", phone!, message))
    : (await sendEmail({ to: email, subject: "Verify your Reylumi phone request", text: message, html: "<p>" + message + "</p>" })).status === "sent";
  return sent ? { error: null, sent: true, challenge } : { error: "Delivery was not confirmed. Wait a minute and try again." };
}
