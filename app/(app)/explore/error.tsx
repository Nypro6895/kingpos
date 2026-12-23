"use client";

import { useEffect, useRef } from "react";
import { exploreErrorDigest } from "@/lib/explore-error-diagnostics";
import { reportExploreBrowserError } from "@/lib/explore-error-client";

export default function ExploreError({ error, retry }: { error: unknown; retry: () => void }) {
  const reported = useRef<{ error: unknown } | null>(null);
  useEffect(() => {
    if (reported.current && reported.current.error === error) return;
    reported.current = { error };
    try { reportExploreBrowserError(error, crypto.randomUUID()); } catch { /* Retry also works without telemetry. */ }
  }, [error]);
  const digest = exploreErrorDigest(error);
  return (
    <section role="alert" className="mx-auto grid max-w-lg gap-4 px-4 py-12 text-center">
      <h1 className="text-xl font-semibold">Explore could not be loaded</h1>
      <p className="text-sm text-zinc-600">Please try again. If this keeps happening, contact support.</p>
      {digest ? <p className="break-all text-xs text-zinc-500">Reference: {digest}</p> : null}
      <button onClick={() => typeof retry === "function" ? retry() : window.location.reload()} type="button" className="rounded-xl bg-zinc-950 px-4 py-3 font-semibold text-white">
        Try again
      </button>
    </section>
  );
}
