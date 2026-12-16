"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { desktopDevice } from "@/lib/portable-device-storage";
import { workstationRequest, pendingCustomerPair, discardPendingCustomerPair } from "@/lib/portable-workstation-client";
import { getAppLocalHost } from "@/lib/app-local-host";
import type { PortableRoleAdmission, PortableWorkstationSession } from "@/types/portable-workstation";
import { PortablePosLoginForm, PortableTransferConfirmation } from "./portable-login-form";
import loginStyles from "./portable-login-form.module.css";
import { PortableInstallHelp } from "./portable-install-help";
import styles from "./portable-devices.module.css";
import { PORTABLE_SESSION_CLIENT_PROTOCOL } from "@/lib/portable-session-protocol";
import { reopenPortableSession } from "@/lib/portable-session-reentry";
import { resetPortablePreparedSession } from "@/lib/portable-session-cache";
import { isPortableBrowserClient, preparePortableBrowserDocument } from "@/lib/portable-browser-entry";

const ROLE_KEY = "reylumi:portable-role:v1";
const subscribe = () => () => {};
const hydratedClient = () => true;
const hydratedServer = () => false;
const desktopSnapshot = () => Boolean(desktopDevice()?.display);
function savedRole(): "staff" | "customer" | null { try { const role=sessionStorage.getItem(ROLE_KEY) ?? localStorage.getItem(ROLE_KEY); return role === "staff" || role === "customer" ? role : null; } catch { return null; } }

