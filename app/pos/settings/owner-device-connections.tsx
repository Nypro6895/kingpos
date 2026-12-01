"use client";
import { useEffect, useState, useTransition, useRef } from "react";
import { managePortableDeviceAction } from "./actions";
import { WorkspaceText } from "@/components/workspace-language";

type State = { device: { label: string; lastSeenAt: string; revoked: boolean } | null; counters: {id:string;label:string}[]; customers: { id: string; label: string; canInteract: boolean; lastSeenAt: string }[] };
const button = "min-h-11 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold text-zinc-900 disabled:opacity-50";
function contact(value?: string) { const date = value ? new Date(value) : null; return date && Number.isFinite(date.getTime()) ? date.toLocaleString() : "—"; }

export function OwnerDeviceConnections({ keyId }: { keyId: string }) {
  const [state,setState]=useState<State|null>(null), [error,setError]=useState(""), [label,setLabel]=useState("");
  const [busy,start]=useTransition();
  const [confirm,setConfirm]=useState<string|null>(null);
  const [counter,setCounter]=useState("");
  const mutating=useRef(false),revision=useRef(0);
  useEffect(()=>{
    let active=true;
    const load=async(initial=false)=>{
      if(mutating.current)return;
      const ticket=++revision.current;
      try {
        const result=await managePortableDeviceAction("read",keyId);
        if(!active||ticket!==revision.current)return;
        if(result.error)setError(result.error);
        else {setState(result.data as State);setError("");if(initial)setLabel(result.data?.device?.label??"");}
      } catch {if(active)setError("Reconnect to manage devices.");}
    };
    void load(true);
    const refresh=()=>{if(document.visibilityState!=="hidden")void load();};
    const timer=setInterval(refresh,30000);
    window.addEventListener("focus",refresh);document.addEventListener("visibilitychange",refresh);
    return()=>{active=false;clearInterval(timer);window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);};
  },[keyId]);
  function run(action:string,connectionId?:string){
    if(mutating.current)return;
    mutating.current=true;const ticket=++revision.current;
    start(async()=>{
      try {
        const result=await managePortableDeviceAction(action,keyId,label,action==="release"?counter||undefined:connectionId);
        if(ticket!==revision.current)return;
        if(result.error)setError(result.error);
        else {setState(result.data as State);setError("");if(action!=="read")setConfirm(null);}
      } catch {if(ticket===revision.current)setError("Reconnect to manage devices.");}
      finally {mutating.current=false;}
    });
  }
  const registered=Boolean(state?.device&&!state.device.revoked);
  const needsCounter=(state?.counters?.length??0)>1;
  const removing=state?.customers.find(customer=>customer.id===confirm);
  return <section className="grid min-w-0 gap-4 rounded-xl bg-zinc-50 p-4 text-sm lg:col-span-3" aria-label="POS device registration" aria-busy={busy}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold"><WorkspaceText text="POS device registration"/></h3><button type="button" className={button} disabled={busy} onClick={()=>run("read")}><WorkspaceText text="Refresh status"/></button></div>
    {error&&<p className="text-red-700" role="alert"><WorkspaceText text={error}/></p>}
    {!state&&<p role="status"><WorkspaceText text={error?"Device status is unavailable.":"Loading device registration…"}/></p>}
    {state&&<>
      <div className="grid gap-1">
        <p className="font-semibold"><WorkspaceText text={registered?"Registered device":"No device registered"}/>{registered?`: ${state.device!.label}`:""}</p>
        <p className="text-zinc-600"><WorkspaceText text={registered?"This ID is assigned to this browser or app, even when it is closed.":"Sign in with this POS ID on the device you want to register."}/></p>
        {registered&&<><p className="text-zinc-600"><WorkspaceText text="Last server contact"/>: {contact(state.device?.lastSeenAt)}</p><p className="text-xs text-zinc-500"><WorkspaceText text="Last contact does not confirm that POS is open now."/></p></>}
      </div>
      {registered&&<div className="flex flex-wrap items-end gap-2"><label className="grid min-w-0 flex-1 gap-1"><span><WorkspaceText text="Device name"/></span><input aria-label="Device name" maxLength={64} value={label} onChange={event=>setLabel(event.target.value)} className="min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3"/></label><button type="button" className={button} disabled={busy||!label.trim()||label.trim()===state.device?.label} onClick={()=>run("rename")}><WorkspaceText text="Save name"/></button></div>}
      {needsCounter&&<label className="grid gap-1"><span><WorkspaceText text="Counter to keep when moving this ID"/></span><select className="min-h-11 rounded-lg border border-zinc-300 bg-white px-3" value={counter} onChange={event=>setCounter(event.target.value)}><option value="">—</option>{state.counters.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select><span className="text-xs text-zinc-500"><WorkspaceText text="Choose an existing counter before releasing the registration."/></span></label>}
      {(registered||needsCounter)&&<div className="grid justify-items-start gap-1"><button type="button" className={button} disabled={busy||needsCounter&&!counter} onClick={()=>setConfirm("release")}><WorkspaceText text="Release registration"/></button><p className="text-xs text-zinc-500"><WorkspaceText text="Use this to move the POS ID to another browser or app. It does not close a window."/></p></div>}
      {confirm==="release"&&<div className="grid gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3" role="alertdialog" aria-label="Release POS registration"><p><WorkspaceText text="Release this registration? The old device will lose server access. Saved offline work stays on that device and is not transferred. This does not close an open POS window."/></p><div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy||needsCounter&&!counter} onClick={()=>run("release")}><WorkspaceText text="Release registration"/></button><button type="button" className={button} disabled={busy} onClick={()=>setConfirm(null)}><WorkspaceText text="Cancel"/></button></div></div>}
      <div className="grid gap-2 border-t border-zinc-200 pt-3"><h4 className="font-semibold"><WorkspaceText text="Paired customer screens"/></h4><p className="text-xs text-zinc-500"><WorkspaceText text="Pair screens and choose which one can interact from Devices on the POS. Customer screens do not use the POS ID or passcode."/></p>
        {state.customers.length===0&&<p className="text-zinc-600"><WorkspaceText text="No customer screens paired."/></p>}
        {state.customers.map(customer=><div key={customer.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white p-3"><div className="min-w-0"><p className="break-words font-medium">{customer.label}</p><p className="text-zinc-600"><WorkspaceText text={customer.canInteract?"Interaction enabled":"View only"}/></p><p className="text-xs text-zinc-500"><WorkspaceText text="Last server contact"/>: {contact(customer.lastSeenAt)}</p></div><button type="button" className={button} aria-label={`Remove ${customer.label}`} disabled={busy} onClick={()=>setConfirm(customer.id)}><WorkspaceText text="Remove screen"/></button></div>)}
        {removing&&<div className="grid gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3" role="alertdialog" aria-label="Remove customer screen"><p className="break-words font-semibold">{removing.label}</p><p><WorkspaceText text="Remove this customer screen? It will need a new pairing code to reconnect."/></p><div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={()=>run("removeCustomer",removing.id)}><WorkspaceText text="Remove screen"/></button><button type="button" className={button} disabled={busy} onClick={()=>setConfirm(null)}><WorkspaceText text="Cancel"/></button></div></div>}
      </div>
    </>}
  </section>;
}
