export type ExperienceChange = "none" | "data" | "scope" | "notification-read";

// POST is also used for searches, batched reads and delivery telemetry. Those
// requests do not invalidate an authorized page or the user's browsing cache.
const PASSIVE_POST = new Set([
  "/api/explore/search", "/api/explore/feed", "/api/explore/area",
  "/api/explore/advertising", "/api/public-booking/inspiration-times",
  "/api/pos/windows-download", "/api/campaigns/delivery",
  // Badge batches and large native read filters use POST for read transport.
  "/api/membership/salon-badges", "/api/app-local/read",
  // Read-only endpoints accept structured selections. Normalization returns
  // bytes to the caller. Upload, save and confirm remain separate mutations.
  "/api/public-booking/availability", "/api/bookings/edit/preview",
  "/api/bookings/edit/staff-candidates", "/api/location/suggestions", "/api/images/normalize",
]);

/** A cache hint, never an authorization decision. Server authorization remains mandatory. */
export function classifyExperienceResponse(pathname: string, method: string, request: Headers, response: Headers): ExperienceChange {
  const explicit = response.get("x-reylumi-experience-change");
  // Only this server's successful exact read-ACK response may avoid the global
  // role refresh. Its scoped notification resources must still be invalidated.
  if (explicit === "notification-read" && pathname === "/api/notifications" && method === "POST" && !request.has("Next-Action")) return "notification-read";
  if (explicit === "scope" || explicit === "data") return explicit;
  if (pathname.startsWith("/api/auth/")) return "none";
  if (request.has("Next-Action")) {
    // Next 16.2 signals an action's cookie/path/tag/refresh invalidation with
    // 1 (static + dynamic) or 2 (dynamic). Merely calling an action is not a write.
    // Mutations of retained data must revalidate their path/tag, or return the
    // explicit response hint above. Read actions have neither signal.
    const revalidated = response.get("x-action-revalidated");
    return revalidated === "1" || revalidated === "2" ? "data" : "none";
  }
  // Mixed command endpoints identify authorized pure reads in their response.
  // Caller headers never exempt writes, and action revalidation remains above.
  if (explicit === "none") return "none";
  if (method === "POST" && PASSIVE_POST.has(pathname)) return "none";
  return ["POST", "PATCH", "PUT", "DELETE"].includes(method) ? "data" : "none";
}

export function experienceMutationTags(pathname: string): string[] | undefined {
  if (pathname === "/api/notifications" || pathname.startsWith("/api/notifications/")) return ["notification-center"];
  if (pathname.startsWith("/api/market/")) return ["market", "catalog", "settings"];
  // Server Actions use the current page URL, not their defining module. When
  // tags cannot be established, invalidate only the request's account scope.
  return undefined;
}
