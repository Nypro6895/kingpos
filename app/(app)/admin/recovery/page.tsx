import { withExperiencePage } from "@/components/experience-page";
import { RecoveryBackOfficePanel } from "@/app/settings/recovery-back-office/recovery-back-office-panel";
import {
  AdminPageHeader,
  AdminSection,
  SecondaryLink,
} from "@/app/(app)/admin/_components/admin-ui";
import { loginHrefForReturnPath } from "@/lib/auth-routing";
import { loadRecoveryBackOfficeOverview } from "@/lib/account-security-backoffice";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS } from "@/lib/platform-admin/permissions";
import { notFound, redirect } from "next/navigation";
import { callPlatformAdminRpc } from "@/lib/platform-admin/rpc";

async function AdminRecoveryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin=await requirePlatformAdmin(PLATFORM_ADMIN_PERMISSIONS.recoveryRead, {
    loginNextPath: "/admin/recovery",
  });

  const params = await searchParams;
  const requestId = typeof params.case === "string" ? params.case : undefined;
  if (requestId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) notFound();
  const overview = await loadRecoveryBackOfficeOverview(requestId);
  const orphanReviews=admin.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.recoveryManage)&&admin.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.usersReadSensitive)
    ? await callPlatformAdminRpc<Array<{id:string;since:string}>>("admin_phone_orphan_reviews").catch(()=>null) : [];

  if (!overview) {
    redirect(loginHrefForReturnPath("/admin/recovery"));
  }

  if (!overview.authorized) {
    return (
      <div className="settings-style settings-style-page"><>
        <AdminPageHeader eyebrow="Recovery" title="Recovery Back Office">
          Account recovery queue and emergency account security review.
        </AdminPageHeader>
        <AdminSection title="Access Restricted">
          <div className="rounded-lg border border-zinc-200 bg-white p-4 text-sm leading-6 text-zinc-600">
            {overview.reason}
          </div>
        </AdminSection>
      </></div>
    );
  }

  return (
    <div className="settings-style settings-style-page"><>
      <AdminPageHeader
        actions={
          requestId ? <SecondaryLink href="/admin/recovery">View all recovery cases</SecondaryLink> : <SecondaryLink href="/settings/recovery-back-office">Settings view</SecondaryLink>
        }
        eyebrow="Recovery"
        title="Recovery Back Office"
      >
        Review account recovery cases, inspect login security context, secure
        sessions, and record support decisions.
      </AdminPageHeader>
      <div className="mt-6">
        <RecoveryBackOfficePanel overview={overview} />
      </div>
      {admin.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.recoveryManage)&&admin.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.usersReadSensitive)&&<AdminSection title="Phone protections requiring manual identification">
        <p className="text-sm leading-6">An erased or unidentified owner cannot be replaced by a new holder of the number. These protections remain active. Identify the original owner through the existing support case workflow before any separately reviewed action. This queue exposes no phone number or former account identity.</p>
        {orphanReviews===null?<p role="status" className="mt-3 text-sm">Manual phone review queue is unavailable. Retry after the admin data service is updated.</p>:orphanReviews.length?<ul className="mt-3 grid gap-2 text-sm">{orphanReviews.map(review=><li key={review.id} className="break-words rounded-lg border border-zinc-200 p-3">Review {review.id} · Flagged {new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeZone:"America/Chicago"}).format(new Date(review.since))}</li>)}</ul>:<p className="mt-3 text-sm text-zinc-600">No unidentified phone protections are awaiting review.</p>}
      </AdminSection>}
    </></div>
  );
}

export default withExperiencePage(AdminRecoveryPage, { admin: true });
