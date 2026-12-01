import { normalizeExploreFeedDiscoveryOptions, type ExploreFeedDiscoveryOptions } from "@/lib/explore-feed-discovery";
import type { ExploreSearchResponse, ExploreSearchResult } from "@/types/explore";

export function isExplorePrimarySearchResult(result: ExploreSearchResult) {
  return result.isPrimaryMatch ?? (!result.isReferenceMatch && result.resultGroup !== "reference");
}

/** Keep every suggestion in the server's order under one simple heading. */
export function groupExploreSearchRecommendations(results: ExploreSearchResult[], selectedArea = "") {
  return results.length ? [{ key: `suggestions:${selectedArea.trim()}`, title: "Suggestions", results }] : [];
}

const FEEDBACK_STATE_CODES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
function feedbackState(value: string | null | undefined) {
  const code = value?.trim().toUpperCase() ?? "";
  return FEEDBACK_STATE_CODES.has(code) ? code : null;
}
function feedbackArea(value: string) {
  const area = value.trim();
  return /^\d{5}(?:-\d{4})?$/.test(area) ? `ZIP ${area}` : area;
}

/** Loaded references are useful results, but do not prove an entire search has no matches. */
export function exploreSearchResultHeading(input: {
  query: string; location: string; hasPrimaryResults: boolean; hasAnyResults: boolean;
  page: number; hasMore?: boolean; nextCursor?: Record<string, unknown> | null; pending: boolean;
}) {
  const query = input.query.trim(), area = input.location.trim();
  if (input.hasPrimaryResults) return query ? `Results for "${query}"${area ? ` in ${area}` : ""}`
    : area ? `Salons in ${area}` : "Recommended salons on Reylumi";
  if (input.pending) return "Loading results…";
  const exhausted = input.page === 1 && input.hasMore === false && !input.nextCursor;
  if (!exhausted) return input.hasAnyResults ? query ? `Suggestions for "${query}"` : "Suggestions to explore" : "Loading results…";
  if (!input.hasAnyResults) return "No results found";
  return area ? `No matching salons in ${feedbackArea(area)}` : "No matching salons found";
}

/** Describe existing server scope evidence without regrouping or changing salon order. */
export function exploreSearchReferenceDescription(results: ExploreSearchResult[], selectedArea = "") {
  const area = selectedArea.trim();
  if (!results.length || !area) return undefined;
  const local = (row: ExploreSearchResult) => row.searchScope === "A" || row.searchScope === "exact";
  const broader = results.filter(row => row.searchScope === "B");
  const onlyLocal = results.every(local);
  const postal = /^\d{5}(?:-\d{4})?$/.test(area);
  const selectedState = feedbackState(area) ?? feedbackState(area.match(/[,\s]+([A-Za-z]{2})$/)?.[1]);
  const displayArea = postal || selectedState ? feedbackArea(area) : "your selected area";
  if (onlyLocal) return `Other salons in ${displayArea}.`;
  const state = broader.length ? feedbackState(broader[0].state) : null;
  // ZIP digits never supply a state. Named-state copy requires each B row's
  // state and the server's broader-area label to agree with the chosen context.
  const stateProven = state && (postal || selectedState === state)
    && broader.every(row => feedbackState(row.state) === state
      && (feedbackState(row.recommendationAreaLabel) === state || feedbackState(row.scopeLabel) === state))
    && results.every(row => local(row) || row.searchScope === "B");
  if (stateProven) return results.every(row => row.searchScope === "B")
    ? `Other salons in ${state}, outside ${displayArea}.`
    : `Other salons in ${displayArea} and elsewhere in ${state}.`;
  if (results.every(row => row.searchScope === "B" || row.searchScope === "C")) return "Other salons outside your selected area.";
  if (results.some(local) && results.some(row => row.searchScope === "B" || row.searchScope === "C")) return "Other salons in and outside your selected area.";
  return "Other salons to explore.";
}