/** Role is a navigation preference only. Every request still checks its own grant. */
export function PortableEntry({ rememberedAccessId = "", initialRole = "staff", requirePin = false }: {
  rememberedAccessId?: string; initialRole?: "staff" | "customer"; requirePin?: boolean;
}) {
  const hydrated = useSyncExternalStore(subscribe, hydratedClient, hydratedServer);
  const t = useWorkspaceTranslation();
  const router = useRouter();
  const [choice, setChoice] = useState<"staff" | "customer" | null>(null);
  const storedRole = useSyncExternalStore(subscribe, savedRole, () => null);
  const role = choice ?? (initialRole === "customer" ? initialRole : storedRole ?? initialRole);
  const desktop = useSyncExternalStore(subscribe, desktopSnapshot, () => true);
  const [pairId, setPairId] = useState(rememberedAccessId);
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [slow,setSlow]=useState(false);
  useEffect(()=>{if(!busy)return;const timer=setTimeout(()=>setSlow(true),20000);return()=>clearTimeout(timer);},[busy]);
  const [error, setError] = useState("");
  const [requiresReload, setRequiresReload] = useState(false);
  const [transfer,setTransfer]=useState<Extract<PortableRoleAdmission,{kind:"transfer_required";role:"customer"}>|null>(null);
  const attemptRef=useRef<Awaited<ReturnType<typeof pendingCustomerPair>>|null>(null);
  useEffect(() => {
    if (desktop) return;
    try { sessionStorage.setItem(ROLE_KEY, role); } catch { /* Optional per-window preference. */ }
    if (isPortableBrowserClient()) {
      let alive = true;
      void preparePortableBrowserDocument().catch(cause => { if (alive) { setError(cause instanceof Error ? cause.message : "Reload this screen before signing in."); setRequiresReload(true); } });
      return () => { alive = false; };
    }
    if (role !== "customer" || requirePin) return;
    let alive = true;
    void workstationRequest<PortableWorkstationSession>(undefined, "customer").then(session => {
      if (alive && session.role === "customer" && session.current) router.replace("/pos/portable/display");
    }).catch(() => { /* Pairing remains available for an unregistered device. */ });
    return () => { alive = false; };
  }, [desktop, role, router, requirePin]);
  function choose(next: "staff" | "customer") {
    if(next!==role)cancelTransfer();
    setChoice(next); setError("");
    try { sessionStorage.setItem(ROLE_KEY, next); localStorage.setItem(ROLE_KEY, next); } catch { /* Optional preference. */ }
  }
  async function connectCustomer(confirmed?:Extract<PortableRoleAdmission,{kind:"transfer_required";role:"customer"}>) {
    if (busy) return;
    setBusy(true);setSlow(false); setError(""); setRequiresReload(false);
    let attemptRequestId: string | undefined;
    try {
      await resetPortablePreparedSession();
      const code=pairId.trim().toLowerCase();
      const attempt=attemptRef.current?.code===code?attemptRef.current:confirmed?null:await pendingCustomerPair(code);
      if(!attempt)throw new Error("Enter the ID and current passcode again.");
      attemptRef.current=attempt;
      attemptRequestId=attempt.requestId;
      const result = await workstationRequest<PortableRoleAdmission|PortableWorkstationSession>({ action: "pairCredentials", ...attempt, accessId:pairId.trim(),passcode, clientProtocol:PORTABLE_SESSION_CLIENT_PROTOCOL,roleAdmissionVersion:1,...(confirmed?{transferConfirm:true,transferExpectedConnection:confirmed.expectedConnection,transferExpectedWorkstation:confirmed.expectedWorkstation,transferExpectedGeneration:confirmed.expectedGeneration}:{}) });
      if("kind" in result&&result.kind==="transfer_required"&&result.role==="customer"){setTransfer(result);return;}
      if("kind" in result&&result.kind==="ready"&&result.role==="customer"){
        await discardPendingCustomerPair(attempt.requestId);attemptRef.current=null;setTransfer(null);setPasscode("");
        await reopenPortableSession("/pos/portable/display",isPortableBrowserClient()?{handoff:result.entryHandoff.nonce}:undefined);return;
      }
      // Existing native/desktop transports may still return the established
      // session DTO. A browser gate never accepts it as a document handoff.
      if(requirePin||"kind" in result)throw new Error("Reload this screen and sign in again to finish updating.");
      if (result.role !== "customer" || !result.current) throw new Error("The customer screen could not be connected. Check this pair ID and passcode.");
      await discardPendingCustomerPair(attempt.requestId);
      try { localStorage.setItem(ROLE_KEY, "customer"); } catch { /* Cookie stores enrollment. */ }
      const host = getAppLocalHost();
      if (host.isNative) await reopenPortableSession("/pos/portable/display");
      else { router.replace("/pos/portable/display"); router.refresh(); }
    } catch (cause) {
      if ((cause as { status?: number })?.status === 401 && attemptRequestId){await discardPendingCustomerPair(attemptRequestId);attemptRef.current=null;setTransfer(null);}
      setError(cause instanceof Error ? cause.message : "The display could not be connected."); setRequiresReload((cause as {status?:number;requiresReload?:boolean})?.status===426||(cause as {requiresReload?:boolean})?.requiresReload===true);
    }
    finally { setBusy(false); }
  }
  function pair(event:React.FormEvent<HTMLFormElement>){event.preventDefault();void connectCustomer();}
  function cancelTransfer(){const request=attemptRef.current?.requestId;if(request)void discardPendingCustomerPair(request);attemptRef.current=null;setTransfer(null);setPasscode("");setError("");}
  return <section className={styles.entry} aria-label={t("Reylumi POS")}>
    {!desktop && !transfer && <div className={styles.roles} role="group" aria-label={t("Use this device as")}>
      <button type="button" disabled={!hydrated || busy} aria-pressed={role === "staff"} onClick={() => choose("staff")}><WorkspaceText text="POS" /></button>
      <button type="button" disabled={!hydrated || busy} aria-pressed={role === "customer"} onClick={() => choose("customer")}><WorkspaceText text="Customer screen" /></button>
    </div>}
    {desktop || role === "staff" ? <PortablePosLoginForm rememberedAccessId={rememberedAccessId} localIdChange={requirePin} /> : transfer ? <PortableTransferConfirmation title="Transfer customer screen to this device?" description="The previous customer screen will be signed out. The POS stays signed in." deviceLabel={transfer.deviceLabel} pending={busy} error={error} slow={slow} requiresReload={requiresReload} onReload={()=>void reopenPortableSession("/pos/portable/display")} onConfirm={()=>void connectCustomer(transfer)} onBack={cancelTransfer}/> : <>
      <form className={loginStyles.form} onSubmit={pair} aria-label="Connect customer screen" aria-busy={!hydrated || busy}>
        <label className={loginStyles.field}><WorkspaceText text="Pair ID" /><input name="access_id" autoComplete="username" required disabled={!hydrated||busy||Boolean(transfer)} minLength={3} maxLength={48} value={pairId} onChange={event=>setPairId(event.target.value)} /></label>
        <label className={loginStyles.field}><WorkspaceText text="4-digit passcode" /><input name="passcode" type="password" autoComplete="current-password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required disabled={!hydrated||busy||Boolean(transfer)} value={passcode} onChange={event=>setPasscode(event.target.value.replace(/[^0-9]/g,''))} /></label>
        {error && <p className={loginStyles.error} role="alert">{t(error)}</p>}
        {requiresReload && <button type="button" onClick={() => void reopenPortableSession("/pos/portable/display")}><WorkspaceText text="Reload customer screen" /></button>}
        <button className={loginStyles.primary} type="submit" disabled={!hydrated||busy}><WorkspaceText text={busy ? "Connecting" : "Connect"} /></button>
      </form>
      <PortableInstallHelp compact />
    </>}
  </section>;
}
