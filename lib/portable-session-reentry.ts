"use client";

import { getAppLocalHost } from "@/lib/app-local-host";

export const PORTABLE_REENTRY_PARAMETER = "portable_reentry";
export const PORTABLE_HANDOFF_PARAMETER = "portable_handoff";

/** A one-use document URL cannot match an old worker's prepared session HTML. */
export async function reopenPortableSession(path: "/pos/portable" | "/pos/portable/display" = "/pos/portable", options?: { handoff?: string }): Promise<void> {
  const host = getAppLocalHost();
  const query = new URLSearchParams({ [PORTABLE_REENTRY_PARAMETER]: crypto.randomUUID() });
  if (options?.handoff) {
    if (!/^[a-f0-9]{64}$/.test(options.handoff)) throw Error("The sign-in could not be confirmed. Sign in again.");
    query.set(PORTABLE_HANDOFF_PARAMETER, options.handoff);
  }
  const target = path + "?" + query;
  if (host.isNative) { await host.openOnline(target); return; }
  window.location.assign(target);
}
