import "server-only";
import { createClient } from "@supabase/supabase-js";
import {bookSmsConfig} from '@/lib/booksms';
import { normalizePhoneForIdentity } from "@/lib/phone-normalization";
import { smsSegments } from "@/lib/sms-segments";
import { bookingMessageBody } from "@/lib/booking-message-body";
import { getNotificationEmailConfig, sendSupportEmail } from "@/lib/support-email";
import { sendSmtp } from "@/lib/smtp-mail";
import { deliverClaimedMessages } from "./deliver-claimed-messages";

type Message = { id: string; channel: "email" | "sms"; recipient: string; message: string; salon_id: string; event_key: string };
export type BookingMessageResult = { state: "accepted" | "failed" | "unknown" | "unconfigured"; detail?: string; provider_id?: string };
const env = (...names: string[]) => names.map(name => process.env[name]?.trim()).find(Boolean);

export async function bookingMessageReadiness() {

  return {
    email: Boolean(await getNotificationEmailConfig() || (env("RESEND_API_KEY") && env("BOOKING_EMAIL_FROM", "RESEND_FROM_EMAIL", "STAFF_INVITE_EMAIL_FROM"))),
    sms: true, // Database entitlement gates each salon; plugin credentials are checked before sending.
  };
}

export async function sendBookingMessage(message: Message): Promise<BookingMessageResult> {
  if (!(await bookingMessageReadiness())[message.channel]) return { state: "unconfigured", detail: "Connect a messaging provider to send booking updates." };
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return { state: "unconfigured", detail: "Appointment updates are temporarily unavailable." };
    const messageClient = createClient(url, key, {auth:{persistSession:false,autoRefreshToken:false}});
    const link = await messageClient.rpc("booking_message_manage_path", {p_message_id: message.id});
    if (link.error || typeof link.data !== "string") return {state:"failed",detail:"Appointment details changed or the link is unavailable. Please review before retrying."};
    const messageText = bookingMessageBody(message.message, link.data);
    let response: Response;
    if (message.channel === "email") {
      const shared = await getNotificationEmailConfig();
      if (shared) {
        const result = shared.provider === "smtp" && shared.smtp
          ? await sendSmtp(shared.smtp, { from: shared.from, to: message.recipient, replyTo: shared.replyTo || shared.from, subject: "Appointment update", text: messageText, messageId: `<booking-${message.id}@${shared.from.split("@")[1]}>` })
          : await sendSupportEmail(shared, { id: `booking-${message.id}`, to: message.recipient, name: "there", subject: "Appointment update", body: messageText });
        return { state: result.status === "sent" ? "accepted" : result.status, provider_id: result.providerId, detail: result.reason };
      }
      response = await fetch("https://api.resend.com/emails", {
        method: "POST", signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json", "Idempotency-Key": `booking-${message.id}` },
        body: JSON.stringify({ from: env("BOOKING_EMAIL_FROM", "RESEND_FROM_EMAIL", "STAFF_INVITE_EMAIL_FROM"), to: message.recipient, subject: "Appointment update", text: messageText }),
      });
    } else {
      const phone = normalizePhoneForIdentity(message.recipient);
      if (!phone || !/^\+[1-9]\d{7,14}$/.test(phone)) return { state: "failed", detail: "SMS requires a phone number with country code, for example +1." };
      const config=await bookSmsConfig(message.salon_id);
      if(!config) return {state:'unconfigured',detail:'Activate and configure BookSMS in Market.'};
      if(!config.enabled) return {state:'unconfigured'};
      const smsClient=messageClient;
      const {data:reserved,error:reserveError}=await smsClient.rpc('booksms_reserve_send',{p_salon:message.salon_id,p_reminder:message.event_key.startsWith('reminder:'),p_reference:message.id,p_segments:smsSegments(messageText)});
      if(reserveError || reserved!==true) return {state:'unconfigured',detail:'BookSMS access, message policy or SMS allowance is unavailable.'};
      // Configuration and quota checks can race a phone release or a contact
      // correction. Re-read the capability after those waits, before Twilio.
      // A failed lookup here is a definite non-send, never an uncertain send.
      let current = false;
      try {
        const latest = await smsClient.rpc("booking_message_manage_path", { p_message_id: message.id });
        current = !latest.error && latest.data === link.data;
      } catch { /* A failed authority check must not deliver a private link. */ }
      if (!current) {
        let released = false;
        try {
          const result = await smsClient.rpc("booksms_release_send", { p_salon: message.salon_id, p_reference: message.id });
          released = !result.error && result.data === true;
        } catch { /* The worker must retain the original reservation for review. */ }
        return { state: "failed", detail: released
          ? "Appointment delivery could not be verified. Check the saved contact before retrying."
          : "SMS was not sent. Review the original SMS allowance reservation." };
      }
      const sid = config.accountSid;
      const token = config.authToken;
      const service = config.messagingServiceSid;
      const body = new URLSearchParams({ To: phone, Body: messageText });
      if (service) body.set("MessagingServiceSid", service); else body.set("From", config.from);
      response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: "POST", signal: AbortSignal.timeout(15000), body,
        headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
      });
      // A definite provider rejection cannot deliver this message. Return its
      // original reservation once. Unknown outcomes keep the reservation and
      // outbox lock for review, so a retry cannot create another send or credit.
      if(!response.ok && response.status<500) {
        const {error:releaseError}=await smsClient.rpc('booksms_release_send',{p_salon:message.salon_id,p_reference:message.id});
        if(releaseError) return {state:'failed',detail:`Provider returned HTTP ${response.status}. SMS allowance reconciliation is pending.`};
      }
    }
    if (!response.ok) return { state: response.status >= 500 ? "unknown" : "failed", detail: `Provider returned HTTP ${response.status}.` };
    const payload = await response.json() as { id?: string; sid?: string };
    return { state: "accepted", provider_id: payload.id ?? payload.sid };
  } catch {
    return { state: "unknown", detail: "Provider response was not received. Verify delivery before retrying." };
  }
}

