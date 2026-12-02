import {MarketTargetAccessNotice} from "@/components/market-target-access-notice";
import { withExperiencePage } from "@/components/experience-page";
import { resolveMarketTarget } from "@/lib/market-target-context";
import { runInBusinessContext } from "@/lib/scoped-business-context";
import { Suspense } from "react";
import type { Metadata } from "next";
import { getRequestBusinessContext } from "@/lib/request-business-context";
import { getExperienceContext } from "@/lib/experience-context";
import { loadMarketExperienceData } from "@/lib/market-experience-data";
import { createLiveResourceSnapshot } from "@/lib/experience-live-resource-server";
import { MarketExperienceClient } from "@/app/market/market-experience-client";
import { MarketStartupView } from "@/app/market/market-startup-view";
import { marketBrowseFromQuery, type MarketBrowse } from "@/app/market/market-browse";
import { ReadConnectionError, runReadWithDeadline } from "@/lib/bounded-get";
import { loadOwnerMarketplace } from "@/lib/market-platform/owner";
import { MarketDeveloperRecovery } from "@/app/market/market-developer-recovery";

export const metadata: Metadata = { title: "Market | Reylumi", description: "Explore features to add to your Reylumi salon workspace." };
type MarketQuery = { bookingStripe?: string; payment?: string; q?: string; category?: string; salon?: string; plugin?: string };
async function MarketPage({ searchParams }: { searchParams: Promise<MarketQuery> }) {
  const query = await searchParams;
  // Payment returns must resolve their authoritative state before a fresh page revision is revealed.
  if (query.payment !== undefined || query.bookingStripe !== undefined) return await MarketContent({ query, transient: true });
  const initialBrowse = marketBrowseFromQuery(query);
  return <Suspense fallback={<MarketStartupView key={`${initialBrowse?.query ?? ""}:${initialBrowse?.category ?? ""}`} initialBrowse={initialBrowse} />}>
    <MarketContent query={query} initialBrowse={initialBrowse} />
  </Suspense>;
}

async function MarketContent({ query, transient = false, initialBrowse }: { query: MarketQuery; transient?: boolean; initialBrowse?: MarketBrowse }) {
  const context = query.salon !== undefined ? await resolveMarketTarget(query.salon).catch(()=>null) : await getRequestBusinessContext();
  if(!context)return <MarketTargetAccessNotice/>;
  const read = runInBusinessContext(context, () => loadMarketExperienceData(context, query));
  let data;
  try {
    data = await runReadWithDeadline(read, 20_000);
  } catch (cause) {
    // A payment return must retain its authoritative read/reconciliation path.
    // Expected independent read outages may reveal only freshly scoped developer data.
    if (transient || !(cause instanceof ReadConnectionError)) throw cause;
    const developer = await runInBusinessContext(context, () => loadOwnerMarketplace(context));
    return <MarketDeveloperRecovery key={JSON.stringify([getExperienceContext(context).scope, initialBrowse?.plugin])}
      initial={developer} initialQuery={initialBrowse?.query} initialPlugin={initialBrowse?.plugin} />;
  }
  return <MarketExperienceClient transient={transient} initialBrowse={initialBrowse} context={getExperienceContext(context)} initial={createLiveResourceSnapshot(data)} />;
}

export default withExperiencePage(MarketPage);
