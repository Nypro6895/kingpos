"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { WorkspaceText } from "@/components/workspace-language";
import { PortableEntry } from "./portable-entry";
import { clearPortableEntryQuery, consumePortableBrowserEntry, exitPortableBrowserRole, forgetPortableBrowserAdmission, isPortableBrowserClient, portableBrowserAdmitted, portableBrowserAuthorityKey, PORTABLE_HANDOFF_PARAMETER, preparePortableBrowserDocument, subscribePortableBrowserAdmission, type PortableBrowserAuthority } from "@/lib/portable-browser-entry";
import { checkpointPortableSession, signalPortableSessionLoss } from "@/lib/portable-session-lifecycle";
import { portableCustomerRoleBusy } from "@/lib/portable-workstation-client";
import { reopenPortableSession } from "@/lib/portable-session-reentry";

type BrowserRoleContext=PortableBrowserAuthority&{setExiting:(value:boolean)=>void};
const BrowserRole = createContext<BrowserRoleContext | null>(null);
const subscribePresentation = () => () => {};
export function usePortableBrowserRole() { return useContext(BrowserRole); }

/** Hosted browser documents require their own one-use PIN admission. Native
 * and Windows keep their existing durable/offline boot and authentication. */
export function PortableBrowserPinGate({ role, scope, accessId = "", expectedStaff, expectedCustomer, nativeExpected = false, children }: PortableBrowserAuthority & { accessId?: string; nativeExpected?: boolean; children: ReactNode }) {
  const authority = { role, scope, expectedStaff, expectedCustomer }, key = portableBrowserAuthorityKey(authority);
  const admitted = useSyncExternalStore(subscribePortableBrowserAdmission, () => portableBrowserAdmitted(authority), () => false);
  const browser = useSyncExternalStore(subscribePresentation, isPortableBrowserClient, () => !nativeExpected);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [exiting,setExiting]=useState(false);
  const [retryable,setRetryable]=useState(false),[retry,setRetry]=useState(0);
  useEffect(() => {
    if (!browser) return;
    let active = true;
    let clearQuery=true;
    const nonce = new URL(location.href).searchParams.get(PORTABLE_HANDOFF_PARAMETER);
    void Promise.resolve().then(async () => {
      if (portableBrowserAdmitted(authority)) return;
      if(active){setChecking(true);setError("");setRetryable(false);}
      await preparePortableBrowserDocument();
      if (nonce) await consumePortableBrowserEntry(authority, nonce);
    }).catch(cause => {
      const unknown=Boolean(nonce)&&![401,403,409,426].includes((cause as {status?:number})?.status??0);
      if(unknown)clearQuery=false;
      if (active) {setRetryable(unknown);setError(cause instanceof Error ? cause.message : "Sign in again to open this screen.");}
    }).finally(() => {
      if (active) { setChecking(false); if(clearQuery)clearPortableEntryQuery(); }
    });
    return () => { active = false; };
    // The exact role snapshot, not a retained render object, defines admission.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, browser, retry]);
  useEffect(() => {
    if (browser !== true || !admitted) return;
    const exit = (event: PageTransitionEvent) => {
      if (event.persisted || !portableBrowserAdmitted(authority) || portableCustomerRoleBusy()) return;
      const saved = role === "staff" ? checkpointPortableSession(scope, expectedStaff?.generation) : { saved: true, busy: false, operationBusy: false };
      if (!saved.saved || saved.busy || saved.operationBusy) return;
      void exitPortableBrowserRole(authority).then(() => forgetPortableBrowserAdmission(authority)).catch(() => {});
    };
    window.addEventListener("pagehide", exit);
    return () => window.removeEventListener("pagehide", exit);
    // Activity disconnects effects without ending this document's admission.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, browser, admitted]);
  if (browser === false) return children;
  if (admitted) return <BrowserRole.Provider value={{...authority,setExiting}}><div style={{display:"contents"}} data-portable-browser-role-body inert={exiting||undefined}>{children}</div></BrowserRole.Provider>;
  return <main className="grid min-h-dvh place-items-center bg-zinc-100 px-4 py-8" data-portable-browser-pin-gate>
    {checking ? <p role="status"><WorkspaceText text="Checking sign-in…" /></p> : <section className="grid w-full max-w-sm gap-3">
      <h1 className="text-center text-xl font-semibold"><WorkspaceText text={role === "staff" ? "Sign in to POS" : "Connect customer screen"} /></h1>
      {error && <p role="alert"><WorkspaceText text={error} /></p>}
      {retryable&&<button type="button" className="min-h-11 underline" onClick={()=>setRetry(value=>value+1)}><WorkspaceText text="Check sign-in again"/></button>}
      <PortableEntry rememberedAccessId={accessId} initialRole={role} requirePin />
    </section>}
  </main>;
}

export function PortableOwnRoleExit({ settingRow = false }: { settingRow?: boolean }) {
  const authority = usePortableBrowserRole();
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  if (!authority) return null;
  async function exit() {
    if (!authority || pending) return;
    const saved = authority.role === "staff" ? checkpointPortableSession(authority.scope, authority.expectedStaff?.generation) : { saved: true, busy: false, operationBusy: false };
    if (saved.busy || saved.operationBusy || portableCustomerRoleBusy()) { setError("An operation is finishing. Keep this screen open."); return; }
    if (!saved.saved) { setError("Saved work could not be confirmed. Keep this screen open and try again."); return; }
    authority.setExiting(true);setPending(true); setError("");
    try {
      await exitPortableBrowserRole(authority);
      if (authority.role === "staff") signalPortableSessionLoss({ scope: authority.scope, generation: authority.expectedStaff?.generation, reason: "revoked" });
      const confirmed=authority.role==="staff"?checkpointPortableSession(authority.scope,authority.expectedStaff?.generation):{saved:true,busy:false,operationBusy:portableCustomerRoleBusy()};
      if(!confirmed.saved||confirmed.busy||confirmed.operationBusy){setError("This session is signed out. Keep this screen open until the current operation and saved work finish.");return;}
      forgetPortableBrowserAdmission(authority);
      await reopenPortableSession(authority.role==="customer"?"/pos/portable/display":"/pos/portable");
    } catch { setError("Sign-out could not be confirmed. Reconnect and try again."); }
    finally { authority.setExiting(false);setPending(false); }
  }
  const button = <button type="button" className={settingRow ? undefined : "min-h-11 underline underline-offset-4"} disabled={pending} onClick={() => void exit()}><WorkspaceText text={pending ? "Signing out…" : authority.role === "staff" ? "Sign out this POS" : "Sign out this screen"} /></button>;
  return <div>{settingRow ? <div className="device-list-row"><span><WorkspaceText text="This session" /></span>{button}</div> : button}{error && <p role="alert"><WorkspaceText text={error} /></p>}</div>;
}
