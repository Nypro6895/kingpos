"use client";

import { useCallback, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";

export const OWNER_LOCATION_EVENT = "reylumi:owner-location";

function subscribe(changed: () => void) {
  window.addEventListener("popstate", changed);
  window.addEventListener(OWNER_LOCATION_EVENT, changed);
  return () => {
    window.removeEventListener("popstate", changed);
    window.removeEventListener(OWNER_LOCATION_EVENT, changed);
  };
}

const serverSnapshot = () => null;

/** Observe both Next router commits and the POS host's local History navigation.
 * Keep the browser URL authoritative so a retained panel reads the current
 * query after either path, without patching History or remounting checkout. */
export function useOwnerWorkspaceLocation() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const nextHref = pathname + (query ? `?${query}` : "");
  const snapshot = useCallback(() => typeof window === "undefined"
    ? nextHref
    : window.location.pathname + window.location.search, [nextHref]);
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
