import { withExperiencePage } from "@/components/experience-page";
import { requireSalonManagePageContext } from "@/lib/route-context-guards";
import { firstStaffParam, staffTeamSettingsHref, type StaffWorkspaceSearchParams } from "@/lib/staff-settings-navigation";
import { redirect } from "next/navigation";

async function StaffPage({ searchParams }: { searchParams: Promise<StaffWorkspaceSearchParams> }) {
  const params = await searchParams;
  const id = firstStaffParam(params.staff);
  const intent = new URLSearchParams();
  if (id) intent.set("staff", id);
  if (firstStaffParam(params.add) === "1") intent.set("add", "1");
  const context = await requireSalonManagePageContext(intent.size ? `/staff?${intent}` : "/staff");
  redirect(staffTeamSettingsHref(context.currentSalon.id, params, id && !firstStaffParam(params.invite_token) ? `staff-${id}` : ""));
}

export default withExperiencePage(StaffPage);
