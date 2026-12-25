import Link from "next/link";
import { withExperiencePage } from "@/components/experience-page";
import { forumRpc } from "@/lib/forum/server";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS } from "@/lib/platform-admin/permissions";
import type { ForumReport } from "@/types/forum";
import { AdminPageHeader } from "../_components/admin-ui";

async function pendingReports() {
  try {
    // The moderator RPC returns only the 50 newest unresolved reports.
    const reports = await forumRpc<ForumReport[]>("forum_read", { mode: "reports" });
    if (!Array.isArray(reports)) return null;
    return reports.length >= 50 ? "50+" : String(reports.length);
  } catch {
    return null;
  }
}

async function AdminForumPage() {
  const actor = await requirePlatformAdmin(PLATFORM_ADMIN_PERMISSIONS.forumModerate);
  const count = await pendingReports();
  return <>
    <AdminPageHeader eyebrow="Review & safety" title="Owner forum">
      Review reports and moderate discussions. Forum restrictions leave salon, POS and account access unchanged.
    </AdminPageHeader>
    <section className="mt-4 max-w-2xl">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white p-4">
        {count === null ? <p role="status">Pending report count unavailable.</p> :
          <p className="text-sm">Pending reports <strong className="ml-1 tabular-nums">{count}</strong></p>}
        <Link className="dashboard-button dashboard-button-primary" href="/forum?view=manage">Open forum moderation</Link>
      </div>
      <p className="mt-4 text-sm text-zinc-600">Manage moderator access in Admin team. Platform owners and operations admins can also manage forum sections.</p>
      {actor.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.teamRead) &&
        <Link className="admin-touch-link dashboard-link" href="/admin/team">View platform team</Link>}
    </section>
  </>;
}

export default withExperiencePage(AdminForumPage, { admin: true });
