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
 const [code,setCode]=useState<{code:string;expiresAt:string|number}|null>(null);
 const [removing,setRemoving]=useState<string|null>(null);
 async function load(){setBusy(true);setError("");try{setSession(await workstationRequest<PortableWorkstationSession>(undefined,"staff"));}catch(e){setError(e instanceof Error?e.message:"Devices could not load.");}finally{setBusy(false);}}
 async function run(action:string,connectionId?:string){if(busy)return;setBusy(true);setError("");try{
  const r=await workstationRequest<PortableWorkstationSession&{code?:string;expiresAt?:string|number}>({action:action==='replace'?'code':action,...(connectionId?(action==='replace'?{replaceConnectionId:connectionId}:{connectionId}):{})});
  setSession(r);setCode(r.code?{code:r.code,expiresAt:r.expiresAt??""}:null);setRemoving(null);workstationChanged();
 }catch(e){setError(e instanceof Error?e.message:"The device could not be updated.");}finally{setBusy(false);}}
 const current=session?.current;
 return <><button type="button" className={styles.trigger} aria-label={t("Devices for this counter")} title={t("Devices for this counter")} onClick={()=>{dialog.current?.showModal();void load();}}>
 <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="2" y="3" width="14" height="11" rx="2"/><path d="M9 14v6m-4 0h8"/><rect x="18" y="8" width="4" height="12" rx="1"/></svg></button>
 <dialog ref={dialog} className={styles.dialog} aria-label={t("Devices for this counter")}><header className={styles.header}><h2><WorkspaceText text="Devices for this counter"/></h2><button type="button" aria-label={t("Close")} onClick={()=>dialog.current?.close()}>×</button></header>
 <div className={styles.content} aria-busy={busy}>{error&&<p className={styles.error} role="alert">{t(error)}</p>}
 {!session&&<button disabled={busy} onClick={()=>void load()}><WorkspaceText text={busy?"Loading…":"Try again"}/></button>}
 {current&&<section className={styles.section}><h3>{current.label}</h3><p><WorkspaceText text="Only one customer screen can interact. Other connected screens are view only."/></p>
 <button className={styles.primary} disabled={busy} onClick={()=>void run("code")}><WorkspaceText text="Connect customer screen"/></button>
 {code&&<div role="status"><p><WorkspaceText text="Enter this code on the customer screen"/></p><p className={styles.code}>{code.code}</p><p><WorkspaceText text="Valid until"/> {new Date(code.expiresAt).toLocaleTimeString()}. <WorkspaceText text="This code can be used once."/></p></div>}
 {current.connections?.map(c=><div key={c.id} className={styles.section}><p>{c.label} — <WorkspaceText text={c.canInteract?"Interactive":"View only"}/></p><p><WorkspaceText text="Last contact"/>: {new Date(c.lastSeenAt).toLocaleString()}</p><div className={styles.actions}>
 {!c.canInteract&&<button className={styles.secondary} disabled={busy} onClick={()=>void run("controlCustomer",c.id)}><WorkspaceText text="Allow interaction"/></button>}
 <button className={styles.secondary} disabled={busy} onClick={()=>void run("replace",c.id)}><WorkspaceText text="Create replacement code"/></button>
 <button className={styles.secondary} disabled={busy} aria-label={t("Remove")+" "+c.label} onClick={()=>setRemoving(c.id)}>×</button></div></div>)}
 {removing&&<div className={styles.warning} role="alertdialog" aria-label={t("Remove customer screen")}><p><WorkspaceText text="Remove this customer screen? It will need a new code to reconnect."/></p><button disabled={busy} onClick={()=>void run("removeCustomer",removing)}><WorkspaceText text="Remove"/></button> <button onClick={()=>setRemoving(null)}><WorkspaceText text="Cancel"/></button></div>}
 </section>}
 {session&&!current&&<p role="status"><WorkspaceText text="Sign in again to finish registering this device. To move a POS ID, ask the owner to release its registered device first."/></p>}
 </div></dialog></>;
}
