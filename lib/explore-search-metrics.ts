import type { ExploreSearchInput, ExploreSearchResponse } from "@/types/explore";

export type ExploreSearchPhase = "queryRouting" | "searchRpc" | "enrichment";
export type ExploreSearchTimings = Partial<Record<ExploreSearchPhase, number>>;
export type ExploreSearchRequestOutcome = "invalid" | "cancelled" | "timeout" | "network" | "cursor" | "query";
export type ExploreSuggestionOutcome = "complete" | "short_query" | "unavailable" | "query" | "network" | "timeout" | "cancelled";

function duration(value: number) {
  return Math.min(3_600_000, Math.max(0, Math.round(Number.isFinite(value) ? value : 0)));
}
function count(value: number, max: number) { return Math.min(max, Math.max(0, Math.floor(Number.isFinite(value) ? value : 0))); }
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? value as T : fallback;
}

/** Finite operational dimensions; search text, coordinates and identity are never logged. */
export function exploreSearchMetric(input: ExploreSearchInput, result: ExploreSearchResponse | null, durationMs: number,
  observation: { outcome?: ExploreSearchRequestOutcome; timings?: ExploreSearchTimings } = {}) {
  const rows = result?.results ?? [];
  const primaryCount = rows.filter(row => row.isPrimaryMatch === true).length;
  const referenceCount = rows.filter(row => row.isReferenceMatch === true || row.resultGroup === "reference").length;
  const outcome = observation.outcome ? oneOf(observation.outcome, ["invalid", "cancelled", "timeout", "network", "cursor", "query"] as const, "query")
    : result?.errorKind ? oneOf(result.errorKind, ["timeout", "network", "cursor", "query"] as const, "query")
      : result?.error || !result ? "query" : result.requiresGps ? "needs_location"
        : result.target === "posts" ? "content_search" : rows.length ? "matches" : "empty";
  return {
    event: "explore_search",
    durationMs: duration(durationMs),
    outcome,
    target: result?.target === "posts" ? "posts" : "salons",
    locationSource: oneOf(result?.locationSource, ["manual", "gps", "activity", "saved", "workspace", "none"] as const, "none"),
    scope: result?.scope?.policy === "fixed" ? "fixed" : "expandable",
    stage: oneOf(result?.scope?.stage, ["A", "B", "C", "exact", "none"] as const, "none"),
    requestedSort: oneOf(input.sort, ["relevance", "trusted", "bookable", "closest", "newest"] as const, "relevance"),
    appliedSort: oneOf(result?.appliedSort, ["relevance", "trusted", "bookable", "closest", "newest"] as const, "relevance"),
    rankingBasis: oneOf(result?.rankingBasis, ["indexed_scope", "candidate_pool", "unified_indexed_scope", "local_quality_indexed_lanes", "unknown"] as const, "unknown"),
    hasKeyword: typeof input.query === "string" && Boolean(input.query.trim()),
    requestKind: input.hydrateIds ? "refresh" : input.cursor ? "page" : "initial",
    continuation: Boolean(input.cursor),
    operation: input.hydrateIds ? "hydrate" : input.cursor ? "continuation" : "initial",
    resultCount: count(rows.length, 100),
    primaryCount: count(primaryCount, 100),
    referenceCount: count(referenceCount, 100),
    areaCount: count(rows.filter(row => row.searchScope === "A").length, 100),
    broaderCount: count(rows.filter(row => row.searchScope === "B").length, 100),
    otherAreaCount: count(rows.filter(row => row.searchScope === "C").length, 100),
    exactScopeCount: count(rows.filter(row => row.searchScope === "exact").length, 100),
    resultRole: primaryCount ? referenceCount ? "mixed" : "primary" : referenceCount ? "reference_only" : rows.length ? "unclassified" : "empty",
    hasMore: Boolean(result?.hasMore),
    ...(observation.timings?.queryRouting !== undefined ? { queryRoutingMs: duration(observation.timings.queryRouting) } : {}),
    ...(observation.timings?.searchRpc !== undefined ? { searchRpcMs: duration(observation.timings.searchRpc) } : {}),
    ...(observation.timings?.enrichment !== undefined ? { enrichmentMs: duration(observation.timings.enrichment) } : {}),
  };
}

export function exploreSuggestionMetric(input: { query?: string; location?: string; category?: string }, durationMs: number,
  observation: { outcome: ExploreSuggestionOutcome; staticFallback: boolean; suggestions: Array<{ kind: string; scope?: string }> }) {
  return {
    event: "explore_suggestions", durationMs: duration(durationMs),
    outcome: oneOf(observation.outcome, ["complete", "short_query", "unavailable", "query", "network", "timeout", "cancelled"] as const, "query"),
    hasKeyword: typeof input.query === "string" && Boolean(input.query.trim()),
    hasArea: typeof input.location === "string" && Boolean(input.location.trim()),
    hasCategory: typeof input.category === "string" && Boolean(input.category.trim()),
    staticFallback: Boolean(observation.staticFallback),
    suggestionCount: count(observation.suggestions.length, 8),
    salonCount: count(observation.suggestions.filter(row => row.kind === "salon").length, 5),
    broaderCount: count(observation.suggestions.filter(row => row.kind === "salon" && row.scope === "B").length, 5),
  };
}

/** Observability must never change the response, including when a logger fails. */
export function emitExploreMetric(metric: ReturnType<typeof exploreSearchMetric> | ReturnType<typeof exploreSuggestionMetric>
  | (() => ReturnType<typeof exploreSearchMetric> | ReturnType<typeof exploreSuggestionMetric>)) {
  try { console.info(JSON.stringify(typeof metric === "function" ? metric() : metric)); } catch { /* Logging is best effort. */ }
}
