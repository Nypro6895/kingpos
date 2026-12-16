"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { WorkspaceText } from "@/components/workspace-language";
import { PortableEntry } from "./portable-entry";
import { clearPortableEntryQuery, consumePortableBrowserEntry, exitPortableBrowserRole, forgetPortableBrowserAdmission, isPortableBrowserClient, portableBrowserAdmitted, portableBrowserAuthorityKey, PORTABLE_HANDOFF_PARAMETER, preparePortableBrowserDocument, subscribePortableBrowserAdmission, type PortableBrowserAuthority } from "@/lib/portable-browser-entry";
import { checkpointPortableSession, signalPortableSessionLoss, PORTABLE_SESSION_LOST, type PortableSessionLoss } from "@/lib/portable-session-lifecycle";
import { portableCustomerRoleBusy } from "@/lib/portable-workstation-client";
import { reopenPortableSession } from "@/lib/portable-session-reentry";
import { desktopDevice, type DesktopSessionState } from "@/lib/portable-device-storage";

type BrowserRoleContext=PortableBrowserAuthority&{setExiting:(value:boolean)=>void; desktop?: boolean};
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
  if (browser === false) return role === "staff" && desktopDevice()?.session && expectedStaff ? <DesktopPosSessionGate key={key} authority={authority} accessId={accessId}>{children}</DesktopPosSessionGate> : children;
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

/** Native admission is persisted by main, never by browser storage. A cached
 * document cannot resume after a local logout without a fresh PIN admission. */
function DesktopPosSessionGate({ authority, accessId, children }: { authority: PortableBrowserAuthority; accessId: string; children: ReactNode }) {
  const [state, setState] = useState<DesktopSessionState | null>(null), [error, setError] = useState("");
  const [exiting, setExiting] = useState(false);
  useEffect(() => {
    const session = desktopDevice()?.session;
    if (!session || !authority.expectedStaff) return;
    let active = true;
    const unsubscribe = session.onState(value => { if (active) setState(value); });
    let lost = false;
    const retire = () => {
      if (!lost || !authority.expectedStaff) return;
      const saved = checkpointPortableSession(authority.scope, authority.expectedStaff.generation);
      if (saved.saved && !saved.busy && !saved.operationBusy) { lost = false; void session.lock({ scope: authority.scope, generation: authority.expectedStaff.generation }).catch(() => {}); }
    };
    const revoked = (event: Event) => { const detail = (event as CustomEvent<PortableSessionLoss>).detail; if (detail?.scope === authority.scope && detail.generation === authority.expectedStaff?.generation) { lost = true; retire(); } };
    window.addEventListener(PORTABLE_SESSION_LOST, revoked); const retirement = setInterval(retire, 250);
    void session.admit({ scope: authority.scope, generation: authority.expectedStaff.generation }).then(value => { if (active) setState(value); }).catch(() => {
      if (!active) return;
      setError("Enter the current ID and passcode to open this POS. The customer screen stays connected.");
      setState({ locked: true, scope: authority.scope, generation: authority.expectedStaff!.generation, customer: null, exitPending: false });
    });
    return () => { active = false; unsubscribe(); clearInterval(retirement); window.removeEventListener(PORTABLE_SESSION_LOST, revoked); };
  }, [authority.scope, authority.expectedStaff]);
  if (!state) return <main className="grid min-h-dvh place-items-center bg-zinc-100"><p role="status"><WorkspaceText text="Checking sign-in…" /></p></main>;
  if (state.locked || state.scope !== authority.scope || state.generation !== authority.expectedStaff?.generation) return <main className="grid min-h-dvh place-items-center bg-zinc-100 p-4"><section>{error && <p className="mb-4 max-w-sm text-sm" role="status"><WorkspaceText text={error} /></p>}<PortableEntry rememberedAccessId={accessId} initialRole="staff" requirePin /></section></main>;
  return <BrowserRole.Provider value={{ ...authority, setExiting, desktop: true }}><div style={{ display: "contents" }} data-portable-native-role-body inert={exiting || undefined}>{children}</div></BrowserRole.Provider>;
}

export function PortableOwnRoleExit({ settingRow = false }: { settingRow?: boolean }) {
  const authority = usePortableBrowserRole();
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  const financialMessage="Finish or remove the pending gift card or reward request before signing out. Your work is kept.";
  if (!authority) return null;
  async function exit() {
    if (!authority || pending) return;
    const saved = authority.role === "staff" ? checkpointPortableSession(authority.scope, authority.expectedStaff?.generation) : { saved: true, busy: false, operationBusy: false, waitingForEditor: false, financialPending: false };
    // `busy` is a nonempty ticket, not an in-flight operation. Explicit sign-out
    // keeps that work after a successful durable checkpoint; a missing editor
    // response or unfinished mutation still prevents leaving this session.
    // Older editors cannot prove that dirty work has no staged financial state.
    if (saved.operationBusy || saved.waitingForEditor || portableCustomerRoleBusy() || saved.busy && saved.financialPending===undefined) { setError("An operation is finishing. Keep this screen open."); return; }
    if (saved.financialPending===true) { setError(financialMessage); return; }
    if (!saved.saved) { setError("Saved work could not be confirmed. Keep this screen open and try again."); return; }
    authority.setExiting(true);setPending(true); setError("");
    try {
      if (authority.desktop && authority.expectedStaff) {
        await desktopDevice()!.session!.lock({ scope: authority.scope, generation: authority.expectedStaff.generation });
        // Main's persisted lock immediately unmounts the editor, keeps the
        // Customer window open and retries only this exact role's exit.
        return;
      }
      await exitPortableBrowserRole(authority);
      if (authority.role === "staff") signalPortableSessionLoss({ scope: authority.scope, generation: authority.expectedStaff?.generation, reason: "revoked" });
      const confirmed=authority.role==="staff"?checkpointPortableSession(authority.scope,authority.expectedStaff?.generation):{saved:true,busy:false,operationBusy:portableCustomerRoleBusy(),waitingForEditor:false,financialPending:false};
      if(confirmed.financialPending===true){setError(financialMessage);return;}
      if(!confirmed.saved||confirmed.operationBusy||confirmed.waitingForEditor||confirmed.busy&&confirmed.financialPending===undefined){setError("This session is signed out. Keep this screen open until the current operation and saved work finish.");return;}
      forgetPortableBrowserAdmission(authority);
      await reopenPortableSession(authority.role==="customer"?"/pos/portable/display":"/pos/portable");
    } catch { setError("Sign-out could not be confirmed. Reconnect and try again."); }
    finally { authority.setExiting(false);setPending(false); }
  }
  const button = <button type="button" className={settingRow ? undefined : "min-h-11 underline underline-offset-4"} disabled={pending} onClick={() => void exit()}><WorkspaceText text={pending ? "Signing out…" : authority.role === "staff" ? "Sign out this POS" : "Sign out this screen"} /></button>;
  return <div>{settingRow ? <div className="device-list-row"><span><WorkspaceText text="This session" /></span>{button}</div> : button}{error && <p role="alert"><WorkspaceText text={error} /></p>}</div>;
}
