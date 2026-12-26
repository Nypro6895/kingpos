import { canReadTraffic, trafficQuery, type TrafficReport } from "@/lib/admin-traffic";
import { getVerifiedPlatformAdminContext } from "@/lib/platform-admin/auth";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store" };
const unavailable = () => Response.json({ error: "Traffic is temporarily unavailable." }, { status: 503, headers });
const denied = () => Response.json({ error: "Access denied." }, { status: 403, headers });

export async function GET(request: Request) {
  try {
    if (!canReadTraffic(await getVerifiedPlatformAdminContext())) return denied();
    const query = trafficQuery(new URL(request.url).searchParams);
    if (!query) return Response.json({ error: "Invalid period." }, { status: 400, headers });
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return denied();
    const { data, error } = await client.rpc("read_platform_traffic", {
      p_period: query.period, p_offset: query.offset,
    }).abortSignal(request.signal);
    if (error?.code === "42501") return denied();
    if (error?.code === "22023") return Response.json({ error: "Period outside retention." }, { status: 400, headers });
    if (error || !data) return unavailable();
    const report = data as TrafficReport;
    if (report.period !== query.period || report.offset !== query.offset || !Array.isArray(report.buckets)) return unavailable();
    return Response.json({ report, collecting: process.env.REYLUMI_TRAFFIC_ENABLED === "1" }, { headers });
  } catch {
    return unavailable();
  }
}
