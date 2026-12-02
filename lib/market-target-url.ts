/** Salon is navigation intent only; the server verifies ownership on every request. */
export function marketTargetHref(href: string, salonId?: string) {
 if (!salonId) return href;
 const url = new URL(href, "https://reylumi.invalid");
 if (url.origin !== "https://reylumi.invalid") throw new Error("Expected a local link.");
 url.searchParams.set("salon", salonId);
 return url.pathname + url.search + url.hash;
}

/** Return URLs carry navigation only, never payment or account authority. */
export function marketPaymentReturnNavigation(salon: unknown, cancelled: unknown) {
 const salonId = typeof salon === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(salon) ? salon : undefined;
 const isCancelled = cancelled === "1";
 const appQuery = new URLSearchParams();
 if (salonId) appQuery.set("salon", salonId);
 if (isCancelled) appQuery.set("cancelled", "1");
 const query = appQuery.toString();
 return { salonId, cancelled: isCancelled, appHref: `reylumi://market${query ? `?${query}` : ""}`, marketHref: marketTargetHref(`/market?payment=${isCancelled ? "cancelled" : "received"}`, salonId) };
}
