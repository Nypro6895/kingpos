import "server-only";
import { sampleApps } from "@/app/market/sample-apps";
import { marketBankPublicCatalog } from "@/lib/market-bank-billing";
import { marketAppsWithBankPricing } from "@/lib/market-catalog-view";
import { platformRpc } from "@/lib/market-platform/server";
import { internalPublisherId, publisherOrganizationId, safePublisherWebsite, type MarketPublisher } from "./market-publishers";
import { REYLUMI_ABOUT } from "./market-publisher-copy";
import { marketProductHref } from "./market-product-link";
import { CHECK_WRITER_PRINTING_AVAILABLE, CHECK_WRITER_UNAVAILABLE_MESSAGE } from "./check-writer-availability";

export async function loadMarketPublisher(key: string): Promise<MarketPublisher | null> {
  if (key === "reylumi") {
    const state = await marketBankPublicCatalog();
    // Match Market's published catalog visibility; no owner orders/bank details are read.
    if (!state.available) throw new Error("Publisher catalog unavailable");
    const configured = state.settings.version > 0;
    // Availability is authoritative even when no paid catalog has been configured.
    const catalog = marketAppsWithBankPricing(sampleApps, state.catalog);
    const gated = new Set(["tax-company", "booking-deposit", "booking-policy", "checkin-receipt", "vietnamese-language"]);
    const plugins = catalog.filter(app => internalPublisherId(app.id) === key
      && !state.hidden_plugin_ids?.includes(app.id)
      && (!configured || !gated.has(app.id) || state.catalog.some(plan => plan.plugin_id === app.id && plan.published)))
      .map(app => ({ id: app.id, name: app.name, summary: app.summary, price: app.price, category: app.category, symbol: app.symbol, color: app.color, href: marketProductHref("internal",app.id),
        ...(app.id === "print-check" && !CHECK_WRITER_PRINTING_AVAILABLE ? { availabilityNote: CHECK_WRITER_UNAVAILABLE_MESSAGE } : {}) }));
    return { id: key, name: "Reylumi", official: true,
      description: REYLUMI_ABOUT,
      website: "https://reylumi.com", supportHref: "/contact-support", privacyHref: "/privacy", plugins };
  }
  const organization = publisherOrganizationId(key);
  if (!organization) return null;
  const result = await platformRpc<{ id: string; name: string; description: string; website: string | null; plugins: { id: string; name: string; description: string; amountCents: number }[] } | null>("publisher", { p_organization: organization });
  if (!result) return null;
  return { id: key, name: result.name, official: false, description: result.description,
    website: safePublisherWebsite(result.website), plugins: result.plugins.map(app => ({ id: app.id, name: app.name,
      summary: app.description, price: app.amountCents ? `$${(app.amountCents / 100).toFixed(2)} USD · this version` : "Free",
      href: marketProductHref("external",app.id) })) };
}
