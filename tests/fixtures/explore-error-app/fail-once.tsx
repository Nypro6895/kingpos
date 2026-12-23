import { connection } from "next/server";
import { headers } from "next/headers";
import { ReadConnectionError } from "@/lib/bounded-get";
import { traceExploreRead } from "@/lib/explore-error-server";
import { EXPLORE_REQUEST_ID_HEADER } from "@/lib/explore-error-diagnostics";
export async function FailOnce({ scenario }: { scenario: string }) {
  await connection();
  const incoming = await headers();
  const requestId = incoming.get(EXPLORE_REQUEST_ID_HEADER)!;
  return traceExploreRead("startup", requestId, async () => {
    if (incoming.get("x-explore-qa-fail-once") === "1") throw new ReadConnectionError("timeout");
    return <main><h1>Explore loaded successfully</h1><p>{scenario}: recovered after one simulated server timeout.</p></main>;
  });
}
