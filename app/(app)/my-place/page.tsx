import { withExperiencePage } from "@/components/experience-page";
import { listMyOwnerTransferInvites } from "@/lib/owner-transfer";
import { MyPlaceProgressiveClient } from "@/app/my-place/my-place-client";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { getPlaceRequests } from "@/app/my-place/actions";
import { inspectProfilePhoneClaim } from "@/lib/customer-identity-claims";
import { redirect } from "next/navigation";
import { staffLinkCodeTarget } from "@/app/my-place/staff-link-code-route";
import { staffLinkCodeHref } from "@/lib/staff-settings-navigation";

type MyPlacePageProps = {
  searchParams?: Promise<{
    error?: string;
    staff?: string | string[];
  }>;
};

async function MyPlacePage({ searchParams }: MyPlacePageProps) {
  const [resolvedSearchParams, context] = await Promise.all([
    searchParams ?? Promise.resolve({ error: undefined, staff: undefined }),
    getCurrentBusinessContext(),
  ]);

  if (!context.user) {
    const target = staffLinkCodeTarget(resolvedSearchParams.staff);
    redirect(target ? `/login?next=${encodeURIComponent(staffLinkCodeHref(target))}` : "/login?next=/my-place");
  }

  // Context already contains the admitted workspaces. These independent reads
  // belong to their profile/request fragments, not the workspace list.
  const requests = getPlaceRequests().catch(() => ({ ok: false as const, message: "Requests could not be loaded. Please retry." }));
  const phoneVerified = context.user.phone
    ? inspectProfilePhoneClaim(context.user.phone)
      .then(claim => claim.ok ? claim.data.verifiedByCurrentUser : null)
      .catch(() => null)
    : Promise.resolve(false);
  const invitations = listMyOwnerTransferInvites()
      .then((invites) => ({ invites, error: undefined }))
      .catch(() => {
        console.error("My Place owner invitations could not be loaded.");
        return { invites: [], error: "Owner invitations could not be loaded. Please retry." };
      });

  return (
    <MyPlaceProgressiveClient
      key={context.user.id}
      currentWorkspace={context.currentWorkspace}
      user={context.user}
      phoneVerified={phoneVerified}
      error={resolvedSearchParams.error}
      requests={requests}
      invitations={invitations}
      salons={[
        ...context.availableManageSalons,
        ...context.availableStaffSalons,
      ]}
      workspaceOptions={context.workspaceOptions}
    />
  );
}

export default withExperiencePage(MyPlacePage);