/** A fresh category browse keeps the selected area without carrying a failed keyword. */
export function exploreSearchOnwardLink(response: Pick<ExploreSearchResponse, "category" | "location" | "recommendationCategory">) {
  const category = response.category.trim() || response.recommendationCategory?.trim() || "";
  const params = new URLSearchParams({ type: "salons" });
  if (category) params.set("category", category);
  if (response.location.trim()) {
    params.set("location", response.location);
    params.set("locationSource", "manual");
    params.set("scope", "fixed");
  }
  const label = category.toLowerCase() === "nails" ? "Browse nail salons" : category ? `Browse ${category.toLowerCase()} salons` : response.location ? "Browse salons in this area" : "Browse Explore";
  return { href: category || response.location ? `/explore?${params}` : "/explore", label };
}

export type ExploreSearchRecommendationOptions = {
  coordinates?: { latitude: number; longitude: number } | null;
  viewerId?: string | null;
  filters?: Pick<ExploreFeedDiscoveryOptions, "maxPrice" | "bookableOnly" | "newOnly" | "trendingOnly">;
};

/** Suggestions belong only to a completed first search with no matching rows. */
export function shouldShowExploreSearchRecommendations(
  response: ExploreSearchResponse,
  state: { searchMode: boolean; isSearching: boolean },
) {
  if (!state.searchMode || state.isSearching || response.target === "posts" || response.page !== 1
    || response.error || response.errorKind || response.lookupFailed || response.requiresGps
    || response.hasMore || response.nextCursor || response.totalCount > 0
    || !Array.isArray(response.results) || response.results.length) return false;
  return Boolean(response.sections
    && [response.sections.bestMatches, response.sections.nearby, response.sections.recommended]
      .every(rows => Array.isArray(rows) && rows.length === 0));
}

/** A distinct bounded discovery session; the matching search remains unchanged. */
export function buildExploreSearchRecommendations(response: ExploreSearchResponse, options: ExploreSearchRecommendationOptions = {}) {
  const manualArea = response.locationOrigin === "manual" || response.locationOrigin === "query" || response.locationSource === "manual";
  const contextualArea = response.locationOrigin === "context" || ["gps", "activity", "saved", "workspace"].includes(response.locationSource ?? "");
  const gpsContext = !manualArea && response.locationSource === "gps";
  const coordinates = gpsContext ? options.coordinates : null;
  const validCoordinates = Boolean(coordinates && Number.isFinite(coordinates.latitude) && Math.abs(coordinates.latitude) <= 90
    && Number.isFinite(coordinates.longitude) && Math.abs(coordinates.longitude) <= 180);
  const strictLocation = response.scope?.policy === "fixed"
    || !response.scope?.policy && Boolean(response.location.trim() && (manualArea || !contextualArea));
  const discovery = normalizeExploreFeedDiscoveryOptions({
    intent: "discover",
    query: response.contentQuery || response.query,
    category: response.category,
    location: response.location,
    strictLocation,
    latitude: validCoordinates ? coordinates!.latitude : null,
    longitude: validCoordinates ? coordinates!.longitude : null,
    maxPrice: options.filters?.maxPrice,
    bookableOnly: options.filters?.bookableOnly,
    newOnly: options.filters?.newOnly,
    trendingOnly: options.filters?.trendingOnly,
  })!;
  const sessionKey = "empty-search-recommendations:" + JSON.stringify({
    viewerId: options.viewerId ?? null,
    target: response.target ?? "salons",
    query: response.query,
    displayQuery: response.displayQuery ?? response.query,
    contentQuery: response.contentQuery ?? "",
    locationSource: response.locationSource ?? null,
    locationOrigin: response.locationOrigin ?? null,
    scopePolicy: response.scope?.policy ?? (strictLocation ? "fixed" : "expandable"),
    sort: response.sort ?? "relevance",
    appliedSort: response.appliedSort ?? null,
    discovery,
  });
  return { discovery, sessionKey };
}
