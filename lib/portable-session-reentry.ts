"use client";

import { getAppLocalHost } from "@/lib/app-local-host";

export const PORTABLE_REENTRY_PARAMETER = "portable_reentry";

/** A one-use document URL cannot match an old worker's prepared session HTML. */
export async function reopenPortableSession(path: "/pos/portable" | "/pos/portable/display" = "/pos/portable"): Promise<void> {
  const host = getAppLocalHost();
  const target = path + "?" + new URLSearchParams({ [PORTABLE_REENTRY_PARAMETER]: crypto.randomUUID() });
  if (host.isNative) { await host.openOnline(target); return; }
  window.location.assign(target);
}
