import { connection } from "next/server";
import { headers } from "next/headers";
import { ReadConnectionError } from "@/lib/bounded-get";
import { traceExploreRead } from "@/lib/explore-error-server";
import { EXPLORE_REQUEST_ID_HEADER } from "@/lib/explore-error-diagnostics";
const state = globalThis as typeof globalThis & { exploreFixtureSeen?: Set<string> };
export async function FailOnce({ scenario }: { scenario: string }) {
  await connection();
  const requestId = (await headers()).get(EXPLORE_REQUEST_ID_HEADER)!;
  return traceExploreRead("startup", requestId, async () => {
    const seen = state.exploreFixtureSeen ??= new Set();
    if (!seen.has(scenario)) { seen.add(scenario); throw new ReadConnectionError("timeout"); }
    return <main><h1>Explore loaded successfully</h1><p>{scenario}: recovered after one simulated server timeout.</p></main>;
  });
}
