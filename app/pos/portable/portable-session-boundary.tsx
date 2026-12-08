"use client";

import { useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { checkpointPortableSession, portableSessionIdentity, signalPortableSessionLoss } from "@/lib/portable-session-lifecycle";

type Props = { scope: string; generation?: string; deviceId?: string; children: ReactNode };

/** Preserve the entire previous Portable tree until its own checkpoint is safe.
 * Incoming props must already have been validated by the server/native context.
 */
export function PortableSessionBoundary({ scope, generation, deviceId, children }: Props) {
  const identity = portableSessionIdentity(scope, generation, deviceId);
  const incoming = useMemo(() => ({ identity, scope, generation, children }), [identity, scope, generation, children]);
  const [retained, setRetained] = useState(incoming);
  const pending = retained.identity !== incoming.identity;

  useLayoutEffect(() => {
    if (!pending) {
      // Capture the last committed, same-authority tree before any later switch.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (retained.children !== incoming.children) setRetained(incoming);
      return;
    }
    let active = true;
    const ownership = retained.scope + ":" + retained.generation;
    const swap = () => { if (active) setRetained(incoming); };
    const retired = (event: Event) => {
      const detail = (event as CustomEvent<{ ownershipScope?: string; saved?: boolean }>).detail;
      // The Guard completed this checkpoint BEFORE releasing the old writer.
      if (detail?.ownershipScope === ownership && detail.saved === true) swap();
    };
    const signal = () => signalPortableSessionLoss({ scope: retained.scope, generation: retained.generation, reason: "revoked" });
    const check = () => {
      if (!active) return;
      const saved = checkpointPortableSession(retained.scope, retained.generation);
      signal();
      if (saved.saved && !saved.busy && !saved.operationBusy) swap();
    };
    window.addEventListener("kingpos:pair-writer-retired", retired);
    // The Guard's layout subscription fences old input before the next paint.
    signal();
    // Passive editor effects can be disconnected by Activity. Do not mistake
    // their absence during reveal for an empty cart or a completed operation.
    const first = setTimeout(check, 0), timer = setInterval(check, 250);
    return () => { active = false; clearTimeout(first); clearInterval(timer); window.removeEventListener("kingpos:pair-writer-retired", retired); };
  }, [incoming, retained, pending]);

  return <div style={{ display: "contents" }} inert={pending || undefined} data-portable-session-transition={pending ? "waiting" : undefined}>{pending ? retained.children : children}</div>;
}
