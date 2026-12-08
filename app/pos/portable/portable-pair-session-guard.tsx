"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { WorkspaceText } from "@/components/workspace-language";
import { useNativeDialogNavigation, useOverlayPortalHost } from "@/components/overlay-dismissal";
import { workstationRequest } from "@/lib/portable-workstation-client";
import { reopenPortableSession } from "@/lib/portable-session-reentry";
import { revokePortablePreparedSession } from "@/lib/portable-session-cache";
import { persistPortableSessionDenial, readPortableSessionDenial, portableSessionDenialKey, PORTABLE_SESSION_DENIED, type PortableSessionDenied } from "@/lib/portable-session-denial";
import { boundedPortableRead, checkpointPortableSession, portableSessionIdentity, portableWindowPaused, PORTABLE_WINDOW_OWNERSHIP, PORTABLE_SESSION_LOST, type PortableSessionLoss } from "@/lib/portable-session-lifecycle";

type Props = { scope: string; generation?: string; children: ReactNode };
type SessionFence = PortableSessionLoss["reason"] | "storage-unavailable";
const FINISHING = "An operation is finishing. Keep this screen open; saved work has been kept.";

/** Only this coordinator fences/retires a revoked generation and permits leaving. */
export function PortablePairSessionGuard(props: Props) {
  return <ScopedPortablePairSessionGuard key={portableSessionIdentity(props.scope, props.generation)} {...props} />;
}

