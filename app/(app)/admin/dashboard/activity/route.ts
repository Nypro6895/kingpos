import { NextResponse } from "next/server";
import { getCurrentPlatformAdminContext } from "@/lib/platform-admin/auth";
import { searchPlatformAdminAuditLogs } from "@/lib/platform-admin/audit";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";

const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    const admin = await getCurrentPlatformAdminContext();
    if (!admin || ![P.access, P.dashboardRead, P.auditRead].every(p => admin.permissions.includes(p))) {
      return NextResponse.json({ error: "Access denied." }, { status: 403, headers });
    }
    const { items } = await searchPlatformAdminAuditLogs({ pageSize: "8" });
    // Exclude RPC metadata, request IDs and fields the preview doesn't render.
    const recent = items.slice(0, 8).map(({ id, created_at, actor, action, reason, target_type, target_id, before_data, after_data }) => ({
      id, created_at, action, reason, target_type, target_id, before_data, after_data,
      actor: actor && { id: admin.permissions.includes(P.usersRead) ? actor.id : null, display_name: actor.display_name },
    }));
    return NextResponse.json({ items: recent }, { headers });
  } catch {
    return NextResponse.json({ error: "Recent admin activity is unavailable." }, { status: 503, headers });
  }
}
