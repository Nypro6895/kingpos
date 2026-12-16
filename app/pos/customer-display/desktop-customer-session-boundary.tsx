"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { DesktopSessionState } from "@/lib/portable-device-storage";
import { WorkspaceText } from "@/components/workspace-language";
import { connectDesktopDisplayPreferences } from "@/lib/portable-desktop-display-preferences";

/** Unmounting the checkout clears its previous customer's name, phone, tip,
 * gift and reward inputs while preserving the physical screen association. */
export function DesktopCustomerSessionBoundary({ workstationId, generation, children }: { workstationId: string; generation: number; children: ReactNode }) {
  const [state, setState] = useState<DesktopSessionState | null>(() => typeof window === "undefined" ? null : window.kingposDisplay?.session?.state() ?? null);
  const desktop = typeof window !== "undefined" && Boolean(window.kingposDisplay?.session);
  useEffect(() => {
    const session = window.kingposDisplay?.session;
    if (!session) return;
    const preferences = connectDesktopDisplayPreferences("customer");
    const unsubscribe = session.onState(setState);
    const prepare = () => { void session.prepare().catch(() => {}); };
    prepare(); const timer = setInterval(prepare, 60000);
    window.addEventListener("online", prepare);
    return () => { preferences(); unsubscribe(); clearInterval(timer); window.removeEventListener("online", prepare); };
  }, []);
  if (!desktop) return children;
  if (!state || state.locked || state.customer?.workstationId !== workstationId || state.customer?.generation !== generation) return <main data-desktop-customer-welcome className="grid h-dvh place-items-center bg-zinc-950 px-6 text-center text-white"><section className="max-w-sm"><h1 className="text-3xl font-semibold"><WorkspaceText text="Welcome" /></h1><p className="mt-4 text-lg"><WorkspaceText text="Please wait for staff to open the POS." /></p></section></main>;
  return children;
}