function ScopedPortablePairSessionGuard({ scope, generation, children }: Props) {
  const host = useOverlayPortalHost();
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useNativeDialogNavigation(dialog);
  const lossRef = useRef<SessionFence | null>(null);
  const pausedRef = useRef(false);
  const [loss, setLoss] = useState<SessionFence | null>(null);
  const [windowPaused, setWindowPaused] = useState(false);
  const [message, setMessage] = useState("");
  const [denialWarning,setDenialWarning] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [checking, setChecking] = useState(false);
  const retry = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    let active = true, reading = false, retired = false, revocationRemembered = false;
    const raiseFence = (again = false) => {
      const element = dialog.current;
      if (!active || !element?.isConnected) return;
      // Native Back adapters also find the last visible dialog in DOM order.
      // Keep that target aligned with this top-layer fence, not a pending form.
      if (element.parentElement?.lastElementChild !== element) element.parentElement?.append(element);
      if (again && element.open) element.close();
      if (!element.open) element.showModal();
    };
    const fence = (reason: SessionFence) => {
      if (!active) return;
      lossRef.current = lossRef.current === "revoked" ? "revoked" : reason;
      if(reason==="revoked"&&!revocationRemembered){
        revocationRemembered=true;
        if(!persistPortableSessionDenial(scope,generation))setDenialWarning("This ID was signed out, but this device could not save its offline denial. Keep this screen open and connect before reopening POS.");
        if(generation)void revokePortablePreparedSession(scope,generation).catch(()=>{if(active)setDenialWarning("This ID was signed out. Offline access could not be cleared; keep this screen open and reconnect before reopening POS.");});
      }
      // Also fence a currently focused editor before React commits the overlay.
      content.current?.setAttribute("inert", "");
      raiseFence();
      setLoss(lossRef.current);
    };
    const retire = () => {
      if (!active || !lossRef.current || retired) return;
      const saved = checkpointPortableSession(scope, generation);
      if (saved.busy || saved.operationBusy) {
        setMessage(FINISHING);
        return;
      }
      // A storage failure must not reserve a dead writer indefinitely. Leaving
      // still requires explicit acceptance below; original slot bytes stay put.
      retired = true;
      setMessage(current => current === FINISHING ? "" : current);
      window.dispatchEvent(new CustomEvent("kingpos:pair-writer-retired", { detail: { ownershipScope: scope + ":" + generation, saved: saved.saved } }));
    };
    const lost = (event: Event) => {
      const detail = (event as CustomEvent<PortableSessionLoss>).detail;
      if (detail?.scope !== scope || detail.generation !== generation || !["revoked", "update-required"].includes(detail.reason)) return;
      fence(detail.reason); retire();
    };
    const pause = (paused: boolean) => {
      pausedRef.current = paused; setWindowPaused(paused);
      if (paused) { content.current?.setAttribute("inert", ""); raiseFence(); }
      else if (!lossRef.current) { content.current?.removeAttribute("inert"); dialog.current?.close(); setConfirmLeave(false); }
    };
    const ownership = (event: Event) => {
      const detail = (event as CustomEvent<{ ownershipScope?: string; owned?: boolean }>).detail;
      if (detail?.ownershipScope === scope + ":" + generation && typeof detail.owned === "boolean") pause(!detail.owned);
    };
    const remembered = (event: Event) => {
      if(event.type==="storage"){
        if((event as StorageEvent).key!==portableSessionDenialKey(scope,generation)||readPortableSessionDenial(scope,generation)!=="denied")return;
      }else{const detail=(event as CustomEvent<PortableSessionDenied>).detail;if(detail?.scope!==scope||detail.generation!==generation)return;}
      if(lossRef.current!=="revoked"){fence("revoked");retire();}
    };
    const check = async () => {
      if (!active || reading || lossRef.current || !navigator.onLine || document.visibilityState === "hidden") return;
      reading = true; setChecking(true);
      try {
        await boundedPortableRead(workstationRequest({ action: "staffAdmission", scope, generation }));
        if (active) setMessage("");
      } catch (error) {
        if (!active) return;
        const status = (error as { status?: number }).status;
        if ([401, 403, 409, 426].includes(status ?? 0)) { fence(status === 426 ? "update-required" : "revoked"); retire(); }
        else setMessage("The connection could not be checked. Saved work stays on this device. Try again when connected.");
      } finally { reading = false; if (active) setChecking(false); }
    };
    const visible = () => { if (document.visibilityState !== "hidden") void check(); };
    // An already-running action may finish by opening another native dialog.
    // Preserve that action/dialog, but keep the revoked session's fence on top.
    const focus = (event: FocusEvent) => {
      if ((lossRef.current || pausedRef.current) && dialog.current?.open && event.target instanceof Node && !dialog.current.contains(event.target)) raiseFence(true);
    };
    const overlays = new MutationObserver(records => {
      if ((lossRef.current || pausedRef.current) && records.some(record => record.target instanceof HTMLDialogElement && record.target !== dialog.current && record.target.open)) raiseFence(true);
    });
    if (host) overlays.observe(host, { subtree: true, attributes: true, attributeFilter: ["open"] });
    document.addEventListener("focusin", focus, true);
    retry.current = () => void check();
    window.addEventListener(PORTABLE_SESSION_LOST, lost);
    window.addEventListener(PORTABLE_WINDOW_OWNERSHIP, ownership);
    window.addEventListener(PORTABLE_SESSION_DENIED, remembered);window.addEventListener("storage",remembered);
    pause(portableWindowPaused(scope + ":" + generation));
    const denied=readPortableSessionDenial(scope,generation);
    if(denied==="denied"){fence("revoked");retire();}
    else if(denied==="unavailable")fence("storage-unavailable");
    else if (lossRef.current) { fence(lossRef.current); retire(); } else void check();
    const timer = setInterval(() => void check(), 10000), retirement = setInterval(retire, 250);
    window.addEventListener("online", visible); window.addEventListener("focus", visible); window.addEventListener("pageshow", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false; retry.current = null; clearInterval(timer); clearInterval(retirement);
      overlays.disconnect(); document.removeEventListener("focusin", focus, true);
      window.removeEventListener(PORTABLE_SESSION_LOST, lost);
      window.removeEventListener(PORTABLE_WINDOW_OWNERSHIP, ownership);
      window.removeEventListener(PORTABLE_SESSION_DENIED,remembered);window.removeEventListener("storage",remembered);
      window.removeEventListener("online", visible); window.removeEventListener("focus", visible); window.removeEventListener("pageshow", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [scope, generation, host]);

  // This owns navigation. Neither the Bridge nor a timeout may leave a pending
  // mutation or bypass the explicit storage-loss decision.
  async function signIn(acceptLoss = false) {
    const saved = checkpointPortableSession(scope, generation);
    if (saved.busy || saved.operationBusy) { setMessage(FINISHING); return; }
    if (!saved.saved && !acceptLoss) { setConfirmLeave(true); setMessage("Device storage is unavailable. Continuing may lose unsaved work from the old ID. Synced tickets are kept."); return; }
    try {
      await reopenPortableSession();
    } catch { setMessage("Connect to sign in again. Your saved work has been kept."); }
  }

  return <>
    {!loss && message && <p className="bg-amber-50 px-4 py-2 text-sm text-amber-900" role="status"><WorkspaceText text={message} /> <button type="button" disabled={checking} className="min-h-12 underline" onClick={() => retry.current?.()}><WorkspaceText text={checking ? "Checking…" : "Check again"} /></button></p>}
    {host && createPortal(<dialog ref={dialog} aria-label={!loss && windowPaused ? "POS window paused" : loss === "storage-unavailable" ? "POS storage unavailable" : loss === "update-required" ? "POS update required" : "Pair signed out"} role="alertdialog" aria-modal="true"
      className="fixed inset-0 m-auto max-h-[90dvh] w-full max-w-lg! overflow-y-auto rounded-2xl border-0 bg-white p-6 text-center text-zinc-950 shadow-xl backdrop:bg-black/50"
      onCancel={event => event.preventDefault()}>
      <h1 className="text-xl font-semibold"><WorkspaceText text={!loss && windowPaused ? "Confirm POS window access" : loss === "storage-unavailable" ? "Check device storage before continuing" : loss === "update-required" ? "Update POS before continuing" : "This pair is no longer authorized"} /></h1>
      <p className="mt-3"><WorkspaceText text={!loss && windowPaused ? "This POS is waiting for exclusive window access. Close the other POS window and check again. Saved work stays on this device." : loss === "storage-unavailable" ? "This device could not check whether this ID was previously signed out. Saved work stays on this device. Restore storage access and reopen Portable POS." : loss === "update-required" ? "This POS needs the current connection protocol. Saved work stays on this device. Reload when the current operation has finished." : "This pair was signed out, or its ID was changed, deleted or locked. Sign in with a valid ID and current passcode. Work from the old ID is not transferred to a different ID."} /></p>
      {!loss && windowPaused && <button className="mt-5 min-h-12 rounded-xl border px-5 font-semibold" onClick={() => window.dispatchEvent(new Event("focus"))}><WorkspaceText text="Check window access" /></button>}
      <button className="mt-5 min-h-12 rounded-xl border px-5 font-semibold" onClick={() => void signIn()}><WorkspaceText text={!loss && windowPaused ? "Reopen Portable POS" : loss === "update-required" ? "Reload Portable POS" : "Sign in again"} /></button>
      {message && <p role="status" className="mt-3"><WorkspaceText text={message} /></p>}
      {denialWarning && <p role="alert" className="mt-3"><WorkspaceText text={denialWarning} /></p>}
      {confirmLeave && <button className="mt-3 min-h-12 rounded-xl bg-orange-700 px-5 font-semibold text-white" onClick={() => void signIn(true)}><WorkspaceText text="Accept loss & go to sign in" /></button>}
    </dialog>, host)}
    <div ref={content} style={{ display: "contents" }} inert={Boolean(loss) || windowPaused || undefined}>{children}</div>
  </>;
}
