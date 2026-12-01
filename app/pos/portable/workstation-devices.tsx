"use client";
import { useRef, useState } from "react";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import { workstationRequest, workstationChanged } from "@/lib/portable-workstation-client";
import type { PortableWorkstationSession } from "@/types/portable-workstation";
import styles from "./portable-devices.module.css";

export function WorkstationDevices() {
 const t=useWorkspaceTranslation(), dialog=useRef<HTMLDialogElement>(null);
 useNativeDialogNavigation(dialog);
 const [session,setSession]=useState<PortableWorkstationSession|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const [code,setCode]=useState<{code:string;expiresAt:string|number;replacing?:string}|null>(null);
 const [removing,setRemoving]=useState<string|null>(null);
 async function load(){setBusy(true);setError("");try{setSession(await workstationRequest<PortableWorkstationSession>(undefined,"staff"));}catch(e){setError(e instanceof Error?e.message:"Devices could not load.");}finally{setBusy(false);}}
 async function run(action:string,connectionId?:string){if(busy)return;setBusy(true);setError("");try{
  const r=await workstationRequest<PortableWorkstationSession&{code?:string;expiresAt?:string|number}>({action:action==='replace'?'code':action,...(connectionId?(action==='replace'?{replaceConnectionId:connectionId}:{connectionId}):{})});
  setSession(r);setCode(r.code?{code:r.code,expiresAt:r.expiresAt??"",replacing:action==='replace'?session?.current?.connections?.find(c=>c.id===connectionId)?.label:undefined}:null);setRemoving(null);workstationChanged();
 }catch(e){setError(e instanceof Error?e.message:"The device could not be updated.");}finally{setBusy(false);}}
 const current=session?.current;
 return <><button type="button" className={styles.trigger} aria-label={t("Devices for this counter")} title={t("Devices for this counter")} onClick={()=>{dialog.current?.showModal();void load();}}>
 <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="2" y="3" width="14" height="11" rx="2"/><path d="M9 14v6m-4 0h8"/><rect x="18" y="8" width="4" height="12" rx="1"/></svg></button>
 <dialog ref={dialog} className={styles.dialog} aria-label={t("Devices for this counter")}><header className={styles.header}><h2><WorkspaceText text="Customer screens"/></h2><button type="button" aria-label={t("Close")} onClick={()=>dialog.current?.close()}>×</button></header>
 <div className={styles.content} aria-busy={busy}>{error&&<p className={styles.error} role="alert">{t(error)}</p>}
 {!session&&<button disabled={busy} onClick={()=>void load()}><WorkspaceText text={busy?"Loading…":"Try again"}/></button>}
 {current&&<section className={styles.section}><h3>{current.label}</h3><p><WorkspaceText text="Customer screens pair with a code. Do not sign in with the POS ID on the customer screen."/></p><p><WorkspaceText text="One screen can interact. The others can view only. This list shows pairing permission, not whether a screen is open now."/></p>
 <div className={styles.actions}><button type="button" className={styles.primary} disabled={busy} onClick={()=>void run("code")}><WorkspaceText text="Add customer screen"/></button><button type="button" className={styles.secondary} disabled={busy} onClick={()=>void load()}><WorkspaceText text="Refresh list"/></button></div>
 {code&&<div className={styles.codePanel} role="status">{code.replacing&&<><p><WorkspaceText text="Replacement for"/>: {code.replacing}</p><p><WorkspaceText text="The old screen keeps its access until this code is used."/></p></>}<p><WorkspaceText text="On the other device, choose Customer screen and enter this code."/></p><p className={styles.code}>{code.code}</p><p><WorkspaceText text="Valid until"/> {new Date(code.expiresAt).toLocaleTimeString()}. <WorkspaceText text="This code can be used once."/></p></div>}
 {!current.connections?.length&&<p><WorkspaceText text="No customer screens paired. Add a screen to get a pairing code."/></p>}
 {!!current.connections?.length&&<p><WorkspaceText text="Paired screens"/></p>}
 {current.connections?.map(c=><div key={c.id} className={styles.section}><h3>{c.label}</h3><p><WorkspaceText text={c.canInteract?"Interaction enabled":"View only"}/></p><p><WorkspaceText text="Last server contact"/>: {new Date(c.lastSeenAt).toLocaleString()}</p><div className={styles.actions}>
 {!c.canInteract&&<button type="button" className={styles.secondary} disabled={busy} onClick={()=>void run("controlCustomer",c.id)}><WorkspaceText text="Use this screen for interaction"/></button>}
 <button type="button" className={styles.secondary} disabled={busy} onClick={()=>void run("replace",c.id)}><WorkspaceText text="Replace screen"/></button>
 <button type="button" className={styles.secondary} disabled={busy} aria-label={t("Remove")+" "+c.label} onClick={()=>setRemoving(c.id)}><WorkspaceText text="Remove screen"/></button></div></div>)}
 {removing&&<div className={styles.warning} role="alertdialog" aria-label={t("Remove customer screen")}><h3>{current.connections?.find(c=>c.id===removing)?.label}</h3><p><WorkspaceText text="Remove this customer screen? It will need a new code to reconnect."/></p><div className={styles.actions}><button type="button" className={styles.secondary} disabled={busy} onClick={()=>void run("removeCustomer",removing)}><WorkspaceText text="Remove screen"/></button><button type="button" className={styles.secondary} disabled={busy} onClick={()=>setRemoving(null)}><WorkspaceText text="Cancel"/></button></div></div>}
 </section>}
 {session&&!current&&<p role="status"><WorkspaceText text="Sign in again to finish registering this device. To move a POS ID, ask the owner to release its registered device first."/></p>}
 </div></dialog></>;
}
