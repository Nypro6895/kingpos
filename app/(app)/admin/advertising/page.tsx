import { withExperiencePage } from "@/components/experience-page";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS } from "@/lib/platform-admin/permissions";
import {
  getCampaigns,
  getAdvertisingLimits,
  getAdvertisingReport,
} from "@/lib/explore-advertising";
import { CampaignManager } from "./campaign-manager";
async function AdvertisingPage() {
  const actor = await requirePlatformAdmin(PLATFORM_ADMIN_PERMISSIONS.advertisingManage);
  const [campaigns, limits, report] = await Promise.allSettled([
    getCampaigns(), getAdvertisingLimits(), getAdvertisingReport(),
  ]);
  return (
    <>
    <CampaignManager
      canReviewSalonAds={actor.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.advertisingReview)}
      initialCampaigns={campaigns.status === "fulfilled" ? campaigns.value : []}
      error={campaigns.status === "rejected" ? "Campaigns could not load." : ""}
      report={report.status === "fulfilled" ? report.value : null}
      limits={limits.status === "fulfilled" ? limits.value : null}
    />
    </>
  );
}

export default withExperiencePage(AdvertisingPage, { admin: true });