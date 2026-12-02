import Link from "next/link";
import { notFound } from "next/navigation";
import { withExperiencePage } from "@/components/experience-page";
import { WorkspaceText } from "@/components/workspace-language";
import { loadMarketPublisher } from "@/lib/market-publisher-server";
import { PublisherProfile } from "@/app/market/publisher-profile";
import styles from "@/app/market/publisher-profile.module.css";
import { resolveMarketTarget } from "@/lib/market-target-context";
import { MarketTargetAccessNotice } from "@/components/market-target-access-notice";
import { marketTargetHref } from "@/lib/market-target-url";

export const metadata = { title: "Market publisher | Reylumi" };
async function PublisherPage({ params, searchParams }: { params: Promise<{ publisherId: string }>; searchParams: Promise<{ salon?: string }> }) {
  const { publisherId } = await params;
  const query = await searchParams;
  const context = query.salon !== undefined ? await resolveMarketTarget(query.salon).catch(() => null) : undefined;
  if (context === null) return <MarketTargetAccessNotice />;
  const salonId = context?.currentSalon?.id;
  let publisher;
  try { publisher = await loadMarketPublisher(publisherId); }
  catch {
    return <main className={styles.page}><Link href={marketTargetHref("/market", salonId)}><WorkspaceText text="← Back to Market" /></Link>
      <h1><WorkspaceText text="Publisher unavailable" /></h1><p><WorkspaceText text="The publisher could not be loaded. Please try again." /></p>
      <a href={marketTargetHref(`/market/publishers/${encodeURIComponent(publisherId)}`, salonId)}><WorkspaceText text="Try again" /></a></main>;
  }
  if (!publisher) notFound();
  return <PublisherProfile publisher={publisher} salonId={salonId} />;
}
export default withExperiencePage(PublisherPage);