export async function dispatchBookingMessages() {
  if (process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH === "1" || process.env.REYLUMI_DISABLE_BACKGROUND_DISPATCH === "1") return { configured: false, disabled: true, processed: 0 };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { configured: false, processed: 0 };
  const readiness = await bookingMessageReadiness();
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const reservation = crypto.randomUUID();
  const reserve = (limit: number, recovery: boolean) => client.rpc("reserve_booking_deliveries", {
    p_reservation: reservation, p_limit: limit, p_email_ready: readiness.email, p_sms_ready: readiness.sms, p_recovery: recovery,
  });
  const { data, error } = await reserve(20, false);
  if (error) throw new Error("Unable to claim booking notifications.");
  const deliver = async (messages: Message[]) => {
    await deliverClaimedMessages(messages, message => message.channel === "sms"
      ? "sms:" + (normalizePhoneForIdentity(message.recipient) || message.recipient)
      : "email:" + message.recipient.trim().toLowerCase(), async message => {
      const started = await client.rpc("begin_booking_delivery", { p_message_id: message.id, p_reservation: reservation });
      if (started.error || started.data !== true) throw new Error("Unable to start the reserved booking notification.");
      const result = await sendBookingMessage(message);
      const update = await client.from("booking_message_outbox").update({ ...result, updated_at: new Date().toISOString() })
        .eq("id", message.id).eq("state", "sending").is("dispatch_reservation", null).select("id").single();
      if (update.error) throw new Error("Unable to save notification outcome; send remains locked for review.");
    });
  };
  const messages = (data ?? []) as Message[];
  // Finish the original claim before attempting an independent recovery queue.
  // Its failure must not strand unsent ordinary confirmations as uncertain.
  await deliver(messages);
  let recovered = 0;
  if (messages.length < 20) {
    const recovery = await reserve(20 - messages.length, true);
    if (recovery.error) throw new Error("Unable to claim requested booking links.");
    const requested = (recovery.data ?? []) as Message[];
    await deliver(requested);
    recovered = requested.length;
  }
  return { configured: true, processed: messages.length + recovered };
}
