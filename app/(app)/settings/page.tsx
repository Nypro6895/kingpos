import { withExperiencePage } from "@/components/experience-page";
export const metadata = { title: "Settings | Reylumi" };
import { redirect } from "next/navigation";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { loadSettingsHub } from "@/app/settings/settings-hub-actions";
import { SettingsHubClient } from "@/app/settings/settings-hub-client";
import { LegalFooter } from "@/components/legal-footer";
import { Suspense } from "react";
import { StaffManagementTools } from "@/app/staff/staff-management-workspace";
import { firstStaffParam, getStaffTeamSectionSalonId, staffTeamSettingsHref, type StaffWorkspaceSearchParams } from "@/lib/staff-settings-navigation";
import { loginHrefForReturnPath } from "@/lib/auth-routing";

type SettingsSearchParams = StaffWorkspaceSearchParams & Partial<Record<"section" | "service" | "staffId" | "bookingAccess", string | string[]>>;

async function SettingsPage({searchParams}: {searchParams:Promise<SettingsSearchParams>}) {
 const params=await searchParams;
 const section=firstStaffParam(params.section);
 const context=await getCurrentBusinessContext();
 if(!context.user){
  const intent=new URLSearchParams();
  for(const key of ["section","service","staff","staffId","add","setup","bookingAccess"] as const){
   const value=firstStaffParam(params[key]);
   if(value)intent.set(key,value);
  }
  redirect(loginHrefForReturnPath(intent.size ? `/settings?${intent}` : "/settings"));
 }
 const index=await loadSettingsHub();
 if(section==="staff" || section==="staff-team"){
  const available=index.managed.filter(salon=>salon.owner||salon.permissions["staff.view"]);
  const target=index.activeWorkspace
   ? available.find(salon=>index.activeWorkspace?.mode==="manage"&&salon.id===index.activeWorkspace.salonId)
   : index.managed.length===1 ? available[0] : undefined;
  if(target)redirect(staffTeamSettingsHref(target.id,params));
 }
 const staffToolsSalonId=getStaffTeamSectionSalonId(section);
 const requestTools=staffToolsSalonId && index.managed.some(salon=>salon.id===staffToolsSalonId && (salon.owner||salon.permissions["staff.view"]))
  ? <Suspense><StaffManagementTools salonId={staffToolsSalonId} params={params}/></Suspense>
  : undefined;
 const staffSection=Boolean(staffToolsSalonId);
 const query=firstStaffParam(params.q);
 return <><SettingsHubClient user={context.user} createdAtLabel={new Date(context.user.created_at).toLocaleDateString("en-US")} index={index} initialSection={section} initialQuery={staffSection ? undefined : query} initialStaffQuery={staffSection ? query : undefined} initialServiceId={firstStaffParam(params.service)} initialGuidedSetup={firstStaffParam(params.setup)==="1"} initialAddStaff={firstStaffParam(params.add)==="1" || Boolean(firstStaffParam(params.error))} staffToolsSalonId={staffToolsSalonId} requestTools={requestTools}/><LegalFooter className="mt-8 settings-hub-footer" /></>;
}

export default withExperiencePage(SettingsPage);
