import Link from "next/link";
import { withExperiencePage } from "@/components/experience-page";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS } from "@/lib/platform-admin/permissions";

async function AdminForumPage() {
  const actor = await requirePlatformAdmin(PLATFORM_ADMIN_PERMISSIONS.forumModerate);
  return <section className="mx-auto max-w-2xl space-y-5 py-8"><h1 className="text-2xl font-semibold">Owner forum</h1><p>Moderate discussions, review reports and restrict forum participation directly in the forum. Forum restrictions do not suspend salon, POS or account access.</p><Link className="dashboard-button dashboard-button-primary" href="/forum?view=manage">Open forum moderation</Link><p>Moderators are assigned and revoked through the existing Platform Admin Team. Active Moderators can moderate content and restrict participation; Platform Owners and Operations Admins can also manage sections.</p>{actor.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.teamRead) && <Link className="admin-touch-link dashboard-link" href="/admin/team">View platform team</Link>}</section>;
}
export default withExperiencePage(AdminForumPage, { admin: true });
