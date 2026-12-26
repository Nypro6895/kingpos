import { getCurrentBusinessContext } from "@/lib/current-context";
import { isActiveOwnerWorkspace } from "@/lib/active-owner-workspace";
import { MarketTargetAccessNotice } from "@/components/market-target-access-notice";
import { redirect } from "next/navigation";
import { ManageGiftCards } from "@/components/gift-card/manage-gift-cards";
import { getCurrentSalonPosSettings } from "@/lib/pos-settings";
import { withExperiencePage } from "@/components/experience-page";
async function GiftCardsManagePage() {
  const context = await getCurrentBusinessContext();
  if (!context.user) redirect("/login?next=/gift-cards/manage");
  if (!context.currentSalon || !isActiveOwnerWorkspace(context)) return <MarketTargetAccessNotice />;
  const settings = await getCurrentSalonPosSettings(context);
  return <ManageGiftCards salonName={context.currentSalon.name} salonLogo={settings.salonLogoUrl ?? undefined} />;
}
export default withExperiencePage(GiftCardsManagePage);
