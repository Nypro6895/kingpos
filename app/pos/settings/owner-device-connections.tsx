"use client";
import { useEffect, useState, useTransition, useRef } from "react";
import { managePortableDeviceAction } from "./actions";
import { WorkspaceText } from "@/components/workspace-language";
type State = { device: { label: string; lastSeenAt: string; revoked: boolean } | null; counters: {id:string;label:string}[]; customers: { id: string; label: string; canInteract: boolean; lastSeenAt: string }[] };
export function OwnerDeviceConnections({ keyId }: { keyId: string }) {
  const [state,setState]=useState<State|null>(null), [error,setError]=useState(""), [label,setLabel]=useState("");
  const [busy,start]=useTransition();
  const [confirm,setConfirm]=useState(false);
  const [counter,setCounter]=useState("");
  const mutating=useRef(false),revision=useRef(0);
  useEffect(()=>{
   let active=true;const load=async(initial=false)=>{if(mutating.current)return;const ticket=++revision.current;try{const result=await managePortableDeviceAction('read',keyId);if(!active||ticket!==revision.current)return;if(result.error)setError(result.error);else{setState(result.data as State);if(initial)setLabel(result.data?.device?.label??'');}}catch{if(active)setError('Reconnect to manage devices.');}};
   void load(true);const refresh=()=>{if(document.visibilityState!=='hidden')void load();};const timer=setInterval(refresh,30000);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
   return()=>{active=false;clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[keyId]);
  function run(action:string,connectionId?:string){if(mutating.current)return;mutating.current=true;revision.current++;start(async()=>{try{const result=await managePortableDeviceAction(action,keyId,label,action==="release"?counter||undefined:connectionId);if(result.error)setError(result.error);else {setState(result.data as State);setError("");setConfirm(false);}}catch{setError("Reconnect to manage devices.");}finally{mutating.current=false;}});}
  return <section className="grid gap-2 text-sm lg:col-span-3" aria-label="Registered devices">
    {error&&<p role="alert">{error}</p>}
    {state&&<><p><WorkspaceText text={state.device&&!state.device.revoked ? "Registered device" : "Ready to register a device"} />{state.device&&!state.device.revoked?`: ${state.device.label}`:""}</p>
      {state.counters?.length>1&&<label><WorkspaceText text="Choose the existing counter for this POS ID"/><select value={counter} onChange={e=>setCounter(e.target.value)}><option value="">—</option>{state.counters.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select><button disabled={busy||!counter} onClick={()=>setConfirm(true)}><WorkspaceText text="Release device"/></button></label>}
      {state.device&&!state.device.revoked&&<><p><WorkspaceText text="Last contact" />: {new Date(state.device.lastSeenAt).toLocaleString()}</p><div className="flex flex-wrap gap-2"><input aria-label="Device name" maxLength={64} value={label} onChange={e=>setLabel(e.target.value)} className="min-h-11 rounded border px-3"/><button disabled={busy||!label.trim()} onClick={()=>run("rename")}><WorkspaceText text="Save name" /></button><button disabled={busy} onClick={()=>setConfirm(true)}><WorkspaceText text="Release device" /></button></div></>}
      {confirm&&<div role="alert"><p><WorkspaceText text="Release this POS device so another device can register? The old device loses access when it reconnects. Pending offline receipts stay on the original device and are not transferred." /></p><button disabled={busy} onClick={()=>run("release")}><WorkspaceText text="Release device" /></button> <button onClick={()=>setConfirm(false)}><WorkspaceText text="Cancel" /></button></div>}
      {state.customers.map(c=><div key={c.id} className="flex items-center gap-3"><span>{c.label} — <WorkspaceText text={c.canInteract?"Interactive":"View only"}/></span><button aria-label={`Remove ${c.label}`} disabled={busy} onClick={()=>run("removeCustomer",c.id)}>×</button></div>)}
    </>}
  </section>;
}
