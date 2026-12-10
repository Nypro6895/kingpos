import { withExperiencePage } from "@/components/experience-page";
import { redirect } from "next/navigation";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { RewardWallet } from "@/components/rewardlumi/reward-workspaces";
async function Page({searchParams}: {searchParams: Promise<{from?: string;salon?:string;ledger?:string}>}) {
  const {from,salon,ledger} = await searchParams;
  const target=new URLSearchParams();if(salon)target.set("salon",salon);if(ledger)target.set("ledger",ledger);
  const context = await getCurrentBusinessContext();
  if (!context.user) redirect("/login");
  return <RewardWallet key={context.user.id} viewerId={context.user.id} anchorPath={target.size?`/rewards?${target}`:undefined} backHref={from === "beauty" ? "/beauty" : "/more"} />;
}

export default withExperiencePage(Page);
