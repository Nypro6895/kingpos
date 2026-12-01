import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mergeExploreSearchSuggestions, normalizeExploreSuggestionRequest } from "@/lib/explore-search-suggestions";
import { emitExploreMetric, exploreSuggestionMetric, type ExploreSuggestionOutcome } from "@/lib/explore-search-metrics";
import { classifyExploreSearchError } from "@/lib/explore-search-rpc";

export async function GET(request: NextRequest) {
  const started = performance.now();
  const headers = { "Cache-Control": "private, no-store" };
  const input = normalizeExploreSuggestionRequest({ query: request.nextUrl.searchParams.get("q"),
    location: request.nextUrl.searchParams.get("location"), category: request.nextUrl.searchParams.get("category") });
  let outcome: ExploreSuggestionOutcome = "complete", staticFallback = false, timedOut = false;
  let rows: ReturnType<typeof mergeExploreSearchSuggestions> = [];
  const abort = new AbortController();
  const cancel = () => abort.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (request.signal.aborted) { outcome = "cancelled"; return new NextResponse(null, { status: 499, headers }); }
    if (input.query.length < 2) { outcome = "short_query"; return NextResponse.json({ suggestions: [] }, { headers }); }
    request.signal.addEventListener("abort", cancel, { once: true });
    timer = setTimeout(() => { timedOut = true; cancel(); }, 3500);
    const client = createSupabaseServerClient();
    if (!client) {
      outcome = "unavailable"; staticFallback = true; rows = mergeExploreSearchSuggestions([], input);
      return NextResponse.json({ suggestions: rows }, { headers });
    }
    // No legacy fallback: older city/state-only RPCs would silently discard ZIP.
    // Before the additive DB migration is present, optional suggestions degrade
    // to static service/style hints while the submitted search remains usable.
    const result = await client.rpc("get_public_explore_search_suggestions_v2", {
      p_query: input.query, p_category: input.category || null, p_location: input.location || null, p_limit: 8,
    }).abortSignal(abort.signal);
    if (request.signal.aborted) { outcome = "cancelled"; return new NextResponse(null, { status: 499, headers }); }
    staticFallback = Boolean(result.error);
    const failure = classifyExploreSearchError(result.error);
    outcome = timedOut ? "timeout" : result.error?.code === "PGRST202" || result.error?.code === "42883" ? "unavailable"
      : result.error ? failure === "timeout" || failure === "network" ? failure : "query" : "complete";
    rows = mergeExploreSearchSuggestions(result.error ? [] : result.data, input);
    return NextResponse.json({ suggestions: rows }, { headers });
  } catch (error) {
    if (request.signal.aborted) { outcome = "cancelled"; return new NextResponse(null, { status: 499, headers }); }
    const failure = classifyExploreSearchError(error);
    outcome = timedOut ? "timeout" : failure === "timeout" || failure === "network" ? failure : "query";
    staticFallback = true; rows = mergeExploreSearchSuggestions([], input);
    return NextResponse.json({ suggestions: rows }, { headers });
  } finally {
    clearTimeout(timer); request.signal.removeEventListener("abort", cancel);
    emitExploreMetric(() => exploreSuggestionMetric(input, performance.now() - started, { outcome, staticFallback, suggestions: rows }));
  }
}
