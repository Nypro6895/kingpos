import { withExperiencePage } from "@/components/experience-page";
import { Suspense } from "react";
import { WorkspaceText } from "@/components/workspace-language";
import { ServicesLoading } from "@/app/services/services-manager";
import { ServicesCatalogPilot } from "@/app/services/services-catalog-pilot";
import { servicesCatalogPilotEnabled } from "@/lib/services-catalog-pilot-flag";
import { getExperienceContext } from "@/lib/experience-context";
import "@/app/services/services.css";
import { hasPermission } from "@/lib/permissions";
import { requireSalonManagePageContext } from "@/lib/route-context-guards";
import { SERVICE_PERMISSIONS } from "@/lib/services";
import { redirect } from "next/navigation";
import { servicesSettingsEntry } from "@/lib/settings-entry";

type ServicesPageProps = {
  searchParams: Promise<{
    service?: string | string[];
    live?: string | string[];
  }>;
};

function stringParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function ServicesContent({ searchParams }: ServicesPageProps) {
  const params = await searchParams;
  const serviceId = stringParam(params.service);
  const qs = new URLSearchParams();
  if (serviceId) qs.set("service", serviceId);
  if (stringParam(params.live) === "1") qs.set("live", "1");
  const context = await requireSalonManagePageContext(qs.size ? `/services?${qs}` : "/services");
  const canViewServices = await hasPermission(
    SERVICE_PERMISSIONS.view,
    context,
  );

  if (!canViewServices) {
    return (
      <main className="services-page">
        <div className="services-page__frame services-page__empty">
          <WorkspaceText text="You do not have permission to view services." />
        </div>
      </main>
    );
  }

  if (servicesCatalogPilotEnabled() && !serviceId && stringParam(params.live) !== "1") {
    return <ServicesCatalogPilot scope={getExperienceContext(context).scope} serviceId={null} salonId={context.currentSalon.id} />;
  }

  redirect(servicesSettingsEntry(context.currentSalon.id, serviceId));
}

function ServicesPage(props: ServicesPageProps) {
  return <Suspense fallback={<ServicesLoading />}><ServicesContent {...props} /></Suspense>;
}
export default withExperiencePage(ServicesPage, { pendingFallback: <ServicesLoading /> });
