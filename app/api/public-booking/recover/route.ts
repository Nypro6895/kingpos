import { assertAbuseRequest, abuseServiceClient, getAbuseErrorResponse } from "@/lib/abuse-server";
import { normalizePhoneForIdentity } from "@/lib/phone-normalization";
import { isSameOriginMutation } from "@/lib/request-origin";

const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return Response.json({ ok: false, message: "Invalid request." }, { status: 403, headers });
  try {
    const raw = await request.text();
    if (raw.length > 2048) throw new SyntaxError();
    const input = JSON.parse(raw);
    if (!input || typeof input !== "object" || !["email", "sms"].includes(input.channel) || typeof input.contact !== "string" || input.contact.length > 320 ||
      typeof input.requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.requestId)) throw new SyntaxError();
    const contact = input.channel === "email" ? input.contact.trim().toLowerCase() : normalizePhoneForIdentity(input.contact);
    if (!contact || (input.channel === "email" ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) : !/^\+[1-9]\d{9,14}$/.test(contact))) throw new SyntaxError();
    await assertAbuseRequest("recovery", contact);
    const { error } = await abuseServiceClient().rpc("request_booking_manage_links", { p_channel: input.channel, p_contact: contact, p_request: input.requestId });
    if (error) return Response.json({ ok: false, message: "Your request could not be saved. Please try again." }, { status: 503, headers });
    return Response.json({ ok: true, message: "If these details match an upcoming appointment, a link will arrive shortly. Check spam, or contact the salon if it doesn't arrive." }, { headers });
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ ok: false, message: "Enter the email or phone number used to book." }, { status: 400, headers });
    const result = getAbuseErrorResponse(error);
    return Response.json({ ok: false, message: result.error, challengeRequired: result.challengeRequired }, { status: result.status, headers });
  }
}
