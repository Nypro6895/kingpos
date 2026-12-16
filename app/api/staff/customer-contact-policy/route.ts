import { getStaffPortalIdentity } from "@/lib/staff-portal-identity";
import { getExperienceContext } from "@/lib/experience-context";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const response = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store, max-age=0" } });
  try {
    const query = new URL(request.url).searchParams;
    if ([...query.keys()].some(key => !["salonId", "expectedScope"].includes(key)) || query.getAll("salonId").length !== 1 || query.getAll("expectedScope").length !== 1) return response({ visible: false }, 400);
    const identity = await getStaffPortalIdentity();
    if (!identity.context.user) return response({ visible: false }, 401);
    const salonId = identity.context.currentSalon?.id, scope = getExperienceContext(identity.context).scope;
    if (!identity.staff || !salonId || query.get("salonId") !== salonId || query.get("expectedScope") !== scope) return response({ visible: false }, 403);
    const client = await createAuthenticatedSupabaseServerClient();
    if (!client) return response({ visible: false }, 503);
    const { data, error } = await client.rpc("salon_staff_customer_contacts", { p_salon: salonId });
    if (error || typeof data?.visible !== "boolean" || !Number.isSafeInteger(data?.revision)) return response({ visible: false }, 503);
    return response({ salonId, scope, visible: data.visible, revision: data.revision });
  } catch { return response({ visible: false }, 503); }
}
