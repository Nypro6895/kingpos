"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { desktopDevice } from "@/lib/portable-device-storage";
import { workstationRequest, pendingCustomerPair, discardPendingCustomerPair } from "@/lib/portable-workstation-client";
import { getAppLocalHost } from "@/lib/app-local-host";
import type { PortableWorkstationSession } from "@/types/portable-workstation";
import { PortablePosLoginForm } from "./portable-login-form";
import { PortableInstallHelp } from "./portable-install-help";
import styles from "./portable-devices.module.css";
import { PORTABLE_SESSION_CLIENT_PROTOCOL } from "@/lib/portable-session-protocol";
import { reopenPortableSession } from "@/lib/portable-session-reentry";
import { resetPortablePreparedSession } from "@/lib/portable-session-cache";

const ROLE_KEY = "reylumi:portable-role:v1";
const subscribe = () => () => {};
const desktopSnapshot = () => Boolean(desktopDevice()?.display);
function savedRole(): "staff" | "customer" | null { try { const role=sessionStorage.getItem(ROLE_KEY) ?? localStorage.getItem(ROLE_KEY); return role === "staff" || role === "customer" ? role : null; } catch { return null; } }

/** Role is a navigation preference only. Every request still checks its own grant. */
export function PortableEntry({ rememberedAccessId = "", initialRole = "staff" }: {
  rememberedAccessId?: string; initialRole?: "staff" | "customer";
}) {
  const t = useWorkspaceTranslation();
  const router = useRouter();
  const [choice, setChoice] = useState<"staff" | "customer" | null>(null);
  const storedRole = useSyncExternalStore(subscribe, savedRole, () => null);
  const role = choice ?? (initialRole === "customer" ? initialRole : storedRole ?? initialRole);
  const desktop = useSyncExternalStore(subscribe, desktopSnapshot, () => true);
  const [pairId, setPairId] = useState(rememberedAccessId);
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requiresReload, setRequiresReload] = useState(false);
  useEffect(() => {
    if (desktop) return;
    try { sessionStorage.setItem(ROLE_KEY, role); } catch { /* Optional per-window preference. */ }
    if (role !== "customer") return;
    let alive = true;
    void workstationRequest<PortableWorkstationSession>(undefined, "customer").then(session => {
      if (alive && session.role === "customer" && session.current) router.replace("/pos/portable/display");
    }).catch(() => { /* Pairing remains available for an unregistered device. */ });
    return () => { alive = false; };
  }, [desktop, role, router]);
  function choose(next: "staff" | "customer") {
    setChoice(next); setError("");
    try { sessionStorage.setItem(ROLE_KEY, next); localStorage.setItem(ROLE_KEY, next); } catch { /* Optional preference. */ }
  }
  async function pair(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError(""); setRequiresReload(false);
    let attemptRequestId: string | undefined;
    try {
      await resetPortablePreparedSession();
      const attempt=await pendingCustomerPair(pairId.trim().toLowerCase());
      attemptRequestId=attempt.requestId;
      const result = await workstationRequest<PortableWorkstationSession>({ action: "pairCredentials", ...attempt, accessId:pairId.trim(),passcode, clientProtocol:PORTABLE_SESSION_CLIENT_PROTOCOL });
      if (result.role !== "customer" || !result.current) throw new Error("The customer screen could not be connected. Check this pair ID and passcode.");
      await discardPendingCustomerPair(attempt.requestId);
      try { localStorage.setItem(ROLE_KEY, "customer"); } catch { /* Cookie stores enrollment. */ }
      const host = getAppLocalHost();
      if (host.isNative) await reopenPortableSession("/pos/portable/display");
      else { router.replace("/pos/portable/display"); router.refresh(); }
    } catch (cause) {
      if ((cause as { status?: number })?.status === 401 && attemptRequestId) await discardPendingCustomerPair(attemptRequestId);
      setError(cause instanceof Error ? cause.message : "The display could not be connected."); setRequiresReload((cause as {status?:number;requiresReload?:boolean})?.status===426||(cause as {requiresReload?:boolean})?.requiresReload===true);
    }
    finally { setBusy(false); }
  }
  return <section className={styles.entry} aria-label={t("Reylumi POS")}>
    {!desktop && <div className={styles.roles} role="group" aria-label={t("Use this device as")}>
      <button type="button" disabled={busy} aria-pressed={role === "staff"} onClick={() => choose("staff")}><WorkspaceText text="POS" /></button>
      <button type="button" disabled={busy} aria-pressed={role === "customer"} onClick={() => choose("customer")}><WorkspaceText text="Customer screen" /></button>
    </div>}
    {desktop || role === "staff" ? <PortablePosLoginForm rememberedAccessId={rememberedAccessId} /> : <>
      <form className={styles.pairForm} onSubmit={pair}>
        <h1><WorkspaceText text="Connect customer screen" /></h1>
        <p><WorkspaceText text="Enter the same pair ID and 4-digit passcode as the POS. One pair connects one POS and one customer screen." /></p>
        <label><WorkspaceText text="Pair ID" /><input name="access_id" autoComplete="username" required disabled={busy} minLength={3} maxLength={48} value={pairId} onChange={event=>setPairId(event.target.value)} /></label>
        <label><WorkspaceText text="4-digit passcode" /><input name="passcode" type="password" autoComplete="current-password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required disabled={busy} value={passcode} onChange={event=>setPasscode(event.target.value.replace(/[^0-9]/g,''))} /></label>
        {error && <p role="alert">{t(error)}</p>}
        {requiresReload && <button type="button" onClick={() => void reopenPortableSession("/pos/portable/display")}><WorkspaceText text="Reload customer screen" /></button>}
        <button className={styles.primary} type="submit" disabled={busy}><WorkspaceText text={busy ? "Connecting…" : "Connect this screen"} /></button>
        <p><WorkspaceText text="Create IDs and manage sessions in the Owner app. Signing out an ID, changing its passcode or deleting it disconnects its POS and customer screen on every device." /></p>
      </form>
      <PortableInstallHelp />
    </>}
  </section>;
}
