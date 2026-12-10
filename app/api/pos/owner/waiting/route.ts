import { NextResponse } from "next/server";
import { isSameOriginMutation } from "@/lib/request-origin";
import { getRequestBusinessContext } from "@/lib/request-business-context";
import { isSalonManageContext } from "@/lib/current-context";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { getCustomerVisitQueueForSalon } from "@/lib/customer-visits";
import { getContextBusinessTimezone } from "@/lib/salon-business-clock";

const responseHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function ownerContext() {
  const context = await getRequestBusinessContext();
  if (!context.user || !context.currentSalon || !isSalonManageContext(context)) return null;
  return { context, salonId: context.currentSalon.id, scope: `owner:${context.currentSalon.id}:${context.user.id}` };
}

export async function GET(request: Request) {
  if (request.headers.get("x-reylumi-auth-unavailable") === "1") return new NextResponse(null, { status: 503, headers: responseHeaders });
  try {
    const owner = await ownerContext();
    if (!owner) return new NextResponse(null, { status: 401, headers: responseHeaders });
    if (new URL(request.url).searchParams.get("ownerScope") !== owner.scope) return new NextResponse(null, { status: 409, headers: responseHeaders });
    const client = await createAuthenticatedSupabaseServerClient();
    if (!client) return new NextResponse(null, { status: 503, headers: responseHeaders });
    const [data, timezone] = await Promise.all([
      getCustomerVisitQueueForSalon({ salonId: owner.salonId, supabase: client, limit: 100 }),
      getContextBusinessTimezone(owner.context),
    ]);
    return NextResponse.json({ ok: true, data, timezone, ownerScope: owner.scope }, { headers: responseHeaders });
  } catch {
    return NextResponse.json({ ok: false, error: "Waiting could not be refreshed. Reconnect and try again." }, { status: 503, headers: responseHeaders });
  }
}

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return new NextResponse(null, { status: 403, headers: responseHeaders });
  try {
    const owner = await ownerContext();
    if (!owner) return new NextResponse(null, { status: 401, headers: responseHeaders });
    const text = await request.text();
    if (text.length > 1000) return new NextResponse(null, { status: 413, headers: responseHeaders });
    let input;
    try { input = JSON.parse(text); } catch { return new NextResponse(null, { status: 400, headers: responseHeaders }); }
    if (input.ownerScope !== owner.scope || !uuid.test(input.visitId ?? "")) return new NextResponse(null, { status: 409, headers: responseHeaders });
    const client = await createAuthenticatedSupabaseServerClient();
    if (!client) return new NextResponse(null, { status: 503, headers: responseHeaders });
    const { data, error } = await client.rpc("prepare_owner_waiting_visit", { p_salon: owner.salonId, p_visit: input.visitId });
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: error.code === "42501" ? 403 : 409, headers: responseHeaders });
    return NextResponse.json({ ok: true, data, ownerScope: owner.scope }, { headers: responseHeaders });
  } catch {
    return NextResponse.json({ ok: false, error: "This waiting customer could not be opened. Reconnect and try again." }, { status: 503, headers: responseHeaders });
  }
}
