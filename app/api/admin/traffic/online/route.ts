import { canReadTraffic, trafficSources } from "@/lib/admin-traffic";
import { getVerifiedPlatformAdminContext } from "@/lib/platform-admin/auth";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
const denied = () => Response.json({ error: "Access denied." }, { status: 403, headers });
const invalid = () => Response.json({ error: "Invalid page." }, { status: 400, headers });
const unavailable = () => Response.json({ error: "Online members are unavailable." }, { status: 503, headers });
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

// Only send public profile IDs and the fields shown in the open panel.
// Reject stale rows and never forward undocumented fields from the database.
function onlineMember(row: Record<string, unknown>, now: number) {
  const { id, name, channel, location, seenAt } = row;
  const seen = typeof seenAt === "string" ? Date.parse(seenAt) : NaN;
  if (typeof id !== "string" || !uuid.test(id) || typeof name !== "string" || !name.trim() ||
      typeof channel !== "string" || !Object.hasOwn(trafficSources, channel) || typeof location !== "string" ||
      !Number.isFinite(seen) || seen > now || seen <= now - 300_000) throw Error("Invalid presence");
  return { id, name, channel, location, seenAt };
}

export async function GET(request: Request) {
  try {
    const actor = await getVerifiedPlatformAdminContext();
    if (!canReadTraffic(actor) || !actor?.permissions.includes(P.usersRead) ||
        process.env.REYLUMI_TRAFFIC_ENABLED !== "1") return denied();
    const params = new URL(request.url).searchParams;
    const offset = params.get("offset") ?? "0";
    if (params.size > 1 || (params.size && !params.has("offset")) ||
        !/^(0|[1-9]\d{0,6})$/.test(offset) || Number(offset) > 1_000_000 || Number(offset) % 50) return invalid();
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return denied();
    const { data, error } = await client.rpc("read_platform_traffic_online", {
      p_offset: Number(offset),
    }).abortSignal(request.signal);
    if (error?.code === "42501") return denied();
    if (error?.code === "22023") return invalid();
    if (error || !data || !Array.isArray(data.items) || data.items.length > 50 ||
        !Number.isSafeInteger(data.total) || data.total < data.items.length ||
        typeof data.asOf !== "string" || !Number.isFinite(Date.parse(data.asOf))) return unavailable();
    const now = Date.parse(data.asOf);
    const items = data.items.map((row: Record<string, unknown>) => onlineMember(row, now));
    return Response.json({ asOf: data.asOf, total: data.total, items }, { headers });
  } catch {
    return unavailable();
  }
}
