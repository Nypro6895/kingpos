import { NextRequest, NextResponse } from "next/server";
import { getCurrentPlatformAdminContext } from "@/lib/platform-admin/auth";
import { searchPlatformAdminUsers } from "@/lib/platform-admin/users";
import { searchPlatformAdminBusinesses } from "@/lib/platform-admin/businesses";
import { getBusinessWorkspace } from "@/lib/platform-admin/business-workspace";
import { getSupportThread, listSupportInbox } from "@/lib/platform-admin/inbox";
import { PLATFORM_ADMIN_PERMISSIONS } from "@/lib/platform-admin/permissions";

export async function GET(request: NextRequest) {
  const context = await getCurrentPlatformAdminContext();
  const kind = request.nextUrl.searchParams.get("kind");
  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (kind === "support") {
    const headers = { "Cache-Control": "private, no-store" };
    const p = PLATFORM_ADMIN_PERMISSIONS;
    if (![p.access, p.inboxRead, p.inboxManage, p.recoveryManage, p.usersReadSensitive].every(key => context?.permissions.includes(key))) {
      return NextResponse.json({ error: "Access denied" }, { status: 403, headers });
    }
    if (q.length < 2 || q.length > 100) return NextResponse.json({ items: [] }, { headers });
    try {
      const conversations = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)
        ? [(await getSupportThread(q)).thread]
        : (await listSupportInbox({ q, pageSize: "10" })).items;
      const items = conversations.map(row => ({
        id: row.id, label: [row.customer_name || "Customer", row.status, "#" + row.id.slice(0, 8)].join(" · "),
      }));
      return NextResponse.json({ items }, { headers });
    } catch {
      return NextResponse.json({ error: "Search unavailable" }, { status: 503, headers });
    }
  }
  const permission = kind === "user" ? PLATFORM_ADMIN_PERMISSIONS.usersRead : kind === "business" ? PLATFORM_ADMIN_PERMISSIONS.businessesRead : kind === "location" ? PLATFORM_ADMIN_PERMISSIONS.locationsRead : null;
  if (!permission || !context?.permissions.includes(permission)) return NextResponse.json({ error: "Access denied" }, { status: 403 });
  if (q.length < 2 || q.length > 100) return NextResponse.json({ items: [] });
  try {
    const items = kind === "user"
      ? (await searchPlatformAdminUsers({ q, pageSize: "10" })).items.map(user => ({ id: user.id, label: `${user.display_name ?? "Unnamed user"}${user.email ? ` · ${user.email}` : ` · ${user.id.slice(0,8)}`}` }))
      : kind === "business" ? (await searchPlatformAdminBusinesses({ q, pageSize: "10" })).items.map(item => ({ id: item.id, label: item.name }))
      : (await getBusinessWorkspace({ q, status: "" })).items.slice(0, 10).map(item => ({
          id: item.id, label: [item.name, item.address_line1, item.city, item.state].filter(Boolean).join(" · "),
        }));
    return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Search unavailable" }, { status: 503 }); }
}
