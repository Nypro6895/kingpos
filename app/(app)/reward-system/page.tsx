import { withExperiencePage } from "@/components/experience-page";
import { marketPluginContext } from "@/lib/market-plugins";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { isActiveOwnerWorkspace } from "@/lib/active-owner-workspace";
import { MarketTargetAccessNotice } from "@/components/market-target-access-notice";
import { redirect } from "next/navigation";
import { RewardOwner } from "@/components/rewardlumi/reward-workspaces";
async function Page() {
  const context = await getCurrentBusinessContext();
  if (!context.user) redirect("/login?next=/reward-system");
  if (!isActiveOwnerWorkspace(context)) return <MarketTargetAccessNotice />;
  await marketPluginContext();
  return <RewardOwner />;
}

export default withExperiencePage(Page);
