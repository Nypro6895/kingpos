"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { WorkspaceText } from "@/components/workspace-language";
import { expectedPortableNativePlatform, nativePortableDevice, PORTABLE_NATIVE_HOST_READY, PORTABLE_NATIVE_STORAGE_FAILED } from "@/lib/portable-device-storage";
import type { PortableNativePlatform } from "@/lib/portable-native-platform";
import { preparePortableNativeStorage } from "@/lib/portable-native-client";
import { reopenPortableSession } from "@/lib/portable-session-reentry";
import { checkpointPortableSession } from "@/lib/portable-session-lifecycle";
import { readPortableSessionDenial, portableSessionDenialKey, PORTABLE_SESSION_DENIED, type PortableSessionDenied } from "@/lib/portable-session-denial";

type State = "checking" | "ready" | "failed" | "locked" | "expired";

/** Do not mount an editor until the native vault has durable scoped authority. */
export function PortableNativeStorageBoundary({ scope, generation, preparedAt = 0, children, nativeExpected = false }: { scope: string; generation?: string; preparedAt?: number; children: ReactNode; nativeExpected?: boolean | PortableNativePlatform }) {
  const expected = nativeExpected || expectedPortableNativePlatform() || false;
  const needsAdmission = Boolean(expected || nativePortableDevice());
  const denial=readPortableSessionDenial(scope,generation),denied=denial==="denied",unreadable=denial==="unavailable";
  const [result, setResult] = useState<{ scope: string; state: State }>({ scope, state: denied ? "locked" : unreadable ? "failed" : needsAdmission ? "checking" : "ready" });
  const [openedScope, setOpenedScope] = useState<string | null>(needsAdmission||denied||unreadable ? null : scope);
  const [attempt, setAttempt] = useState(0);
  const [message,setMessage] = useState("");
  const [confirmLeave,setConfirmLeave] = useState(false);
  const lockedScope = useRef<string | null>(null);
  const renewalRequested = useRef<number | null>(null);
  useEffect(() => {
    let active = true;
    let revoked = false;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const admissionChanged = (state: State) => window.dispatchEvent(new CustomEvent("kingpos:receipt-admission-changed", { detail: { scope, state } }));
    const publish = (state: State) => { if (active) { setResult({ scope, state }); admissionChanged(state); } };
    const lock = () => { lockedScope.current = scope; revoked = true; publish("locked"); };
    const fail = (event: Event) => { const failedScope = (event as CustomEvent<{ scope?: string }>).detail?.scope; if (failedScope && failedScope !== scope) return; revoked = true; publish("failed"); };
    const reset = () => { if (lockedScope.current === scope) return; revoked = true; publish("checking"); setAttempt(value => value + 1); };
    const denialChanged=(event:Event)=>{
      if(event.type==="storage"){if((event as StorageEvent).key!==portableSessionDenialKey(scope,generation)||readPortableSessionDenial(scope,generation)!=="denied")return;}
      else{const detail=(event as CustomEvent<PortableSessionDenied>).detail;if(detail?.scope!==scope||detail.generation!==generation)return;}
      lock();
    };
    window.addEventListener("kingpos:portable-lock", lock);
    window.addEventListener("kingpos:native-portable-lock", lock);
    window.addEventListener("reylumi:app-local-reset", reset);
    window.addEventListener("kingpos:native-writer-reset", reset);
    window.addEventListener(PORTABLE_NATIVE_STORAGE_FAILED, fail);
    window.addEventListener(PORTABLE_NATIVE_HOST_READY, reset);
    window.addEventListener(PORTABLE_SESSION_DENIED,denialChanged);window.addEventListener("storage",denialChanged);
    const denial=readPortableSessionDenial(scope,generation);
    if (lockedScope.current === scope||denial==="denied") {lockedScope.current=scope;publish("locked");}
    else if(denial==="unavailable")publish("failed");
    else {
      if (needsAdmission) publish("checking");
      void preparePortableNativeStorage(scope, expected).then(readiness => {
        if (!active || revoked) return;
        setOpenedScope(scope);
        publish("ready");
        if (readiness) expiry = setTimeout(() => publish("expired"), Math.max(0, Math.min(2_147_483_647, Date.parse(readiness.expiresAt) - Date.now())));
      }).catch(() => { if (!revoked) publish("failed"); });
    }
    return () => { active = false; admissionChanged("checking"); clearTimeout(expiry); window.removeEventListener("kingpos:portable-lock", lock); window.removeEventListener("kingpos:native-portable-lock", lock); window.removeEventListener("reylumi:app-local-reset", reset); window.removeEventListener("kingpos:native-writer-reset", reset); window.removeEventListener(PORTABLE_NATIVE_STORAGE_FAILED, fail); window.removeEventListener(PORTABLE_NATIVE_HOST_READY, reset);window.removeEventListener(PORTABLE_SESSION_DENIED,denialChanged);window.removeEventListener("storage",denialChanged); };
  }, [scope, generation, attempt, expected, needsAdmission]);
  const state = result.scope === scope ? result.state : "checking";
  useEffect(()=>{
    // A hosted return may refresh props without replacing this WebView. Only
    // an explicit expired-session recovery can request new vault admission.
    if(state!=="expired"||lockedScope.current===scope||renewalRequested.current===null||!(preparedAt>renewalRequested.current))return;
    renewalRequested.current=null;
    setAttempt(value=>value+1);
  },[preparedAt,state,scope]);
  const ipad = (typeof expected === "string" ? expected : nativePortableDevice()?.platform) === "ios";
  const statusMessage = state === "checking" ? "Opening POS storage…" : state === "locked" ? (ipad ? "POS is locked. Your saved tickets remain on this iPad." : "POS is locked. Your saved tickets remain on this device.") : state === "expired" ? (ipad ? "Reconnect to renew this POS session. Your saved tickets remain on this iPad." : "Reconnect to renew this POS session. Your saved tickets remain on this device.") : (ipad ? "Could not open device storage. Your saved tickets remain on this iPad." : "Could not open device storage. Your saved tickets remain on this device.");
  async function reopen(acceptLoss=false){
    const saved=checkpointPortableSession(scope,generation);
    if(saved.busy||saved.operationBusy){setMessage("An operation is finishing. Keep this screen open; saved work has been kept.");return;}
    if(!saved.saved&&!acceptLoss){setConfirmLeave(true);setMessage("Device storage is unavailable. Continuing may lose unsaved work from the old ID. Synced tickets are kept.");return;}
    if(state==="expired")renewalRequested.current=preparedAt;
    try{await reopenPortableSession();}catch{renewalRequested.current=null;setMessage("Connect to reopen Portable POS. Your saved work has been kept.");}
  }
  return <>
    {openedScope === scope && <div className="flex h-full min-h-0 w-full flex-1 flex-col" hidden={state !== "ready"} inert={state !== "ready"} style={state !== "ready" ? { display: "none" } : undefined} aria-hidden={state !== "ready"}>{children}</div>}
    {state !== "ready" && <section className="grid h-full min-h-64 place-items-center p-6 text-center" aria-busy={state === "checking"} data-portable-native-storage={state}><div className="max-w-md space-y-4">
    <p role={state === "checking" ? "status" : "alert"}><WorkspaceText text={statusMessage} /></p>
    {state === "failed" && <button type="button" className="min-h-12 rounded-xl border bg-white px-6" onClick={() => setAttempt(value => value + 1)}><WorkspaceText text="Try again" /></button>}
    {(state === "locked" || state === "expired") && <button type="button" className="min-h-12 rounded-xl border bg-white px-6" onClick={() => void reopen()}><WorkspaceText text="Open Portable POS" /></button>}
    {message && <p role="status"><WorkspaceText text={message} /></p>}
    {confirmLeave && <button type="button" className="min-h-12 rounded-xl border bg-white px-6" onClick={()=>void reopen(true)}><WorkspaceText text="Accept loss & reopen Portable POS" /></button>}
    </div></section>}
  </>;
}
