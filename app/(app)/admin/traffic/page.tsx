import { notFound } from "next/navigation";
import { withExperiencePage } from "@/components/experience-page";
import { canReadTraffic } from "@/lib/admin-traffic";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";
import { TrafficDashboard } from "./traffic-dashboard";

// Resolve the owner session on every navigation before revealing this view.
// Neither the role nor the current traffic report belongs in a prefetched shell.
export const instant = false;

async function TrafficPage() {
  const actor = await requirePlatformAdmin(P.dashboardRead, { loginNextPath: "/admin/traffic" });
  if (!canReadTraffic(actor)) notFound();
  return <TrafficDashboard canViewMembers={actor.permissions.includes(P.usersRead)} />;
}

export default withExperiencePage(TrafficPage, { admin: true });
